//! Verifier for an OpenZeppelin standard vault (`FungibleVault`, the ERC-4626 vault of `stellar-tokens`) whose
//! `total_assets` is its idle balance, as OZ's default `total_assets` is: assets per share at the vault's own
//! virtual offset, and a canary position this contract holds itself. It reads only OZ's interface (`query_asset`,
//! `total_assets`, `total_supply`, `decimals`, `balance`), so it works for OZ's own example vault unmodified
//! (`test-fixtures/oz-stock-vault`), for `contracts/examples/oz-vault` and for `contracts/examples/oz-role-vault`.
//! Written from the template (`contracts/verifiers/comet-value-per-share`, `docs/verifier-template.md`):
//!
//! - **Which vaults.** Only vaults whose `total_assets` is the asset balance the vault holds, as OZ's default
//!   `total_assets` is. A vault that keeps a count of its own below its balance is read by that count, so a theft
//!   that leaves the count alone reads no fall (1006, nothing paid). The constructor checks
//!   `total_assets <= asset.balance(vault)`. Vaults that deploy capital (strategies, lending, off-vault assets) are
//!   not supported: redeeming at their NAV out of the idle balance lowers the idle balance per share, which this
//!   verifier would read as a loss. The constructor refuses such a vault (`NotIdle`, 5), and a vault that starts
//!   counting assets it does not hold after registration reads broken (`ok` false: a claim is 1003, nothing paid).
//!   Whenever it counts more than it holds the value follows `total_assets`, not the balance, so a vault that moves
//!   capital out inside a claim's frame (an open `earn`) reads no fall either (1006, nothing paid).
//! - **Value per share, not records.** The share price is priced the way OZ's vault prices it:
//!   `(held + 1) * 1e9 * 10^o / (total_supply + 10^o)`, with `o` the vault's decimals offset (OZ's virtual assets
//!   and shares) and `held = total_assets()`, which on a supported vault is `min(asset.balance(vault),
//!   total_assets())`. A check that "the record equals the balance" passes on a drained vault.
//! - **A canary position.** A bug that takes one holder's position at the fair price (a `withdraw` that never asks
//!   for the operator's authorization) leaves the share price where it was. So this contract holds vault shares
//!   itself, deposited for its address before it is deployed, and fixed at construction (`R`, refused if zero:
//!   `NoCanary`, 6). `value = price * min(canary_now, R) / R`: the larger of the two losses, the price drop and the
//!   canary drop. This contract has no function that moves its shares and never authorizes anything, so normal
//!   use never moves the canary; shares sent to it count no more than `R`. A finder who can take any holder's
//!   position aims the exploit at the canary (`verifier.address`).
//! - **Donations.** On an OZ vault a donation raises `total_assets` at once, so it is already in `v0`, the reading
//!   the Sandbox takes in the claim's own frame (F7); there is no booking call an exploit could make inside the
//!   frame to lift `v1`. A donation only raises the value, so it can neither hide a loss nor read as one.
//! - **A fixed floor, no ratchet** (F9). `ok` means value >= `SCALE` less 1 bp, where `SCALE` is what a share of an
//!   empty vault is worth (`(0 + 1) * 1e9 * 10^o / (0 + 10^o)`). OZ's roundings (deposit and mint round shares down,
//!   withdraw and redeem round them up) never lower this price, and it starts at `SCALE`, so a healthy vault never
//!   reads under it, also after every other holder left and new deposits came in (with a ratchet the floor stayed
//!   at the old, higher price: a do-nothing claim read 1003 and paused the vault, for free, again and again). The
//!   floor only marks "already broken" (1003); a loss is measured from `v0`.
//! - **No empty vault.** The canary keeps the supply above zero, so an exploit can never hold every share: one
//!   that redeems all its own shares leaves the canary's price where it was.
//! - **Trusted token code only.** The vault's asset must be a Stellar Asset Contract (`NotSac`, 3). A SAC issuer
//!   with clawback can still move balances: that stays a trust assumption.
//! - **Total and bounded.** `reading` never fails for its vault at any balance up to `i128::MAX` (the product is
//!   taken in I256 and a result above i128 reads as `i128::MAX`); it makes four calls and no loop.
//! - **Read-only, no outside settings.** `reading` writes nothing and reads only the vault, its asset and this
//!   contract's fixed configuration (the offset and `R`, read once at deployment).
//!
//! Why normal use never lowers the value: with `A = held`, `S = total_supply`, `V = 10^o`, OZ's `deposit` mints
//! `floor(a * (S + V) / (A + 1))` shares, so `(A + 1 + a) / (S + V + s) >= (A + 1) / (S + V)`; `withdraw` burns
//! `ceil(a * (S + V) / (A + 1))`, so `(A + 1 - a) / (S + V - s) >= (A + 1) / (S + V)`; `mint` and `redeem` round the
//! same ways; and the canary moves only with this contract's authorization, which it never gives. The example
//! vault's planted bug is that `withdraw` burns `min(needed, held)`: a holder of one share withdraws everything,
//! and the price falls to zero.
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
    /// The vault counts assets it does not hold (`total_assets > asset.balance(vault)`): it deploys capital, which
    /// this verifier does not support.
    NotIdle = 5,
    /// No canary: this contract's address holds no vault shares.
    NoCanary = 6,
}

#[contracttype]
enum Key {
    Pool,
    Asset,
    /// 10^offset: OZ's virtual shares.
    Virtual,
    /// `R`: the vault shares this contract held at construction.
    Canary,
}

#[contract]
pub struct VaultAssetsPerShare;

/// The value and whether the vault holds what it counts. Price: assets per share at the vault's virtual offset,
/// scaled so an empty vault's share is `SCALE` (OZ's own price; an exit never lowers it, OZ rounds every
/// redemption down). Value: the price times `min(canary_now, R) / R`.
fn value_of(env: &Env) -> (i128, bool) {
    let s = env.storage().instance();
    let pool: Address = s.get(&Key::Pool).unwrap();
    let asset: Address = s.get(&Key::Asset).unwrap();
    let virt: i128 = s.get(&Key::Virtual).unwrap();
    let r: i128 = s.get(&Key::Canary).unwrap();
    let v = VaultClient::new(env, &pool);
    let supply = v.total_supply().max(0);
    let total = v.total_assets();
    let balance = token::TokenClient::new(env, &asset).balance(&pool);
    // `held` is `total_assets`. On a supported vault that is at most the balance, so it equals the smaller of the
    // two (a donation above the vault's own count is not counted). When the vault counts more than it holds it is
    // outside this verifier's model: the reading is not `ok`, and the value follows `total_assets`, so capital
    // moved out of the vault inside a claim's frame (an open `earn`, an auto-invest on deposit) never reads as a
    // fall. Counting the balance there paid an ordinary capital move as a loss.
    let held = total.max(0);
    let canary = v.balance(&env.current_contract_address()).clamp(0, r);
    let i = |x: i128| I256::from_i128(env, x);
    // Both steps fit in I256: the price is below 2^(127 + 30 + 34) before it is capped at i128::MAX, and the capped
    // price times the canary is below 2^254. With the canary whole the value is the price exactly.
    let price = i(held).add(&i(1)).mul(&i(SCALE)).mul(&i(virt)).div(&i(supply).add(&i(virt)));
    let price = price.to_i128().unwrap_or(i128::MAX);
    let value = i(price).mul(&i(canary)).div(&i(r)).to_i128().unwrap_or(i128::MAX);
    (value, total <= balance)
}

fn check_pool(env: &Env, pool: &Address) {
    let mine: Address = env.storage().instance().get(&Key::Pool).unwrap();
    if *pool != mine {
        panic_with_error!(env, VaultVerifierError::WrongPool);
    }
}

#[contractimpl]
impl VaultAssetsPerShare {
    /// `pool` is an OZ `FungibleVault` whose `total_assets` is at most its asset balance (`NotIdle`), and this
    /// contract's address already holds its shares: the canary (`NoCanary`). Its decimals offset is read once, as
    /// `decimals() - asset.decimals()` (OZ's `Vault::decimals` adds the offset to the asset's decimals).
    pub fn __constructor(env: Env, pool: Address) {
        let v = VaultClient::new(&env, &pool);
        let asset = v.query_asset();
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(&env, VaultVerifierError::NotSac);
        }
        let sac = token::TokenClient::new(&env, &asset);
        let offset = v.decimals().saturating_sub(sac.decimals());
        if offset > MAX_OFFSET {
            panic_with_error!(&env, VaultVerifierError::BadOffset);
        }
        if v.total_assets() > sac.balance(&pool) {
            panic_with_error!(&env, VaultVerifierError::NotIdle);
        }
        let canary = v.balance(&env.current_contract_address());
        if canary <= 0 {
            panic_with_error!(&env, VaultVerifierError::NoCanary);
        }
        let s = env.storage().instance();
        s.set(&Key::Pool, &pool);
        s.set(&Key::Asset, &asset);
        s.set(&Key::Virtual, &10i128.pow(offset));
        s.set(&Key::Canary, &canary);
        s.extend_ttl(120_960, 518_400);
    }

    /// `value` (assets per share times the canary's share of `R`, an empty vault's share = `SCALE`) and `ok`
    /// (value at least `SCALE` less 1 bp, and the vault holds every asset it counts).
    pub fn reading(env: Env, pool: Address) -> Reading {
        check_pool(&env, &pool);
        let (value, idle) = value_of(&env);
        Reading { ok: idle && value.saturating_mul(10_000) >= SCALE * (10_000 - TOL_BPS), value }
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

    /// `R`: the canary, the vault shares this contract held at construction. Its shares now are `vault.balance(this)`.
    pub fn canary(env: Env) -> i128 {
        env.storage().instance().get(&Key::Canary).unwrap()
    }
}
