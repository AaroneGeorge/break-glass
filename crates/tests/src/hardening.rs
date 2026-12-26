//! Registry hardening, ported from the second spike onto the final API: who may register what, the terms checks, the
//! notice period, and commitments bound to their parts.
use bg_testkit::*;
use soroban_sdk::{Bytes, BytesN, String};

/// A Comet pool, its verifier and a Guard of the main Registry that already holds the controller role.
fn guarded(w: &mut W) -> (soroban_sdk::Address, soroban_sdk::Address, soroban_sdk::Address) {
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    w.n += 1;
    let g = w.new_guard_in(&w.registry.clone(), &w.owner.clone(), &pool, true, &salt(&w.env, 60u8.wrapping_add(w.n)));
    w.set_controller(&pool, &w.owner.clone(), &g);
    (pool, v, g)
}

#[test]
fn e4_guard_must_be_ours_target_the_pool_and_hold_the_role() {
    let mut w = W::new();
    let (pool, v, g) = guarded(&mut w);
    let t = w.terms(BOND);
    let (reg, xlm) = (w.registry.clone(), w.xlm.clone());
    // A Guard-shaped contract the Registry did not deploy.
    let fake_guard = w.env.register(
        GUARD_WASM,
        (
            w.owner.clone(),
            pool.clone(),
            reg.clone(),
            w.sandbox.clone(),
            w.freeze_calls(),
            w.unfreeze_calls(),
            w.role(),
            false,
        ),
    );
    assert_eq!(w.try_register_in(&reg, &pool, &fake_guard, &v, &xlm, &t), 6, "NotGuard");
    // Our Guard, but on another pool.
    let (pool2, _, _) = guarded(&mut w);
    assert_eq!(w.try_register_in(&reg, &pool2, &g, &v, &xlm, &t), 7, "GuardTargetMismatch");
    // A Guard that does not hold the role (the controller is still the owner).
    let p3 = w.twin();
    let g3 = w.new_guard_in(&reg, &w.owner.clone(), &p3, true, &salt(&w.env, 77));
    assert_eq!(w.try_register_in(&reg, &p3, &g3, &v, &xlm, &t), 5, "NotPauser");
    // Bond > 0 on a halt-only Guard.
    let p4 = w.twin();
    let g4 = w.new_guard_in(&reg, &w.owner.clone(), &p4, false, &salt(&w.env, 78));
    w.set_controller(&p4, &w.owner.clone(), &g4);
    assert_eq!(w.try_register_in(&reg, &p4, &g4, &v, &xlm, &t), 20, "ArmingDisabled");
    // A token that is not a Stellar Asset Contract.
    let not_sac = w.env.register(VERIFIER_OK, ());
    assert_eq!(w.try_register_in(&reg, &pool, &g, &v, &not_sac, &t), 15, "NotSac");
    // The right one registers once.
    w.register_in(&reg, &pool, &g, &v, &xlm, &t);
    assert_eq!(w.try_register_in(&reg, &pool, &g, &v, &xlm, &t), 2, "AlreadyRegistered");
}

#[test]
fn e4_forged_role_check_is_refused() {
    // The pool's role getter must return the Guard itself: a getter that returns anything else (here `get_tokens`,
    // a vector) leaves the Guard unarmed, and registration fails.
    let mut w = W::new();
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    let reg = w.registry.clone();
    let e = &w.env;
    let role = soroban_sdk::Symbol::new(e, "get_tokens");
    let s = salt(e, 90);
    w.sign(
        &w.owner,
        inv(
            &reg,
            "new_guard",
            w.v((w.owner.clone(), pool.clone(), w.freeze_calls(), w.unfreeze_calls(), role.clone(), s.clone())),
        ),
    );
    let g = w.reg().new_guard(&w.owner, &pool, &w.freeze_calls(), &w.unfreeze_calls(), &role, &s);
    w.set_controller(&pool, &w.owner.clone(), &g);
    assert!(!w.guard(&g).armed());
    assert_eq!(w.try_register_in(&reg, &pool, &g, &v, &w.xlm.clone(), &w.terms(0)), 5, "NotPauser");
}

#[test]
fn e4_bad_terms_refused() {
    let mut w = W::new();
    let (pool, v, g) = guarded(&mut w);
    let (reg, xlm) = (w.registry.clone(), w.xlm.clone());
    let base = w.terms(BOND);
    type Case = (fn(&mut Terms), u32);
    let cases: [Case; 12] = [
        (|t| t.bounty = 9_999_999, 4),
        (|t| t.bounty = i128::MAX, 4),
        (|t| t.full_at_bps = 0, 8),
        (|t| t.full_at_bps = 10_001, 8),
        (|t| t.min_loss_bps = 9, 18),
        (|t| t.min_loss_bps = t.full_at_bps + 1, 18),
        (|t| t.notice_ledgers = 1, 9),
        (|t| t.notice_ledgers = 535_681, 9),
        (|t| t.bond = -1, 19),
        (|t| t.arm_window = 0, 19),
        (|t| t.arm_window = 17_281, 19),
        (|t| t.bond = i128::MAX, 19),
    ];
    for (f, want) in cases {
        let mut t = base.clone();
        f(&mut t);
        assert_eq!(w.try_register_in(&reg, &pool, &g, &v, &xlm, &t), want);
    }
    let mut t = base.clone();
    t.doc_url = String::from_str(&w.env, &"x".repeat(257));
    assert_eq!(w.try_register_in(&reg, &pool, &g, &v, &xlm, &t), 28, "BadDocUrl");
    // Bond 0 needs no arm window.
    let mut t = base.clone();
    t.bond = 0;
    t.arm_window = 0;
    w.register_in(&reg, &pool, &g, &v, &xlm, &t);
}

#[test]
fn e4_withdraw_needs_request_and_notice_and_claims_still_pay_during_notice() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    assert_eq!(w.try_withdraw(&sp.pool), 10, "NoWithdrawRequest");
    let at = w.request_withdraw(&sp.pool);
    assert_eq!(at, w.env.ledger().sequence() + NOTICE);
    assert_eq!(w.try_withdraw(&sp.pool), 11, "NoticeNotOver");
    // A claim during the notice still pays; the rest then comes back at once.
    w.fund_inline(EXPLOIT_COMET);
    let Outcome::Paid(amount, ..) = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1) else { panic!() };
    let o0 = w.bal(&w.xlm, &w.owner);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY - amount);
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOUNTY - amount);
    assert!(w.reg().registration(&sp.pool).is_none());
}

#[test]
fn e4_withdraw_after_notice_returns_escrow_and_ends_registration() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.request_withdraw(&sp.pool);
    // Not while armed.
    w.armed(&sp.pool, HARMLESS, 1);
    w.advance(NOTICE);
    assert_eq!(w.try_withdraw(&sp.pool), 21, "Armed");
    w.expire(&sp.pool);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY);
    assert!(w.reg().registration(&sp.pool).is_none());
    let h = BytesN::from_array(&w.env, &[1; 32]);
    assert_eq!(w.try_commit(&w.whitehat, &sp.pool, &h), 1, "NotRegistered");
}

#[test]
fn e4_pin_change_holds_the_escrow_for_a_full_notice() {
    let mut w = W::new();
    let (rp, sp) = crate::spoofs::behind_ref(&mut w, 0);
    crate::spoofs::repoint_to_ok(&w, &rp);
    assert!(!w.reg().pins_ok(&sp.pool));
    w.fund_inline(EXPLOIT_COMET);
    assert_eq!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1), Outcome::NotPaid(1009));
    let r = w.registration(&sp.pool);
    let changed = r.changed_at.unwrap();
    w.request_withdraw(&sp.pool);
    w.advance(NOTICE - 1);
    assert_eq!(w.try_withdraw(&sp.pool), 27, "ChangeNoticeNotOver");
    assert_eq!(w.env.ledger().sequence(), changed + NOTICE - 1);
    w.advance(1);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY);
}

#[test]
fn e5_commitment_is_bound_to_pool_wasm_and_salt() {
    let mut w = W::new();
    let p1 = w.spawn(w.terms(0));
    let p2 = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 5);
    let wasm = Bytes::from_slice(&w.env, EXPLOIT_COMET);
    w.commit(&w.whitehat, &p1.pool, &w.commitment(&w.whitehat, &p1.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &p2.pool, &wasm, &s)), 12, "other pool");
    w.unsigned();
    let other = Bytes::from_slice(&w.env, EXPLOIT_COMET_ONE);
    assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &p1.pool, &other, &s)), 12, "other wasm");
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &p1.pool, &wasm, &salt(&w.env, 6))), 12, "other salt");
    // The commitment is used up by a settled claim.
    w.unsigned();
    assert!(matches!(w.reg().claim_sealed(&w.whitehat, &p1.pool, &wasm, &s), Outcome::Paid(..)));
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &p1.pool, &wasm, &s)), 3, "AlreadyPaid");
    // A sealed claim committed after the open arm is refused (the arm keeps its priority); one committed no later
    // than the arm settles under it (attack row 32).
    let p3 = w.spawn(w.terms(BOND));
    let s3 = salt(&w.env, 7);
    w.armed(&p3.pool, EXPLOIT_COMET, 8);
    w.advance(1);
    w.commit(&w.whitehat, &p3.pool, &w.commitment(&w.whitehat, &p3.pool, EXPLOIT_COMET, &s3));
    w.advance(1);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&w.whitehat, &p3.pool, &wasm, &s3)), 21, "Armed");
}

#[test]
fn e4_undetected_pin_change_holds_the_escrow_until_recorded_and_a_full_notice() {
    // F4: no claim saw the change; withdraw refuses (27) until `bump` records it, then waits a full notice.
    let mut w = W::new();
    let (rp, sp) = crate::spoofs::behind_ref(&mut w, 0);
    w.request_withdraw(&sp.pool);
    w.advance(NOTICE - 1);
    crate::spoofs::repoint_to_ok(&w, &rp);
    w.advance(1);
    assert_eq!(w.try_withdraw(&sp.pool), 27, "unrecorded change");
    w.unsigned();
    w.reg().bump(&sp.pool);
    let at = w.registration(&sp.pool).changed_at.expect("recorded by bump");
    assert_eq!(at, w.env.ledger().sequence());
    w.advance(NOTICE - 1);
    assert_eq!(w.try_withdraw(&sp.pool), 27, "notice from the recorded change");
    w.advance(1);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY);
}
