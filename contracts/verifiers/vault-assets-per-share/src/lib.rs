//! Verifier for a share vault (`contracts/examples/oz-vault`, a vault on OpenZeppelin Pausable): assets per share,
//! written from the template (`contracts/verifiers/comet-value-per-share`, `docs/verifier-template.md`) and keeping
//! every one of its rules:
//!
//! - **Value per share, not records.** `value` is what one share is worth: `held * 1e9 / total_supply`. A check that
//!   "the record equals the balance" passes on a drained vault (the exploit takes both down together).
//! - **Count what the vault really has and owes to holders**: `held = min(asset.balance(vault), total_assets())`,
//!   the smaller of the real holdings and the vault's own record. A donation lifts the balance, not the record, so
//!   it counts for nothing until someone books it with the vault's open `sync`; a bug corrupts the record or the
//!   balance, and either one falling shows.
//! - **Floor and ratchet.** `ok` means value >= floor less 1 bp; the floor starts at the value at deployment and
//!   anyone may `ratchet` it up. It only marks "already broken" (1003): the Sandbox measures a loss from `v0`, the
//!   reading in the claim's own frame (F7), so value that accrued since cannot hide one.
//! - **Prepare.** `prepare` calls the vault's open `sync` when the vault holds more than its record, before `v0`.
//!   An exploit that calls `sync` itself (to book a donation someone left) then finds nothing to book, so it cannot
//!   lift `v1` to cover what it took.
//! - **Trusted token code only.** The vault's asset must be a Stellar Asset Contract (`NotSac`, 3). A SAC issuer
//!   with clawback can still move balances: that stays a trust assumption.
//! - **Total and bounded.** `reading` never fails for its vault at any balance up to `i128::MAX` (the product is
//!   taken in I256 and a result above i128 reads as `i128::MAX`); it makes three calls and no loop.
//! - **Read-only, no outside settings.** `reading` writes nothing and reads only the vault, its asset and this
//!   contract's fixed configuration.
//!
//! Why normal use never lowers the value: `deposit` mints `floor(a * S / A)` shares, so `(A + a) / (S + s) >= A / S`;
//! a correct `withdraw` burns `ceil(a * S / A)`, so `(A - a) / (S - s) >= A / S`; `sync` only raises `A`. The vault's
//! planted bug is that `withdraw` burns `min(needed, held)`: a holder of one share withdraws everything, and the
//! value falls to zero.
#![no_std]
use bg_iface::{Reading, VaultClient};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, Executable, I256,
};

const SCALE: i128 = 1_000_000_000;
const TOL_BPS: i128 = 1;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultVerifierError {
    WrongPool = 2,
    /// The vault's asset is not a Stellar Asset Contract.
    NotSac = 3,
}

#[contracttype]
enum Key {
    Pool,
    Asset,
    Floor,
}

#[contract]
pub struct VaultAssetsPerShare;

fn value_of(env: &Env) -> i128 {
    let s = env.storage().instance();
    let pool: Address = s.get(&Key::Pool).unwrap();
    let asset: Address = s.get(&Key::Asset).unwrap();
    let v = VaultClient::new(env, &pool);
    let held = token::TokenClient::new(env, &asset).balance(&pool).min(v.total_assets()).max(0);
    let supply = v.total_supply();
    if supply <= 0 {
        return 0;
    }
    let scaled = I256::from_i128(env, held).mul(&I256::from_i128(env, SCALE)).div(&I256::from_i128(env, supply));
    scaled.to_i128().unwrap_or(i128::MAX)
}

fn check_pool(env: &Env, pool: &Address) {
    let mine: Address = env.storage().instance().get(&Key::Pool).unwrap();
    if *pool != mine {
        panic_with_error!(env, VaultVerifierError::WrongPool);
    }
}

#[contractimpl]
impl VaultAssetsPerShare {
    pub fn __constructor(env: Env, pool: Address) {
        let asset = VaultClient::new(&env, &pool).asset();
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(&env, VaultVerifierError::NotSac);
        }
        let s = env.storage().instance();
        s.set(&Key::Pool, &pool);
        s.set(&Key::Asset, &asset);
        let v = value_of(&env);
        env.storage().instance().set(&Key::Floor, &v);
        env.storage().instance().extend_ttl(120_960, 518_400);
    }

    pub fn reading(env: Env, pool: Address) -> Reading {
        check_pool(&env, &pool);
        let value = value_of(&env);
        let floor: i128 = env.storage().instance().get(&Key::Floor).unwrap();
        let ok = value.saturating_mul(10_000) >= floor.saturating_mul(10_000 - TOL_BPS);
        Reading { ok, value }
    }

    /// Book what the vault holds above its record with its open `sync` (only then, so a vault with nothing donated
    /// sees no write). Open to anyone, like `sync` itself; the Sandbox calls it inside its frame before `v0`.
    pub fn prepare(env: Env, pool: Address) {
        check_pool(&env, &pool);
        let asset: Address = env.storage().instance().get(&Key::Asset).unwrap();
        let v = VaultClient::new(&env, &pool);
        if token::TokenClient::new(&env, &asset).balance(&pool) > v.total_assets() {
            v.sync();
        }
    }

    /// Raise the floor to the current value. Open to anyone: the value never falls in normal use.
    pub fn ratchet(env: Env) -> i128 {
        let v = value_of(&env);
        let floor: i128 = env.storage().instance().get(&Key::Floor).unwrap();
        let f = floor.max(v);
        env.storage().instance().set(&Key::Floor, &f);
        f
    }

    pub fn floor(env: Env) -> i128 {
        env.storage().instance().get(&Key::Floor).unwrap()
    }

    pub fn pool(env: Env) -> Address {
        env.storage().instance().get(&Key::Pool).unwrap()
    }

    pub fn asset(env: Env) -> Address {
        env.storage().instance().get(&Key::Asset).unwrap()
    }
}
