//! The second Guard role shape: an OpenZeppelin `AccessControl` role, read with OZ's own
//! `has_role(account, role) -> Option<u32>` (`Registry.new_role_guard`), on `contracts/examples/oz-role-vault`
//! (pause and unpause gated by `#[only_role(caller, "pauser")]`, and a missing-auth `withdraw`).
use bg_iface::code;
use bg_testkit::*;
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, Env, Symbol};
use std::println;

#[test]
fn oz_role_vault_is_protected_by_a_has_role_guard_and_the_canary_theft_is_paid() {
    let mut w = W::new();
    let sp = w.spawn_role_vault(w.terms(BOND));
    let g = w.guard(&sp.guard);
    assert!(g.armed() && g.has_role_check(), "armed through OZ's has_role(guard, pauser)");
    assert_eq!(g.pauser(), Some(w.registry.clone()));
    let steal = with_victim(OZ_STEAL, &sp.verifier);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, &steal, 4);
    assert!(w.vault_paused(&sp.pool), "the arm paused the vault through OZ's role-gated pause");
    assert_eq!(w.try_run_for_real(&steal, &sp.pool, 5), Err(OZ_ENFORCED_PAUSE), "a copier meets OZ's EnforcedPause");
    w.advance(1);
    let out = w.claim_armed(&sp.pool, &steal, &s);
    println!("[role] armed claim of the missing-auth theft of the canary: {out:?}");
    assert_eq!(out, Outcome::Paid(BOUNTY, code::MAX_BPS, true, true));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
    assert!(w.vault_paused(&sp.pool) && w.frozen_by(&sp.guard) == FrozenBy::Proven);
}

#[test]
fn has_role_guard_is_armed_only_while_it_holds_the_role() {
    let mut w = W::new();
    let (pool, _) = w.bare_role_vault();
    let v = w.vault_verifier(&pool);
    let g = w.new_role_guard(&pool, &salt(&w.env, 77));
    assert!(!w.guard(&g).armed(), "no role yet");
    assert_eq!(w.try_register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &w.terms(BOND)), 5, "NotPauser");
    w.set_role(&pool, &g, true);
    assert!(w.guard(&g).armed());
    w.register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &w.terms(BOND));
    // The admin revokes the role: claims stop freezing; an arm is refused.
    w.set_role(&pool, &g, false);
    assert!(!w.guard(&g).armed());
    let h = w.commitment(&w.whitehat, &pool, EXPLOIT_OZ, &salt(&w.env, 78));
    assert_ne!(w.try_arm(&w.finder.clone(), &pool, &h), 0);
    // A holder of the role other than the Guard pauses through OZ; the Guard sees it (OZ's `paused()`).
    let ops = Address::generate(&w.env);
    w.set_role(&pool, &ops, true);
    w.sign(&ops, inv(&pool, "pause", w.v((ops.clone(),))));
    oz_role::Client::new(&w.env, &pool).pause(&ops);
    assert!(!w.guard(&g).unfrozen());
}

/// A target whose `has_role` ignores its account: every address "holds" every role.
#[contract]
pub struct AnyoneHasRole;

#[contractimpl]
impl AnyoneHasRole {
    pub fn has_role(_env: Env, _account: Address, _role: Symbol) -> Option<u32> {
        Some(0)
    }
    pub fn paused(_env: Env) -> bool {
        false
    }
}

#[test]
fn a_has_role_that_ignores_its_account_never_reads_armed() {
    let w = W::new();
    let target = w.env.register(AnyoneHasRole, ());
    let g = w.new_role_guard(&target, &salt(&w.env, 79));
    assert!(!w.guard(&g).armed(), "the Sandbox is asked too and must hold no role");
    assert_eq!(w.guard(&g).pauser(), None);
}

#[test]
fn a_getter_guard_cannot_hold_an_oz_access_control_role() {
    // The only shape before new_role_guard: a no-argument getter naming the holder. On an OZ AccessControl
    // vault (no `pauser()` getter) `has_role` needs two arguments, so the call fails and the Guard never arms.
    let mut w = W::new();
    let (pool, _) = w.bare_role_vault();
    let v = w.vault_verifier(&pool);
    let s = salt(&w.env, 80);
    let role = Symbol::new(&w.env, "has_role");
    let g = w.new_guard_with(
        &w.registry.clone(),
        &w.owner.clone(),
        &pool,
        &w.oz_freeze_calls(),
        &w.oz_unfreeze_calls(),
        &role,
        &s,
    );
    w.set_role(&pool, &g, true);
    assert!(!w.guard(&g).armed());
    assert_eq!(w.try_register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &w.terms(BOND)), 5, "NotPauser");
}
