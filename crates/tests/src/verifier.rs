//! The verifier template's conformance test, and the ratchet property.
//!
//! A verifier conforms when, on its pool:
//! 1. it reads `ok` with a positive value on a fresh pool;
//! 2. it is total: normal use (swaps both ways, joins, exits) never makes it fail, and never makes it read broken;
//! 3. it is monotone: normal use never lowers `value` more than 1 bp below the highest earlier reading. The
//!    Sandbox pays any fall of `value` within one frame, so this is what stops normal use from being paid;
//! 4. it is bounded: one reading costs under 5M instructions;
//! 5. it is read-only: a reading writes no ledger entry;
//! 6. it catches the canonical attack: after the 25 Aug 2026 attack runs for real, it reads broken and its value
//!    has fallen;
//! 7. it refuses a pool token that is not a Stellar Asset Contract.
//!
//! `bg-verifier-comet` (value per share) passes all six of `conformance`. `bg-verifier-weak-records` (records
//! equal holdings, value = holdings of the first token) fails 3 (a swap into A then back lowers its value) and 6
//! (after the attack's `gulp` the records match the holdings again, so it reads `ok` on a drained pool).
use bg_testkit::*;
use proptest::prelude::*;
use soroban_sdk::{testutils::Address as _, vec, Address};
use std::println;

struct Trader {
    who: Address,
}

fn live_until(w: &W) -> u32 {
    (w.env.ledger().sequence() / 100_000 + 1) * 100_000
}

fn approve(w: &W, tok: &Address, who: &Address, pool: &Address, amt: i128) -> Inv {
    inv(tok, "approve", w.v((who.clone(), pool.clone(), amt, live_until(w))))
}

impl Trader {
    fn new(w: &W) -> Trader {
        let who = Address::generate(&w.env);
        w.mint(&w.a, &who, 1_000_000 * U);
        w.mint(&w.b, &who, 100_000_000 * U);
        Trader { who }
    }

    /// Swap `amt` of `t_in` for `t_out` (Comet pulls with approve + transfer_from).
    fn swap(&self, w: &W, pool: &Address, t_in: &Address, amt: i128, t_out: &Address) -> bool {
        let args = w.v((t_in.clone(), amt, t_out.clone(), 0i128, i128::MAX, self.who.clone()));
        w.sign(&self.who, inv(pool, "swap_exact_amount_in", args).child(approve(w, t_in, &self.who, pool, amt)));
        w.comet(pool).try_swap_exact_amount_in(t_in, &amt, t_out, &0, &i128::MAX, &self.who).is_ok()
    }

    fn join(&self, w: &W, pool: &Address, shares: i128) -> bool {
        let max = vec![&w.env, i128::MAX / 4, i128::MAX / 4];
        let args = w.v((shares, max.clone(), self.who.clone()));
        w.sign(
            &self.who,
            inv(pool, "join_pool", args).child(approve(w, &w.a, &self.who, pool, i128::MAX / 4)).child(approve(
                w,
                &w.b,
                &self.who,
                pool,
                i128::MAX / 4,
            )),
        );
        w.comet(pool).try_join_pool(&shares, &max, &self.who).is_ok()
    }

    fn exit(&self, w: &W, pool: &Address, shares: i128) -> bool {
        let min = vec![&w.env, 0i128, 0i128];
        w.sign(&self.who, inv(pool, "exit_pool", w.v((shares, min.clone(), self.who.clone()))));
        w.comet(pool).try_exit_pool(&shares, &min, &self.who).is_ok()
    }
}

fn reading(w: &W, v: &Address, pool: &Address) -> (bool, i128) {
    let r = verifier::Client::new(&w.env, v).reading(pool);
    (r.ok, r.value)
}

/// Checks 1 to 6 against a verifier deployed by `make` on a fresh protected pool. Returns which checks passed.
fn conformance(make: impl Fn(&W, &Address) -> Address) -> [bool; 6] {
    let mut w = W::new();
    let pool = w.twin();
    let v = make(&w, &pool);
    let (ok0, v0) = reading(&w, &v, &pool);
    let fresh = ok0 && v0 > 0;
    let t = Trader::new(&w);
    let (mut total, mut peak, mut monotone) = (true, v0, true);
    let mut step = |w: &W, done: bool| {
        let r = verifier::Client::new(&w.env, &v).try_reading(&pool);
        let (ok, value) = match r {
            Ok(Ok(r)) => (r.ok, r.value),
            _ => (false, 0),
        };
        total &= done && ok;
        monotone &= bg_iface::loss_bps(peak, value) <= bg_iface::code::TOLERANCE_BPS;
        peak = peak.max(value);
    };
    for i in 0..6 {
        let (a, b) = (w.a.clone(), w.b.clone());
        let done = if i % 2 == 0 { t.swap(&w, &pool, &a, 20 * U, &b) } else { t.swap(&w, &pool, &b, 2_000 * U, &a) };
        step(&w, done);
    }
    let done = t.join(&w, &pool, 10 * U);
    step(&w, done);
    let done = t.exit(&w, &pool, 5 * U);
    step(&w, done);
    let (total, monotone) = (total, monotone);
    w.env.cost_estimate().budget().reset_unlimited();
    let _ = reading(&w, &v, &pool);
    let res = w.env.cost_estimate().resources();
    let bounded = res.instructions < 5_000_000;
    let read_only = res.write_entries == 0;
    println!("[conformance] reading: {} instructions, {} write entries", res.instructions, res.write_entries);
    let (_, before) = reading(&w, &v, &pool);
    assert!(w.run_for_real(EXPLOIT_COMET, &pool, 77).is_some(), "the attack runs on the unprotected pool");
    let (ok1, after) = reading(&w, &v, &pool);
    let catches = !ok1 && after < before;
    [fresh, total, monotone, bounded, read_only, catches]
}

fn comet_verifier(w: &W, pool: &Address) -> Address {
    w.comet_verifier(pool)
}

#[test]
fn verifier_template_conforms() {
    assert_eq!(conformance(comet_verifier), [true; 6]);
}

#[test]
fn weak_records_verifier_fails_conformance_on_the_real_attack() {
    let got = conformance(|w, _| w.env.register(weak::WASM, ()));
    assert_eq!(
        got,
        [true, true, false, true, true, false],
        "normal use lowers its value; it reads ok on a drained pool"
    );
}

#[derive(Debug, Clone)]
enum Op {
    SwapAB(u8),
    SwapBA(u8),
    Join(u8),
    Exit(u8),
    Donate(u8),
    Gulp(bool),
    Prepare,
    Ratchet,
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (1u8..=100).prop_map(Op::SwapAB),
        (1u8..=100).prop_map(Op::SwapBA),
        (1u8..=100).prop_map(Op::Join),
        (1u8..=100).prop_map(Op::Exit),
        (1u8..=100).prop_map(Op::Donate),
        any::<bool>().prop_map(Op::Gulp),
        Just(Op::Prepare),
        Just(Op::Ratchet),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 48, ..ProptestConfig::default() })]

    /// Anyone may `ratchet` the floor up to the current value. Rounding in Comet (swaps, joins, exits of any size,
    /// down to tiny pools), donations with or without `gulp`, `prepare`, and rounding in the verifier itself must
    /// never take the value below the ratcheted floor by more than the 1 bp tolerance; otherwise a ratchet at a
    /// lucky peak would turn into "already broken", a free freeze. The same bound against the highest value seen
    /// so far is what the Sandbox needs: inside one claim's frame, normal use never reads as a loss from `v0`.
    #[test]
    fn ratchet_never_turns_normal_use_into_found_broken(ops in prop::collection::vec(op(), 1..14)) {
        let mut w = W::new();
        let sp = w.spawn(w.terms(0));
        let t = Trader::new(&w);
        // The owner's LP shares go to the trader, so exits can take the pool down to a sliver.
        let lp = soroban_sdk::token::TokenClient::new(&w.env, &sp.pool);
        let shares = lp.balance(&w.owner);
        w.sign(&w.owner, inv(&sp.pool, "transfer", w.v((w.owner.clone(), t.who.clone(), shares))));
        lp.transfer(&w.owner, &t.who, &shares);
        let vc = verifier::Client::new(&w.env, &sp.verifier);
        let mut done = 0;
        let mut peak = vc.reading(&sp.pool).value;
        for o in ops {
            let (a, b) = (w.a.clone(), w.b.clone());
            let c = w.comet(&sp.pool);
            match o {
                Op::SwapAB(p) => done += t.swap(&w, &sp.pool, &a, (c.get_balance(&a) / 3 * p as i128 / 100).max(1), &b) as u32,
                Op::SwapBA(p) => done += t.swap(&w, &sp.pool, &b, (c.get_balance(&b) / 3 * p as i128 / 100).max(1), &a) as u32,
                Op::Join(p) => done += t.join(&w, &sp.pool, (c.get_total_supply() * p as i128 / 200).max(1)) as u32,
                Op::Exit(p) => {
                    let mine = lp.balance(&t.who);
                    done += t.exit(&w, &sp.pool, (mine * p as i128 / 101).max(1)) as u32;
                }
                Op::Donate(p) => {
                    // Tokens sent to the pool without gulp: they must not lift the value (F2).
                    let tok = if p % 2 == 0 { a.clone() } else { b.clone() };
                    let amt = (c.get_balance(&tok) * p as i128 / 100).max(1);
                    w.sign(&t.who, w.transfer_inv(&tok, &t.who, &sp.pool, amt));
                    soroban_sdk::token::TokenClient::new(&w.env, &tok).transfer(&t.who, &sp.pool, &amt);
                    done += 1;
                }
                Op::Gulp(first) => {
                    w.gulp(&sp.pool, if first { &a } else { &b });
                    done += 1;
                }
                Op::Prepare => {
                    vc.prepare(&sp.pool);
                    done += 1;
                }
                Op::Ratchet => {
                    vc.ratchet();
                    done += 1;
                }
            }
            let r = vc.reading(&sp.pool);
            prop_assert!(r.ok, "after {:?}: value {} floor {}", o, r.value, vc.floor());
            let fall = bg_iface::loss_bps(peak, r.value);
            prop_assert!(fall <= bg_iface::code::TOLERANCE_BPS, "after {:?}: value {} is {} bps under the peak {}", o, r.value, fall, peak);
            peak = peak.max(r.value);
        }
        prop_assert!(done > 0, "at least one operation ran");
    }
}

#[test]
fn verifier_refuses_a_pool_token_that_is_not_a_sac() {
    // Check 6: a Wasm "token" (here any contract) in the token list fails construction with NotSac (3).
    let mut w = W::new();
    let pool = w.twin();
    let not_sac = w.env.register(VERIFIER_OK, ());
    let e = w.env.clone();
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        e.register(
            verifier::WASM,
            (pool.clone(), soroban_sdk::vec![&e, w.a.clone(), not_sac.clone()], soroban_sdk::vec![&e, 1u32, 4u32]),
        )
    }));
    assert!(r.is_err(), "construction refused");
    // The same pool with its two SACs is accepted.
    let _ = w.comet_verifier(&pool);
}

/// A pool that reports whatever records the test sets: enough of Comet's interface for the verifier
/// (`get_balance`, `get_total_supply`), at balances no real Comet pool could reach.
mod records_pool {
    use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};

    #[contract]
    pub struct RecordsPool;

    #[contractimpl]
    impl RecordsPool {
        pub fn set(env: Env, token: Address, record: i128) {
            env.storage().instance().set(&token, &record);
        }
        pub fn set_supply(env: Env, supply: i128) {
            env.storage().instance().set(&symbol_short!("supply"), &supply);
        }
        pub fn get_balance(env: Env, token: Address) -> i128 {
            env.storage().instance().get(&token).unwrap_or(0)
        }
        pub fn get_total_supply(env: Env) -> i128 {
            env.storage().instance().get(&symbol_short!("supply")).unwrap_or(0)
        }
    }
}

/// V * 1e9 / supply from logarithms (f64): the reference the verifier's integer reading is checked against.
fn reference(held: &[i128], weights: &[u32], supply: i128) -> f64 {
    let n: u32 = weights.iter().sum();
    let ln: f64 = held.iter().zip(weights).map(|(h, w)| *w as f64 * (*h as f64).ln()).sum::<f64>() / n as f64;
    (ln + 1e9f64.ln() - (supply as f64).ln()).exp()
}

#[test]
fn verifier_reading_is_total_at_extreme_balances() {
    // Check 2 at the edge: `reading` must never fail for its pool, at any balance up to i128::MAX. Before the
    // per-token shift an 80/20 pool holding more than about 2^51 of a token overflowed I256 and the reading failed.
    let w = W::new();
    let toks: std::vec::Vec<Address> =
        (0..5).map(|_| w.env.register_stellar_asset_contract_v2(w.issuer.clone()).address()).collect();
    let big = i128::MAX;
    let cases: &[(&[i128], &[u32], i128)] = &[
        (&[1 << 50, 1 << 50], &[4, 1], 1_000_000_000),
        ((&[(1 << 51) - 1, (1 << 51) - 1]), &[4, 1], 1_000_000_000),
        (&[1 << 51, 1 << 51], &[4, 1], 1_000_000_000),
        (&[1 << 60, 1 << 20], &[4, 1], 1_000_000_000),
        (&[1 << 20, 1 << 60], &[4, 1], 1_000_000_000),
        (&[1 << 100, 1 << 100], &[1, 4], 1 << 90),
        (&[big, big], &[4, 1], 1_000_000_000),
        (&[big, big], &[4, 1], big),
        (&[big, big], &[1, 1], 1 << 100),
        (&[big, big], &[2, 3], 1 << 100),
        (&[big, 1 << 80], &[4, 1], 1 << 100),
        (&[big, 1], &[4, 1], 1),
        (&[big, 0], &[4, 1], 1),
        (&[big, big, big, big, big], &[1, 1, 1, 1, 1], big),
        (&[1 << 52, 1 << 70, 1 << 90, 1 << 110, big], &[1, 1, 1, 1, 1], 1 << 60),
    ];
    for (i, (held, weights, supply)) in cases.iter().enumerate() {
        let e = w.env.clone();
        let pool = e.register(records_pool::RecordsPool, ());
        let pc = records_pool::RecordsPoolClient::new(&e, &pool);
        let tokens = &toks[..held.len()];
        for (t, h) in tokens.iter().zip(held.iter()) {
            if *h > 0 {
                w.mint(t, &pool, *h);
            }
            pc.set(t, h);
        }
        pc.set_supply(supply);
        let mut tv = soroban_sdk::Vec::new(&e);
        let mut wv = soroban_sdk::Vec::new(&e);
        for (t, x) in tokens.iter().zip(weights.iter()) {
            tv.push_back(t.clone());
            wv.push_back(*x);
        }
        let v = e.register(verifier::WASM, (pool.clone(), tv, wv));
        let vc = verifier::Client::new(&e, &v);
        let r = vc.try_reading(&pool);
        assert!(matches!(r, Ok(Ok(_))), "case {i}: reading failed: {r:?}");
        let r = vc.reading(&pool);
        assert!(r.ok, "case {i}: a fresh pool reads ok");
        assert!(vc.try_ratchet().is_ok(), "case {i}: ratchet failed");
        let want = reference(held, weights, *supply);
        let got = r.value as f64;
        println!("[extreme] case {i}: value {} reference {:.6e}", r.value, want);
        if r.value < i128::MAX {
            assert!(got <= want * (1.0 + 1e-9) + 1.0, "case {i}: reads above the true value ({got} > {want})");
        }
        // Accurate too, for these cases: within 1e-9 of the reference (each large balance keeps at least 47 top
        // bits, small ones are not shifted at all). The root is floored after the shift, so a pool whose heavy
        // token is tiny next to a shifted one reads lower: e.g. [i128::MAX, 1] at weights [1, 4] reads about
        // 0.09% low (at most 1/675, about 0.15%, since a shifted balance keeps 47 bits). A value above i128 reads as i128::MAX.
        if want >= i128::MAX as f64 {
            assert_eq!(r.value, i128::MAX, "case {i}: saturates");
        } else {
            assert!(got >= want * (1.0 - 1e-9) - 1.0, "case {i}: {got} too far under {want}");
        }
    }
}
