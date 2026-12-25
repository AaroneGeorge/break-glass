//! The verifier template's conformance test, and the ratchet property.
//!
//! A verifier conforms when, on its pool:
//! 1. it reads `ok` with a positive value on a fresh pool;
//! 2. it is total: normal use (swaps both ways, joins, exits) never makes it fail, and never makes it read broken;
//! 3. it is bounded: one reading costs under 5M instructions;
//! 4. it is read-only: a reading writes no ledger entry;
//! 5. it catches the canonical attack: after the 25 Aug 2026 attack runs for real, it reads broken and its value
//!    has fallen;
//! 6. it refuses a pool token that is not a Stellar Asset Contract.
//!
//! `bg-verifier-comet` (value per share) passes all five. `bg-verifier-weak-records` (records equal holdings)
//! fails 5: after the attack's `gulp` the records match the holdings again, so it reads `ok` on a drained pool.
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

/// Checks 1 to 5 against a verifier deployed by `make` on a fresh protected pool. Returns which checks passed.
fn conformance(make: impl Fn(&W, &Address) -> Address) -> [bool; 5] {
    let mut w = W::new();
    let pool = w.twin();
    let v = make(&w, &pool);
    let (ok0, v0) = reading(&w, &v, &pool);
    let fresh = ok0 && v0 > 0;
    let t = Trader::new(&w);
    let mut total = true;
    for i in 0..6 {
        let (a, b) = (w.a.clone(), w.b.clone());
        total &= if i % 2 == 0 { t.swap(&w, &pool, &a, 20 * U, &b) } else { t.swap(&w, &pool, &b, 2_000 * U, &a) };
        total &= verifier::Client::new(&w.env, &v)
            .try_reading(&pool)
            .map(|r| r.map(|r| r.ok).unwrap_or(false))
            .unwrap_or(false);
    }
    total &= t.join(&w, &pool, 10 * U);
    total &= reading(&w, &v, &pool).0;
    total &= t.exit(&w, &pool, 5 * U);
    total &= reading(&w, &v, &pool).0;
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
    [fresh, total, bounded, read_only, catches]
}

fn comet_verifier(w: &W, pool: &Address) -> Address {
    w.comet_verifier(pool)
}

#[test]
fn verifier_template_conforms() {
    assert_eq!(conformance(comet_verifier), [true; 5]);
}

#[test]
fn weak_records_verifier_fails_conformance_on_the_real_attack() {
    let got = conformance(|w, _| w.env.register(weak::WASM, ()));
    assert_eq!(got, [true, true, true, true, false], "it reads ok on a drained pool");
}

#[derive(Debug, Clone)]
enum Op {
    SwapAB(u8),
    SwapBA(u8),
    Join(u8),
    Exit(u8),
    Donate(u8),
    Ratchet,
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (1u8..=100).prop_map(Op::SwapAB),
        (1u8..=100).prop_map(Op::SwapBA),
        (1u8..=100).prop_map(Op::Join),
        (1u8..=100).prop_map(Op::Exit),
        (1u8..=100).prop_map(Op::Donate),
        Just(Op::Ratchet),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 48, ..ProptestConfig::default() })]

    /// Anyone may `ratchet` the floor up to the current value. Rounding in Comet (swaps, joins, exits of any size,
    /// down to tiny pools), donations without `gulp`, and rounding in the verifier itself must never take the value below the ratcheted floor by more
    /// than the 1 bp tolerance; otherwise a ratchet at a lucky peak would turn into "already broken", a free freeze.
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
                Op::Ratchet => {
                    vc.ratchet();
                    done += 1;
                }
            }
            let r = vc.reading(&sp.pool);
            prop_assert!(r.ok, "after {:?}: value {} floor {}", o, r.value, vc.floor());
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
