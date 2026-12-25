//! The auth matrix in enforcing mode: one negative test per "must not" in docs/API.md. Every call here carries only
//! the signatures named; a missing or wrong signer must fail with an auth error and change nothing.
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, Address, Bytes, BytesN, Symbol};

#[test]
fn auth_new_guard_needs_the_owner() {
    let mut w = W::new();
    let pool = w.twin();
    let (owner, thief) = (w.owner.clone(), w.thief.clone());
    let s = salt(&w.env, 1);
    let args = w.v((owner.clone(), pool.clone(), w.freeze_calls(), w.unfreeze_calls(), w.role(), s.clone()));
    // The thief signs a Guard in the owner's name.
    w.sign(&thief, inv(&w.registry, "new_guard", args.clone()));
    assert!(auth_err(w.reg().try_new_guard(&owner, &pool, &w.freeze_calls(), &w.unfreeze_calls(), &w.role(), &s)));
    w.unsigned();
    assert!(auth_err(w.reg().try_new_guard(&owner, &pool, &w.freeze_calls(), &w.unfreeze_calls(), &w.role(), &s)));
    // The owner can.
    w.sign(&owner, inv(&w.registry, "new_guard", args));
    w.reg().new_guard(&owner, &pool, &w.freeze_calls(), &w.unfreeze_calls(), &w.role(), &s);
}

#[test]
fn auth_register_needs_the_protocol() {
    let mut w = W::new();
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    let g = w.new_guard_in(&w.registry, &w.owner, &pool, true, &salt(&w.env, 2));
    w.set_controller(&pool, &w.owner, &g);
    let t = w.terms(BOND);
    let args = w.v((pool.clone(), g.clone(), v.clone(), w.xlm.clone(), t.clone()));
    // A stranger signing the same tree with his own escrow.
    w.sign(
        &w.thief,
        inv(&w.registry, "register", args.clone()).child(w.transfer_inv(&w.xlm, &w.thief, &w.registry, BOUNTY)),
    );
    assert!(auth_err(w.reg().try_register(&pool, &g, &v, &w.xlm, &t)));
    w.unsigned();
    assert!(auth_err(w.reg().try_register(&pool, &g, &v, &w.xlm, &t)));
    // Signed for register but not for the escrow transfer.
    w.sign(&w.owner, inv(&w.registry, "register", args));
    assert!(auth_err(w.reg().try_register(&pool, &g, &v, &w.xlm, &t)));
    assert!(w.reg().registration(&pool).is_none());
    w.register_in(&w.registry, &pool, &g, &v, &w.xlm, &t);
    // A Guard owned by someone other than this kit's protocol is refused even when its owner signs (17).
    let pool2 = w.twin();
    let v2 = w.comet_verifier(&pool2);
    let other = w.thief.clone();
    let g2 = w.new_guard_in(&w.registry, &other, &pool2, true, &salt(&w.env, 3));
    w.set_controller(&pool2, &w.owner, &g2);
    w.sign(
        &other,
        inv(&w.registry, "register", w.v((pool2.clone(), g2.clone(), v2.clone(), w.xlm.clone(), t.clone())))
            .child(w.transfer_inv(&w.xlm, &other, &w.registry, BOUNTY)),
    );
    assert_eq!(err(w.reg().try_register(&pool2, &g2, &v2, &w.xlm, &t)), 17, "NotProtocol");
}

#[test]
fn auth_withdraw_needs_the_owner() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.sign(&w.thief, inv(&w.registry, "request_withdraw", w.v((sp.pool.clone(),))));
    assert!(auth_err(w.reg().try_request_withdraw(&sp.pool)));
    w.request_withdraw(&sp.pool);
    w.advance(NOTICE);
    w.sign(&w.thief, inv(&w.registry, "withdraw", w.v((sp.pool.clone(),))));
    assert!(auth_err(w.reg().try_withdraw(&sp.pool)));
    w.unsigned();
    assert!(auth_err(w.reg().try_withdraw(&sp.pool)));
    let o0 = w.bal(&w.xlm, &w.owner);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY);
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, BOUNTY);
}

#[test]
fn auth_commit_needs_by() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let h = BytesN::from_array(&w.env, &[3; 32]);
    w.sign(&w.thief, inv(&w.registry, "commit", w.v((w.whitehat.clone(), sp.pool.clone(), h.clone()))));
    assert!(auth_err(w.reg().try_commit(&w.whitehat, &sp.pool, &h)));
    w.unsigned();
    assert!(auth_err(w.reg().try_commit(&w.whitehat, &sp.pool, &h)));
    assert!(w.reg().commit_of(&sp.pool, &h).is_none());
}

#[test]
fn auth_arm_needs_the_finder() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let h = BytesN::from_array(&w.env, &[4; 32]);
    // The thief tries to arm with the finder's bond.
    w.sign(&w.thief, w.arm_inv(&w.finder, &sp.pool, &h, BOND));
    assert!(auth_err(w.reg().try_arm(&w.finder, &sp.pool, &h)));
    // The finder signs the arm but not the bond transfer.
    w.sign(&w.finder, inv(&w.registry, "arm", w.v((w.finder.clone(), sp.pool.clone(), h.clone()))));
    assert!(auth_err(w.reg().try_arm(&w.finder, &sp.pool, &h)));
    assert!(w.reg().arm_of(&sp.pool).is_none());
    assert!(!w.frozen(&sp.pool));
}

#[test]
fn auth_claims_need_no_signature() {
    // Covered by every flow test (each claim runs with `unsigned()`); here the by-address and keep-alive paths.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.unsigned();
    w.reg().bump(&sp.pool);
    let ex = w.env.register(HARMLESS, ());
    let s = salt(&w.env, 1);
    let h = w.reg().commitment_at(&w.whitehat, &sp.pool, &ex, &s);
    w.commit(&w.whitehat, &sp.pool, &h);
    w.advance(1);
    w.unsigned();
    assert_eq!(w.reg().claim_sealed_at(&w.whitehat, &sp.pool, &ex, &s), Outcome::NotPaid(1002));
}

fn spawned_guard() -> (W, Spawned) {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    (w, sp)
}

#[test]
fn auth_guard_pause_is_registry_only() {
    let (w, sp) = spawned_guard();
    let g = w.guard(&sp.guard);
    for who in [w.owner.clone(), w.sandbox.clone(), w.thief.clone()] {
        w.sign(&who, inv(&sp.guard, "pause", w.v(())));
        assert!(auth_err(g.try_pause()));
        w.sign(&who, inv(&sp.guard, "unpause", w.v(())));
        assert!(auth_err(g.try_unpause()));
    }
    assert!(!w.frozen(&sp.pool));
}

#[test]
fn auth_guard_thaw_is_sandbox_only() {
    let (w, sp) = spawned_guard();
    w.armed(&sp.pool, HARMLESS, 1);
    let g = w.guard(&sp.guard);
    for who in [w.owner.clone(), w.registry.clone(), w.thief.clone()] {
        w.sign(&who, inv(&sp.guard, "thaw", w.v(())));
        assert!(auth_err(g.try_thaw()));
        w.sign(&who, inv(&sp.guard, "refreeze", w.v(())));
        assert!(auth_err(g.try_refreeze()));
    }
    assert!(w.frozen(&sp.pool));
}

#[test]
fn auth_guard_forward_is_owner_only() {
    let (w, sp) = spawned_guard();
    let g = w.guard(&sp.guard);
    let f = Symbol::new(&w.env, "set_controller");
    let args = w.v((w.thief.clone(),));
    for who in [w.registry.clone(), w.sandbox.clone(), w.thief.clone()] {
        w.sign(&who, inv(&sp.guard, "forward", w.v((f.clone(), args.clone()))));
        assert!(auth_err(g.try_forward(&f, &args)));
    }
    assert_eq!(w.comet(&sp.pool).get_controller(), sp.guard);
}

#[test]
fn auth_launch_needs_the_caller() {
    // Nobody can occupy a Sandbox's exploit address for real: launch is bound to the caller's signature.
    let w = W::new();
    let l = launcher::Client::new(&w.env, &w.launcher);
    let wasm = Bytes::from_slice(&w.env, EXPLOIT_COMET);
    w.sign(&w.thief, inv(&w.launcher, "launch", w.v((w.sandbox.clone(), wasm.clone()))));
    assert!(auth_err(l.try_launch(&w.sandbox, &wasm)));
    // The thief's own launch lands at a different address.
    w.sign(&w.thief, inv(&w.launcher, "launch", w.v((w.thief.clone(), wasm.clone()))));
    let at = l.launch(&w.thief, &wasm);
    assert_ne!(at, w.inline_addr(EXPLOIT_COMET));
}

#[test]
fn auth_deploy_kit_needs_the_protocol() {
    let w = W::new();
    let f = factory::Client::new(&w.env, &w.factory);
    let victim = Address::generate(&w.env);
    let s = salt(&w.env, 7);
    w.sign(&w.thief, inv(&w.factory, "deploy_kit", w.v((victim.clone(), s.clone()))));
    assert!(auth_err(f.try_deploy_kit(&victim, &s)));
    assert_eq!(f.kit_count(), 1);
}

#[test]
fn auth_spawn_needs_the_owner() {
    let mut w = W::new();
    let owner = w.owner.clone();
    w.mint(&w.a, &owner, POOL_A);
    w.mint(&w.b, &owner, POOL_B);
    let s = salt(&w.env, 99);
    let k = w.ckit();
    // The thief signs a twin funded by the owner's balances.
    w.sign(&w.thief, inv(&w.kit, "spawn_twin", w.v((owner.clone(), w.spec(), s.clone()))));
    assert!(auth_err(k.try_spawn_twin(&owner, &w.spec(), &s)));
    w.unsigned();
    let t = W::kit_terms(&w.terms(0));
    assert!(auth_err(k.try_spawn(&owner, &w.registry, &w.spec(), &w.xlm, &t, &s)));
    assert!(auth_err(k.try_spawn_pair(&owner, &w.registry, &w.spec(), &w.xlm, &t, &s)));
    assert_eq!(w.bal(&w.a, &owner), POOL_A);
    // The owner's own twin works.
    let _ = w.kit_twin();
}
