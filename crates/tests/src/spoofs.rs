//! The first and second spikes' spoof and payout tests, ported to the final Registry (sealed claims only).
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, Address, BytesN, String, Symbol};

/// A Comet pool whose verifier runs behind a Protocol 28 executable reference owned by `RefPublisher`.
/// Returns (publisher, pool).
pub fn behind_ref(w: &mut W, bond: i128) -> (Address, Spawned) {
    let rp = w.env.register(refpub::WASM, (w.owner.clone(),));
    let tag = String::from_str(&w.env, "comet-verifier");
    let vh = w.env.deployer().upload_contract_wasm(verifier::WASM);
    w.sign(&w.owner, inv(&rp, "publish", w.v((tag.clone(), vh.clone()))));
    refpub::Client::new(&w.env, &rp).publish(&tag, &vh);
    let t = w.terms(bond);
    let sp = w.manual(
        |w, pool| {
            let e = &w.env;
            let args = soroban_sdk::vec![
                e,
                soroban_sdk::IntoVal::into_val(pool, e),
                soroban_sdk::IntoVal::into_val(&soroban_sdk::vec![e, w.a.clone(), w.b.clone()], e),
                soroban_sdk::IntoVal::into_val(&soroban_sdk::vec![e, 1u32, 4u32], e)
            ];
            let salt = BytesN::from_array(e, &[5; 32]);
            w.comet_canary(pool, &e.deployer().with_address(rp.clone(), salt.clone()).deployed_address());
            refpub::Client::new(e, &rp).deploy(&tag, &salt, &args)
        },
        None,
        t,
    );
    (rp, sp)
}

/// The publisher repoints the reference to an always-fine verifier (no call on the verifier itself).
pub fn repoint_to_ok(w: &W, rp: &Address) {
    let tag = String::from_str(&w.env, "comet-verifier");
    let ok_hash = w.env.deployer().upload_contract_wasm(VERIFIER_OK);
    w.sign(&w.owner, inv(rp, "publish", w.v((tag.clone(), ok_hash.clone()))));
    refpub::Client::new(&w.env, rp).publish(&tag, &ok_hash);
}

// ------------------------------------------------------------------------------------------------ toy pool world

pub const DEPOSIT: i128 = 100 * U;

pub struct Toy {
    pub pool: Address,
    #[allow(dead_code)]
    pub guard: Address,
    #[allow(dead_code)]
    pub verifier: Address,
}

/// The first spike's toy pool (a clamp bug in `withdraw`), with a halt-only Guard (`pause`, role getter `pauser`), a
/// DEPOSIT from a depositor, and a registration at `full_at` with no bond.
pub fn toy(w: &mut W, full_at: u32) -> Toy {
    let pool = w.env.register(toy_pool::WASM, (w.owner.clone(), w.a.clone()));
    let depositor = Address::generate(&w.env);
    w.mint(&w.a, &depositor, DEPOSIT);
    w.sign(
        &depositor,
        inv(&pool, "deposit", w.v((depositor.clone(), DEPOSIT)))
            .child(w.transfer_inv(&w.a, &depositor, &pool, DEPOSIT)),
    );
    toy_pool::Client::new(&w.env, &pool).deposit(&depositor, &DEPOSIT);
    let e = &w.env;
    let freeze = soroban_sdk::vec![e, registry::Call { func: Symbol::new(e, "pause"), args: soroban_sdk::vec![e] }];
    let role = Symbol::new(e, "pauser");
    w.n += 1;
    let s = salt(e, 100u8.wrapping_add(w.n));
    let none: soroban_sdk::Vec<registry::Call> = soroban_sdk::vec![e];
    w.sign(
        &w.owner,
        inv(
            &w.registry,
            "new_guard",
            w.v((w.owner.clone(), pool.clone(), freeze.clone(), none.clone(), role.clone(), s.clone())),
        ),
    );
    let guard = w.reg().new_guard(&w.owner, &pool, &freeze, &none, &role, &s);
    w.sign(&w.owner, inv(&pool, "set_pauser", w.v((guard.clone(),))));
    toy_pool::Client::new(&w.env, &pool).set_pauser(&guard);
    let verifier = w.env.register(toy_verifier::WASM, ());
    let mut t = w.terms(0);
    t.full_at_bps = full_at;
    w.register_in(&w.registry.clone(), &pool, &guard, &verifier, &w.xlm.clone(), &t);
    Toy { pool, guard, verifier }
}

fn paused(w: &W, p: &Address) -> bool {
    toy_pool::Client::new(&w.env, p).is_paused()
}

fn untouched(w: &W, t: &Toy) {
    assert!(!paused(w, &t.pool));
    assert_eq!(w.bal(&w.a, &t.pool), DEPOSIT);
    assert_eq!(w.registration(&t.pool).escrow, BOUNTY);
    assert!(!w.registration(&t.pool).paid);
}

/// A sealed claim with an already-deployed exploit.
pub fn sealed_at(w: &W, pool: &Address, ex: &Address, n: u8) -> Outcome {
    let s = salt(&w.env, n);
    let h = w.reg().commitment_at(&w.whitehat, pool, ex, &s);
    w.commit(&w.whitehat, pool, &h);
    w.advance(1);
    w.unsigned();
    w.reg().claim_sealed_at(&w.whitehat, pool, ex, &s)
}

fn spoof(w: &W, mode: u32, target: Option<Address>, code: u32) -> Address {
    w.env.register(spoof::WASM, (mode, target, code))
}

// ------------------------------------------------------------------------------------------------ spike 1

#[test]
fn t1_proven_exploit_freezes_pays_and_rolls_back() {
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    let x0 = w.bal(&w.xlm, &w.whitehat);
    assert_eq!(w.sealed(&w.whitehat, &t.pool, DRAIN, 1), Outcome::Paid(BOUNTY, 10_000, true, true));
    w.report("T1 claim_sealed(drain)");
    assert!(paused(&w, &t.pool));
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - x0, BOUNTY);
    assert_eq!(w.bal(&w.a, &t.pool), DEPOSIT, "the drain was rolled back");
    assert!(w.registration(&t.pool).paid);
    // A second claim on the same pool is refused.
    assert_eq!(w.try_commit(&w.finder, &t.pool, &BytesN::from_array(&w.env, &[9; 32])), 3, "AlreadyPaid");
}

#[test]
fn t1_exploit_really_drains_without_the_sandbox() {
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    let ex = w.env.register(DRAIN, ());
    w.unsigned();
    w.env.invoke_contract::<()>(&ex, &Symbol::new(&w.env, "exploit"), w.v((t.pool.clone(),)));
    assert_eq!(w.bal(&w.a, &t.pool), 0);
    assert_eq!(w.bal(&w.a, &ex), DEPOSIT);
}

#[test]
fn t2_harmless_and_spoofs_not_paid() {
    for mode in [0u32, 1, 2, 3, 4, 5] {
        let mut w = W::new();
        let t = toy(&mut w, 10_000);
        let target = match mode {
            2 => Some(spoof(&w, 0, None, 110_000)),
            3 => Some(w.sandbox.clone()),
            4 => Some(w.registry.clone()),
            _ => None,
        };
        for c in [110_000u32, 100_001, 1001] {
            let ex = spoof(&w, mode, target.clone(), c);
            w.n += 1;
            let out = sealed_at(&w, &t.pool, &ex, w.n);
            assert_eq!(out, Outcome::NotPaid(1002), "spoof mode {mode} code {c}");
            untouched(&w, &t);
        }
    }
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    assert_eq!(w.sealed(&w.whitehat, &t.pool, HARMLESS, 1), Outcome::NotPaid(1002));
    untouched(&w, &t);
}

#[test]
fn t2_naive_sandbox_is_spoofable() {
    // Proof of the design rule: with a plain call to the exploit, a fake 110000 escapes and gets paid.
    let mut w = W::new();
    let launcher = w.launcher.clone();
    let naive = w.env.register(naive::WASM, (launcher,));
    let (reg, pool) = w.registry_with_sandbox(&naive);
    let r = w.reg_at(&reg);
    let ex = spoof(&w, 1, None, 110_000);
    let s = salt(&w.env, 1);
    let h = r.commitment_at(&w.whitehat, &pool, &ex, &s);
    w.sign(&w.whitehat, inv(&reg, "commit", w.v((w.whitehat.clone(), pool.clone(), h.clone()))));
    r.commit(&w.whitehat, &pool, &h);
    w.advance(1);
    w.unsigned();
    let out = r.claim_sealed_at(&w.whitehat, &pool, &ex, &s);
    // The naive Sandbox has no freeze check: the call fails, which never reads as "blocks", so freeze_blocks false.
    assert_eq!(out, Outcome::Paid(BOUNTY, 10_000, true, false), "paid although nothing was broken");
}

#[test]
#[should_panic(expected = "ExceededLimit")]
fn t2_budget_burner_fails_the_whole_transaction() {
    // Out of budget passes straight through every try_ call: nothing is paid or frozen, the claimant pays the fee.
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    let ex = spoof(&w, 6, None, 0);
    let s = salt(&w.env, 1);
    w.commit(&w.whitehat, &t.pool, &w.reg().commitment_at(&w.whitehat, &t.pool, &ex, &s));
    w.advance(1);
    w.env.cost_estimate().budget().reset_default();
    w.unsigned();
    // The test host panics with Error(Budget, ExceededLimit): the whole invocation fails, so nothing is paid or
    // frozen; on a network only the claimant pays the fee.
    let _ = w.reg().try_claim_sealed_at(&w.whitehat, &t.pool, &ex, &s);
}

#[test]
fn t4_outside_account_needs_its_own_root_signature_inside_the_frame() {
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    let outsider = Address::generate(&w.env);
    let ex = w.env.register(TO_ACCOUNT, (outsider.clone(),));
    let s = salt(&w.env, 1);
    w.commit(&w.whitehat, &t.pool, &w.reg().commitment_at(&w.whitehat, &t.pool, &ex, &s));
    w.advance(1);
    // Without the outsider's entry its require_auth fails inside the frame: not proven.
    w.unsigned();
    assert_eq!(w.reg().claim_sealed_at(&w.whitehat, &t.pool, &ex, &s), Outcome::NotPaid(1002));
    untouched(&w, &t);
    // With a root entry pool.withdraw(outsider, DEPOSIT) signed by the outsider: proven, paid, rolled back.
    let s = salt(&w.env, 2);
    w.commit(&w.whitehat, &t.pool, &w.reg().commitment_at(&w.whitehat, &t.pool, &ex, &s));
    w.advance(1);
    w.sign(&outsider, inv(&t.pool, "withdraw", w.v((outsider.clone(), DEPOSIT))));
    assert_eq!(w.reg().claim_sealed_at(&w.whitehat, &t.pool, &ex, &s), Outcome::Paid(BOUNTY, 10_000, true, true));
    assert_eq!(w.bal(&w.a, &outsider), 0);
}

#[test]
fn t5_inline_deploy_is_erased_and_bad_wasm_is_1005() {
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    // Harmless twice: the second deploy at the same address works, so the first was rolled back.
    assert_eq!(w.sealed(&w.whitehat, &t.pool, HARMLESS, 1), Outcome::NotPaid(1002));
    assert_eq!(w.sealed(&w.whitehat, &t.pool, HARMLESS, 2), Outcome::NotPaid(1002));
    assert_eq!(w.sealed(&w.whitehat, &t.pool, CTOR_SPOOF, 3), Outcome::NotPaid(1005));
    assert_eq!(w.sealed(&w.whitehat, &t.pool, b"\0asm not really", 4), Outcome::NotPaid(1005));
    untouched(&w, &t);
}

#[test]
fn t5_direct_deploy_does_not_leak_constructor_code() {
    // Even a Sandbox that deploys inline Wasm itself, without a Launcher or try_, is not spoofed by a constructor
    // failing with a paying code: the host masks it as a non-contract error (Registry sees code 0).
    let mut w = W::new();
    let launcher = w.launcher.clone();
    let naive = w.env.register(naive::WASM, (launcher,));
    let (reg, pool) = w.registry_with_sandbox(&naive);
    let out = w.sealed_in(&reg, &w.whitehat.clone(), &pool, CTOR_SPOOF, 1);
    assert_eq!(out, Outcome::NotPaid(0));
}

// ------------------------------------------------------------------------------------------------ spike 2

#[test]
fn e1_skim_pays_by_loss_and_full_at_caps_the_curve() {
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    assert_eq!(w.sealed(&w.whitehat, &t.pool, SKIM, 1), Outcome::Paid(BOUNTY * 500 / 10_000, 500, true, true));
    assert_eq!(w.registration(&t.pool).escrow, BOUNTY - BOUNTY / 20);
    let t2 = toy(&mut w, 1_000);
    assert_eq!(w.sealed(&w.whitehat, &t2.pool, SKIM, 2), Outcome::Paid(BOUNTY / 2, 500, true, true));
}

#[test]
fn e1_below_the_floor_uses_nothing_up() {
    let mut w = W::new();
    let pool = w.env.register(toy_pool::WASM, (w.owner.clone(), w.a.clone()));
    let _ = pool;
    let t = toy(&mut w, 10_000);
    // Raise the floor above 5%: a 5% skim is proven but not paid, nothing frozen, the claim can come again.
    let mut terms = w.terms(0);
    terms.min_loss_bps = 600;
    terms.full_at_bps = 10_000;
    let t2 = {
        let p = w.env.register(toy_pool::WASM, (w.owner.clone(), w.a.clone()));
        let d = Address::generate(&w.env);
        w.mint(&w.a, &d, DEPOSIT);
        w.sign(&d, inv(&p, "deposit", w.v((d.clone(), DEPOSIT))).child(w.transfer_inv(&w.a, &d, &p, DEPOSIT)));
        toy_pool::Client::new(&w.env, &p).deposit(&d, &DEPOSIT);
        let e = &w.env;
        let freeze = soroban_sdk::vec![e, registry::Call { func: Symbol::new(e, "pause"), args: soroban_sdk::vec![e] }];
        let none: soroban_sdk::Vec<registry::Call> = soroban_sdk::vec![e];
        let role = Symbol::new(e, "pauser");
        let s = salt(e, 222);
        w.sign(
            &w.owner,
            inv(
                &w.registry,
                "new_guard",
                w.v((w.owner.clone(), p.clone(), freeze.clone(), none.clone(), role.clone(), s.clone())),
            ),
        );
        let g = w.reg().new_guard(&w.owner, &p, &freeze, &none, &role, &s);
        w.sign(&w.owner, inv(&p, "set_pauser", w.v((g.clone(),))));
        toy_pool::Client::new(&w.env, &p).set_pauser(&g);
        let v = w.env.register(toy_verifier::WASM, ());
        w.register_in(&w.registry.clone(), &p, &g, &v, &w.xlm.clone(), &terms);
        p
    };
    assert_eq!(w.sealed(&w.whitehat, &t2, SKIM, 1), Outcome::NotPaid(1007));
    assert!(!paused(&w, &t2));
    assert_eq!(w.sealed(&w.whitehat, &t2, DRAIN, 2), Outcome::Paid(BOUNTY, 10_000, true, true));
    untouched(&w, &t);
}

#[test]
fn e1_verifier_failing_with_a_paying_code_is_1004() {
    let mut w = W::new();
    let t = toy(&mut w, 10_000);
    let _ = t;
    let pool = w.env.register(toy_pool::WASM, (w.owner.clone(), w.a.clone()));
    let bad = w.env.register(fake::WASM, (110_000u32,));
    // Register the toy pool with the failing verifier.
    let e = &w.env;
    let freeze = soroban_sdk::vec![e, registry::Call { func: Symbol::new(e, "pause"), args: soroban_sdk::vec![e] }];
    let none: soroban_sdk::Vec<registry::Call> = soroban_sdk::vec![e];
    let role = Symbol::new(e, "pauser");
    let s = salt(e, 223);
    w.sign(
        &w.owner,
        inv(
            &w.registry,
            "new_guard",
            w.v((w.owner.clone(), pool.clone(), freeze.clone(), none.clone(), role.clone(), s.clone())),
        ),
    );
    let g = w.reg().new_guard(&w.owner, &pool, &freeze, &none, &role, &s);
    w.sign(&w.owner, inv(&pool, "set_pauser", w.v((g.clone(),))));
    toy_pool::Client::new(&w.env, &pool).set_pauser(&g);
    w.register_in(&w.registry.clone(), &pool, &g, &bad, &w.xlm.clone(), &w.terms(0));
    assert_eq!(w.sealed(&w.whitehat, &pool, DRAIN, 1), Outcome::NotPaid(1004));
    assert!(!paused(&w, &pool));
}

/// The built Registry against a fake Sandbox returning each code: it pays exactly `payout(bounty, bps, full_at)`
/// for 100_001..=110_000 (when at or above the floor) and nothing otherwise; 1003 alone freezes without paying.
#[test]
fn e1_registry_code_sweep() {
    use bg_iface::{decode_loss, payout};
    let mut codes: std::vec::Vec<u32> =
        std::vec![0, 1, 2, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1009, 99_999, u32::MAX];
    for d in 0..4u32 {
        codes.extend([100_000 - d, 100_001 + d, 100_009 + d, 110_000 - d, 110_001 + d]);
    }
    let mut x: u64 = 0x9e37_79b9_7f4a_7c15;
    for i in 0..160 {
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let r = (x >> 32) as u32;
        codes.push(if i % 2 == 0 { r } else { 100_000 + r % 10_200 });
    }
    let mut w = W::new();
    let fake_sb = w.env.register(fake::WASM, (0u32,));
    let (reg, mut pool) = w.registry_with_sandbox(&fake_sb);
    let (mut paid_n, mut unpaid_n) = (0, 0);
    for (i, &c) in codes.iter().enumerate() {
        fake::Client::new(&w.env, &fake_sb).set_code(&c);
        let before = w.bal(&w.xlm, &w.whitehat);
        let out = w.sealed_in(&reg, &w.whitehat.clone(), &pool, HARMLESS, (i % 250) as u8);
        match decode_loss(c) {
            Some(bps) if bps >= 10 => {
                let amount = payout(BOUNTY, bps, FULL_AT);
                // The fake Sandbox fails its freeze check with the same code: freeze_blocks false.
                assert_eq!(out, Outcome::Paid(amount, bps, true, false), "code {c}");
                assert_eq!(w.bal(&w.xlm, &w.whitehat) - before, amount);
                paid_n += 1;
                pool = w.pool_in(&reg);
            }
            None if c == 1003 => {
                assert_eq!(out, Outcome::NotPaid(1003));
                assert!(w.frozen(&pool), "found broken freezes");
                pool = w.pool_in(&reg);
            }
            Some(_) => assert_eq!(out, Outcome::NotPaid(1007), "code {c}"),
            None => {
                assert_eq!(out, Outcome::NotPaid(c), "code {c}");
                assert_eq!(w.bal(&w.xlm, &w.whitehat), before);
                assert!(!w.frozen(&pool));
                unpaid_n += 1;
            }
        }
        assert!(w.reg_at(&reg).registration(&pool).is_some());
    }
    std::println!("[sweep] {} codes: {paid_n} paid (amount = formula), {unpaid_n} not paid", codes.len());
    assert!(paid_n > 50 && unpaid_n > 50);
}
