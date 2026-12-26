//! The grace hold: after an arm ends without a payment and the bond is slashed (a failed claim, or no claim before
//! the window closed), the exploit may be public, so the pool does not reopen at once. The arm's freeze becomes a
//! grace hold for `terms.grace_ledgers`; the owner may release it at any time, anyone may end it after that.
use bg_iface::code;
use bg_testkit::*;

#[test]
fn a_slashed_arm_keeps_the_pool_frozen() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms_grace(BOND));
    w.fund_inline_with(OZ_NORMAL, VAULT_EXPLOIT_CAPITAL);
    let s = w.armed(&sp.pool, OZ_NORMAL, 7);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, OZ_NORMAL, &s), Outcome::NotPaid(code::NOT_PROVEN));
    assert!(w.vault_paused(&sp.pool), "the revealed Wasm is public: the pool stays frozen for the grace");
}

#[test]
fn an_expired_arm_keeps_the_pool_frozen() {
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    let _ = w.armed(&sp.pool, EXPLOIT_COMET, 8);
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert!(w.frozen(&sp.pool), "the pool stays frozen for the grace after an expiry");
}

#[test]
fn grace_hold_lifecycle_owner_release_anyone_after_and_arms_refused_meanwhile() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms_grace(BOND));
    w.fund_inline_with(OZ_NORMAL, VAULT_EXPLOIT_CAPITAL);
    let s = w.armed(&sp.pool, OZ_NORMAL, 7);
    w.advance(1);
    let o0 = w.bal(&w.xlm, &w.owner);
    assert_eq!(w.claim_armed(&sp.pool, OZ_NORMAL, &s), Outcome::NotPaid(code::NOT_PROVEN));
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOND, "slashed to the protocol");
    let until = w.guard(&sp.guard).grace_until();
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Grace);
    assert_eq!(until, w.env.ledger().sequence() + GRACE);
    // While the grace holds: arms are refused, anyone's end_grace is refused, a sealed claim still runs (thawed in
    // its frame) and a real exploit is still paid.
    w.advance(3);
    assert_eq!(w.try_arm(&w.finder, &sp.pool, &soroban_sdk::BytesN::from_array(&w.env, &[1; 32])), 29, "Frozen");
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 32, "GraceNotOver");
    assert_eq!(w.sealed(&w.whitehat.clone(), &sp.pool, OZ_NORMAL, 9), Outcome::NotPaid(code::NOT_PROVEN));
    assert!(w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Grace, "a failed sealed claim keeps it");
    // After its last ledger anyone ends it.
    w.advance(until - w.env.ledger().sequence());
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 32, "not over on its last ledger");
    w.advance(1);
    w.unsigned();
    assert!(w.reg().end_grace(&sp.pool));
    assert!(!w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Nobody);
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 31, "NotInGrace");
    // The next arm costs double: the strike did not decay during the grace.
    assert_eq!(w.bond_of(&sp.pool), 2 * BOND);
    // And the owner may release a grace hold at once.
    let s = w.armed(&sp.pool, OZ_NORMAL, 10);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, OZ_NORMAL, &s), Outcome::NotPaid(code::NOT_PROVEN));
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Grace);
    w.release(&sp.guard);
    assert!(!w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Nobody);
}

#[test]
fn a_real_exploit_during_the_grace_is_paid_and_held() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms_grace(BOND));
    w.fund_inline_with(OZ_NORMAL, VAULT_EXPLOIT_CAPITAL);
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let s = w.armed(&sp.pool, OZ_NORMAL, 7);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, OZ_NORMAL, &s), Outcome::NotPaid(code::NOT_PROVEN));
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, EXPLOIT_OZ, 11);
    assert_eq!(out, Outcome::Paid(BOUNTY, code::MAX_BPS, true, true));
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Proven, "the grace became a proven hold");
    w.advance(GRACE + 1);
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 31, "no grace to end: only the owner lifts a proven hold");
}

#[test]
fn grace_zero_lifts_at_once_and_a_role_taken_back_is_the_owners() {
    // grace_ledgers 0 is the old behaviour.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let _ = w.armed(&sp.pool, EXPLOIT_COMET, 8);
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert!(!w.frozen(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Nobody);
    // With a grace, an expiry after the owner took the role back leaves the owner's freeze, not a grace.
    let sp = w.spawn(w.terms_grace(BOND));
    let _ = w.armed(&sp.pool, EXPLOIT_COMET, 9);
    w.forward(&sp.guard, "set_controller", w.v((w.owner.clone(),)));
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Owner);
}
