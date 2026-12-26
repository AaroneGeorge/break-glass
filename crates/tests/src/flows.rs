//! Claim flows of the final API on the real Comet Wasm.
use bg_testkit::*;
use soroban_sdk::{testutils::Events as _, Bytes, BytesN};
use std::println;

#[test]
fn sealed_inline_claim_freezes_and_pays_by_loss() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let (a0, b0) = (w.bal(&w.a, &sp.pool), w.bal(&w.b, &sp.pool));
    let x0 = w.bal(&w.xlm, &w.whitehat);
    w.env.cost_estimate().budget().reset_unlimited();
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 7);
    w.report("claim_sealed(Comet exploit)");
    println!("claim_sealed: {:?}", out);
    let Outcome::Paid(amount, bps, frozen, _) = out else { panic!("not paid: {:?}", out) };
    assert!(frozen);
    assert!((10..10_000).contains(&bps));
    assert_eq!(amount, BOUNTY * bps.min(FULL_AT) as i128 / FULL_AT as i128);
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - x0, amount);
    assert_eq!((w.bal(&w.a, &sp.pool), w.bal(&w.b, &sp.pool)), (a0, b0), "the drain was in the erased frame");
    assert!(w.frozen(&sp.pool), "frozen through Comet's own set_freeze_status");
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 91).is_none(), "the same attack for real is refused");
    let r = w.registration(&sp.pool);
    assert!(r.paid);
    assert_eq!(r.escrow, BOUNTY - amount);
}

#[test]
fn armed_claim_pays_and_keeps_the_freeze() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 9);
    assert!(w.frozen(&sp.pool), "frozen by the arm");
    assert_eq!(f0 - w.bal(&w.xlm, &w.finder), BOND);
    let (a0, h0) = (w.bal(&w.a, &sp.pool), w.bal(&w.xlm, &w.whitehat));
    w.advance(1);
    w.env.cost_estimate().budget().reset_unlimited();
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    w.report("claim_armed(Comet exploit)");
    let Outcome::Paid(amount, bps, frozen, _) = out else { panic!("{:?}", out) };
    assert!(frozen && bps >= 10);
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount, "bounty to the committed payee");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back to the finder");
    assert!(w.frozen(&sp.pool));
    assert_eq!(w.bal(&w.a, &sp.pool), a0);
    assert!(w.reg().arm_of(&sp.pool).is_none());
}

#[test]
fn sealed_claim_by_address_pays_the_committed_payee() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    // An exploit that is already deployed (for attacks that need setup state), funded.
    let ex = w.env.register(EXPLOIT_COMET, ());
    w.mint(&w.a, &ex, CAPITAL);
    let s = salt(&w.env, 3);
    let h = w.reg().commitment_at(&w.whitehat, &sp.pool, &ex, &s);
    w.commit(&w.whitehat, &sp.pool, &h);
    w.advance(1);
    let x0 = w.bal(&w.xlm, &w.whitehat);
    w.unsigned();
    let out = w.reg().claim_sealed_at(&w.whitehat, &sp.pool, &ex, &s);
    let Outcome::Paid(amount, _, true, _) = out else { panic!("{:?}", out) };
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - x0, amount);
    assert_eq!(w.bal(&w.a, &ex), CAPITAL, "the exploit's run was erased");
    // The inline commitment for the same parts is a different hash (domain-separated).
    assert_ne!(h, w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
}

#[test]
fn copier_cannot_redirect_a_sealed_claim() {
    // With and without a bond: on a bonded pool the copier can also arm with the Wasm he read in the pending reveal,
    // applied before it. The reveal still settles and pays the committed payee; his arm ends with his bond back.
    for bond in [0, BOND] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(bond));
        w.fund_inline(EXPLOIT_COMET);
        let s = salt(&w.env, 4);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
        w.advance(1);
        let wasm = Bytes::from_slice(&w.env, EXPLOIT_COMET);
        let t0 = w.bal(&w.xlm, &w.thief);
        // The copier swaps in his own payee: no commitment matches.
        w.unsigned();
        assert_eq!(err(w.reg().try_claim_sealed(&w.thief, &sp.pool, &wasm, &s)), 12, "NoCommitment");
        // His own fresh commitment is too young in the same ledger.
        w.commit(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, EXPLOIT_COMET, &s));
        w.unsigned();
        assert_eq!(err(w.reg().try_claim_sealed(&w.thief, &sp.pool, &wasm, &s)), 13, "CommitTooYoung");
        if bond > 0 {
            let cs = salt(&w.env, 40);
            w.arm(&w.thief, &sp.pool, &w.commitment(&w.thief, &sp.pool, EXPLOIT_COMET, &cs));
        }
        // Resubmitting the whitehat's reveal unchanged pays the whitehat.
        let h0 = w.bal(&w.xlm, &w.whitehat);
        w.unsigned();
        let out = match w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm, &s) {
            Ok(Ok(o)) => o,
            r => panic!("bond {bond}: the whitehat's reveal was refused: {}", err(r)),
        };
        let Outcome::Paid(amount, ..) = out else { panic!("{:?}", out) };
        assert_eq!(w.bal(&w.xlm, &w.whitehat) - h0, amount);
        assert_eq!(w.bal(&w.xlm, &w.thief), t0, "bond {bond}: the copier gains nothing");
        assert!(w.reg().arm_of(&sp.pool).is_none());
    }
}

#[test]
fn commit_is_signed_never_deleted_by_others_and_bounded_in_age() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let h1 = BytesN::from_array(&w.env, &[1; 32]);
    let h2 = BytesN::from_array(&w.env, &[2; 32]);
    // A copier front-runs the whitehat's hash, then commits something else: the hash stays committed.
    w.commit(&w.thief, &sp.pool, &h1);
    w.commit(&w.whitehat, &sp.pool, &h1);
    w.commit(&w.thief, &sp.pool, &h2);
    assert!(w.reg().commit_of(&sp.pool, &h1).is_some());
    assert!(w.reg().commit_of(&sp.pool, &h2).is_some());
    // Re-committing does not refresh the age.
    let at = w.reg().commit_of(&sp.pool, &h1).unwrap().at;
    w.advance(3);
    assert_eq!(w.commit(&w.whitehat, &sp.pool, &h1), at);
    // Only on a registered, unpaid pool.
    let stranger = w.twin();
    assert_eq!(w.try_commit(&w.whitehat, &stranger, &h1), 1, "NotRegistered");
    // A reveal more than MAX_COMMIT_AGE ledgers later is refused.
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 5);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.advance(17_281);
    w.unsigned();
    let r = w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &Bytes::from_slice(&w.env, EXPLOIT_COMET), &s);
    assert!(r.is_err(), "too old (or already expired from temporary storage)");
}

#[test]
fn found_broken_freezes_and_pays_nothing() {
    // The attack runs for real on an unarmed protected pool; afterwards anyone reports it with a do-nothing
    // sealed claim: frozen at once, nothing paid, the registration stays live; the thief's next round is refused.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 80).is_some(), "the first round drains for real");
    let esc = w.bal(&w.xlm, &w.registry);
    let out = w.sealed(&w.finder, &sp.pool, HARMLESS, 81);
    assert_eq!(out, Outcome::NotPaid(1003));
    assert!(w.frozen(&sp.pool));
    assert_eq!(w.bal(&w.xlm, &w.registry), esc);
    assert!(!w.registration(&sp.pool).paid);
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 82).is_none(), "the next round meets a frozen pool");
}

#[test]
fn found_broken_under_an_arm_keeps_the_freeze_and_returns_the_bond() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 83).is_some());
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, HARMLESS, 84);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, HARMLESS, &s), Outcome::NotPaid(1003));
    assert!(w.frozen(&sp.pool), "kept frozen");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
}

#[test]
fn not_proven_armed_claim_is_slashed_and_unfrozen() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let s = w.armed(&sp.pool, HARMLESS, 3);
    let o0 = w.bal(&w.xlm, &w.owner);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, HARMLESS, &s), Outcome::NotPaid(1002));
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOND, "bond to the protocol for the downtime");
    assert!(!w.frozen(&sp.pool), "unfrozen at once");
    let h = w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s);
    assert_eq!(w.try_arm(&w.finder, &sp.pool, &h), 23, "ArmCooldown");
    w.advance(2);
    w.arm(&w.finder, &sp.pool, &h);
    assert!(w.frozen(&sp.pool));
}

#[test]
fn no_reveal_expires_slashes_and_unfreezes() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 9);
    w.unsigned();
    assert_eq!(err(w.reg().try_expire(&sp.pool)), 25, "ArmNotExpired");
    w.advance(WINDOW + 1);
    w.unsigned();
    assert_eq!(
        err(w.reg().try_claim_armed(&w.whitehat, &sp.pool, &Bytes::from_slice(&w.env, EXPLOIT_COMET), &s)),
        24,
        "ArmExpired"
    );
    let o0 = w.bal(&w.xlm, &w.owner);
    assert_eq!(w.expire(&sp.pool), BOND);
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOND);
    assert!(!w.frozen(&sp.pool));
}

#[test]
fn pin_change_under_an_arm_returns_the_bond_and_keeps_the_freeze() {
    // The protocol swaps the verifier behind a Protocol 28 executable reference while a finder's arm is open.
    let mut w = W::new();
    let (rp, sp) = crate::spoofs::behind_ref(&mut w, BOND);
    w.fund_inline(EXPLOIT_COMET);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 11);
    crate::spoofs::repoint_to_ok(&w, &rp);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    assert_eq!(out, Outcome::NotPaid(1009));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back to the finder");
    assert!(w.frozen(&sp.pool), "the pool stays frozen for the team to decide");
    let r = w.registration(&sp.pool);
    assert!(r.changed_at.is_some() && !r.paid && r.escrow == BOUNTY);
    assert!(w.reg().arm_of(&sp.pool).is_none());
    w.advance(2); // past the re-arm cooldown
    assert_eq!(
        w.try_arm(&w.finder, &sp.pool, &BytesN::from_array(&w.env, &[1; 32])),
        26,
        "PinChanged: new arms refused"
    );
}

#[test]
fn proven_with_a_failing_freeze_still_pays_and_says_so() {
    // The team took the controller back after registering: the Guard is no longer armed, the freeze call fails.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let args = w.v((w.owner.clone(),));
    w.forward(&sp.guard, "set_controller", args);
    assert!(!w.guard(&sp.guard).armed());
    w.fund_inline(EXPLOIT_COMET);
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 12);
    let Outcome::Paid(_, _, frozen, _) = out else { panic!("{:?}", out) };
    assert!(!frozen, "paid, and reported not frozen");
    assert!(!w.frozen(&sp.pool));
}

#[test]
fn two_attacks_pay_two_amounts() {
    // A5: the one-round and the two-round Comet attack on identical pools: a smaller loss, a smaller reward.
    let mut w = W::new();
    let p1 = w.spawn(w.terms(BOND));
    let p2 = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    w.fund_inline(EXPLOIT_COMET_ONE);
    // Same pool, two probes (what the SDK's probe simulates): two different codes.
    let sb = sandbox::Client::new(&w.env, &w.sandbox);
    let probe =
        |wasm: &[u8]| err(sb.try_run_inline(&p1.pool, &p1.verifier, &p1.guard, &Bytes::from_slice(&w.env, wasm)));
    let (c1, c2) = (probe(EXPLOIT_COMET_ONE), probe(EXPLOIT_COMET));
    println!("A5 probe codes: one round {c1}, two rounds {c2}");
    assert!(100_010 <= c1 && c1 < c2 && c2 <= 110_000);
    let s1 = w.armed(&p1.pool, EXPLOIT_COMET_ONE, 21);
    let s2 = w.armed(&p2.pool, EXPLOIT_COMET, 22);
    w.advance(1);
    let o1 = w.claim_armed(&p1.pool, EXPLOIT_COMET_ONE, &s1);
    let o2 = w.claim_armed(&p2.pool, EXPLOIT_COMET, &s2);
    println!("A5: one round {:?}, two rounds {:?}", o1, o2);
    let (Outcome::Paid(x1, b1, true, _), Outcome::Paid(x2, b2, true, _)) = (o1, o2) else { panic!() };
    assert_eq!((b1, b2), (c1 - 100_000, c2 - 100_000), "the claim pays what the probe measured");
    assert!(x1 < x2 && b1 < b2);
}

#[test]
fn kit_pairs_twins_and_the_attack_runner() {
    let mut w = W::new();
    let (sp, twin) = w.spawn_pair(w.terms(BOND));
    assert_eq!(w.ckit().pair_count(), 1);
    let p = w.ckit().pairs(&0, &10).get_unchecked(0);
    assert_eq!((p.protected.pool, p.twin.clone()), (sp.pool.clone(), twin.clone()));
    assert_eq!(w.comet(&twin).get_controller(), w.owner, "the twin is unprotected");
    assert_eq!(w.comet(&sp.pool).get_controller(), sp.guard);
    assert_eq!(w.ckit().runs_of(&twin), Some(0));
    // The page runs the August attack on the twin, for real, with the kit's capital.
    w.unsigned();
    let run = w.ckit().attack(&twin, &w.attack_hash);
    println!("twin run: {:?}", run);
    assert!(run.funded && run.after < run.before);
    assert!(w.bal(&w.a, &run.exploit) > CAPITAL, "the attacker is ahead");
    // "Run it again" lowers it further; at most MAX_TWIN_RUNS runs per twin.
    w.unsigned();
    let again = w.ckit().attack(&twin, &w.attack1_hash);
    assert!(again.after < run.after);
    w.unsigned();
    w.ckit().attack(&twin, &w.attack_hash);
    w.unsigned();
    assert_eq!(err(w.ckit().try_attack(&twin, &w.attack_hash)), 2, "NoRunsLeft");
    // An unapproved Wasm is refused.
    let other = w.env.deployer().upload_contract_wasm(HARMLESS);
    w.unsigned();
    assert_eq!(err(w.ckit().try_attack(&twin, &other)), 1, "NotAnAttack");
    // On the protected pool the kit gives no capital: a thief without capital gets nothing, and once armed the
    // attack fails at the first swap.
    let x = w.bal(&w.a, &w.kit);
    w.unsigned();
    assert!(w.ckit().try_attack(&sp.pool, &w.attack_hash).is_err());
    assert_eq!(w.bal(&w.a, &w.kit), x);
    // A separate twin from spawn_twin.
    let t2 = w.kit_twin();
    assert_eq!(w.ckit().runs_of(&t2), Some(0));
    assert_eq!(w.ckit().runs_of(&sp.pool), None);
}

#[test]
fn registry_lists_pools_and_factory_lists_kits() {
    let mut w = W::new();
    let a = w.spawn(w.terms(0));
    let b = w.spawn(w.terms(BOND));
    assert_eq!(w.reg().pool_count(), 2);
    assert_eq!(w.reg().pools(&0, &10), soroban_sdk::vec![&w.env, a.pool.clone(), b.pool.clone()]);
    assert_eq!(w.reg().pools(&1, &10), soroban_sdk::vec![&w.env, b.pool.clone()]);
    let f = factory::Client::new(&w.env, &w.factory);
    assert_eq!(f.kit_count(), 1);
    let other = <soroban_sdk::Address as soroban_sdk::testutils::Address>::generate(&w.env);
    w.deploy_kit(&other, &salt(&w.env, 9));
    assert_eq!(f.kit_count(), 2);
    let kits = f.kits(&0, &10);
    assert_eq!(kits.get_unchecked(0).registry, w.registry);
    assert_eq!(kits.get_unchecked(1).protocol, other);
    // Terms carry the document hash and URL.
    let r = w.registration(&a.pool);
    assert_eq!(r.terms.doc_hash, BytesN::from_array(&w.env, &[0xd0; 32]));
}

#[test]
fn events_on_register_arm_claim_expire_and_pin_change() {
    use soroban_sdk::{Symbol, TryFromVal, Val};
    let names = |w: &W| -> std::vec::Vec<std::string::String> {
        w.env
            .events()
            .all()
            .events()
            .iter()
            .filter_map(|e| {
                let soroban_sdk::xdr::ContractEventBody::V0(b) = &e.body;
                let t = b.topics.first()?;
                let v = Val::try_from_val(&w.env, t).ok()?;
                Symbol::try_from_val(&w.env, &v).ok().map(|s| s.to_string())
            })
            .collect()
    };
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    assert!(names(&w).contains(&"registered".into()), "{:?}", names(&w));
    w.armed(&sp.pool, HARMLESS, 1);
    assert!(names(&w).contains(&"armed".into()));
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert!(names(&w).contains(&"disarmed".into()));
    w.advance(3);
    w.fund_inline(EXPLOIT_COMET);
    w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 2);
    assert!(names(&w).contains(&"claimed".into()), "{:?}", names(&w));
    let mut w = W::new();
    let (rp, sp) = crate::spoofs::behind_ref(&mut w, 0);
    crate::spoofs::repoint_to_ok(&w, &rp);
    w.sealed(&w.whitehat, &sp.pool, HARMLESS, 3);
    assert!(names(&w).contains(&"pins_changed".into()), "{:?}", names(&w));
}

#[test]
fn proven_armed_claim_refreezes_if_the_owner_lifted_the_freeze() {
    // F5: the owner lifts the freeze through the Guard during the arm; the proven claim freezes again and says so.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 31);
    let args = w.v((false,));
    w.forward(&sp.guard, "set_freeze_status", args);
    assert!(!w.frozen(&sp.pool));
    w.advance(1);
    let Outcome::Paid(_, _, frozen, _) = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s) else { panic!() };
    assert!(frozen && w.frozen(&sp.pool));
}

#[test]
fn role_taken_back_during_an_arm_returns_the_bond() {
    // F1: the protocol takes the role back while armed: the thaw fails (1008) and the bond goes back to the
    // finder; the same at expiry.
    for expire in [false, true] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(BOND));
        let f0 = w.bal(&w.xlm, &w.finder);
        let s = w.armed(&sp.pool, EXPLOIT_COMET, 32);
        let args = w.v((w.owner.clone(),));
        w.forward(&sp.guard, "set_controller", args);
        let o0 = w.bal(&w.xlm, &w.owner);
        if expire {
            w.advance(WINDOW + 1);
            assert_eq!(w.expire(&sp.pool), BOND);
        } else {
            w.advance(1);
            assert_eq!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::NotPaid(1008));
        }
        assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back (expire: {expire})");
        assert_eq!(w.bal(&w.xlm, &w.owner), o0);
        assert!(w.reg().arm_of(&sp.pool).is_none());
    }
}

/// `frozen` of the last `claimed` event, decoded from the event's data map.
fn claimed_frozen(w: &W) -> bool {
    use soroban_sdk::{Map, Symbol, TryFromVal, Val};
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
    bool::try_from_val(&w.env, &m.get(Symbol::new(&w.env, "frozen")).unwrap()).unwrap()
}

#[test]
fn pin_change_under_an_arm_publishes_the_real_freeze_state() {
    // Review finding 4: the pin-changed path under an arm published frozen = true without checking.
    // (a) The owner lifted the freeze during the arm: the claim freezes again and says so.
    let mut w = W::new();
    let (rp, sp) = crate::spoofs::behind_ref(&mut w, BOND);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 41);
    let args = w.v((false,));
    w.forward(&sp.guard, "set_freeze_status", args);
    assert!(!w.frozen(&sp.pool));
    crate::spoofs::repoint_to_ok(&w, &rp);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::NotPaid(1009));
    assert!(claimed_frozen(&w), "published frozen");
    assert!(w.frozen(&sp.pool), "and the pool is frozen again");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back to the finder");

    // (b) The owner took the role back during the arm: the Registry holds no freeze, so it publishes false.
    let mut w = W::new();
    let (rp, sp) = crate::spoofs::behind_ref(&mut w, BOND);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 42);
    let args = w.v((w.owner.clone(),));
    w.forward(&sp.guard, "set_controller", args);
    assert!(!w.guard(&sp.guard).armed());
    crate::spoofs::repoint_to_ok(&w, &rp);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::NotPaid(1009));
    assert!(!claimed_frozen(&w), "published not frozen: the Guard no longer holds the role");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back to the finder");
}

#[test]
fn found_broken_under_an_arm_refreezes_if_the_owner_lifted_the_freeze() {
    // The same rule on the FoundBroken path: published `frozen` is what is true after the claim.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 85).is_some());
    let s = w.armed(&sp.pool, HARMLESS, 86);
    let args = w.v((false,));
    w.forward(&sp.guard, "set_freeze_status", args);
    assert!(!w.frozen(&sp.pool));
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, HARMLESS, &s), Outcome::NotPaid(1003));
    assert!(claimed_frozen(&w) && w.frozen(&sp.pool), "frozen again, and published so");
}

// ------------------------------------------------------------------------------- F7: the loss is measured in-frame

/// Lift `sp`'s value as in the repro of finding F7: anyone sends 3.5% of token B (the 80% side) to
/// the pool and calls the open `gulp`, which works while the pool is frozen. Returns (value before, after).
fn lift_by_donate_and_gulp(w: &W, sp: &Spawned) -> (i128, i128) {
    let v0 = w.value(sp);
    let d = w.comet(&sp.pool).get_balance(&w.b) * 35 / 1000;
    w.donate(&w.b, &sp.pool, d);
    w.gulp(&sp.pool, &w.b);
    (v0, w.value(sp))
}

#[test]
fn f7_armed_donate_and_gulp_then_the_real_exploit_is_paid_and_stays_frozen() {
    // The repro of finding F7 (objection 1): arm (bond 20), advance one ledger, any address sends
    // 3.5% of token B and calls gulp, then claim_armed(EXPLOIT_COMET). On de6d3e5 this gave NotPaid(1002): bond
    // to the protocol, pool unfrozen, and run_for_real then drained it. Now: Paid, frozen, bond back.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let (f0, o0) = (w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner));
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 9);
    w.advance(1);
    let (v0, v1) = lift_by_donate_and_gulp(&w, &sp);
    assert!(w.frozen(&sp.pool), "gulp works while frozen and leaves the freeze");
    let floor = verifier::Client::new(&w.env, &sp.verifier).floor();
    println!("F7 armed: value {v0} -> {v1} after donate + gulp, floor {floor}");
    assert!(bg_iface::loss_bps(v1, floor) > 250, "the floor now lags the value by more than the attack takes");
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
    println!("F7 armed: {out:?}");
    let Outcome::Paid(amount, bps, frozen, _) = out else { panic!("a real exploit was not paid: {out:?}") };
    assert!(frozen && bps >= 10 && amount == bg_iface::payout(BOUNTY, bps, FULL_AT));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back to the finder");
    assert_eq!(w.bal(&w.xlm, &w.owner), o0, "the protocol got no bond");
    assert!(w.frozen(&sp.pool), "still frozen");
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 91).is_none(), "the same exploit for real is refused");
}

#[test]
fn a_donation_between_arm_and_reveal_can_slash_an_armed_finder() {
    // A known limit (docs/threat-model.md, "Changes between arm and reveal"): Comet's freeze blocks swaps and joins,
    // not token transfers or `gulp`, and the arm hash fixes the exploit, so anyone can change the reserves after
    // the arm. A donation of 3,000 TUSDC to the 1,000 TUSDC demo pool leaves the fixed exploit (2,000 TUSDC of
    // capital) unable to cause a loss: NotPaid(1002), the bond goes to the protocol. 1,000 TUSDC still pays. The
    // clients simulate the reveal first and refuse to send a 1002 (sdk claimVerdict), which keeps the exploit
    // private but cannot save the bond.
    for (donation, paid) in [(1_000 * U, true), (3_000 * U, false)] {
        let mut w = W::new();
        let sp = w.spawn(w.terms(BOND));
        w.fund_inline(EXPLOIT_COMET);
        let (f0, o0) = (w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner));
        let s = w.armed(&sp.pool, EXPLOIT_COMET, 9);
        w.donate(&w.a, &sp.pool, donation);
        w.advance(1);
        let out = w.claim_armed(&sp.pool, EXPLOIT_COMET, &s);
        println!("donation of {} TUSDC between arm and reveal: {out:?}", donation / U);
        if paid {
            assert!(matches!(out, Outcome::Paid(_, _, true, _)), "{out:?}");
            assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
        } else {
            assert_eq!(out, Outcome::NotPaid(1002));
            assert_eq!(w.bal(&w.xlm, &w.finder), f0 - BOND, "the finder lost the bond");
            assert_eq!(w.bal(&w.xlm, &w.owner), o0 + BOND, "to the protocol");
        }
    }
}

#[test]
fn f7_sealed_donate_and_gulp_then_the_real_exploit_pays_the_real_loss() {
    // The same repro without an arm: the same lift, then a sealed claim. On de6d3e5: NotPaid(1002) while the real
    // run takes pool A from 1,000 to 885.44. Now the claim pays exactly the loss the real run causes on a twin.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let twin = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    lift_by_donate_and_gulp(&w, &sp);
    let (_, t1) = lift_by_donate_and_gulp(&w, &twin);
    assert_eq!(w.value(&sp), t1, "identical pools");
    let out = w.sealed(&w.whitehat, &sp.pool, EXPLOIT_COMET, 7);
    assert!(w.run_for_real(EXPLOIT_COMET, &twin.pool, 92).is_some(), "the twin is drained for real");
    let lost = bg_iface::loss_bps(t1, w.value(&twin));
    let units = |x: i128| x as f64 / U as f64;
    println!(
        "F7 sealed: {out:?}; real run on the twin: pool A {:.2} -> {:.2}, {lost} bps",
        units(POOL_A),
        units(w.bal(&w.a, &twin.pool))
    );
    assert_eq!(out, Outcome::Paid(bg_iface::payout(BOUNTY, lost, FULL_AT), lost, true, true));
}
