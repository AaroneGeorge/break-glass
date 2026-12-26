//! Rows 32 to 34: findings F17 to F19, found in review.
//!
//! - Row 32 (F17): a copier who sees the Wasm of a pending sealed reveal arms the
//!   pool first with his own payee, so the reveal was refused (`Armed`, 21) and his own reveal a ledger later was
//!   paid. Every earlier copier test used `bond = 0`, where arming is off. A sealed claim whose commitment is no
//!   newer than the open arm now settles anyway: it pays its committed payee and the arm ends `Superseded`, bond
//!   back, no strike. A commitment made after the arm is still refused, so an honest arm keeps its priority.
use bg_iface::code;
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, Address, Bytes, BytesN};
use std::println;

fn wasm_of(w: &W, wasm: &[u8]) -> Bytes {
    Bytes::from_slice(&w.env, wasm)
}

/// The copier's arm: his own payee, the Wasm he read in the pending reveal, his own salt. The test sends it before
/// the reveal it copies, as a copier whose transaction the network applies first.
fn copier_arms(w: &W, copier: &Address, pool: &Address, wasm: &[u8], n: u8) -> BytesN<32> {
    let s = salt(&w.env, n);
    w.arm(copier, pool, &w.commitment(copier, pool, wasm, &s));
    s
}

/// A claim's result, or the Registry error that refused it (as a panic message the report can show).
fn settled(
    r: Result<Result<Outcome, soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
) -> Outcome {
    match r {
        Ok(Ok(o)) => o,
        other => panic!("the first discloser's claim was refused: Registry error {}", err(other)),
    }
}

// ------------------------------------------------------------------------------------------------ row 32 (F17)

#[test]
fn row32_a_copier_who_arms_first_cannot_take_a_sealed_claim() {
    // The repro of finding F17. W::new(); spawn(terms(BOND)); commit; advance(1); the thief arms with the finder's
    // Wasm; the finder's claim_sealed; advance(1); the thief's claim_armed. On 57032af: the finder got 21 then 3.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 3);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    let copier = w.thief.clone();
    let (c0, h0) = (w.bal(&w.xlm, &copier), w.bal(&w.xlm, &w.whitehat));
    let cs = copier_arms(&w, &copier, &sp.pool, EXPLOIT_COMET, 40);
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &s));
    println!("[row32] the finder's sealed claim after a copier armed first: {out:?}");
    let Outcome::Paid(amount, ..) = out else { panic!("not paid: {out:?}") };
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount, "the first to disclose is paid");
    assert_eq!(w.bal(&w.xlm, &copier), c0, "the copier: bond out, bond back, nothing more");
    assert!(w.reg().arm_of(&sp.pool).is_none(), "the copier's arm ended");
    assert!(w.frozen(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Proven, "the pool stays frozen under a hold");
    w.advance(1);
    w.unsigned();
    let r = w.reg().try_claim_armed(&copier, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &cs);
    assert_eq!(err(r), 3, "his own reveal a ledger later: AlreadyPaid");
    assert_eq!(w.bal(&w.xlm, &copier), c0);
}

#[test]
fn row32_a_copier_who_arms_first_cannot_take_a_claim_by_address() {
    // A claim by address: the exploit is deployed before the claim, so its Wasm is public from then on. The
    // copier arms with it inline (his in-claim address funded) before the finder's reveal: in the next ledger, and
    // in the very ledger of the finder's commitment.
    for same_ledger in [false, true] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(BOND));
        w.fund_inline(EXPLOIT_COMET);
        let ex = w.env.register(EXPLOIT_COMET, ());
        w.mint(&w.a, &ex, CAPITAL);
        let copier = w.thief.clone();
        let c0 = w.bal(&w.xlm, &copier);
        let s = salt(&w.env, 4);
        if same_ledger {
            copier_arms(&w, &copier, &sp.pool, EXPLOIT_COMET, 41);
        }
        w.commit(&w.whitehat, &sp.pool, &w.reg().commitment_at(&w.whitehat, &sp.pool, &ex, &s));
        w.advance(1);
        if !same_ledger {
            copier_arms(&w, &copier, &sp.pool, EXPLOIT_COMET, 41);
        }
        let h0 = w.bal(&w.xlm, &w.whitehat);
        w.unsigned();
        let out = settled(w.reg().try_claim_sealed_at(&w.whitehat, &sp.pool, &ex, &s));
        let Outcome::Paid(amount, ..) = out else { panic!("not paid: {out:?}") };
        assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount, "same ledger {same_ledger}: the committed payee");
        assert_eq!(w.bal(&w.xlm, &copier), c0, "same ledger {same_ledger}: the copier gains nothing");
        assert_eq!(w.bal(&w.a, &ex), CAPITAL, "the by-address run was erased");
    }
}

#[test]
fn row32_a_copier_who_sees_an_armed_reveal_gets_nothing() {
    // Freeze first, bonded: the copier reads the Wasm in the pending claim_armed. He cannot arm (one arm at a time),
    // cannot reveal it for himself (his payee is not in the hash), and his own commitment is too young; after the
    // reveal lands the registration is paid.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 5);
    w.advance(1);
    let copier = w.thief.clone();
    let c0 = w.bal(&w.xlm, &copier);
    let cs = salt(&w.env, 42);
    let ch = w.commitment(&copier, &sp.pool, EXPLOIT_COMET, &cs);
    assert_eq!(w.try_arm(&copier, &sp.pool, &ch), 21, "Armed: one arm at a time");
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_armed(&copier, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &s)), 12, "NoCommitment");
    w.commit(&copier, &sp.pool, &ch);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&copier, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &cs)), 13, "too young");
    let h0 = w.bal(&w.xlm, &w.whitehat);
    let Outcome::Paid(amount, ..) = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s) else { panic!() };
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount);
    w.advance(1);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&copier, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &cs)), 3, "AlreadyPaid");
    assert_eq!(w.bal(&w.xlm, &copier), c0, "the copier never posted a bond and gained nothing");
}

#[test]
fn row32_the_protocol_cannot_dodge_paying_by_arming_from_a_second_account() {
    // The same move by the protocol itself: a second account it funds arms with the finder's Wasm, to take its own
    // bounty back. The finder is paid; the second account only gets its bond back.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let second = Address::generate(&w.env);
    w.mint(&w.xlm, &second, 10_000 * U);
    let s = salt(&w.env, 6);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    let (o0, x0) = (w.bal(&w.xlm, &w.owner), w.bal(&w.xlm, &second));
    copier_arms(&w, &second, &sp.pool, EXPLOIT_COMET, 43);
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &s));
    assert!(matches!(out, Outcome::Paid(..)), "{out:?}");
    assert_eq!((w.bal(&w.xlm, &w.owner), w.bal(&w.xlm, &second)), (o0, x0), "no bond to the protocol, none kept");
}

#[test]
fn row32_an_arm_older_than_the_commitment_keeps_its_priority() {
    // The rule cuts both ways. A commitment made after an honest arm is refused while it is open (the arm's hash
    // was public first), and the arm's reveal pays. A commitment made in the arm's own ledger came before anything
    // of the arm's exploit was public, so it settles.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    w.fund_inline(EXPLOIT_COMET_ONE);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 7);
    w.advance(1);
    let ls = salt(&w.env, 44);
    w.commit(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, EXPLOIT_COMET_ONE, &ls));
    w.advance(1);
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_sealed(&w.thief, &sp.pool, &wasm_of(&w, EXPLOIT_COMET_ONE), &ls)), 21, "Armed");
    assert!(matches!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::Paid(..)), "the arm's reveal pays");

    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    w.fund_inline(EXPLOIT_COMET_ONE);
    let ls = salt(&w.env, 45);
    w.commit(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, EXPLOIT_COMET_ONE, &ls));
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 8);
    w.advance(1);
    let t0 = w.bal(&w.xlm, &w.thief);
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.thief, &sp.pool, &wasm_of(&w, EXPLOIT_COMET_ONE), &ls));
    let Outcome::Paid(amount, ..) = out else { panic!("{out:?}") };
    assert_eq!(w.bal(&w.xlm, &w.thief) - t0, amount, "the commitment of the arm's own ledger settles");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "the superseded arm's bond went back");
    w.unsigned();
    assert_eq!(err(w.reg().try_claim_armed(&w.whitehat, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &s)), 3, "AlreadyPaid");
}

#[test]
fn row32_a_superseded_arm_adds_no_strike_and_leaves_no_grace() {
    // On the grace terms: the superseded arm's freeze is locked as Proven (only the owner lifts it), it never
    // becomes a grace hold, and the next registration's arm costs the base bond.
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 9);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    copier_arms(&w, &w.thief.clone(), &sp.pool, EXPLOIT_COMET, 46);
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &s));
    assert!(matches!(out, Outcome::Paid(..)), "{out:?}");
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Proven, "a hold, never a grace");
    assert_eq!(w.registration(&sp.pool).strikes, 0, "Superseded adds no strike");
    w.advance(GRACE + 1);
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 31, "NotInGrace: nobody but the owner lifts it");
    assert!(w.frozen(&sp.pool));
}

#[test]
fn row32_a_copier_who_arms_first_on_the_oz_vault_gains_nothing() {
    // The second pool shape: the copier's arm pauses the vault; the finder's sealed reveal thaws it inside the
    // frame, proves the drain, pays, and the vault stays paused (Proven).
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let s = salt(&w.env, 10);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_OZ, &s));
    w.advance(1);
    let copier = w.thief.clone();
    let c0 = w.bal(&w.xlm, &copier);
    copier_arms(&w, &copier, &sp.pool, EXPLOIT_OZ, 47);
    assert!(w.vault_paused(&sp.pool), "the copier's arm paused the vault");
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm_of(&w, EXPLOIT_OZ), &s));
    assert!(matches!(out, Outcome::Paid(..)), "{out:?}");
    assert_eq!(w.bal(&w.xlm, &copier), c0);
    assert!(w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Proven);
}

#[test]
fn row32_an_older_sealed_claim_that_proves_nothing_leaves_the_arm_alone() {
    // An older commitment of the do-nothing Wasm settles under the arm as NotPaid(1002) and changes nothing: the arm
    // stays open with its own freeze, and its reveal pays as usual.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let hs = salt(&w.env, 48);
    w.commit(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, HARMLESS, &hs));
    w.advance(1);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 11);
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.thief, &sp.pool, &wasm_of(&w, HARMLESS), &hs));
    assert_eq!(out, Outcome::NotPaid(1002));
    assert!(w.reg().arm_of(&sp.pool).is_some(), "the arm is still open");
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Arm);
    w.advance(1);
    assert!(matches!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::Paid(..)));
}

#[test]
fn row32_a_copier_who_cannot_take_his_bond_back_cannot_block_the_sealed_claim() {
    // The repro of finding F20, found in review of the F17 fix: the copier arms first, then makes his account unable
    // to receive (a trustline removed, an account merged; here the issuer deauthorizes it). Ending his arm returns his bond, and
    // a refund that failed made the whole sealed claim fail, with its Wasm now public. The bond joins the pool's
    // escrow instead.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 12);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    let copier = w.thief.clone();
    let c0 = w.bal(&w.xlm, &copier);
    copier_arms(&w, &copier, &sp.pool, EXPLOIT_COMET, 49);
    w.cannot_receive(&copier);
    let (h0, e0) = (w.bal(&w.xlm, &w.whitehat), w.registration(&sp.pool).escrow);
    w.unsigned();
    let out = settled(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm_of(&w, EXPLOIT_COMET), &s));
    let Outcome::Paid(amount, ..) = out else { panic!("not paid: {out:?}") };
    println!("[row32] a copier who cannot receive his bond back: the sealed claim {out:?}");
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount, "the first to disclose is paid");
    assert!(w.reg().arm_of(&sp.pool).is_none(), "the copier's arm ended");
    assert_eq!(w.registration(&sp.pool).escrow, e0 - amount + BOND, "his bond joined the escrow");
    assert_eq!(w.bal(&w.xlm, &copier), c0 - BOND, "and he lost it");
}

#[test]
fn row32_an_expire_whose_finder_cannot_receive_the_bond_still_ends_the_arm() {
    // RoleLost returns the bond: a finder who cannot receive it made `expire` fail for good, and the open arm kept
    // refusing every newer commitment. The bond joins the escrow and the arm ends.
    let mut w = W::new();
    let sp = w.spawn_role_vault(w.terms_grace(BOND));
    let _ = w.armed(&sp.pool, HARMLESS, 50);
    w.set_role(&sp.pool, &sp.guard, false);
    w.cannot_receive(&w.finder.clone());
    let e0 = w.registration(&sp.pool).escrow;
    w.advance(WINDOW + 1);
    w.unsigned();
    assert!(w.reg().try_expire(&sp.pool).is_ok(), "expire ends the arm");
    assert!(w.reg().arm_of(&sp.pool).is_none());
    assert_eq!(w.registration(&sp.pool).escrow, e0 + BOND, "the bond joined the escrow");
}

// ------------------------------------------------------------------------------------------------ row 33 (F18)

/// A field of the last `claimed` event, decoded from the event's data map.
fn claimed_bool(w: &W, field: &str) -> bool {
    use soroban_sdk::{testutils::Events as _, Map, Symbol, TryFromVal, Val};
    let all = w.env.events().all();
    let e = all
        .events()
        .iter()
        .rev()
        .find(|e| {
            let soroban_sdk::xdr::ContractEventBody::V0(b) = &e.body;
            b.topics
                .first()
                .and_then(|t| Val::try_from_val(&w.env, t).ok())
                .and_then(|v| Symbol::try_from_val(&w.env, &v).ok())
                == Some(Symbol::new(&w.env, "claimed"))
        })
        .expect("a claimed event");
    let soroban_sdk::xdr::ContractEventBody::V0(b) = &e.body;
    let data = Val::try_from_val(&w.env, &b.data).unwrap();
    let m: Map<Symbol, Val> = Map::try_from_val(&w.env, &data).unwrap();
    bool::try_from_val(&w.env, &m.get(Symbol::new(&w.env, field)).expect("the field")).unwrap()
}

#[test]
fn row33_the_freeze_blocks_the_comet_attack_on_every_claim_path() {
    // Sealed inline, by address and armed: after the proof, the same exploit runs again against the pool frozen
    // (Comet's set_freeze_status) and proves nothing there.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 12);
    w.report("row33 Comet sealed claim with the freeze check");
    println!("[row33] Comet sealed: {out:?}");
    assert!(matches!(out, Outcome::Paid(_, _, true, true)), "{out:?}");
    assert!(claimed_bool(&w, "freeze_blocks"), "the event says the freeze blocks it");

    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let ex = w.env.register(EXPLOIT_COMET, ());
    w.mint(&w.a, &ex, CAPITAL);
    let s = salt(&w.env, 13);
    w.commit(&w.whitehat, &sp.pool, &w.reg().commitment_at(&w.whitehat, &sp.pool, &ex, &s));
    w.advance(1);
    w.unsigned();
    let out = w.reg().claim_sealed_at(&w.whitehat, &sp.pool, &ex, &s);
    assert!(matches!(out, Outcome::Paid(_, _, true, true)), "by address: {out:?}");
    assert_eq!(w.bal(&w.a, &ex), CAPITAL, "both frames rolled back");

    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 14);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    w.report("row33 Comet armed claim with the freeze check");
    assert!(matches!(out, Outcome::Paid(_, _, true, true)), "armed: {out:?}");
    assert!(claimed_bool(&w, "freeze_blocks"));
}

#[test]
fn row33_the_pause_blocks_the_oz_vault_attacks() {
    // The OZ vault's pause covers deposit, withdraw and redeem: the share-price attack and the canary theft both
    // prove nothing against the paused vault.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(0));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_OZ, 15);
    w.report("row33 OZ vault sealed claim with the freeze check");
    println!("[row33] OZ vault sealed: {out:?}");
    assert!(matches!(out, Outcome::Paid(_, _, true, true)), "{out:?}");
    assert!(claimed_bool(&w, "freeze_blocks"));

    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_noauth::WASM, w.terms(BOND));
    let steal = with_victim(OZ_STEAL, &sp.verifier);
    let s = w.armed(&sp.pool, &steal, 16);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, &steal, &s);
    w.report("row33 OZ no-auth vault armed claim with the freeze check");
    assert_eq!(out, Outcome::Paid(BOUNTY, code::MAX_BPS, true, true));
}

#[test]
fn row33_a_vault_whose_pause_leaves_exits_open_is_paid_and_reported_not_blocked() {
    // The same canary theft on a vault that keeps withdraw open during a pause: the exploit takes the canary as
    // well while frozen. The bounty is paid all the same, and the outcome and the event say the freeze does not
    // block this attack; the pool is still frozen (the Guard paused it), which here does not protect it.
    for armed in [false, true] {
        let mut w = W::new();
        let sp = w.spawn_vault_of(oz_exit::WASM, w.terms(if armed { BOND } else { 0 }));
        let steal = with_victim(OZ_STEAL, &sp.verifier);
        let out = if armed {
            let s = w.armed(&sp.pool, &steal, 17);
            w.advance(1);
            w.claim_armed(&sp.pool, &steal, &s)
        } else {
            w.sealed(&w.whitehat, &sp.pool, &steal, 17)
        };
        println!("[row33] open-exit vault, armed {armed}: {out:?}");
        assert_eq!(out, Outcome::Paid(BOUNTY, code::MAX_BPS, true, false), "armed {armed}");
        assert!(!claimed_bool(&w, "freeze_blocks"), "the event says the freeze does not block it");
        assert!(w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Proven);
        // Outside the claim: the paused vault still lets the theft through, as the check said.
        let thief_steal = with_victim(OZ_STEAL, &sp.verifier);
        assert!(w.try_run_for_real(&thief_steal, &sp.pool, 18).is_ok(), "the pause does not stop it");
    }
}

#[test]
fn row33_nothing_proven_means_no_freeze_check_and_freeze_blocks_false() {
    // The check runs only after a proven loss; a claim that proves nothing reports freeze_blocks false (read it
    // with loss_bps > 0) and costs no second frame.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    assert_eq!(w.sealed(&w.whitehat, &sp.pool, HARMLESS, 19), Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!claimed_bool(&w, "freeze_blocks"));
    w.report("row33 a sealed claim that proves nothing (one frame)");
}

#[test]
fn row33_a_guard_that_lost_the_role_cannot_freeze_so_freeze_blocks_is_false() {
    // The team took the controller back after registering: the claim pays (frozen false, as before) and the check
    // cannot freeze the pool in its frame (1010), so it does not claim the freeze would have blocked anything.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let args = w.v((w.owner.clone(),));
    w.forward(&sp.guard, "set_controller", args);
    w.fund_inline(EXPLOIT_COMET);
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 20);
    assert!(matches!(out, Outcome::Paid(_, _, false, false)), "{out:?}");
    assert!(!claimed_bool(&w, "freeze_blocks"));
}

// ------------------------------------------------------------------------------------------------ row 34 (F19)

/// The demo deployment's arm terms: a window of 12 ledgers and a grace of 720.
fn demo_terms(w: &W) -> Terms {
    Terms { arm_window: 12, grace_ledgers: 720, ..w.terms(BOND) }
}

/// A junk arm by the thief, at the bond the Registry asks for now; the Registry's error code if refused.
fn junk_arm(w: &W, pool: &Address, n: u8) -> Result<i128, u32> {
    let bond = w.bond_of(pool);
    let h = BytesN::from_array(&w.env, &[n; 32]);
    w.sign(&w.thief, w.arm_inv(&w.thief, pool, &h, bond));
    match w.reg().try_arm(&w.thief, pool, &h) {
        Ok(Ok(_)) => Ok(bond),
        r => Err(err(r)),
    }
}

#[test]
fn row34_arms_can_hold_a_pool_for_at_most_the_budget_in_a_day() {
    // A griefer arms junk on the demo terms and lets each arm expire, then ends the grace as soon as he may. Five
    // arms fit the budget of 4,320 ledgers (5 x 733: window, grace and the ledger after); the sixth is refused
    // (ArmBudget, 33) until the period ends.
    // On 57032af the sixth arm, and every one after, was taken: a near-permanent freeze for a doubling bond.
    let mut w = W::new();
    let sp = w.spawn(demo_terms(&w));
    let t0 = w.env.ledger().sequence();
    let (mut arms, mut frozen, mut paid) = (0u32, 0u32, 0i128);
    let refused = loop {
        let start = w.env.ledger().sequence();
        match junk_arm(&w, &sp.pool, 70 + arms as u8) {
            Ok(bond) => paid += bond,
            Err(code) => break code,
        }
        arms += 1;
        w.advance(12 + 1);
        w.expire(&sp.pool);
        let until = w.guard(&sp.guard).grace_until();
        w.advance(until - w.env.ledger().sequence() + 1);
        w.unsigned();
        assert!(w.reg().end_grace(&sp.pool));
        frozen += w.env.ledger().sequence() - 1 - start;
        w.advance(2);
        assert!(arms < 20, "arms never refused");
    };
    let spent = w.env.ledger().sequence() - t0;
    println!("[row34] demo terms: {arms} arms then error {refused}; frozen {frozen} of {spent} ledgers; bonds {paid}");
    assert_eq!((arms, refused), (5, 33), "five arms, then ArmBudget");
    assert!(frozen <= 4_320, "at most the budget frozen by arms: {frozen}");
    assert_eq!(paid, BOND * (1 + 2 + 4 + 8 + 16), "each slashed arm doubled the next bond");
    // A sealed claim needs no arm and is still paid while the budget is spent.
    w.fund_inline(EXPLOIT_COMET);
    assert!(matches!(w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 21), Outcome::Paid(..)));
}

#[test]
fn row34_the_budget_comes_back_when_the_period_ends_without_the_owner() {
    let mut w = W::new();
    let sp = w.spawn(demo_terms(&w));
    let t0 = w.env.ledger().sequence();
    for i in 0..5u8 {
        junk_arm(&w, &sp.pool, 80 + i).expect("fits the budget");
        w.advance(12 + 720 + 1);
        w.expire(&sp.pool);
        assert!(!w.frozen(&sp.pool), "an expire after the window and the grace lifts at once");
        w.advance(2);
    }
    assert_eq!(junk_arm(&w, &sp.pool, 90), Err(33), "ArmBudget");
    let b = w.reg().arm_budget(&sp.pool);
    assert_eq!(b, Budget { left: 4_320 - 5 * 733, resets_at: t0 + 17_280 });
    w.advance(b.resets_at - w.env.ledger().sequence());
    let b = w.reg().arm_budget(&sp.pool);
    assert_eq!(b.left, 4_320, "a new period");
    junk_arm(&w, &sp.pool, 91).expect("a new period: arms are taken again");
}

#[test]
fn row34_an_expire_after_the_window_and_the_grace_lifts_the_freeze_at_once() {
    // The grace of an expiry counts from the window's end, so a late expire adds no hold of its own. On 57032af it
    // started a full grace at the expire: anyone who waited could not lift it, and the hold had no bound.
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    junk_arm(&w, &sp.pool, 100).unwrap();
    w.advance(WINDOW + GRACE + 1);
    w.expire(&sp.pool);
    assert!(!w.frozen(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Nobody, "lifted at once");
    assert_eq!(w.registration(&sp.pool).strikes, 1, "still a strike");
}

#[test]
fn row34_an_expire_on_the_last_grace_ledger_still_holds_through_it() {
    // The grace lasts through its last ledger (`end_grace` is accepted after it), so an expiry landing on that
    // ledger holds the pool through it too. Found in review: it lifted the freeze a ledger early.
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    let t0 = w.env.ledger().sequence();
    junk_arm(&w, &sp.pool, 102).unwrap();
    w.advance(WINDOW + GRACE);
    assert_eq!(w.env.ledger().sequence(), t0 + WINDOW + GRACE);
    w.expire(&sp.pool);
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Grace, "held through the grace's last ledger");
    assert_eq!(w.guard(&sp.guard).grace_until(), t0 + WINDOW + GRACE);
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 32, "GraceNotOver on that ledger");
    w.advance(1);
    w.unsigned();
    assert!(w.reg().end_grace(&sp.pool), "anyone ends it on the next");
}

#[test]
fn row34_an_expire_inside_the_grace_holds_only_to_the_window_end_plus_the_grace() {
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    let t0 = w.env.ledger().sequence();
    junk_arm(&w, &sp.pool, 101).unwrap();
    w.advance(WINDOW + 10);
    w.expire(&sp.pool);
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Grace);
    assert_eq!(w.guard(&sp.guard).grace_until(), t0 + WINDOW + GRACE, "from the window's end, not from the expire");
}

#[test]
fn row34_bonded_terms_whose_one_arm_does_not_fit_the_budget_or_bond_too_low_are_refused() {
    // With a bond, arm_window + grace_ledgers + 1 must fit in the budget (4,320), and the bond must be at least 1% of
    // the bounty. Without one, arming is off and a grace up to MAX_GRACE_LEDGERS is still taken.
    let mut w = W::new();
    let base = w.terms(BOND);
    let cases = [
        (Terms { arm_window: 12, grace_ledgers: 4_308, ..base.clone() }, 30),
        (Terms { arm_window: 4_320, grace_ledgers: 0, ..base.clone() }, 30),
        (Terms { arm_window: 720, grace_ledgers: 17_280, ..base.clone() }, 30),
        (Terms { arm_window: 12, grace_ledgers: 4_307, ..base.clone() }, 0),
        (Terms { arm_window: 4_319, grace_ledgers: 0, ..base.clone() }, 0),
        (Terms { bond: 0, arm_window: 12, grace_ledgers: 17_280, ..base.clone() }, 0),
        // The bond is at least 1% of the bounty (MIN_BOND_BPS): 5 U on a 500 U bounty is taken, a stroop less is not.
        (Terms { bond: BOUNTY / 100, ..base.clone() }, 0),
        (Terms { bond: BOUNTY / 100 - 1, ..base.clone() }, 19),
        (Terms { bond: 1, ..base.clone() }, 19),
    ];
    for (i, (t, want)) in cases.into_iter().enumerate() {
        let pool = w.twin();
        let v = w.comet_verifier(&pool);
        let g = w.new_guard_in(&w.registry, &w.owner, &pool, true, &salt(&w.env, 110 + i as u8));
        w.set_controller(&pool, &w.owner, &g);
        let (reg, xlm) = (w.registry.clone(), w.xlm.clone());
        if want == 0 {
            w.register_in(&reg, &pool, &g, &v, &xlm, &t);
        } else {
            let got = w.try_register_in(&reg, &pool, &g, &v, &xlm, &t);
            assert_eq!(got, want, "window {} grace {} bond {}", t.arm_window, t.grace_ledgers, t.bond);
        }
    }
}
