//! Verifier template, Comet instance: the safety rule for a Comet weighted pool, written by us against Comet's
//! public interface. Copy this crate to write a verifier for another pool; `docs/verifier-template.md` lists the
//! rules and `crates/tests/src/verifier.rs` is the conformance test a verifier must pass.
//!
//! Template rules, all kept here:
//! - **Value per share, not records.** Measure what holders own per unit of claim (here LP value per share). A
//!   check of "records equal holdings" passes on a drained Comet pool, because the attack ends with `gulp`.
//! - **Count what the pool really has and owes to holders**: per token, the smaller of the real holdings
//!   (`token.balance(pool)`) and the pool's own record. Holdings alone can be lifted by a donation; records alone
//!   are what the bug corrupts. Neither side alone can make a healthy pool read worse than it is.
//! - **Floor and ratchet.** `ok` means value >= floor less a 1 bp rounding tolerance; the floor starts at the
//!   value at deployment and only rises. The Sandbox uses `ok` only for its first reading ("already broken",
//!   1003). Whether a claim proves a loss is decided by `value` alone, against the reading taken in the same frame
//!   just before the exploit, so a floor that lags the pool's value never hides a loss.
//! - **Prepare.** `prepare` books any donation with Comet's open `gulp` before that first reading. Otherwise an
//!   exploit that calls `gulp` (the 25 Aug attack does) would book, inside the frame, a donation someone left in
//!   the pool, and the lift would cover part of the loss.
//! - **Trusted token code only.** Every pool token must be a Stellar Asset Contract (`NotSac` otherwise). A Wasm
//!   token can lie in `balance` or take a fee on transfer; a pool of Wasm tokens needs its own verifier. A SAC
//!   issuer with clawback or authorization powers can still move balances: that stays a trust assumption.
//! - **Total and bounded.** `reading` never fails for its pool, at any balance up to `i128::MAX`, and does a fixed
//!   amount of work (at most 8 tokens, weights summing to at most 5, a bisection of at most 128 steps). A balance
//!   above 2^(255 / sum w) (2^51 for 80/20) is shifted right before the product so it fits in I256; below that
//!   the reading is exact, above it the reading keeps each large balance's top bits and rounds down.
//! - **Read-only, no outside settings.** `reading` writes nothing and reads only the pool, its tokens and this
//!   contract's own fixed configuration, so the Registry's code pin covers its whole behaviour.
//! - **A canary position.** A bug that takes one holder's position at the fair price (a missing authorization
//!   check) leaves the value per share where it was. So this contract holds LP shares itself, sent to its address
//!   before it is deployed and fixed at construction (`R`, refused if zero: `NoCanary`), and
//!   `value = V * min(canary_now, R) / R`: the larger of the two losses. It has no function that moves its shares and
//!   never authorizes anything, so normal use never moves the canary; shares sent to it count no more than `R`.
//!   The canary also keeps the LP supply above zero, so an exploit can never hold every share.
//!
//! A Balancer-style weighted pool has one invariant that normal use never lowers: the weighted geometric mean of
//! what it holds, per LP share, `V = (prod held_i ^ w_i) ^ (1 / sum w) / supply`, with `held_i = min(balance_i,
//! record_i)`. Swaps raise it (fees), joins and exits keep it (rounding goes to the pool), donations do nothing
//! until `gulp` books them. A same-token swap round (25 Aug 2026) lowers it.
//!
//! - `value`: V scaled by 1e9, so the Sandbox can measure the loss in basis points of LP value.
//! - `ok`: V is at least the floor, less a 1 bp rounding tolerance. The floor is V when this verifier was deployed,
//!   and anyone may `ratchet` it up to the current V (V never falls in normal use, so that is always safe). No
//!   part of the product needs a ratchet: the floor only marks a pool that is already broken.
//!
//! The records cap is what makes the open ratchet safe: without it a donation lifts V, a ratchet locks the floor
//! there, and the next normal swap (which trades on records) reads as a loss. Integer weights only, summing to at
//! most 5 (80/20 = 4 + 1).
#![no_std]
use bg_iface::{CometClient, Reading};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, Executable, Vec, I256,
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
    /// A pool token is not a Stellar Asset Contract.
    NotSac = 3,
    /// No canary: this contract's address holds no LP shares of the pool.
    NoCanary = 4,
}

#[contracttype]
enum Key {
    Pool,
    Tokens,
    Weights,
    Floor,
    /// `R`: the LP shares this contract held at construction.
    Canary,
}

#[contract]
pub struct CometValuePerShare;

/// Largest r with r^n <= x (x >= 0, n >= 1), by bisection on i128.
fn nth_root(env: &Env, x: &I256, n: u32, hi: i128) -> i128 {
    let (mut lo, mut hi) = (0i128, hi.max(1));
    while lo < hi {
        let d = hi - lo;
        let mid = lo + (d - d / 2); // the upper middle, ceil(d / 2), without overflow at hi = i128::MAX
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

/// Bits of a non-negative amount (0 for 0).
fn bits(x: i128) -> u32 {
    128 - (x.max(0) as u128).leading_zeros()
}

/// V scaled by 1e9, times the canary's share of `R`. Zero when no LP share exists: the canary is part of the
/// supply, so an empty pool means the canary was taken.
fn value_of(env: &Env) -> i128 {
    let s = env.storage().instance();
    let pool: Address = s.get(&Key::Pool).unwrap();
    let tokens: Vec<Address> = s.get(&Key::Tokens).unwrap();
    let weights: Vec<u32> = s.get(&Key::Weights).unwrap();
    let comet = CometClient::new(env, &pool);
    let len = tokens.len() as usize; // 2..=MAX_TOKENS, checked at construction
    let mut held = [0i128; MAX_TOKENS as usize];
    let mut ws = [0u32; MAX_TOKENS as usize];
    let mut n = 0u32;
    for i in 0..len {
        // Count each token as the smaller of what the pool holds and what it has on record. A donation (tokens
        // sent without `gulp`) raises the holdings but not the records, so it counts for nothing: nobody can lift
        // the value, ratchet the floor at the lifted value, and then have normal swaps read as a loss (or a
        // healthy pool read as broken). An attack that drains holdings below the records still reads as a loss.
        let t = tokens.get_unchecked(i as u32);
        held[i] = token::TokenClient::new(env, &t).balance(&pool).min(comet.get_balance(&t)).max(0);
        ws[i] = weights.get_unchecked(i as u32);
        n += ws[i];
    }
    let supply = comet.get_total_supply();
    let r: i128 = s.get(&Key::Canary).unwrap();
    let canary = token::TokenClient::new(env, &pool).balance(&env.current_contract_address()).clamp(0, r);
    if supply <= 0 || canary == 0 {
        return 0;
    }
    // Total at any balance. Shift each balance right by k_i, a multiple of n, so it keeps at most T = 255 / n bits:
    // then the product is below 2^(n*T) <= 2^255, and so is mid^n in the bisection (mid <= the largest shifted
    // balance). Because every k_i is a multiple of n, the shifts come out of the root exactly:
    // V = (prod (y_i * 2^k_i)^w_i)^(1/n) = (prod y_i^w_i)^(1/n) * 2^(sum w_i k_i / n). Balances under 2^T are not
    // shifted (for 80/20 weights T = 51: such a pool reads exactly as before); a larger one keeps at least T - n + 1
    // top bits, and every step rounds down.
    let t = 255 / n;
    let mut prod = I256::from_i32(env, 1);
    let (mut e, mut hi) = (0u32, 0i128);
    for i in 0..len {
        let k = bits(held[i]).saturating_sub(t).div_ceil(n) * n;
        let y = held[i] >> k;
        prod = prod.mul(&pow(env, y, ws[i]));
        e += ws[i] * k;
        hi = hi.max(y);
    }
    // root * 2^(e / n) is at most the true V, which is at most the largest balance: no overflow.
    let v = nth_root(env, &prod, n, hi) << (e / n);
    // v * 1e9 / supply in I256, so a huge pool with a huge supply still reads exactly; a result above i128 (a pool
    // worth more than 2^127 / 1e9 per share) reads as i128::MAX.
    let scaled = I256::from_i128(env, v).mul(&I256::from_i128(env, SCALE)).div(&I256::from_i128(env, supply));
    let scaled = scaled.to_i128().unwrap_or(i128::MAX);
    // The capped value times the canary is below 2^254; with the canary whole it is the value exactly.
    let i = |x: i128| I256::from_i128(env, x);
    i(scaled).mul(&i(canary)).div(&i(r)).to_i128().unwrap_or(i128::MAX)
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
        // Only Stellar Asset Contracts: their `balance` is what the pool can really move and they take no fee on
        // transfer. A Wasm token can lie about balances or skim transfers, which would make normal use read as a
        // loss (paid) or a healthy pool read broken (a free freeze). A pool of Wasm tokens needs its own verifier.
        if tokens.iter().any(|t| t.executable() != Some(Executable::StellarAsset)) {
            panic_with_error!(&env, CometVerifierError::NotSac);
        }
        // The canary: LP shares sent to this contract's address before it was deployed.
        let canary = token::TokenClient::new(&env, &pool).balance(&env.current_contract_address());
        if canary <= 0 {
            panic_with_error!(&env, CometVerifierError::NoCanary);
        }
        let s = env.storage().instance();
        s.set(&Key::Pool, &pool);
        s.set(&Key::Tokens, &tokens);
        s.set(&Key::Weights, &weights);
        s.set(&Key::Canary, &canary);
        let v = value_of(&env);
        env.storage().instance().set(&Key::Floor, &v);
        env.storage().instance().extend_ttl(120_960, 518_400);
    }

    /// `value` (V times the canary's share of `R`) and `ok` (value at least the floor less 1 bp). Every other LP
    /// may exit: the canary keeps a share in the pool, so the value per share stays defined and an emptied pool is
    /// not broken (finding F9).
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

    /// Book every token the pool holds above its own record with Comet's open `gulp` (only those, so a healthy
    /// pool with nothing donated sees no write). Open to anyone, like `gulp` itself. The Sandbox calls it inside
    /// its frame just before the first reading, so a donation counts in `v0` and an exploit cannot book it later to
    /// cover a loss. Booking only raises V: records rise to what the pool really holds.
    pub fn prepare(env: Env, pool: Address) {
        let s = env.storage().instance();
        let mine: Address = s.get(&Key::Pool).unwrap();
        if pool != mine {
            panic_with_error!(&env, CometVerifierError::WrongPool);
        }
        let tokens: Vec<Address> = s.get(&Key::Tokens).unwrap();
        let comet = CometClient::new(&env, &pool);
        for t in tokens.iter() {
            if token::TokenClient::new(&env, &t).balance(&pool) > comet.get_balance(&t) {
                comet.gulp(&t);
            }
        }
    }

    /// Raise the floor to the current value. Open to anyone: the value never falls in normal use.
    pub fn ratchet(env: Env) -> i128 {
        let floor: i128 = env.storage().instance().get(&Key::Floor).unwrap();
        let f = floor.max(value_of(&env));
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

    /// `R`: the canary, the LP shares this contract held at construction. Its shares now are `pool.balance(this)`.
    pub fn canary(env: Env) -> i128 {
        env.storage().instance().get(&Key::Canary).unwrap()
    }
}
