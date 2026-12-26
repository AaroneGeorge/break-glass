//! Rows 14 to 20: the objections of the code-quality review (commit spam, ratchet drift, the hostile caller of
//! `run_armed`, forged role getters, found-broken misuse, arm-window and bond logic, the thaw-failed path).
use crate::common::*;
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, Address, BytesN};

// ------------------------------------------------------------------------------------------------ row 14: commits

#[test]
fn row14_commitments_are_kept_until_used_or_too_old() {
    // Since d9a17be (the F3 fix) a commit never deletes or replaces another commitment: there is no per-account
    // slot. Commit spam costs the spammer one temporary entry each and blocks nobody: entries are keyed by
    // (pool, hash), so a spammer can only fill his own hashes, and each one ages out after MAX_COMMIT_AGE.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let hs: std::vec::Vec<BytesN<32>> = (1..=5u8).map(|i| BytesN::from_array(&w.env, &[i; 32])).collect();
    for h in &hs {
        w.commit(&w.thief, &sp.pool, h);
    }
    assert!(hs.iter().all(|h| w.reg().commit_of(&sp.pool, h).is_some()), "every commitment is kept");
    // Re-committing the same hash does not refresh its age (a copier cannot reset the finder's clock).
    let at = w.reg().commit_of(&sp.pool, &hs[4]).unwrap().at;
    w.advance(3);
    assert_eq!(w.commit(&w.thief, &sp.pool, &hs[4]), at);
    // The finder's own commitment, made after the spam, still settles.
    w.fund_inline(EXPLOIT_COMET);
    assert!(matches!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 7), Outcome::Paid(..)), "spam blocks nobody");
}

#[test]
fn row14_a_commitment_too_old_is_refused() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 4);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(17_281);
    w.unsigned();
    let code = err(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s));
    assert!(code == 14 || code == 12, "CommitTooOld (or expired away): {code}");
    assert!(!w.registration(&sp.pool).paid);
}

#[test]
fn row14_commit_needs_a_live_registration_and_the_signer() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let nowhere = Address::generate(&w.env);
    let h = BytesN::from_array(&w.env, &[3; 32]);
    assert_eq!(w.try_commit(&w.thief, &nowhere, &h), 1, "NotRegistered");
    // A commitment in someone else's name needs that account's signature.
    w.sign(&w.thief, inv(&w.registry, "commit", w.v((w.whitehat.clone(), sp.pool.clone(), h.clone()))));
    assert!(auth_err(w.reg().try_commit(&w.whitehat, &sp.pool, &h)));
    w.fund_inline(EXPLOIT_COMET);
    assert!(matches!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 1), Outcome::Paid(..)));
    assert_eq!(w.try_commit(&w.thief, &sp.pool, &h), 3, "AlreadyPaid: nothing left to commit to");
}

#[test]
fn row14_copier_committing_the_same_hash_first_does_not_block_the_finder() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 4);
    let h = w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s);
    w.commit(&w.thief, &sp.pool, &h); // lifted from the finder's pending commit and sent first
    w.commit(&w.whitehat, &sp.pool, &h);
    w.advance(1);
    w.unsigned();
    let out = w.reg().claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s);
    assert!(matches!(out, Outcome::Paid(..)), "{out:?}");
}

#[test]
fn row14_copier_cannot_delete_a_commitment_he_front_ran() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 4);
    let h = w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s);
    w.commit(&w.thief, &sp.pool, &h); // front-run: the entry is recorded with by = thief
    w.commit(&w.whitehat, &sp.pool, &h); // the finder's own commit finds it and keeps by = thief
    w.commit(&w.thief, &sp.pool, &BytesN::from_array(&w.env, &[0xee; 32])); // replace the thief's slot
    w.advance(1);
    w.unsigned();
    let r = w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s);
    assert!(matches!(r, Ok(Ok(Outcome::Paid(..)))), "the finder's commitment must survive: got {r:?}");
}

// ------------------------------------------------------------------------------------------------ row 15: ratchet

#[test]
fn row15_ratchet_only_raises_the_floor_and_dust_exits_stay_ok() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let t = Trader::new(&w);
    let lp = soroban_sdk::token::TokenClient::new(&w.env, &sp.pool);
    let shares = lp.balance(&w.owner);
    w.sign(&w.owner, inv(&sp.pool, "transfer", w.v((w.owner.clone(), t.who.clone(), shares))));
    lp.transfer(&w.owner, &t.who, &shares);
    let f0 = floor(&w, &sp.verifier);
    // Fees raise the value; the ratchet follows it up and never down.
    for _ in 0..4 {
        assert!(t.swap(&w, &sp.pool, &w.a.clone(), 100 * U, &w.b.clone()));
        assert!(t.swap(&w, &sp.pool, &w.b.clone(), 10_000 * U, &w.a.clone()));
    }
    let f1 = ratchet(&w, &sp.verifier);
    assert!(f1 >= f0);
    // Exit 90% of what is left, five times, ratcheting at every step; then dust swaps. Never below the floor.
    let mut exits = 0;
    for _ in 0..5 {
        let mine = lp.balance(&t.who);
        exits += t.exit(&w, &sp.pool, mine * 9 / 10) as u32;
        ratchet(&w, &sp.verifier);
        assert!(reading(&w, &sp).0, "after an exit: value {} floor {}", reading(&w, &sp).1, floor(&w, &sp.verifier));
    }
    for _ in 0..10 {
        t.swap(&w, &sp.pool, &w.a.clone(), 1, &w.b.clone());
        t.swap(&w, &sp.pool, &w.b.clone(), 1, &w.a.clone());
        ratchet(&w, &sp.verifier);
        assert!(reading(&w, &sp).0);
    }
    assert!(exits > 0, "at least one exit ran");
    assert!(floor(&w, &sp.verifier) >= f1, "the floor never fell");
}

/// Donate `d` of token A to the pool (no `gulp`), so it holds more than its records, then ratchet.
fn donate_and_ratchet(w: &W, sp: &Spawned, d: i128) {
    w.mint(&w.a, &sp.pool, d);
    ratchet(w, &sp.verifier);
}

#[test]
fn row15_measure_donation_ratchet_swap() {
    // Measurement for finding F2 (always passes; prints the numbers the report quotes).
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let (_, v0) = reading(&w, &sp);
    donate_and_ratchet(&w, &sp, 100 * U);
    let (_, v1) = reading(&w, &sp);
    let t = Trader::new(&w);
    let mut swaps = 0;
    for _ in 0..6 {
        let amt = w.comet(&sp.pool).get_balance(&w.a) / 3;
        swaps += t.swap(&w, &sp.pool, &w.a.clone(), amt, &w.b.clone()) as u32;
    }
    let (ok2, v2) = reading(&w, &sp);
    std::println!(
        "[F2] value before {v0}, after donating 100 A and ratcheting {v1}, after {swaps} normal swaps {v2} (ok = {ok2}); \
         fall from the ratcheted floor {} bps",
        bg_iface::loss_bps(v1, v2)
    );
    assert!(swaps > 0);
}

#[test]
fn row15_normal_use_after_a_donation_is_never_paid() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    donate_and_ratchet(&w, &sp, 100 * U);
    let ex = swapper_with(&w, CAPITAL);
    let before = snap(&w, &sp);
    let out = sealed_at(&w, &w.whitehat, &sp.pool, &ex, 1);
    assert!(!matches!(out, Outcome::Paid(..)), "a normal swap was paid as an exploit: {out:?}");
    assert_eq!(snap(&w, &sp).registry_xlm, before.registry_xlm);
}

// ------------------------------------------------------------------------------------------------ row 16: run_armed

#[test]
fn row16_hostile_caller_of_run_armed_on_an_armed_pool_changes_nothing() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    w.armed(&sp.pool, EXPLOIT_COMET, 9);
    let at = w.inline_addr(EXPLOIT_COMET);
    let people = |w: &W| {
        [&w.owner, &w.finder, &w.whitehat, &w.thief].map(|a| (w.bal(&w.xlm, a), w.bal(&w.a, a), w.bal(&w.b, a)))
    };
    let (s0, p0, cap0) = (snap(&w, &sp), people(&w), w.bal(&w.a, &at));
    let hostile = w.env.register(hostile::WASM, ());
    w.unsigned();
    let (code, swap_after) = hostile::Client::new(&w.env, &hostile).go(
        &w.sandbox,
        &sp.pool,
        &sp.verifier,
        &sp.guard,
        &bytes(&w.env, EXPLOIT_COMET),
    );
    assert!(bg_iface::decode_loss(code).is_some(), "inside its frame the attack was proven: {code}");
    assert_eq!(swap_after, 14, "in the caller's frame, right after, the pool is frozen again");
    assert_eq!(snap(&w, &sp), s0, "pool, LP supply, escrow, registration, arm, freeze and controller unchanged");
    assert_eq!(people(&w), p0, "nobody's balance moved");
    assert_eq!(w.bal(&w.a, &at), cap0, "the exploit's capital is untouched");
    assert_eq!(w.bal(&w.a, &hostile), 0, "the hostile caller kept nothing");
    // The real claim still settles normally afterwards.
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &salt(&w.env, 9));
    assert!(matches!(out, Outcome::Paid(_, _, true, _)), "{out:?}");
}

#[test]
fn row16_hostile_caller_on_an_unarmed_pool_leaves_it_as_it_was() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s0 = snap(&w, &sp);
    assert!(!s0.frozen);
    let hostile = w.env.register(hostile::WASM, ());
    w.unsigned();
    let (code, swap_after) = hostile::Client::new(&w.env, &hostile).go(
        &w.sandbox,
        &sp.pool,
        &sp.verifier,
        &sp.guard,
        &bytes(&w.env, EXPLOIT_COMET),
    );
    assert!(bg_iface::decode_loss(code).is_some(), "{code}");
    assert_ne!(swap_after, 14, "not frozen afterwards: the in-frame refreeze is erased too");
    assert_eq!(snap(&w, &sp), s0);
}

#[test]
fn row16_another_kits_sandbox_cannot_thaw_our_guard() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    w.armed(&sp.pool, EXPLOIT_COMET, 9);
    let k2 = w.deploy_kit(&w.whitehat.clone(), &salt(&w.env, 201));
    let sb2 = sandbox::Client::new(&w.env, &k2.sandbox);
    let s0 = snap(&w, &sp);
    w.unsigned();
    let r = sb2.try_run_armed(&sp.pool, &sp.verifier, &sp.guard, &bytes(&w.env, EXPLOIT_COMET));
    assert_eq!(err(r), 1008, "THAW_FAILED: only this kit's Sandbox may thaw");
    assert_eq!(snap(&w, &sp), s0);
}

// ------------------------------------------------------------------------------------------------ row 17: forged role

#[test]
fn row17_forged_role_getter_fools_only_its_own_kit() {
    let mut w = W::new();
    let e = w.env.clone();
    let squatter = Address::generate(&e);
    w.mint(&w.xlm, &squatter, 10_000 * U);
    let liar = e.register(liar::WASM, ());
    let lc = liar::Client::new(&e, &liar);
    let real = w.twin();
    let k = w.deploy_kit(&squatter, &salt(&e, 90));
    // His Guard on his liar reads as armed: the getter says whatever he told it.
    let g = w.new_guard_in(&k.registry, &squatter, &liar, true, &salt(&e, 91));
    lc.claim_role(&g);
    assert!(w.guard(&g).armed());
    let v = w.env.register(VERIFIER_OK, ());
    let t = w.terms(0);
    let reg_inv = |reg: &Address, pool: &Address, guard: &Address| {
        inv(reg, "register", w.v((pool.clone(), guard.clone(), v.clone(), w.xlm.clone(), t.clone())))
            .child(w.transfer_inv(&w.xlm, &squatter, reg, t.bounty))
    };
    // (a) In his own kit he may register the liar: it is his own money on his own fake pool, listed under his kit.
    w.sign(&squatter, reg_inv(&k.registry, &liar, &g));
    w.reg_at(&k.registry).register(&liar, &g, &v, &w.xlm, &t);
    // (b) He cannot make that Guard stand for a real pool: the Guard's target is the liar (GuardTargetMismatch).
    w.sign(&squatter, reg_inv(&k.registry, &real, &g));
    assert_eq!(err(w.reg_at(&k.registry).try_register(&real, &g, &v, &w.xlm, &t)), 7);
    // (c) A Guard of his on the real pool asks the real pool, which names its real controller (NotPauser).
    let g2 = w.new_guard_in(&k.registry, &squatter, &real, true, &salt(&e, 92));
    assert!(!w.guard(&g2).armed());
    lc.claim_role(&g2); // lying elsewhere changes nothing
    w.sign(&squatter, reg_inv(&k.registry, &real, &g2));
    assert_eq!(err(w.reg_at(&k.registry).try_register(&real, &g2, &v, &w.xlm, &t)), 5);
    // (d) In the protocol's kit his Guards are refused: their owner is not the kit's protocol (NotProtocol).
    let g3 = w.new_guard_in(&w.registry, &squatter, &liar, true, &salt(&e, 93));
    lc.claim_role(&g3);
    w.sign(&squatter, reg_inv(&w.registry, &liar, &g3));
    assert_eq!(err(w.reg().try_register(&liar, &g3, &v, &w.xlm, &t)), 17);
    // (e) And a Guard from his kit is not a Guard of the protocol's kit (NotGuard).
    w.sign(&w.owner, reg_inv(&w.registry, &liar, &g));
    assert_eq!(w.try_register_in(&w.registry.clone(), &liar, &g, &v, &w.xlm.clone(), &t), 6);
}

#[test]
fn row17_boolean_role_getters_are_never_armed() {
    // The removed `IsTrue` shape: a getter that answers `true` (here the liar's `frozen()`, after a freeze) does
    // not name this Guard, so the Guard is not armed and cannot be registered.
    let w = W::new();
    let e = w.env.clone();
    let liar = e.register(liar::WASM, ());
    liar::Client::new(&e, &liar).set_freeze_status(&true);
    let role = sym(&e, "frozen");
    let freeze = w.freeze_calls();
    let un = w.unfreeze_calls();
    let s = salt(&e, 94);
    w.sign(
        &w.owner,
        inv(
            &w.registry,
            "new_guard",
            w.v((w.owner.clone(), liar.clone(), freeze.clone(), un.clone(), role.clone(), s.clone())),
        ),
    );
    let g = w.reg().new_guard(&w.owner, &liar, &freeze, &un, &role, &s);
    assert!(liar::Client::new(&e, &liar).frozen());
    assert!(!w.guard(&g).armed(), "a `true` is not this Guard's address");
    assert_eq!(w.guard(&g).pauser(), None);
    let v = w.env.register(VERIFIER_OK, ());
    assert_eq!(w.try_register_in(&w.registry.clone(), &liar, &g, &v, &w.xlm.clone(), &w.terms(0)), 5);
}

// ------------------------------------------------------------------------------------------------ row 18: 1003

#[test]
fn row18_found_broken_freezes_a_really_broken_pool_for_the_fee_only() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 70).is_some(), "the thief drains the pool for real");
    assert!(!reading(&w, &sp).0);
    let o0 = w.bal(&w.xlm, &w.owner);
    for round in 0..3u8 {
        let out = w.sealed(&w.thief, &sp.pool, HARMLESS, 30 + round);
        assert_eq!(out, Outcome::NotPaid(1003), "round {round}");
        assert!(w.frozen(&sp.pool), "round {round}: frozen by a do-nothing claim");
        assert!(!w.registration(&sp.pool).paid, "nothing used up");
        owner_unfreeze(&w, &sp.guard); // the team lifts it; a broken pool can be reported again
    }
    assert_eq!(w.bal(&w.xlm, &w.owner), o0, "no bond, no payment either way");
}

#[test]
fn row18_found_broken_cannot_be_claimed_on_a_healthy_pool() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    ratchet(&w, &sp.verifier);
    assert_eq!(w.sealed(&w.thief, &sp.pool, HARMLESS, 1), Outcome::NotPaid(1002));
    assert!(!w.frozen(&sp.pool), "a healthy pool is not frozen by a report");
}

#[test]
fn row18_normal_use_after_a_donation_never_reads_broken() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    donate_and_ratchet(&w, &sp, 100 * U);
    let t = Trader::new(&w);
    for _ in 0..6 {
        let amt = w.comet(&sp.pool).get_balance(&w.a) / 3;
        t.swap(&w, &sp.pool, &w.a.clone(), amt, &w.b.clone());
    }
    assert!(reading(&w, &sp).0, "normal swaps made the pool read broken");
    assert_ne!(w.sealed(&w.thief, &sp.pool, HARMLESS, 1), Outcome::NotPaid(1003));
}

#[test]
fn row18_found_broken_under_an_arm_returns_the_bond_and_keeps_the_freeze() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 71).is_some());
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, HARMLESS, 3);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, HARMLESS, &s), Outcome::NotPaid(1003));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
    assert!(w.frozen(&sp.pool));
    assert!(w.reg().arm_of(&sp.pool).is_none());
}

// ------------------------------------------------------------------------------------------------ row 19: arm window

#[test]
fn row19_reveal_window_edges() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 5);
    let arm = w.reg().arm_of(&sp.pool).unwrap();
    assert_eq!(arm.until, arm.at + WINDOW);
    let wasm = bytes(&w.env, EXPLOIT_COMET);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_armed(&w.whitehat, &sp.pool, &wasm, &s)), 13, "same ledger: CommitTooYoung");
    w.advance(WINDOW);
    w.unsigned();
    assert_eq!(err(w.reg().try_expire(&sp.pool)), 25, "at `until`: ArmNotExpired");
    assert!(
        matches!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::Paid(_, _, true, _)),
        "the last ledger counts"
    );
}

#[test]
fn row19_late_reveal_is_refused_and_expiry_slashes_and_unfreezes() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let total = xlm_total(&w, &[]);
    let (o0, f0) = (w.bal(&w.xlm, &w.owner), w.bal(&w.xlm, &w.finder));
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 5);
    w.advance(WINDOW + 1);
    w.unsigned();
    let wasm = bytes(&w.env, EXPLOIT_COMET);
    assert_eq!(err(w.reg().try_claim_armed(&w.whitehat, &sp.pool, &wasm, &s)), 24, "ArmExpired");
    assert_eq!(w.expire(&sp.pool), BOND);
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOND, "bond to the protocol");
    assert_eq!(f0 - w.bal(&w.xlm, &w.finder), BOND);
    assert!(!w.frozen(&sp.pool), "unfrozen");
    assert_eq!(xlm_total(&w, &[]), total, "no XLM created or lost");
    w.unsigned();
    assert_eq!(err(w.reg().try_expire(&sp.pool)), 22, "NotArmed: expiry runs once");
}

#[test]
fn row19_one_arm_at_a_time_cooldown_and_no_withdraw_while_armed() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let h = BytesN::from_array(&w.env, &[1; 32]);
    w.arm(&w.thief, &sp.pool, &h);
    assert_eq!(w.try_arm(&w.finder, &sp.pool, &h), 21, "Armed");
    w.request_withdraw(&sp.pool);
    w.advance(NOTICE);
    assert_eq!(w.try_withdraw(&sp.pool), 21, "no withdraw while armed");
    w.advance(WINDOW);
    w.expire(&sp.pool);
    assert_eq!(w.try_arm(&w.finder, &sp.pool, &h), 23, "ArmCooldown");
    w.advance(2);
    w.arm(&w.finder, &sp.pool, &h);
    // Arming is refused on a pool without a bond, and after a payout.
    let sp0 = w.spawn(w.terms(0));
    assert_eq!(w.try_arm(&w.finder, &sp0.pool, &h), 20, "ArmingDisabled");
    w.fund_inline(EXPLOIT_COMET);
    assert!(matches!(w.sealed(&w.whitehat, &sp0.pool, EXPLOIT_COMET, 9), Outcome::Paid(..)));
    assert_eq!(w.try_arm(&w.finder, &sp0.pool, &h), 3, "AlreadyPaid");
}

#[test]
fn row19_bond_goes_where_the_table_says() {
    // Proven: bond back. Not proven: bond to the protocol. Total XLM conserved throughout.
    let mut w = W::new();
    let p1 = w.spawn(w.terms(BOND));
    let p2 = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let total = xlm_total(&w, &[]);
    let (o0, f0) = (w.bal(&w.xlm, &w.owner), w.bal(&w.xlm, &w.finder));
    let s1 = w.armed(&p1.pool, EXPLOIT_COMET, 1);
    let s2 = w.armed(&p2.pool, HARMLESS, 2);
    assert_eq!(f0 - w.bal(&w.xlm, &w.finder), 2 * BOND);
    w.advance(1);
    let Outcome::Paid(amount, ..) = w.claim_armed(&p1.pool, EXPLOIT_COMET, &s1) else { panic!() };
    assert_eq!(w.claim_armed(&p2.pool, HARMLESS, &s2), Outcome::NotPaid(1002));
    assert_eq!(f0 - w.bal(&w.xlm, &w.finder), BOND, "one bond back, one slashed");
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOND);
    assert!(w.frozen(&p1.pool) && !w.frozen(&p2.pool));
    assert_eq!(w.registration(&p1.pool).escrow, BOUNTY - amount);
    assert_eq!(xlm_total(&w, &[]), total);
}

#[test]
fn row19_arm_is_refused_after_a_pin_change() {
    let mut w = W::new();
    let (rp, sp) = behind_ref(&mut w, BOND);
    repoint(&w, &rp, VERIFIER_OK);
    assert_eq!(w.try_arm(&w.finder, &sp.pool, &BytesN::from_array(&w.env, &[1; 32])), 26, "PinChanged");
    assert!(!w.frozen(&sp.pool), "no freeze on a changed registration");
}

// ------------------------------------------------------------------------------------------------ row 20: thaw failed

/// Arm, then the team takes the controller role back from the Guard before the reveal.
fn armed_then_role_taken(w: &mut W) -> (Spawned, BytesN<32>) {
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 6);
    take_role_back(w, &sp.guard);
    assert!(!w.guard(&sp.guard).armed());
    w.advance(1);
    (sp, s)
}

#[test]
fn row20_role_taken_back_under_an_arm_pays_nothing() {
    let mut w = W::new();
    let (sp, s) = armed_then_role_taken(&mut w);
    let e0 = w.registration(&sp.pool).escrow;
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    assert_eq!(out, Outcome::NotPaid(1008), "THAW_FAILED");
    assert_eq!(w.registration(&sp.pool).escrow, e0);
    assert!(w.reg().arm_of(&sp.pool).is_none());
}

#[test]
fn row20_thaw_failed_returns_the_finders_bond() {
    let mut w = W::new();
    let f0 = w.bal(&w.xlm, &w.finder);
    let (sp, s) = armed_then_role_taken(&mut w);
    let o0 = w.bal(&w.xlm, &w.owner);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    assert_eq!(out, Outcome::NotPaid(1008));
    assert_eq!(w.bal(&w.xlm, &w.owner), o0, "the team must not gain the bond by revoking the Guard");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "the finder's bond comes back");
}

#[test]
fn row20_expiry_after_the_role_was_taken_returns_the_bond() {
    let mut w = W::new();
    let f0 = w.bal(&w.xlm, &w.finder);
    let (sp, _s) = armed_then_role_taken(&mut w);
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "the finder's bond comes back when the Guard lost the role");
}

#[test]
fn row20_owner_unfreezing_under_an_arm_only_exposes_the_owners_pool() {
    // The owner may lift the freeze during an arm (documented). The reveal still pays. F5 (fixed in d9a17be): the
    // proven armed claim used to report frozen=true from the arm while the pool was live; it now freezes again,
    // so the flag is the pool's real state.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 7);
    owner_unfreeze(&w, &sp.guard);
    assert!(!w.frozen(&sp.pool));
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    std::println!(
        "[row20] owner unfroze under the arm; claim returned {out:?}; pool frozen now: {}",
        w.frozen(&sp.pool)
    );
    assert!(matches!(out, Outcome::Paid(_, _, true, _)), "{out:?}");
    assert!(w.frozen(&sp.pool), "the reported freeze is the real one");
}
