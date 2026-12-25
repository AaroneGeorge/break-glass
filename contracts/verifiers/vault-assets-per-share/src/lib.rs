//! Verifier for any OpenZeppelin standard vault (`FungibleVault`, the ERC-4626 vault of `stellar-tokens`): assets
//! per share at the vault's own virtual offset. It reads only OZ's interface (`query_asset`, `total_assets`,
//! `total_supply`, `decimals`), so it works for OZ's own example vault unmodified (`test-fixtures/oz-stock-vault`)
//! and for `contracts/examples/oz-vault`. Written from the template (`contracts/verifiers/comet-value-per-share`,
//! `docs/verifier-template.md`):
//!
//! - **Value per share, not records.** `value` is what one share is worth, priced the way OZ's vault prices it:
//!   `(held + 1) * 1e9 * 10^o / (total_supply + 10^o)`, with `o` the vault's decimals offset (OZ's virtual assets
//!   and shares). A check that "the record equals the balance" passes on a drained vault.
//! - **Count what the vault really has and owes to holders**: `held = min(asset.balance(vault), total_assets())`.
//!   OZ's `total_assets` is the balance, so the two are the same there; a vault that keeps its own record counts
//!   the smaller.
//! - **Donations.** On an OZ vault a donation raises `total_assets` at once, so it is already in `v0`, the reading
//!   the Sandbox takes in the claim's own frame (F7); there is no booking call an exploit could make inside the
//!   frame to lift `v1`. A donation only raises the value, so it can neither hide a loss nor read as one.
//! - **A fixed floor, no ratchet** (F9). `ok` means value >= `SCALE` less 1 bp, where `SCALE` is what a share of an
//!   empty vault is worth (`(0 + 1) * 1e9 * 10^o / (0 + 10^o)`). OZ's roundings (deposit and mint round shares down,
//!   withdraw and redeem round them up) never lower this price, and it starts at `SCALE`, so a healthy vault never
//!   reads under it, also after every holder left and a new deposit started the supply again (with a ratchet the
//!   floor stayed at the old, higher price: a do-nothing claim read 1003 and paused the vault, for free, again and
//!   again). The floor only marks "already broken" (1003); a loss is measured from `v0`.
//! - **Empty vault.** No share: OZ's own price for the next share, `(held + 1) * 1e9`, which is `ok`. Never value 0:
//!   then an exploit holding every share that redeemed them all (nobody else loses anything) read as a 100% loss
//!   and took the whole bounty. OZ rounds every redemption down, so even the last exit never lowers the price.
//! - **Trusted token code only.** The vault's asset must be a Stellar Asset Contract (`NotSac`, 3). A SAC issuer
//!   with clawback can still move balances: that stays a trust assumption.
//! - **Total and bounded.** `reading` never fails for its vault at any balance up to `i128::MAX` (the product is
//!   taken in I256 and a result above i128 reads as `i128::MAX`); it makes three calls and no loop.
//! - **Read-only, no outside settings.** `reading` writes nothing and reads only the vault, its asset and this
//!   contract's fixed configuration (the offset, read once at deployment).
//!
//! Why normal use never lowers the value: with `A = held`, `S = total_supply`, `V = 10^o`, OZ's `deposit` mints
//! `floor(a * (S + V) / (A + 1))` shares, so `(A + 1 + a) / (S + V + s) >= (A + 1) / (S + V)`; `withdraw` burns
//! `ceil(a * (S + V) / (A + 1))`, so `(A + 1 - a) / (S + V - s) >= (A + 1) / (S + V)`; `mint` and `redeem` round the
//! same ways. The example vault's planted bug is that `withdraw` burns `min(needed, held)`: a holder of one share
//! withdraws everything, and the value falls to zero.
#![no_std]
use bg_iface::{Reading, VaultClient};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, Executable, I256,
};

/// The value of one share of an empty vault: the floor.
pub const SCALE: i128 = 1_000_000_000;
const TOL_BPS: i128 = 1;
/// OZ's `MAX_DECIMALS_OFFSET`.
const MAX_OFFSET: u32 = 10;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultVerifierError {
    WrongPool = 2,
    /// The vault's asset is not a Stellar Asset Contract.
    NotSac = 3,
    /// The vault's decimals offset is above OZ's maximum (10).
    BadOffset = 4,
}

#[contracttype]
enum Key {
    Pool,
    Asset,
    /// 10^offset: OZ's virtual shares.
    Virtual,
}

#[contract]
pub struct VaultAssetsPerShare;

/// Assets per share at the vault's virtual offset, scaled so an empty vault's share is `SCALE`. OZ's own price,
/// also at zero supply: `(held + 1) * SCALE`, at least `SCALE`. An exit, even the last one, never lowers it (OZ
/// rounds every redemption down), and a deposit into an empty vault starts at the same price, so neither a full
/// exit inside a claim's frame nor a supply restart reads as a loss or as broken.
fn value_of(env: &Env) -> i128 {
    let s = env.storage().instance();
    let pool: Address = s.get(&Key::Pool).unwrap();
    let asset: Address = s.get(&Key::Asset).unwrap();
    let virt: i128 = s.get(&Key::Virtual).unwrap();
    let v = VaultClient::new(env, &pool);
    let supply = v.total_supply().max(0);
    let held = token::TokenClient::new(env, &asset).balance(&pool).min(v.total_assets()).max(0);
    let i = |x: i128| I256::from_i128(env, x);
    let num = i(held).add(&i(1)).mul(&i(SCALE)).mul(&i(virt));
    let den = i(supply).add(&i(virt));
    num.div(&den).to_i128().unwrap_or(i128::MAX)
}

fn check_pool(env: &Env, pool: &Address) {
    let mine: Address = env.storage().instance().get(&Key::Pool).unwrap();
    if *pool != mine {
        panic_with_error!(env, VaultVerifierError::WrongPool);
    }
}

#[contractimpl]
impl VaultAssetsPerShare {
    /// `pool` is an OZ `FungibleVault`. Its decimals offset is read once, as `decimals() - asset.decimals()`
    /// (OZ's `Vault::decimals` adds the offset to the asset's decimals).
    pub fn __constructor(env: Env, pool: Address) {
        let v = VaultClient::new(&env, &pool);
        let asset = v.query_asset();
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(&env, VaultVerifierError::NotSac);
        }
        let offset = v.decimals().saturating_sub(token::TokenClient::new(&env, &asset).decimals());
        if offset > MAX_OFFSET {
            panic_with_error!(&env, VaultVerifierError::BadOffset);
        }
        let s = env.storage().instance();
        s.set(&Key::Pool, &pool);
        s.set(&Key::Asset, &asset);
        s.set(&Key::Virtual, &10i128.pow(offset));
        s.extend_ttl(120_960, 518_400);
    }

    /// `value` (assets per share, an empty vault's share = `SCALE`) and `ok` (value at least `SCALE` less 1 bp). A
    /// vault with no share reads `ok` at OZ's price for its next share, `(held + 1) * SCALE`.
    pub fn reading(env: Env, pool: Address) -> Reading {
        check_pool(&env, &pool);
        let value = value_of(&env);
        Reading { ok: value.saturating_mul(10_000) >= SCALE * (10_000 - TOL_BPS), value }
    }

    /// The floor `ok` compares with: always `SCALE`, the price of a share of an empty vault.
    pub fn floor(_env: Env) -> i128 {
        SCALE
    }

    pub fn pool(env: Env) -> Address {
        env.storage().instance().get(&Key::Pool).unwrap()
    }

    pub fn asset(env: Env) -> Address {
        env.storage().instance().get(&Key::Asset).unwrap()
    }

    /// The vault's decimals offset as `10^offset` (OZ's virtual shares).
    pub fn virtual_shares(env: Env) -> i128 {
        env.storage().instance().get(&Key::Virtual).unwrap()
    }
}
