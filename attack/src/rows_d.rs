//! Row 21: the loss is measured inside the claim's frame (finding F7, round-4 code-quality review).
//!
//! Before the fix the Sandbox paid only if the verifier's `ok` turned false, and `ok` compares with the floor set
//! when the verifier was deployed. Value that accrued since (swap fees, or anyone's donation booked with the open
//! `gulp`, which works while frozen) put the pool far enough above the floor that a real exploit still read `ok`:
//! `NotPaid(1002)`, an armed finder slashed, the pool unfrozen with the exploit now public. Now proven means a fall
//! of more than 1 bp from `v0`, the reading taken in the frame just before the exploit, and the verifier's
//! `prepare` books any donation before `v0`, so an exploit that calls `gulp` cannot book it to cover its loss.
use crate::common::*;
use bg_iface::loss_bps;
use bg_testkit::*;
use soroban_sdk::Bytes;

/// Normal round trips by a trader (A in at a quarter of the reserve, then every B received back) until the pool's
/// value is `bps` above its floor: fees only, reserves near where they started. Returns the number of swaps.
fn accrue_fees(w: &W, t: &Trader, pools: &[&Spawned], bps: u32) -> u32 {
    let (a, b) = (w.a.clone(), w.b.clone());
    let tb = soroban_sdk::token::TokenClient::new(&w.env, &b);
    let floor = floor(w, &pools[0].verifier);
    let mut n = 0;
    while loss_bps(w.value(pools[0]), floor) < bps {
        for sp in pools {
            let b0 = tb.balance(&t.who);
            assert!(t.swap(w, &sp.pool, &a, w.comet(&sp.pool).get_balance(&a) / 4, &b));
            assert!(t.swap(w, &sp.pool, &b, tb.balance(&t.who) - b0, &a));
        }
        n += 2;
        assert!(n < 2_000, "fees never lifted the value {bps} bps");
    }
    n
}

fn probe(w: &W, sp: &Spawned, wasm: &[u8]) -> u32 {
    err(sandbox::Client::new(&w.env, &w.sandbox).try_run_inline(
        &sp.pool,
        &sp.verifier,
        &sp.guard,
        &Bytes::from_slice(&w.env, wasm),
    ))
}

#[test]
fn row21_donate_and_gulp_after_arm_then_a_real_exploit_is_paid_and_frozen() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let (f0, o0) = (w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner));
    ratchet(&w, &sp.verifier); // the open ratchet, used once: the floor still lags what comes after it
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 1);
    w.advance(1);
    // Anyone, while frozen: 5% of each token donated and booked with gulp.
    for t in [w.a.clone(), w.b.clone()] {
        let d = w.comet(&sp.pool).get_balance(&t) / 20;
        w.donate(&t, &sp.pool, d);
        w.gulp(&sp.pool, &t);
    }
    let lift = loss_bps(w.value(&sp), floor(&w, &sp.verifier));
    assert!(w.frozen(&sp.pool));
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    std::println!("[row21] ratchet, then 5% of both tokens donated + gulp under an arm (value {lift} bps over the old floor): {out:?}");
    assert!(matches!(out, Outcome::Paid(_, bps, true, _) if bps >= 10), "{out:?}");
    assert_eq!((w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner)), (f0, o0), "bond back, nothing to the protocol");
    assert!(w.frozen(&sp.pool) && w.run_for_real(EXPLOIT_COMET, &sp.pool, 2).is_none());
}

#[test]
fn row21_a_donation_left_unbooked_cannot_be_booked_inside_the_frame() {
    // A donation left without gulp does not count in a reading (held = min(balance, record)). An exploit that calls
    // gulp inside the frame books it: here the attack ends with gulp of both tokens, after anyone sent 5% of B.
    // Without `prepare` the lift (about 4%) would cover the 2.41% loss. With it, the donation is in `v0` already.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET_GULP);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET_GULP, 3);
    w.advance(1);
    let d = w.comet(&sp.pool).get_balance(&w.b) / 20;
    w.donate(&w.b, &sp.pool, d);
    let v = w.value(&sp);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET_GULP, &s);
    std::println!("[row21] 5% of B donated without gulp under an arm (outside reading unchanged: {v}); attack ending in gulp: {out:?}");
    assert!(matches!(out, Outcome::Paid(_, bps, true, _) if bps >= 10), "{out:?}");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
    assert!(w.frozen(&sp.pool));
}

#[test]
fn row21_fees_from_many_normal_swaps_then_a_real_exploit_pays_the_measured_bps() {
    // Two identical pools get the same normal swaps until fees lift the value 300 bps above the floor (more than
    // the 241 bps the attack takes). The twin is drained for real; the claim on the other pays exactly that loss.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let twin = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let t = Trader::new(&w);
    let swaps = accrue_fees(&w, &t, &[&sp, &twin], 300);
    let units = |x: i128| x as f64 / U as f64;
    let c = w.comet(&twin.pool);
    std::println!(
        "[row21] after {swaps} swaps: reserves A {:.2}, B {:.2}",
        units(c.get_balance(&w.a)),
        units(c.get_balance(&w.b))
    );
    let v = w.value(&twin);
    assert_eq!(w.value(&sp), v, "identical pools");
    assert!(w.run_for_real(EXPLOIT_COMET, &twin.pool, 4).is_some());
    let lost = loss_bps(v, w.value(&twin));
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 5);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    std::println!(
        "[row21] {swaps} normal swaps lift the value 300+ bps over the floor; real loss {lost} bps; claim {out:?}"
    );
    assert_eq!(out, Outcome::Paid(bg_iface::payout(BOUNTY, lost, FULL_AT), lost, true, true));
}

#[test]
fn row21_normal_swaps_inside_the_frame_are_never_paid() {
    // The Swapper (normal use, no bug) as the "exploit", on a fresh pool, after fees, after a booked donation and
    // with an unbooked one: never a loss. Under an arm the bond is slashed, which is right: nothing was proven.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let at = w.inline_addr(SWAPPER);
    w.mint(&w.a, &at, CAPITAL);
    let t = Trader::new(&w);
    let mut codes = std::vec::Vec::new();
    codes.push(probe(&w, &sp, SWAPPER));
    accrue_fees(&w, &t, &[&sp], 50);
    codes.push(probe(&w, &sp, SWAPPER));
    w.donate(&w.b, &sp.pool, w.comet(&sp.pool).get_balance(&w.b) / 20);
    w.gulp(&sp.pool, &w.b);
    codes.push(probe(&w, &sp, SWAPPER));
    w.donate(&w.a, &sp.pool, w.comet(&sp.pool).get_balance(&w.a) / 10);
    codes.push(probe(&w, &sp, SWAPPER));
    std::println!("[row21] normal swaps in the frame: fresh, after fees, after donate + gulp, with an unbooked donation: {codes:?}");
    assert!(codes.iter().all(|c| *c == 1002), "{codes:?}");
    assert_eq!(w.sealed(&w.whitehat, &sp.pool, SWAPPER, 6), Outcome::NotPaid(1002));
    let o0 = w.bal(&w.xlm, &w.owner);
    let s = w.armed(&sp.pool, SWAPPER, 7);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, SWAPPER, &s), Outcome::NotPaid(1002));
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOND, "not proven under an arm: the bond pays for the freeze");
    assert!(!w.frozen(&sp.pool));
    assert!(!w.registration(&sp.pool).paid);
}

#[test]
fn row21_the_floor_still_marks_an_already_broken_pool() {
    // The floor's only remaining job: a pool drained for real reads broken before any exploit runs (1003, frozen,
    // nothing paid), even after a donation booked by `prepare` inside the frame (it is too small to cover the loss).
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 8).is_some());
    w.donate(&w.b, &sp.pool, w.comet(&sp.pool).get_balance(&w.b) / 200);
    assert_eq!(w.sealed(&w.finder, &sp.pool, HARMLESS, 9), Outcome::NotPaid(1003));
    assert!(w.frozen(&sp.pool));
}
