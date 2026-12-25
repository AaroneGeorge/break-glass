//! Verifier template, Comet instance: the safety rule for a Comet weighted pool, written by us against Comet's
//! public interface. Copy this crate to write a verifier for another pool; `docs/verifier-template.md` lists the
//! rules and `crates/tests/src/verifier.rs` is the conformance test a verifier must pass.
//!
//! Template rules, all kept here:
//! - **Value per share, not records.** Measure what holders own per unit of claim (here LP value per share). A
//!   check of "records equal holdings" passes on a drained Comet pool, because the attack ends with `gulp`.
//! - **Read real holdings** (`token.balance(pool)`), never the protocol's own bookkeeping.
//! - **Floor and ratchet.** `ok` means value >= floor less a 1 bp rounding tolerance; the floor starts at the
//!   value at deployment and only rises.
//! - **Total and bounded.** `reading` never fails for its pool and does a fixed amount of work (at most 8 tokens,
//!   weights summing to at most 5, a 128-step bisection).
//! - **Read-only, no outside settings.** `reading` writes nothing and reads only the pool, its tokens and this
//!   contract's own fixed configuration, so the Registry's code pin covers its whole behaviour.
//!
//! A Balancer-style weighted pool has one invariant that normal use never lowers: the weighted geometric mean of
//! what it HOLDS, per LP share, `V = (prod held_i ^ w_i) ^ (1 / sum w) / supply`. Swaps raise it (fees), joins and
//! exits keep it (rounding goes to the pool), donations raise it. A same-token swap round (25 Aug 2026) lowers it.
//!
//! - `value`: V scaled by 1e9, so the Sandbox can measure the loss in basis points of LP value.
//! - `ok`: V is at least the floor, less a 1 bp rounding tolerance. The floor is V when this verifier was deployed,
//!   and anyone may `ratchet` it up to the current V (V never falls in normal use, so that is always safe).
//!
//! It reads real token balances (`token.balance(pool)`), not Comet's own records, because the records are what
//! the bug corrupts. Integer weights only, summing to at most 5 (80/20 = 4 + 1), so the product fits in I256.
#![no_std]
use bg_iface::{CometClient, Reading};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, Vec, I256,
};

const SCALE: i128 = 1_000_000_000;
const TOL_BPS: i128 = 1;
const MAX_WEIGHT_SUM: u32 = 5;
const MAX_TOKENS: u32 = 8;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CometVerifierError {
    BadWeights = 1,
    WrongPool = 2,
}

#[contracttype]
enum Key {
    Pool,
    Tokens,
    Weights,
    Floor,
}

#[contract]
pub struct CometValuePerShare;

/// Largest r with r^n <= x (x >= 0, n >= 1), by bisection on i128.
fn nth_root(env: &Env, x: &I256, n: u32, hi: i128) -> i128 {
    let (mut lo, mut hi) = (0i128, hi.max(1));
    while lo < hi {
        let mid = lo + (hi - lo + 1) / 2;
        if pow(env, mid, n) <= *x {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    lo
}

fn pow(env: &Env, b: i128, n: u32) -> I256 {
    let b = I256::from_i128(env, b);
    let mut r = I256::from_i32(env, 1);
    for _ in 0..n {
        r = r.mul(&b);
    }
    r
}

fn value_of(env: &Env) -> i128 {
    let s = env.storage().instance();
    let pool: Address = s.get(&Key::Pool).unwrap();
    let tokens: Vec<Address> = s.get(&Key::Tokens).unwrap();
    let weights: Vec<u32> = s.get(&Key::Weights).unwrap();
    let mut prod = I256::from_i32(env, 1);
    let mut n = 0u32;
    let mut hi = 1i128;
    for i in 0..tokens.len() {
        let held = token::TokenClient::new(env, &tokens.get_unchecked(i)).balance(&pool).max(0);
        let w = weights.get_unchecked(i);
        prod = prod.mul(&pow(env, held, w));
        n += w;
        hi = hi.max(held);
    }
    let supply = CometClient::new(env, &pool).get_total_supply();
    if supply <= 0 {
        return 0;
    }
    let v = nth_root(env, &prod, n, hi);
    // v <= max held (< 2^100 for any real token), so v * 1e9 fits in i128.
    v.saturating_mul(SCALE) / supply
}

#[contractimpl]
impl CometValuePerShare {
    pub fn __constructor(env: Env, pool: Address, tokens: Vec<Address>, weights: Vec<u32>) {
        let sum: u32 = weights.iter().sum();
        if tokens.len() < 2
            || tokens.len() > MAX_TOKENS
            || tokens.len() != weights.len()
            || sum > MAX_WEIGHT_SUM
            || weights.iter().any(|w| w == 0)
        {
            panic_with_error!(&env, CometVerifierError::BadWeights);
        }
        let s = env.storage().instance();
        s.set(&Key::Pool, &pool);
        s.set(&Key::Tokens, &tokens);
        s.set(&Key::Weights, &weights);
        let v = value_of(&env);
        env.storage().instance().set(&Key::Floor, &v);
        env.storage().instance().extend_ttl(120_960, 518_400);
    }

    pub fn reading(env: Env, pool: Address) -> Reading {
        let mine: Address = env.storage().instance().get(&Key::Pool).unwrap();
        if pool != mine {
            panic_with_error!(&env, CometVerifierError::WrongPool);
        }
        let value = value_of(&env);
        let floor: i128 = env.storage().instance().get(&Key::Floor).unwrap();
        let ok = value.saturating_mul(10_000) >= floor.saturating_mul(10_000 - TOL_BPS);
        Reading { ok, value }
    }

    /// Raise the floor to the current value. Open to anyone: V never falls in normal use.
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

    pub fn tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&Key::Tokens).unwrap()
    }

    pub fn weights(env: Env) -> Vec<u32> {
        env.storage().instance().get(&Key::Weights).unwrap()
    }
}
