//! Rows 1 to 7: spoofed verdict, re-entry, budget burn, copiers, squatting, verifier swap, notice abuse.
use crate::common::*;
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, vec, Address, Bytes, BytesN, IntoVal, String, Val, Vec};
use std::panic::{catch_unwind, AssertUnwindSafe};

// ------------------------------------------------------------------------------------------------ row 1: spoofs

const CODES: &[(u32, bool)] = &[
    (0, false),
    (1, false),
    (1001, false),
    (1002, false),
    (1003, false),
    (1004, false),
    (1005, false),
    (1006, false),
    (1007, false), // a Registry code; from a Sandbox it is unknown
    (1008, false),
    (1009, false),
    (100_000, false),
    (100_001, false), // 1 bp: under the 10 bp floor
    (100_009, false),
    (100_010, true),
    (105_000, true),
    (110_000, true),
    (110_001, false),
    (u32::MAX, false),
];

#[test]
fn row01_registry_pays_only_the_proven_range_above_the_floor_sealed() {
    let mut w = W::new();
    for &(c, pays) in CODES {
        let (reg, _f, pool, _g) = fake_kit(&mut w, c, 0);
        let out = w.sealed_in(&reg, &w.whitehat.clone(), &pool, HARMLESS, 1);
        let r = w.reg_at(&reg).registration(&pool).unwrap();
        assert_eq!(matches!(out, Outcome::Paid(..)), pays, "code {c}: {out:?}");
        assert_eq!(r.paid, pays, "code {c}: only a payout uses the registration up");
        if let Outcome::Paid(amount, bps, frozen, _) = out {
            assert_eq!(amount, bg_iface::payout(BOUNTY, c - 100_000, FULL_AT), "code {c}: exactly the formula");
            assert_eq!(bps, c - 100_000);
            assert!(frozen);
        }
        assert_eq!(w.frozen(&pool), pays || c == 1003, "code {c}: only proven and found-broken freeze");
    }
}

#[test]
fn row01_registry_pays_only_the_proven_range_above_the_floor_armed() {
    let mut w = W::new();
    for &(c, pays) in CODES {
        let (reg, _f, pool, _g) = fake_kit(&mut w, c, BOND);
        let s = salt(&w.env, 2);
        let h = w.reg_at(&reg).commitment(&w.whitehat, &pool, &bytes(&w.env, HARMLESS), &s);
        let f0 = w.bal(&w.xlm, &w.finder);
        arm_in(&w, &reg, &w.finder.clone(), &pool, &h);
        w.advance(1);
        w.unsigned();
        let out = w.reg_at(&reg).claim_armed(&w.whitehat, &pool, &bytes(&w.env, HARMLESS), &s);
        assert_eq!(matches!(out, Outcome::Paid(..)), pays, "code {c}: {out:?}");
        if c == 1008 {
            continue; // thaw failed: where the bond goes is row 20 (finding F1)
        }
        // Bond back and frozen under a hold: paid, found broken (1003), or a loss shown but not paid (1006, or a
        // proven loss under the floor: F11, the exploit is public now). Anything else is slashed and unfrozen.
        let back = pays || c == 1003 || c == 1006 || (100_001..=100_009).contains(&c);
        assert_eq!(w.bal(&w.xlm, &w.finder) == f0, back, "code {c}: bond back only if a loss or a break was shown");
        assert_eq!(w.frozen(&pool), back, "code {c}: frozen only if a loss or a break was shown");
    }
}

#[test]
fn row01_exploit_or_verifier_failing_with_a_paying_code_is_not_paid() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    for (i, c) in [100_500u32, 110_000, 1003, 1007].into_iter().enumerate() {
        let ex = w.env.register(fake::WASM, (c,));
        assert_eq!(
            sealed_at(&w, &w.whitehat, &sp.pool, &ex, 10 + i as u8),
            Outcome::NotPaid(1002),
            "exploit fails {c}"
        );
    }
    // Burn CPU inside the frame, then fail with a paying code: still the Sandbox's own verdict.
    let ex = w.env.register(burner::WASM, (6u32, 50_000u32));
    assert_eq!(sealed_at(&w, &w.whitehat, &sp.pool, &ex, 20), Outcome::NotPaid(1002));
    // A nested plain call into a contract that fails with a paying code.
    let inner = w.env.register(spoof::WASM, (1u32, None::<Address>, 110_000u32));
    let outer = w.env.register(spoof::WASM, (2u32, Some(inner), 110_000u32));
    assert_eq!(sealed_at(&w, &w.whitehat, &sp.pool, &outer, 21), Outcome::NotPaid(1002));
    assert!(!w.registration(&sp.pool).paid && !w.frozen(&sp.pool));
    // A verifier that fails with a paying code is "verifier failed".
    let sp2 = w.manual(|w, _| w.env.register(fake::WASM, (110_000u32,)), None, w.terms(0));
    let ex = w.env.register(HARMLESS, ());
    assert_eq!(sealed_at(&w, &w.whitehat, &sp2.pool, &ex, 22), Outcome::NotPaid(1004));
}

#[test]
fn row01_constructor_spoof_is_not_paid_inline_or_armed() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    assert_eq!(
        w.sealed(&w.whitehat, &sp.pool, CTOR_SPOOF, 1),
        Outcome::NotPaid(1005),
        "constructor fails: deploy failed"
    );
    let sp2 = w.spawn(w.terms(BOND));
    let s = w.armed(&sp2.pool, CTOR_SPOOF, 2);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp2.pool, CTOR_SPOOF, &s), Outcome::NotPaid(1005));
    assert!(!w.frozen(&sp2.pool), "slashed and unfrozen");
}

// ------------------------------------------------------------------------------------------------ row 2: re-entry

#[test]
fn row02_reentry_from_inside_the_frame_gets_nothing() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let e = w.env.clone();
    let (p, me) = (w.sym("__pool"), w.sym("__self"));
    let b32: Val = BytesN::from_array(&e, &[1; 32]).into_val(&e);
    let wasm: Val = bytes(&e, HARMLESS).into_val(&e);
    let v: Val = sp.verifier.clone().into_val(&e);
    let g: Val = sp.guard.clone().into_val(&e);
    let none: Vec<Val> = vec![&e];
    let fwd_args: Vec<Val> = vec![&e, true.into_val(&e)];
    let cases: std::vec::Vec<(Address, &str, Vec<Val>)> = std::vec![
        (w.registry.clone(), "claim_sealed", vec![&e, me, p, wasm, b32]),
        (w.registry.clone(), "claim_sealed_at", vec![&e, me, p, me, b32]),
        (w.registry.clone(), "claim_armed", vec![&e, me, p, wasm, b32]),
        (w.registry.clone(), "arm", vec![&e, me, p, b32]),
        (w.registry.clone(), "commit", vec![&e, me, p, b32]),
        (w.registry.clone(), "request_withdraw", vec![&e, p]),
        (w.registry.clone(), "withdraw", vec![&e, p]),
        (w.registry.clone(), "expire", vec![&e, p]),
        (w.registry.clone(), "bump", vec![&e, p]),
        (w.sandbox.clone(), "run", vec![&e, p, v, g, me]),
        (w.sandbox.clone(), "run_inline", vec![&e, p, v, g, wasm]),
        (w.sandbox.clone(), "run_armed", vec![&e, p, v, g, wasm]),
        (sp.guard.clone(), "thaw", none.clone()),
        (sp.guard.clone(), "refreeze", none.clone()),
        (sp.guard.clone(), "pause", none.clone()),
        (sp.guard.clone(), "unpause", none.clone()),
        (sp.guard.clone(), "lock", vec![&e, FrozenBy::Proven.into_val(&e)]),
        (sp.guard.clone(), "hold", none.clone()),
        (sp.guard.clone(), "release", none.clone()),
        (sp.guard.clone(), "forward", vec![&e, w.sym("set_freeze_status"), fwd_args.into_val(&e)]),
        (w.factory.clone(), "deploy_kit", vec![&e, me, b32]),
        (w.launcher.clone(), "launch", vec![&e, me, wasm]),
    ];
    let s0 = snap(&w, &sp);
    for (i, (target, func, args)) in cases.into_iter().enumerate() {
        let ex = caller(&w, &target, func, args);
        let out = sealed_at(&w, &w.whitehat, &sp.pool, &ex, 40 + i as u8);
        assert_eq!(out, Outcome::NotPaid(1002), "case {i} {func}: {out:?}");
        assert_eq!(snap(&w, &sp), s0, "case {i} {func}: nothing changed");
    }
}

#[test]
fn row02_hostile_verifier_reentering_gets_nothing() {
    let mut w = W::new();
    let e = w.env.clone();
    let sp = w.manual(
        |w, pool| {
            let inner = w.comet_verifier(pool);
            w.env.register(hverifier::WASM, (inner,))
        },
        None,
        w.terms(0),
    );
    let hv = hverifier::Client::new(&e, &sp.verifier);
    let p = w.sym("__pool");
    let s0 = snap(&w, &sp);
    w.fund_inline(EXPLOIT_COMET);
    for (i, (func, args)) in [
        ("withdraw", vec![&e, p]),
        ("request_withdraw", vec![&e, p]),
        ("expire", vec![&e, p]),
        (
            "claim_sealed",
            vec![&e, w.whitehat.clone().into_val(&e), p, bytes(&e, HARMLESS).into_val(&e), salt(&e, 1).into_val(&e)],
        ),
    ]
    .into_iter()
    .enumerate()
    {
        hv.set_reentry(&w.registry, &sym(&e, func), &args);
        let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 60 + i as u8);
        assert_eq!(out, Outcome::NotPaid(1004), "{func}: the reading itself fails, so the verifier failed");
        assert_eq!(snap(&w, &sp), s0, "{func}");
    }
}

#[test]
fn row02_claim_on_pool_a_cannot_change_pool_b() {
    let mut w = W::new();
    let a = w.spawn(w.terms(0));
    let b = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let e = w.env.clone();
    // A valid, aged commitment for pool B exists.
    let sb = salt(&e, 7);
    w.commit(&w.whitehat, &b.pool, &w.commitment(&w.whitehat, &b.pool, EXPLOIT_COMET, &sb));
    let b0 = snap(&w, &b);
    // (1) Inside A's frame, settle B's claim: the Registry is already on the stack, so the host refuses.
    let args = vec![
        &e,
        w.whitehat.clone().into_val(&e),
        b.pool.clone().into_val(&e),
        bytes(&e, EXPLOIT_COMET).into_val(&e),
        sb.clone().into_val(&e),
    ];
    let ex = caller(&w, &w.registry, "claim_sealed", args);
    assert_eq!(sealed_at(&w, &w.thief, &a.pool, &ex, 8), Outcome::NotPaid(1002));
    // (2) Inside A's frame, drain B for real: it is rolled back with the frame, and A's verifier saw no loss.
    let rs = salt(&e, 9);
    w.mint(&w.a, &w.runner_addr(&rs), CAPITAL);
    let args = vec![&e, bytes(&e, EXPLOIT_COMET).into_val(&e), b.pool.clone().into_val(&e), rs.into_val(&e)];
    let ex = caller(&w, &w.runner, "run", args);
    assert_eq!(sealed_at(&w, &w.thief, &a.pool, &ex, 10), Outcome::NotPaid(1002));
    let mut b1 = snap(&w, &b);
    b1.registry_xlm = b0.registry_xlm;
    assert_eq!(b1, b0, "pool B untouched");
    // B's own claim still pays: its commitment survived both attempts.
    w.unsigned();
    assert!(matches!(w.reg().claim_sealed(&w.whitehat, &b.pool, &bytes(&e, EXPLOIT_COMET), &sb), Outcome::Paid(..)));
}

// ------------------------------------------------------------------------------------------------ row 3: budget

/// Run `f` (a claim) under the given limits; Some(outcome) if it returned, None if the whole call failed.
fn under_limits(w: &W, cpu: u64, mem: u64, f: impl FnOnce() -> Outcome) -> Option<Outcome> {
    w.env.cost_estimate().disable_resource_limits();
    w.env.cost_estimate().budget().reset_limits(cpu, mem);
    let r = catch_unwind(AssertUnwindSafe(f));
    w.env.cost_estimate().budget().reset_unlimited();
    r.ok()
}

// The testnet per-transaction limits (`stellar network settings`, 25 Dec 2026: tx_max_instructions 400,000,000,
// tx_memory_limit 41,943,040). A bomb must fail whole or settle under the limits a real claim gets.
const TX_CPU: u64 = 400_000_000;
const TX_MEM: u64 = 41_943_040;

#[test]
fn row03_resource_bombs_fail_whole_or_change_nothing() {
    for (mode, n, name) in
        [(1u32, 0u32, "memory bomb"), (2, 2_000, "deep call stack"), (3, 300, "write bomb"), (4, 5_000, "event spam")]
    {
        let mut w = W::new();
        let sp = w.spawn(w.terms(0));
        let ex = w.env.register(burner::WASM, (mode, n));
        let s = salt(&w.env, 1);
        w.commit(&w.whitehat, &sp.pool, &w.reg().commitment_at(&w.whitehat, &sp.pool, &ex, &s));
        w.advance(1);
        let s0 = snap(&w, &sp);
        w.unsigned();
        let got = under_limits(&w, TX_CPU, TX_MEM, || w.reg().claim_sealed_at(&w.whitehat, &sp.pool, &ex, &s));
        std::println!("[row03] {name}: {got:?}");
        match got {
            None => assert_eq!(snap(&w, &sp), s0, "{name}: failed whole, nothing changed"),
            Some(o) => {
                assert_eq!(o, Outcome::NotPaid(1002), "{name}");
                let mut s1 = snap(&w, &sp);
                s1.registration = s0.registration.clone();
                assert_eq!(s1, s0, "{name}: settled as not proven, pool and escrow untouched");
            }
        }
    }
}

#[test]
fn row03_settlement_starved_after_the_frame_fails_whole_never_half() {
    // Measure a full proven claim, then replay it under CPU limits from 40% to 105% of that cost. Each run must
    // either settle fully (paid, escrow down, frozen) or fail whole (nothing paid, nothing frozen): never half.
    let cost = {
        let mut w = W::new();
        let sp = w.spawn(w.terms(0));
        w.fund_inline(EXPLOIT_COMET);
        let s = salt(&w.env, 1);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
        w.advance(1);
        w.unsigned();
        w.env.cost_estimate().budget().reset_unlimited();
        assert!(matches!(
            w.reg().claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s),
            Outcome::Paid(..)
        ));
        w.env.cost_estimate().resources().instructions as u64
    };
    std::println!("[row03] a proven inline claim costs {cost} instructions");
    let (mut whole, mut settled) = (0, 0);
    for pct in [40u64, 60, 80, 90, 95, 98, 99, 100, 102, 105] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(0));
        w.fund_inline(EXPLOIT_COMET);
        let s = salt(&w.env, 1);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
        w.advance(1);
        let s0 = snap(&w, &sp);
        w.unsigned();
        let wasm = bytes(&w.env, EXPLOIT_COMET);
        let got =
            under_limits(&w, cost * pct / 100, TX_MEM * 4, || w.reg().claim_sealed(&w.whitehat, &sp.pool, &wasm, &s));
        // Classify by the state left behind, not by whether the closure returned: the test host can panic after
        // a call has already committed (it records the auth tree with the budget spent), which on-chain is one
        // atomic transaction either way.
        let now = snap(&w, &sp);
        let paid = s0.registry_xlm - now.registry_xlm;
        std::println!("[row03] {pct}%: returned {got:?}, escrow moved {paid}, frozen {}", now.frozen);
        if now == s0 {
            whole += 1;
        } else {
            let r = now.registration.clone().unwrap();
            assert!(r.paid && now.frozen && paid > 0, "{pct}%: half-settled claim {now:?}");
            assert_eq!(r.escrow, BOUNTY - paid, "{pct}%");
            assert_eq!((now.pool_a, now.pool_b), (s0.pool_a, s0.pool_b), "{pct}%: the pool keeps every token");
            settled += 1;
        }
    }
    std::println!("[row03] budget sweep: {whole} failed whole, {settled} settled fully, 0 half");
    assert!(whole > 0 && settled > 0, "the sweep crosses the limit");
}

// ------------------------------------------------------------------------------------------------ row 4: copiers

#[test]
fn row04_copier_cannot_redirect_or_block_an_armed_claim() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 2);
    let h = w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s);
    let copier = w.thief.clone();
    let c0 = w.bal(&w.xlm, &copier);
    w.arm(&copier, &sp.pool, &h); // lifted from the finder's pending arm and sent first
    assert_eq!(w.try_arm(&w.finder, &sp.pool, &h), 21, "Armed");
    w.advance(1);
    let wasm = bytes(&w.env, EXPLOIT_COMET);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_armed(&copier, &sp.pool, &wasm, &s)), 12, "his own payee does not match the hash");
    let h0 = w.bal(&w.xlm, &w.whitehat);
    let Outcome::Paid(amount, ..) = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s) else { panic!() };
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount, "the committed payee is paid");
    assert_eq!(w.bal(&w.xlm, &copier), c0, "the copier: bond out, bond back, nothing more");
    // Replaying the reveal gets nothing.
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_armed(&w.whitehat, &sp.pool, &wasm, &s)), 3, "AlreadyPaid");
}

#[test]
fn row04_copier_cannot_redirect_a_sealed_claim_or_replay_it() {
    // With and without a bond (row 32 has every claim path with a bond): on a bonded pool the copier also arms
    // with the Wasm he read in the pending reveal, applied first. The reveal still pays its committed payee.
    for bond in [0, BOND] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(bond));
        w.fund_inline(EXPLOIT_COMET);
        let s = salt(&w.env, 3);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
        // The copier sees the reveal and commits for himself in the same ledger: too young, and it is a new hash.
        w.commit(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, EXPLOIT_COMET, &s));
        w.advance(1);
        let t0 = w.bal(&w.xlm, &w.thief);
        if bond > 0 {
            w.arm(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, EXPLOIT_COMET, &salt(&w.env, 30)));
        }
        let wasm = bytes(&w.env, EXPLOIT_COMET);
        let h0 = w.bal(&w.xlm, &w.whitehat);
        w.unsigned();
        let out = match w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm, &s) {
            Ok(Ok(o)) => o,
            r => panic!("bond {bond}: the whitehat's reveal was refused: {}", err(r)),
        };
        let Outcome::Paid(amount, ..) = out else { panic!() };
        assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount);
        assert_eq!(w.bal(&w.xlm, &w.thief), t0, "bond {bond}: the copier gains nothing");
        w.unsigned();
        assert_eq!(err(w.reg().try_claim_sealed(&w.thief, &sp.pool, &wasm, &s)), 3, "one payout per registration");
        w.unsigned();
        assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm, &s)), 3, "the reveal cannot be replayed");
    }
}

#[test]
fn row04_thief_running_the_wasm_for_real_fails_16_of_16_under_freeze_first() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 9);
    w.advance(1);
    let wins = (0..16u8).filter(|n| w.run_for_real(EXPLOIT_COMET, &sp.pool, 120 + n).is_some()).count();
    assert_eq!(wins, 0, "the pool is frozen before the Wasm is public");
    assert!(matches!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::Paid(_, _, true, _)));
}

#[test]
fn row04_without_freeze_first_a_thief_who_lands_first_wins_and_the_claim_freezes() {
    // The race freeze first removes: on a plain sealed claim, a thief applied before the claim drains the pool;
    // the claim then finds it broken (1003) and freezes what is left.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 4);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 140).is_some());
    w.unsigned();
    assert_eq!(w.reg().claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s), Outcome::NotPaid(1003));
    assert!(w.frozen(&sp.pool));
}

// ------------------------------------------------------------------------------------------------ row 5: squatting

#[test]
fn row05_squatter_cannot_register_a_pool_he_does_not_control() {
    let mut w = W::new();
    let pool = w.twin(); // the owner is the controller
    let e = w.env.clone();
    let squatter = Address::generate(&e);
    w.mint(&w.xlm, &squatter, 10_000 * U);
    let v = w.comet_verifier(&pool);
    let t = w.terms(0);
    let reg_inv = |reg: &Address, guard: &Address| {
        inv(reg, "register", w.v((pool.clone(), guard.clone(), v.clone(), w.xlm.clone(), t.clone())))
            .child(w.transfer_inv(&w.xlm, &squatter, reg, t.bounty))
    };
    // (a) In the protocol's kit: his Guard's owner is not the protocol.
    let g = w.new_guard_in(&w.registry, &squatter, &pool, true, &salt(&e, 61));
    w.sign(&squatter, reg_inv(&w.registry, &g));
    assert_eq!(err(w.reg().try_register(&pool, &g, &v, &w.xlm, &t)), 17, "NotProtocol");
    // (b) In his own kit: his Guard is not the pool's controller.
    let k = w.deploy_kit(&squatter, &salt(&e, 62));
    let g2 = w.new_guard_in(&k.registry, &squatter, &pool, true, &salt(&e, 63));
    w.sign(&squatter, reg_inv(&k.registry, &g2));
    assert_eq!(err(w.reg_at(&k.registry).try_register(&pool, &g2, &v, &w.xlm, &t)), 5, "NotPauser");
    // (c) The protocol's own Guard, holding the role, but register sent without the protocol's signature.
    let g3 = w.new_guard_in(&w.registry, &w.owner, &pool, true, &salt(&e, 64));
    w.set_controller(&pool, &w.owner, &g3);
    w.unsigned();
    assert!(auth_err(w.reg().try_register(&pool, &g3, &v, &w.xlm, &t)), "unsigned register fails");
    w.sign(&squatter, reg_inv(&w.registry, &g3));
    assert!(auth_err(w.reg().try_register(&pool, &g3, &v, &w.xlm, &t)), "signed by the wrong account fails");
    assert!(w.reg().registration(&pool).is_none());
}

#[test]
fn row05_guard_call_lists_are_capped_and_visible() {
    let mut w = W::new();
    let pool = w.twin();
    let e = w.env.clone();
    let one = w.freeze_calls().get_unchecked(0);
    let mut five = w.freeze_calls();
    for _ in 0..4 {
        five.push_back(one.clone());
    }
    let mut many: Vec<Val> = vec![&e];
    for i in 0..5u32 {
        many.push_back(i.into_val(&e));
    }
    let wide = vec![&e, registry::Call { func: sym(&e, "set_freeze_status"), args: many }];
    let empty: Vec<registry::Call> = vec![&e];
    for (i, (freeze, unfreeze)) in [
        (five.clone(), w.unfreeze_calls()),
        (w.freeze_calls(), five),
        (wide, w.unfreeze_calls()),
        (empty, w.unfreeze_calls()),
    ]
    .into_iter()
    .enumerate()
    {
        let s = salt(&e, 70 + i as u8);
        w.sign(
            &w.owner,
            inv(
                &w.registry,
                "new_guard",
                w.v((w.owner.clone(), pool.clone(), freeze.clone(), unfreeze.clone(), w.role(), s.clone())),
            ),
        );
        assert!(w.reg().try_new_guard(&w.owner, &pool, &freeze, &unfreeze, &w.role(), &s).is_err(), "list {i} refused");
    }
    // What a registered Guard will run is public: its code hash is pinned and its call lists are readable.
    let sp = w.spawn(w.terms(0));
    let r = w.registration(&sp.pool);
    assert_eq!(Some(soroban_sdk::Executable::Wasm(r.pins.guard)), sp.guard.executable());
    assert_eq!(w.guard(&sp.guard).freeze_calls().len(), 1);
    assert_eq!(w.guard(&sp.guard).role(), w.role());
}

// ------------------------------------------------------------------------------------------------ row 6: pins

/// A Comet pool that runs behind an executable reference of `RefPublisher`, so its code can change without an
/// upgrade call; registered by hand. Returns (publisher, pool).
fn pool_behind_ref(w: &mut W) -> (Address, Spawned) {
    let e = w.env.clone();
    let rp = e.register(refpub::WASM, (w.owner.clone(),));
    let tag = String::from_str(&e, "pool");
    publish(w, &rp, &tag, &w.comet_hash.clone());
    let pool = refpub::Client::new(&e, &rp).deploy(&tag, &BytesN::from_array(&e, &[6; 32]), &vec![&e]);
    let owner = w.owner.clone();
    w.mint(&w.a, &owner, POOL_A);
    w.mint(&w.b, &owner, POOL_B);
    let s = w.spec();
    w.sign(
        &owner,
        inv(&pool, "init", w.v((owner.clone(), s.tokens.clone(), s.weights.clone(), s.balances.clone(), s.swap_fee)))
            .child(w.transfer_inv(&w.a, &owner, &pool, POOL_A))
            .child(w.transfer_inv(&w.b, &owner, &pool, POOL_B)),
    );
    w.comet(&pool).init(&owner, &s.tokens, &s.weights, &s.balances, &s.swap_fee);
    let v = w.comet_verifier(&pool);
    let g = w.new_guard_in(&w.registry, &owner, &pool, true, &salt(&e, 230));
    w.set_controller(&pool, &owner, &g);
    w.register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &w.terms(0));
    (rp, Spawned { pool, guard: g, verifier: v })
}

#[test]
fn row06_pins_are_stored_at_register_and_hold() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let r = w.registration(&sp.pool);
    let h = |a: &Address| match a.executable() {
        Some(soroban_sdk::Executable::Wasm(h)) => h,
        _ => panic!("not wasm"),
    };
    assert_eq!(r.pins.verifier, h(&sp.verifier));
    assert_eq!(r.pins.pool, w.comet_hash);
    assert_eq!(r.pins.guard, h(&sp.guard));
    assert!(w.reg().pins_ok(&sp.pool));
}

#[test]
fn row06_verifier_swapped_to_always_fine_or_broken_is_refused_not_paid_not_frozen() {
    for wasm in [VERIFIER_OK, hverifier::WASM] {
        let mut w = W::new();
        let (rp, sp) = behind_ref(&mut w, 0);
        repoint(&w, &rp, wasm);
        assert!(!w.reg().pins_ok(&sp.pool));
        w.fund_inline(EXPLOIT_COMET);
        assert_eq!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1), Outcome::NotPaid(1009));
        assert!(!w.frozen(&sp.pool), "a changed verifier cannot freeze the pool either");
        assert!(w.registration(&sp.pool).changed_at.is_some());
    }
}

#[test]
fn row06_pool_code_change_is_refused() {
    let mut w = W::new();
    let (rp, sp) = pool_behind_ref(&mut w);
    assert!(w.reg().pins_ok(&sp.pool));
    let tag = String::from_str(&w.env, "pool");
    let other = w.env.deployer().upload_contract_wasm(HARMLESS);
    publish(&w, &rp, &tag, &other);
    assert!(!w.reg().pins_ok(&sp.pool), "the pool's code changed under the same address");
    w.fund_inline(EXPLOIT_COMET);
    assert_eq!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1), Outcome::NotPaid(1009));
}

#[test]
fn row06_pin_change_under_an_arm_returns_the_bond_and_keeps_the_freeze() {
    let mut w = W::new();
    let (rp, sp) = behind_ref(&mut w, BOND);
    w.fund_inline(EXPLOIT_COMET);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 3);
    repoint(&w, &rp, VERIFIER_OK);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::NotPaid(1009));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0);
    assert!(w.frozen(&sp.pool));
}

#[test]
fn row06_limit_a_setting_the_verifier_reads_is_not_pinned() {
    // LIMIT (documented): pins cover code, not a verifier's own settings. A verifier with a switch (against the
    // template's "no outside settings" rule) can be turned off without a pin change; claims then get 1002.
    // A switch on `ok` alone (mode 1) no longer works: the Sandbox decides on the value, measured in the frame.
    // A switch on the value itself (mode 5) still does, and that is the limit.
    let mut w = W::new();
    let sp = w.manual(
        |w, pool| {
            let inner = w.comet_verifier(pool);
            w.env.register(hverifier::WASM, (inner,))
        },
        None,
        w.terms(0),
    );
    let hv = hverifier::Client::new(&w.env, &sp.verifier);
    w.fund_inline(EXPLOIT_COMET);
    let sb = sandbox::Client::new(&w.env, &w.sandbox);
    let probe = || err(sb.try_run_inline(&sp.pool, &sp.verifier, &sp.guard, &Bytes::from_slice(&w.env, EXPLOIT_COMET)));
    hv.set_mode(&1);
    assert!(probe() > 100_010, "an `ok` switch cannot hide the loss: {}", probe());
    hv.set_mode(&5);
    assert!(w.reg().pins_ok(&sp.pool), "the code did not change");
    assert_eq!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1), Outcome::NotPaid(1002));
}

#[test]
fn row06_undetected_pin_change_still_holds_the_escrow() {
    let mut w = W::new();
    let (rp, sp) = behind_ref(&mut w, 0);
    w.request_withdraw(&sp.pool);
    w.advance(NOTICE - 1);
    repoint(&w, &rp, VERIFIER_OK); // claims now get 1009; nobody has claimed since
    w.advance(1);
    assert_eq!(w.try_withdraw(&sp.pool), 27, "a full notice must run from the change (docs/API.md withdraw)");
}

// ------------------------------------------------------------------------------------------------ row 7: notice

#[test]
fn row07_claims_pay_during_notice_and_early_withdraw_is_refused() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    assert_eq!(w.try_withdraw(&sp.pool), 10, "NoWithdrawRequest");
    w.request_withdraw(&sp.pool);
    assert_eq!(w.try_withdraw(&sp.pool), 11, "NoticeNotOver");
    let Outcome::Paid(amount, ..) = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1) else { panic!() };
    assert_eq!(w.withdraw(&sp.pool), BOUNTY - amount, "after a payout the rest comes back at once");
}

#[test]
fn row07_withdraw_then_register_again_smaller() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let n0 = w.reg().pool_count();
    w.request_withdraw(&sp.pool);
    w.advance(NOTICE);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY);
    assert!(w.reg().registration(&sp.pool).is_none());
    let mut t = w.terms(0);
    t.bounty = 2 * U;
    w.register_in(&w.registry.clone(), &sp.pool, &sp.guard, &sp.verifier, &w.xlm.clone(), &t);
    assert_eq!(w.registration(&sp.pool).escrow, 2 * U, "the new terms are what the board shows");
    assert_eq!(w.reg().pool_count(), n0, "listed once");
    w.fund_inline(EXPLOIT_COMET);
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 2);
    assert!(matches!(out, Outcome::Paid(a, ..) if a <= 2 * U), "pays by the new terms: {out:?}");
}

#[test]
fn row07_register_again_after_a_payout_needs_a_withdraw() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    assert!(matches!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1), Outcome::Paid(..)));
    let t = w.terms(0);
    assert_eq!(w.try_register_in(&w.registry.clone(), &sp.pool, &sp.guard, &sp.verifier, &w.xlm.clone(), &t), 2);
    w.withdraw(&sp.pool);
    owner_unfreeze(&w, &sp.guard);
    w.register_in(&w.registry.clone(), &sp.pool, &sp.guard, &sp.verifier, &w.xlm.clone(), &t);
    assert!(!w.registration(&sp.pool).paid, "a fresh registration");
}

#[test]
fn row07_withdraw_and_claim_in_the_same_ledger() {
    // Claim first: paid, then the rest is withdrawn. Withdraw first: the claim finds nothing (NotRegistered).
    for claim_first in [true, false] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(0));
        w.fund_inline(EXPLOIT_COMET);
        let s = salt(&w.env, 1);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
        w.request_withdraw(&sp.pool);
        w.advance(NOTICE);
        let wasm = bytes(&w.env, EXPLOIT_COMET);
        if claim_first {
            w.unsigned();
            let Outcome::Paid(amount, ..) = w.reg().claim_sealed(&w.whitehat, &sp.pool, &wasm, &s) else { panic!() };
            assert_eq!(w.withdraw(&sp.pool), BOUNTY - amount);
        } else {
            assert_eq!(w.withdraw(&sp.pool), BOUNTY);
            w.unsigned();
            assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm, &s)), 1);
        }
        assert_eq!(w.bal(&w.xlm, &w.registry), 0, "claim_first = {claim_first}: nothing left behind");
    }
}

#[test]
fn row07_notice_bounds() {
    let mut w = W::new();
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    let g = w.new_guard_in(&w.registry, &w.owner, &pool, true, &salt(&w.env, 80));
    w.set_controller(&pool, &w.owner, &g);
    for n in [0u32, 1, 535_681, u32::MAX] {
        let mut t = w.terms(0);
        t.notice_ledgers = n;
        assert_eq!(w.try_register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &t), 9, "notice {n}");
    }
    let mut t = w.terms(0);
    t.notice_ledgers = 535_680;
    w.register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &t);
    let now = w.env.ledger().sequence();
    assert_eq!(w.request_withdraw(&pool), now + 535_680);
}
