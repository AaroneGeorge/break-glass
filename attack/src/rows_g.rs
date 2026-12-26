//! Rows 28 to 31: findings F14 to F16, found in review (market fit, code quality, SDF standards).
//!
//! - Row 28 (F14): a vault that deploys capital. Its `total_assets` counts assets held elsewhere; the vault
//!   verifier counted `min(balance, total_assets)`, so an ordinary redemption paid out of the idle balance read as a
//!   proven loss. The verifier now refuses such a vault at construction and pays nothing if one starts later.
//! - Row 29 (F15): an authorization bug. Taking one holder's position leaves the share price where it was, so the
//!   claim read "not proven", the armed finder was slashed and the vault reopened with the exploit public. The
//!   vault verifier now watches a canary position of its own; the theft of the canary is paid.
//! - Row 30 (F16): a slashed or expired arm no longer reopens the pool at once: its freeze is kept as a grace hold
//!   for `terms.grace_ledgers`, which the owner may release at any time and anyone may end after it.
//! - Row 31: the second Guard role shape, OpenZeppelin `AccessControl`'s `has_role(account, role)`.
use bg_iface::code;
use bg_testkit::*;
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, Bytes, BytesN, Env, IntoVal, Symbol};
use std::{panic, println};

fn probe(w: &W, sp: &Spawned, wasm: &[u8]) -> u32 {
    err(sandbox::Client::new(&w.env, &w.sandbox).try_run_inline(
        &sp.pool,
        &sp.verifier,
        &sp.guard,
        &Bytes::from_slice(&w.env, wasm),
    ))
}

// ------------------------------------------------------------------------------------------------ row 28 (F14)

#[test]
fn row28_a_vault_that_deploys_capital_is_refused_at_construction() {
    let mut w = W::new();
    let owner = w.owner.clone();
    let (pool, _) = w.bare_vault_of(oz_strategy::WASM, &owner);
    w.deploy_capital(&pool, VAULT_SEED / 2);
    let at = Address::generate(&w.env);
    w.vault_deposit_for(&pool, &at, CANARY);
    let env: Env = w.env.clone();
    let r =
        panic::catch_unwind(panic::AssertUnwindSafe(|| env.register_at(&at, vault_verifier::WASM, (pool.clone(),))));
    assert!(r.is_err(), "NotIdle: total_assets is not backed by the vault's own balance");
}

#[test]
fn row28_capital_deployed_after_registration_never_pays_a_redemption() {
    // Registered while idle; then yield doubles the price and the owner deploys 90% of the idle balance. Every
    // holder's exit, sealed or armed, pays nothing, and the armed finder is not slashed for it.
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_strategy::WASM, w.terms(BOND));
    w.donate(&w.a, &sp.pool, VAULT_SEED);
    w.deploy_capital(&sp.pool, VAULT_SEED * 9 / 10);
    w.vault_deposit_for(&sp.pool, &w.inline_addr(OZ_REDEEM), VAULT_SEED / 5);
    let p = probe(&w, &sp, OZ_REDEEM);
    println!("[row28] probe of a 10% redemption with 90% of the idle balance deployed: {p}");
    assert!(p < code::LOSS_BASE);
    let e0 = w.bal(&w.xlm, &w.registry);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, OZ_REDEEM, 3);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, OZ_REDEEM, &s), Outcome::NotPaid(code::ALREADY_BROKEN));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "not slashed");
    assert_eq!(w.bal(&w.xlm, &w.registry), e0, "no payout left the escrow");
}

#[test]
fn row28_an_open_earn_inside_the_claims_frame_is_never_paid() {
    // Found in review of the F14 fix: idle at registration and at v0, the exploit is one keeper
    // call that moves half the idle balance to the strategy inside the frame. Counting the balance paid 49.96%.
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_strategy::WASM, w.terms(BOND));
    let earn = w.call_exploit(&sp.pool, "earn", soroban_sdk::vec![&w.env, (VAULT_SEED / 2).into_val(&w.env)], 0);
    let p = err(sandbox::Client::new(&w.env, &w.sandbox).try_run(&sp.pool, &sp.verifier, &sp.guard, &earn));
    println!("[row28] probe of an open earn() inside the frame: {p}");
    assert_eq!(p, code::PROVEN_NO_LOSS, "reads broken after, but nothing fell (1006)");
}

// ------------------------------------------------------------------------------------------------ row 29 (F15)

#[test]
fn row29_missing_auth_theft_of_the_canary_under_an_arm_is_paid() {
    // The repro of finding F15.
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_noauth::WASM, w.terms(BOND));
    let steal = with_victim(OZ_STEAL, &sp.verifier);
    let price0 = w.vault_value(&sp);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, &steal, 4);
    assert_eq!(w.try_run_for_real(&steal, &sp.pool, 5), Err(OZ_ENFORCED_PAUSE), "a copier meets the pause");
    w.advance(1);
    let out = w.claim_armed(&sp.pool, &steal, &s);
    println!("[row29] armed claim of the missing-auth theft of the canary: {out:?}");
    assert_eq!(out, Outcome::Paid(BOUNTY, code::MAX_BPS, true, true));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Proven, "the vault stays paused under a hold");
    assert_eq!(w.vault_value(&sp), price0, "rolled back: the canary is still there");
}

#[test]
fn row29_theft_of_another_holder_is_not_paid_and_the_grace_keeps_the_vault_paused() {
    // The canary's limit: only the canary is watched. A finder who aims the theft at another holder is not paid
    // (the probe says so before any bond moves); if he arms anyway, the slash leaves the vault paused for the grace
    // instead of reopening it with the exploit public.
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_noauth::WASM, w.terms_grace(BOND));
    let victim = Address::generate(&w.env);
    w.vault_deposit(&sp.pool, &victim, 10 * U);
    let steal = with_victim(OZ_STEAL, &victim);
    assert_eq!(probe(&w, &sp, &steal), code::NOT_PROVEN);
    let s = w.armed(&sp.pool, &steal, 6);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, &steal, &s), Outcome::NotPaid(code::NOT_PROVEN));
    assert!(w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Grace);
    assert_eq!(w.try_run_for_real(&steal, &sp.pool, 7), Err(OZ_ENFORCED_PAUSE), "a copier meets the pause");
}

#[test]
fn row29_normal_use_around_the_canary_is_never_paid() {
    // Deposits, withdrawals and redemptions by others, a donation, and shares sent to the verifier on top of its
    // canary: none of it reads as a loss.
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_noauth::WASM, w.terms(0));
    w.fund_inline_with(OZ_NORMAL, VAULT_EXPLOIT_CAPITAL);
    assert_eq!(probe(&w, &sp, OZ_NORMAL), code::NOT_PROVEN);
    w.donate(&w.a, &sp.pool, 5 * U);
    w.vault_deposit_for(&sp.pool, &sp.verifier, 50 * U);
    assert_eq!(probe(&w, &sp, OZ_NORMAL), code::NOT_PROVEN);
    w.vault_deposit_for(&sp.pool, &w.inline_addr(OZ_REDEEM), 20 * U);
    assert_eq!(probe(&w, &sp, OZ_REDEEM), code::NOT_PROVEN);
}

#[test]
fn row29_a_comet_verifier_without_its_lp_canary_is_refused() {
    let mut w = W::new();
    let pool = w.twin();
    let env: Env = w.env.clone();
    let args = (pool.clone(), soroban_sdk::vec![&env, w.a.clone(), w.b.clone()], soroban_sdk::vec![&env, 1u32, 4u32]);
    let r = panic::catch_unwind(panic::AssertUnwindSafe(|| env.register(verifier::WASM, args.clone())));
    assert!(r.is_err(), "NoCanary (4): the verifier's address holds no LP shares");
    let v = w.comet_verifier(&pool);
    assert!(verifier::Client::new(&w.env, &v).canary() > 0);
}

// ------------------------------------------------------------------------------------------------ row 30 (F16)

#[test]
fn row30_a_griefers_junk_reveal_keeps_the_freeze_for_the_grace_then_anyone_ends_it() {
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    let s = salt(&w.env, 30);
    let h = w.commitment(&w.thief, &sp.pool, HARMLESS, &s);
    w.sign(&w.thief, w.arm_inv(&w.thief, &sp.pool, &h, BOND));
    w.reg().arm(&w.thief, &sp.pool, &h);
    w.advance(1);
    w.unsigned();
    let out = w.reg().claim_armed(&w.thief, &sp.pool, &Bytes::from_slice(&w.env, HARMLESS), &s);
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(w.frozen(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Grace, "still frozen after the slash");
    let until = w.guard(&sp.guard).grace_until();
    w.advance(until - w.env.ledger().sequence());
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 32, "GraceNotOver on its last ledger");
    w.advance(1);
    w.unsigned();
    assert!(w.reg().end_grace(&sp.pool), "anyone, no signature");
    assert!(!w.frozen(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Nobody);
}

#[test]
fn row30_an_owner_hold_made_during_an_arm_is_not_turned_into_a_grace() {
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    let _ = w.armed(&sp.pool, HARMLESS, 31);
    w.hold(&sp.guard);
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Owner);
    w.advance(GRACE + 1);
    w.unsigned();
    assert_eq!(err(w.reg().try_end_grace(&sp.pool)), 31, "NotInGrace: end_grace never lifts an owner's hold");
    assert!(w.frozen(&sp.pool));
}

#[test]
fn row30_griefing_cost_with_the_grace() {
    // A griefer arms with junk and lets each arm expire, as soon as he may: each cycle is the window, the grace, a
    // ledger to end it and the cooldown. The strike's decay starts after the grace, so the bond doubles every cycle.
    let mut w = W::new();
    let sp = w.spawn(w.terms_grace(BOND));
    let (mut frozen, mut total, mut paid) = (0u32, 0u32, 0i128);
    for i in 0..8u8 {
        let bond = w.bond_of(&sp.pool);
        assert_eq!(bond, BOND << i.min(6));
        let t0 = w.env.ledger().sequence();
        let h = BytesN::from_array(&w.env, &[60 + i; 32]);
        w.sign(&w.thief, w.arm_inv(&w.thief, &sp.pool, &h, bond));
        w.reg().arm(&w.thief, &sp.pool, &h);
        paid += bond;
        w.advance(WINDOW + 1);
        w.expire(&sp.pool);
        let until = w.guard(&sp.guard).grace_until();
        w.advance(until - w.env.ledger().sequence() + 1);
        w.unsigned();
        assert!(w.reg().end_grace(&sp.pool));
        frozen += w.env.ledger().sequence() - t0;
        w.advance(2);
        total += w.env.ledger().sequence() - t0;
    }
    println!(
        "[row30] 8 griefing cycles with window {WINDOW} and grace {GRACE}: frozen {frozen} of {total} ledgers, bonds {} XLM (bond {} XLM)",
        paid / 10_000_000,
        BOND / 10_000_000
    );
    assert_eq!(paid, BOND * (1 + 2 + 4 + 8 + 16 + 32 + 64 + 64));
}

// ------------------------------------------------------------------------------------------------ row 31 (has_role)

#[test]
fn row31_oz_access_control_vault_arms_pays_and_a_copier_meets_enforced_pause() {
    let mut w = W::new();
    let sp = w.spawn_role_vault(w.terms(BOND));
    assert!(w.guard(&sp.guard).has_role_check());
    let steal = with_victim(OZ_STEAL, &sp.verifier);
    let s = w.armed(&sp.pool, &steal, 40);
    assert!(w.vault_paused(&sp.pool), "paused through OZ's #[only_role(caller, \"pauser\")]");
    assert_eq!(w.try_run_for_real(&steal, &sp.pool, 41), Err(OZ_ENFORCED_PAUSE));
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, &steal, &s), Outcome::Paid(BOUNTY, code::MAX_BPS, true, true));
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Proven);
}

#[test]
fn row31_the_admin_revoking_the_role_under_an_arm_returns_the_bond() {
    let mut w = W::new();
    let sp = w.spawn_role_vault(w.terms_grace(BOND));
    let f0 = w.bal(&w.xlm, &w.finder);
    let _ = w.armed(&sp.pool, HARMLESS, 42);
    w.set_role(&sp.pool, &sp.guard, false);
    assert!(!w.guard(&sp.guard).armed());
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "RoleLost: the bond goes back to the finder");
    assert!(w.vault_paused(&sp.pool), "the Guard can no longer unpause: the admin's pool, the admin's call");
}

/// A target whose `has_role` ignores its account: every address "holds" every role.
#[contract]
pub struct AnyRole;

#[contractimpl]
impl AnyRole {
    pub fn has_role(_env: Env, _account: Address, _role: Symbol) -> Option<u32> {
        Some(0)
    }
    pub fn paused(_env: Env) -> bool {
        false
    }
}

#[test]
fn row31_a_target_whose_has_role_ignores_its_account_cannot_be_registered() {
    let w = W::new();
    let target = w.env.register(AnyRole, ());
    let g = w.new_role_guard(&target, &salt(&w.env, 43));
    assert!(!w.guard(&g).armed(), "the Sandbox is asked too and must hold no role");
    let v = w.env.register(VERIFIER_OK, ());
    assert_eq!(w.try_register_in(&w.registry.clone(), &target, &g, &v, &w.xlm.clone(), &w.terms(BOND)), 5);
}

#[test]
fn row31_a_squatters_role_guard_without_the_role_cannot_register() {
    let mut w = W::new();
    let (pool, _) = w.bare_role_vault();
    let v = w.vault_verifier(&pool);
    let g = w.new_role_guard(&pool, &salt(&w.env, 44));
    assert_eq!(w.try_register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &w.terms(BOND)), 5, "NotPauser");
}
