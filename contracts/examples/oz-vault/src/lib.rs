//! EXAMPLE TARGET, never deploy with real money. OzVault: a share vault built on OpenZeppelin Stellar Contracts:
//! OZ's own `FungibleVault` (the ERC-4626 vault of `stellar-tokens`, stock `Vault` contract type), OZ `Pausable`,
//! OZ `Ownable` and `stellar-macros` (MIT), with the narrow emergency role `docs/integration-guide.md` asks for. It is
//! the second pool shape Break Glass protects end to end, after Comet.
//!
//! | Who            | May call                                   |
//! |----------------|--------------------------------------------|
//! | anyone         | OZ's `deposit`, `mint`, `withdraw`, `redeem` (`when_not_paused`), share transfers, every getter |
//! | the pauser     | `pause(caller)`, `unpause(caller)` (OZ `Pausable`), and nothing else |
//! | the owner      | `set_pauser` (OZ `#[only_owner]`), the OZ `Ownable` two-step handover |
//!
//! **What a protocol adds for Break Glass** (the rest is OZ's): a `pauser()` getter with no arguments that names
//! the one address allowed to pause, `pause` and `unpause` gated by it, and `set_pauser` for the owner. A Guard then
//! holds that role: freeze list `[pause(__self)]`, unfreeze list `[unpause(__self)]`, role getter `pauser`. The
//! pauser cannot move funds, change settings or upgrade: it is the narrowest role that stops the vault. `pause` and
//! `unpause` are OZ's own, which fail when the vault is already in the state asked for; the Guard asks `paused()`
//! first and calls them only when they change something.
//!
//! **Accounting** is OZ's: `total_assets` is the vault's balance of its asset (a donation counts at once), and
//! shares convert with OZ's virtual offset (`decimals_offset` 0 here: one share per asset unit at the start).
//!
//! **DELIBERATE BUG (the target of `test-fixtures/exploit-oz-vault`).** `withdraw` is overridden: it computes the
//! shares OZ would burn (`preview_withdraw`, rounded up), then clamps them to what the owner holds instead of
//! checking `assets <= max_withdraw(owner)` as OZ's own `withdraw` does. The comment at the clamp gives the reason a
//! developer would write it ("a full exit must never fail on a rounding unit"). It is the known class of an
//! insufficient-balance check replaced by a clamp: whoever holds one share can withdraw the whole vault in one
//! call, burning that one share. One transaction (deposit 1 TUSDC, withdraw `total_assets()`) takes everything;
//! assets per share fall to zero. Nothing else in this contract is meant to be wrong.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address, Env, Executable,
    MuxedAddress, String,
};
use stellar_access::ownable::{self as ownable, Ownable};
use stellar_contract_utils::pausable::{self as pausable, Pausable};
use stellar_macros::{only_owner, when_not_paused};
use stellar_tokens::{
    fungible::{total_supply::FungibleTotalSupply, Base, Compose, FungibleToken},
    vault::{emit_withdraw, FungibleVault, Vault},
};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    /// The asset is not a Stellar Asset Contract.
    NotSac = 1,
    /// A withdrawal that would burn no share.
    BadAmount = 2,
    /// `pause` or `unpause` by anyone but the pauser.
    NotPauser = 3,
}

#[contracttype]
enum Key {
    Pauser,
}

#[contractevent]
pub struct PauserSet {
    pub pauser: Address,
}

#[contract]
pub struct OzVault;

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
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
    pub fn __constructor(env: &Env, owner: Address, asset: Address, pauser: Address) {
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(env, VaultError::NotSac);
        }
        Vault::set_asset(env, asset);
        Vault::set_decimals_offset(env, 0);
        Base::set_metadata(
            env,
            Self::decimals(env),
            String::from_str(env, "Break Glass example vault"),
            String::from_str(env, "bgVLT"),
        );
        ownable::set_owner(env, &owner);
        env.storage().instance().set(&Key::Pauser, &pauser);
        bump(env);
    }

    /// The one address that may pause and unpause. A Break Glass Guard reads this as its role getter.
    pub fn pauser(env: &Env) -> Address {
        env.storage().instance().get(&Key::Pauser).unwrap()
    }

    /// Owner only (OZ `#[only_owner]`): hand the pauser role to `pauser` (a Guard), or take it back.
    #[only_owner]
    pub fn set_pauser(env: &Env, pauser: Address) {
        env.storage().instance().set(&Key::Pauser, &pauser);
        bump(env);
        PauserSet { pauser }.publish(env);
    }
}

#[contractimpl(contracttrait)]
impl FungibleToken for OzVault {
    type ContractType = Compose<(Vault,)>;

    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for OzVault {}

#[contractimpl(contracttrait)]
impl FungibleVault for OzVault {
    #[when_not_paused]
    fn deposit(e: &Env, assets: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        bump(e);
        Vault::deposit(e, assets, receiver, from, operator)
    }

    #[when_not_paused]
    fn mint(e: &Env, shares: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        bump(e);
        Vault::mint(e, shares, receiver, from, operator)
    }

    /// Pay `assets` to `receiver` and burn the shares they are worth from `owner`, rounded up. Returns the shares
    /// burnt.
    #[when_not_paused]
    fn withdraw(e: &Env, assets: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        operator.require_auth();
        bump(e);
        let needed = Vault::preview_withdraw(e, assets);
        // DELIBERATE BUG (see the crate docs): a full exit must never fail on a rounding unit, so burn at most what
        // the owner has. The missing check is OZ's own `assets <= max_withdraw(owner)`; without it the payout is not
        // capped.
        let shares = needed.min(Base::balance(e, &owner));
        if shares <= 0 {
            panic_with_error!(e, VaultError::BadAmount);
        }
        Vault::withdraw_internal(e, &receiver, &owner, assets, shares, &operator);
        emit_withdraw(e, &operator, &receiver, &owner, assets, shares);
        shares
    }

    #[when_not_paused]
    fn redeem(e: &Env, shares: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        bump(e);
        Vault::redeem(e, shares, receiver, owner, operator)
    }
}

#[contractimpl]
impl Pausable for OzVault {
    fn paused(e: &Env) -> bool {
        pausable::paused(e)
    }

    /// Pauser only. OZ's own `pause` (fails with `EnforcedPause` on a paused vault).
    fn pause(e: &Env, caller: Address) {
        only_pauser(e, &caller);
        pausable::pause(e);
    }

    /// Pauser only. OZ's own `unpause` (fails with `ExpectedPause` on a vault that is not paused).
    fn unpause(e: &Env, caller: Address) {
        only_pauser(e, &caller);
        pausable::unpause(e);
    }
}

#[contractimpl(contracttrait)]
impl Ownable for OzVault {}
