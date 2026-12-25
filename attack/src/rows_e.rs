//! Row 22: the second pool shape, a share vault on OpenZeppelin `Pausable` (`contracts/examples/oz-vault`) whose
//! narrow `pauser` role the Guard holds. The attacks of rows 4, 17, 20 and 21, replayed where the vault differs
//! from Comet: its owner can move the role without the Guard (`set_pauser`), its pause is OZ's (whose own
//! `pause` fails when already paused), and its donations are booked with an open `sync` instead of `gulp`.
use bg_iface::code;
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, Address};

fn vfloor(w: &W, sp: &Spawned) -> i128 {
    vault_verifier::Client::new(&w.env, &sp.verifier).floor()
}

#[test]
fn row22_thief_with_the_wasm_is_refused_by_ozs_enforced_pause_after_the_arm() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let bal0 = w.bal(&w.a, &sp.pool);
    let s = w.armed(&sp.pool, EXPLOIT_OZ, 1);
    for n in 2..5 {
        assert_eq!(w.try_run_for_real(EXPLOIT_OZ, &sp.pool, n), Err(OZ_ENFORCED_PAUSE));
    }
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ, &s);
    std::println!("[row22] thief refused 3 times with #1000 under the arm; claim: {out:?}");
    assert_eq!(out, Outcome::Paid(w.terms(0).bounty, code::MAX_BPS, true));
    assert_eq!(w.try_run_for_real(EXPLOIT_OZ, &sp.pool, 5), Err(OZ_ENFORCED_PAUSE));
    assert_eq!(w.bal(&w.a, &sp.pool), bal0);
}

#[test]
fn row22_owner_takes_the_pauser_back_under_an_arm_and_the_bond_returns() {
    // The vault's owner moves the role with its own `set_pauser`, no Guard call needed (Comet needs the Guard's
    // `forward`). The reveal cannot thaw: 1008, and the finder's bond comes back (F1's fix holds here too).
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_OZ, 6);
    w.set_pauser(&sp.pool, &w.owner.clone());
    assert!(!w.guard(&sp.guard).armed());
    w.advance(1);
    let o0 = w.bal(&w.xlm, &w.owner);
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ, &s);
    std::println!("[row22] pauser taken back under an arm: {out:?}");
    assert_eq!(out, Outcome::NotPaid(code::THAW_FAILED));
    assert_eq!((w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner)), (f0, o0), "bond back, nothing to the team");
    assert!(w.vault_paused(&sp.pool), "the Guard cannot unpause any more; the owner, now pauser, can");
}

#[test]
fn row22_owner_unpausing_under_an_arm_then_the_claim_pauses_again() {
    // F5 on the vault: the owner lifts the pause through the Guard during the arm; the proven claim pauses again
    // and reports the vault's real state. And on a vault still paused from the arm, the re-pause must succeed:
    // OZ's own `pause` fails with EnforcedPause there, which is why the vault's `pause` is a no-op when paused.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let s = w.armed(&sp.pool, EXPLOIT_OZ, 7);
    w.forward(&sp.guard, "unpause", w.v((w.sym("__self"),)));
    assert!(!w.vault_paused(&sp.pool));
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ, &s);
    assert_eq!(out, Outcome::Paid(w.terms(0).bounty, code::MAX_BPS, true));
    assert!(w.vault_paused(&sp.pool));
    let sp2 = w.spawn_vault(w.terms(BOND));
    let s2 = w.armed(&sp2.pool, EXPLOIT_OZ, 8);
    w.advance(1);
    let out2 = w.claim_armed(&sp2.pool, EXPLOIT_OZ, &s2);
    std::println!("[row22] owner unpaused under the arm: {out:?}; still paused from the arm: {out2:?}");
    assert_eq!(out2, Outcome::Paid(w.terms(0).bounty, code::MAX_BPS, true), "frozen = true: the re-pause succeeded");
}

#[test]
fn row22_squatters_guard_on_the_vault_never_reads_armed() {
    // A thief deploys a Guard on our vault in his own kit: the vault's `pauser()` names our Guard, not his, so his
    // Guard is not armed and his registration is refused. He cannot freeze or claim through it.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    let thief = w.thief.clone();
    let k = w.deploy_kit(&thief, &salt(&w.env, 61));
    let g = w.new_guard_with(
        &k.registry,
        &thief,
        &sp.pool,
        &w.oz_freeze_calls(),
        &w.oz_unfreeze_calls(),
        &w.oz_role(),
        &salt(&w.env, 62),
    );
    assert!(!w.guard(&g).armed());
    w.mint(&w.xlm, &thief, BOUNTY);
    let t = w.terms(BOND);
    w.sign(
        &thief,
        inv(&k.registry, "register", w.v((sp.pool.clone(), g.clone(), sp.verifier.clone(), w.xlm.clone(), t.clone())))
            .child(w.transfer_inv(&w.xlm, &thief, &k.registry, t.bounty)),
    );
    let r = err(w.reg_at(&k.registry).try_register(&sp.pool, &g, &sp.verifier, &w.xlm, &t));
    std::println!("[row22] squatter's Guard on the vault: register refused with {r}");
    assert_ne!(r, 0);
    assert!(!w.vault_paused(&sp.pool));
}

#[test]
fn row22_sync_ratchet_and_a_left_donation_under_an_arm_do_not_hide_the_drain() {
    // F7 on the vault: anyone books a donation with the open `sync` while paused (value far above the floor), the
    // ratchet runs, and a second donation is left unsynced for the exploit's own closing `sync`. Paid at 100%.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ_SYNC, VAULT_EXPLOIT_CAPITAL);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_OZ_SYNC, 9);
    w.advance(1);
    w.donate(&w.a, &sp.pool, 3 * VAULT_SEED);
    w.unsigned();
    w.vault(&sp.pool).sync();
    w.unsigned();
    vault_verifier::Client::new(&w.env, &sp.verifier).ratchet();
    w.donate(&w.a, &sp.pool, VAULT_SEED);
    let (v, f) = (w.vault_value(&sp), vfloor(&w, &sp));
    assert!(v == f && f >= 4 * 1_000_000_000 - 4, "the floor ratcheted to 4x the deploy-time value");
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ_SYNC, &s);
    std::println!("[row22] 300% synced + ratchet (floor {f}) + 100% left unsynced under an arm: {out:?}");
    assert_eq!(out, Outcome::Paid(w.terms(0).bounty, code::MAX_BPS, true));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0);
}

#[test]
fn row22_normal_use_and_dust_in_the_frame_are_never_paid() {
    // Normal deposits and withdrawals (the normal-use fixture) and a 1-stroop deposit by an outsider: 1002 each,
    // and a failed armed claim unpauses the vault.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(OZ_NORMAL, VAULT_EXPLOIT_CAPITAL);
    let dust = Address::generate(&w.env);
    w.vault_deposit(&sp.pool, &dust, 7);
    let s = w.armed(&sp.pool, OZ_NORMAL, 10);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, OZ_NORMAL, &s);
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool));
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, OZ_NORMAL, 11);
    std::println!("[row22] normal use in the frame, armed and sealed: {out:?}");
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
}
