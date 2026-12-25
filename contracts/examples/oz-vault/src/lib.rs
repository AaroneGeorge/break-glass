//! EXAMPLE TARGET, never deploy with real money. OzVault: a small share vault built the way most new Soroban
//! protocols are, on OpenZeppelin Stellar Contracts (`stellar-contract-utils` Pausable, `stellar-access` Ownable,
//! `stellar-macros`; MIT), with the narrow emergency role `docs/integration-guide.md` asks for. It is the second
//! pool shape Break Glass protects end to end, after Comet.
//!
//! | Who            | May call                                   |
//! |----------------|--------------------------------------------|
//! | anyone         | `deposit`, `withdraw` (own shares, `when_not_paused`), `sync`, every getter |
//! | the pauser     | `pause(caller)`, `unpause(caller)` (OZ `Pausable`), and nothing else |
//! | the owner      | `set_pauser` (OZ `#[only_owner]`), the OZ `Ownable` two-step handover |
//!
//! **The pauser role.** `pauser()` takes no arguments and returns the one address that may pause, so a Break Glass
//! Guard can hold it: Guard freeze list `[pause(__self)]`, unfreeze list `[unpause(__self)]`, role getter `pauser`.
//! The owner hands it over with `set_pauser(guard)` and takes it back the same way. The pauser cannot move funds,
//! change settings or upgrade: it is the narrowest role that stops the vault. `pause` and `unpause` are no-ops in
//! the state they ask for (OZ's own functions fail there): the Registry pauses again after a proven armed claim,
//! on a vault the arm already paused, and must see that call succeed.
//!
//! **Accounting.** One Stellar Asset Contract token (`asset`). `total_assets` is the vault's own record of what it
//! owes holders, not `balance(vault)`: a donation counts only once someone calls the open `sync` (the same shape as
//! Comet's `gulp`), so nobody can move the share price with a plain transfer. `deposit` mints
//! `floor(assets * supply / total_assets)` shares (the first deposit mints 1:1). `withdraw` should burn
//! `ceil(assets * supply / total_assets)`. Both roundings favour the vault, so normal use never lowers the assets
//! per share.
//!
//! **DELIBERATE BUG (the target of `test-fixtures/exploit-oz-vault`).** `withdraw` computes the shares it should burn
//! correctly, then clamps them to what the caller holds instead of refusing: `burn = needed.min(held)`. The comment
//! at the clamp gives the reason a developer would write it ("a full exit must never fail on a rounding unit"). It
//! is the known class of an insufficient-balance check replaced by a clamp: whoever holds one share can withdraw
//! the whole vault in one call, burning that one share. One transaction (deposit 1 TUSDC, withdraw
//! `total_assets()`) takes everything; assets per share fall to zero. Nothing else in this contract is meant to be
//! wrong.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, Env,
    Executable,
};
use stellar_access::ownable::{self as ownable, Ownable};
use stellar_contract_utils::pausable::{self as pausable, Pausable};
use stellar_macros::{only_owner, when_not_paused};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    /// The asset is not a Stellar Asset Contract.
    NotSac = 1,
    /// Zero or negative amount, or a deposit too small to mint one share.
    BadAmount = 2,
    /// `pause` or `unpause` by anyone but the pauser.
    NotPauser = 3,
    /// Shares exist but the vault holds nothing on record: deposits would mint for free.
    Insolvent = 4,
    /// More than the vault has on record.
    TooMuch = 5,
}

#[contracttype]
enum Key {
    Asset,
    Pauser,
    /// What the vault owes its holders, by its own record.
    Assets,
    Supply,
    Shares(Address),
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub from: Address,
    pub assets: i128,
    pub shares: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub to: Address,
    pub assets: i128,
    pub shares: i128,
}

#[contractevent]
pub struct Synced {
    pub booked: i128,
    pub total_assets: i128,
}

#[contractevent]
pub struct PauserSet {
    pub pauser: Address,
}

#[contract]
pub struct OzVault;

fn get(env: &Env, k: Key) -> i128 {
    env.storage().instance().get(&k).unwrap_or(0)
}

fn set(env: &Env, k: Key, v: i128) {
    env.storage().instance().set(&k, &v);
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn asset(env: &Env) -> Address {
    env.storage().instance().get(&Key::Asset).unwrap()
}

fn shares_of(env: &Env, who: &Address) -> i128 {
    let k = Key::Shares(who.clone());
    let s: i128 = env.storage().persistent().get(&k).unwrap_or(0);
    if s > 0 {
        env.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
    }
    s
}

fn set_shares(env: &Env, who: &Address, s: i128) {
    let k = Key::Shares(who.clone());
    if s == 0 {
        env.storage().persistent().remove(&k);
    } else {
        env.storage().persistent().set(&k, &s);
        env.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
    }
}

fn mul_div_floor(a: i128, b: i128, c: i128) -> i128 {
    a.checked_mul(b).unwrap() / c
}

fn mul_div_ceil(a: i128, b: i128, c: i128) -> i128 {
    let p = a.checked_mul(b).unwrap();
    p / c + if p % c > 0 { 1 } else { 0 }
}

fn only_pauser(env: &Env, caller: &Address) {
    caller.require_auth();
    let p: Address = env.storage().instance().get(&Key::Pauser).unwrap();
    if *caller != p {
        panic_with_error!(env, VaultError::NotPauser);
    }
}

#[contractimpl]
impl OzVault {
    pub fn __constructor(env: Env, owner: Address, asset: Address, pauser: Address) {
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(&env, VaultError::NotSac);
        }
        ownable::set_owner(&env, &owner);
        let s = env.storage().instance();
        s.set(&Key::Asset, &asset);
        s.set(&Key::Pauser, &pauser);
        bump(&env);
    }

    /// Move `assets` of the asset from `from` into the vault and mint shares to `from`, rounded down.
    #[when_not_paused]
    pub fn deposit(env: Env, from: Address, assets: i128) -> i128 {
        from.require_auth();
        if assets <= 0 {
            panic_with_error!(&env, VaultError::BadAmount);
        }
        bump(&env);
        let (total, supply) = (get(&env, Key::Assets), get(&env, Key::Supply));
        let shares = if supply == 0 {
            assets
        } else if total <= 0 {
            panic_with_error!(&env, VaultError::Insolvent)
        } else {
            mul_div_floor(assets, supply, total)
        };
        if shares <= 0 {
            panic_with_error!(&env, VaultError::BadAmount);
        }
        token::TokenClient::new(&env, &asset(&env)).transfer(&from, env.current_contract_address(), &assets);
        set(&env, Key::Assets, total + assets);
        set(&env, Key::Supply, supply + shares);
        set_shares(&env, &from, shares_of(&env, &from) + shares);
        Deposited { from, assets, shares }.publish(&env);
        shares
    }

    /// Pay `assets` to `from` and burn the shares they are worth, rounded up. Returns the shares burnt.
    #[when_not_paused]
    pub fn withdraw(env: Env, from: Address, assets: i128) -> i128 {
        from.require_auth();
        let (total, supply) = (get(&env, Key::Assets), get(&env, Key::Supply));
        if assets <= 0 || supply <= 0 {
            panic_with_error!(&env, VaultError::BadAmount);
        }
        if assets > total {
            panic_with_error!(&env, VaultError::TooMuch);
        }
        bump(&env);
        let needed = mul_div_ceil(assets, supply, total);
        let held = shares_of(&env, &from);
        // DELIBERATE BUG (see the crate docs): a full exit must never fail on a rounding unit, so burn at most
        // what the holder has. The missing check is `needed <= held`; without it the payout is not capped.
        let burn = needed.min(held);
        if burn <= 0 {
            panic_with_error!(&env, VaultError::BadAmount);
        }
        set_shares(&env, &from, held - burn);
        set(&env, Key::Supply, supply - burn);
        set(&env, Key::Assets, total - assets);
        token::TokenClient::new(&env, &asset(&env)).transfer(&env.current_contract_address(), &from, &assets);
        Withdrawn { to: from, assets, shares: burn }.publish(&env);
        burn
    }

    /// Book into `total_assets` whatever the vault holds above its record (yield paid in, or a donation), so it
    /// accrues to every holder. Open to anyone and allowed while paused, like Comet's `gulp`. Only ever raises the
    /// assets per share. Returns the amount booked.
    pub fn sync(env: Env) -> i128 {
        let total = get(&env, Key::Assets);
        let bal = token::TokenClient::new(&env, &asset(&env)).balance(&env.current_contract_address());
        let booked = (bal - total).max(0);
        if booked > 0 {
            set(&env, Key::Assets, total + booked);
            Synced { booked, total_assets: total + booked }.publish(&env);
        }
        booked
    }

    /// The one address that may pause and unpause. A Break Glass Guard reads this as its role getter.
    pub fn pauser(env: Env) -> Address {
        env.storage().instance().get(&Key::Pauser).unwrap()
    }

    /// Owner only (OZ `#[only_owner]`): hand the pauser role to `pauser` (a Guard), or take it back.
    #[only_owner]
    pub fn set_pauser(env: Env, pauser: Address) {
        env.storage().instance().set(&Key::Pauser, &pauser);
        bump(&env);
        PauserSet { pauser }.publish(&env);
    }

    pub fn asset(env: Env) -> Address {
        asset(&env)
    }

    /// What the vault owes its holders, by its own record (not its token balance).
    pub fn total_assets(env: Env) -> i128 {
        get(&env, Key::Assets)
    }

    pub fn total_supply(env: Env) -> i128 {
        get(&env, Key::Supply)
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        shares_of(&env, &id)
    }

    /// The most `id` can withdraw: its shares' worth, rounded down.
    pub fn max_withdraw(env: Env, id: Address) -> i128 {
        let (total, supply) = (get(&env, Key::Assets), get(&env, Key::Supply));
        if supply <= 0 {
            return 0;
        }
        mul_div_floor(shares_of(&env, &id), total, supply)
    }
}

#[contractimpl]
impl Pausable for OzVault {
    fn paused(e: &Env) -> bool {
        pausable::paused(e)
    }

    /// Pauser only. A no-op when already paused: OZ's `pausable::pause` fails with `EnforcedPause` on a paused
    /// contract, and the Break Glass Registry freezes again after a proven armed claim (the vault is still paused
    /// from the arm), so a failing second pause would report the vault as not frozen.
    fn pause(e: &Env, caller: Address) {
        only_pauser(e, &caller);
        if !pausable::paused(e) {
            pausable::pause(e);
        }
    }

    /// Pauser only. A no-op when not paused, for the same reason (OZ's `unpause` fails with `ExpectedPause`).
    fn unpause(e: &Env, caller: Address) {
        only_pauser(e, &caller);
        if pausable::paused(e) {
            pausable::unpause(e);
        }
    }
}

#[contractimpl(contracttrait)]
impl Ownable for OzVault {}
