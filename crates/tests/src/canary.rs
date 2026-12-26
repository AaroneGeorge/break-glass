//! The vault verifier's two limits found in review (F14, F15), as regression tests:
//!
//! - vaults that deploy capital (`test-fixtures/oz-strategy-vault`: `total_assets` counts assets held elsewhere).
//!   The verifier counted `min(balance, total_assets)`, so a normal redemption paid out of the idle balance read
//!   as a loss and was paid. The verifier now supports only vaults whose `total_assets` is backed by idle
//!   balance: it refuses one that is not at construction, and reads it broken (pays nothing) if it starts later.
//! - authorization bugs (`test-fixtures/oz-noauth-vault`, `contracts/examples/oz-role-vault`: `withdraw` never asks
//!   for the operator's authorization). Taking one holder's position leaves the share price where it was, so the
//!   claim read "not proven", the armed finder was slashed and the vault reopened with the exploit public. The
//!   verifier now also watches a canary position it holds itself: taking it is a loss.
use bg_iface::code;
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, Address, Bytes, Env, IntoVal};
use std::{panic, println};

fn probe(w: &W, sp: &Spawned, wasm: &[u8]) -> u32 {
    err(sandbox::Client::new(&w.env, &w.sandbox).try_run_inline(
        &sp.pool,
        &sp.verifier,
        &sp.guard,
        &Bytes::from_slice(&w.env, wasm),
    ))
}

/// The holder's whole position moves to `wasm`'s in-claim address (a finder who holds shares does this).
fn shares_to_inline(w: &W, pool: &Address, wasm: &[u8], amt: i128) {
    let at = w.inline_addr(wasm);
    w.vault_deposit_for(pool, &at, amt);
}

// ------------------------------------------------------------------------------------- vaults that deploy capital

#[test]
fn strategy_vault_is_refused_by_the_verifier_at_construction() {
    let mut w = W::new();
    let owner = w.owner.clone();
    let (pool, _) = w.bare_vault_of(oz_strategy::WASM, &owner);
    w.deploy_capital(&pool, VAULT_SEED * 9 / 10);
    let at = Address::generate(&w.env);
    w.vault_deposit_for(&pool, &at, CANARY);
    let env: Env = w.env.clone();
    let r =
        panic::catch_unwind(panic::AssertUnwindSafe(|| env.register_at(&at, vault_verifier::WASM, (pool.clone(),))));
    println!("[canary] verifier on a vault with 90% of its assets deployed: refused = {}", r.is_err());
    assert!(r.is_err(), "a vault whose total_assets is not backed by idle balance is not supported");
}

#[test]
fn strategy_vault_redemption_after_registration_is_not_paid() {
    let mut w = W::new();
    // Registered while every asset is idle. Then it earns (the share price doubles) and the owner deploys most of
    // the idle balance to its strategy, keeping the idle balance per share above 1 (the floor).
    let sp = w.spawn_vault_of(oz_strategy::WASM, w.terms(BOND));
    w.donate(&w.a, &sp.pool, VAULT_SEED);
    w.deploy_capital(&sp.pool, VAULT_SEED * 9 / 10);
    // A holder's ordinary exit: 10% of the vault, redeemed at the vault's own price.
    shares_to_inline(&w, &sp.pool, OZ_REDEEM, VAULT_SEED / 5);
    let p = probe(&w, &sp, OZ_REDEEM);
    println!("[canary] probe of a 10% redemption on a vault with most of its assets deployed: {p}");
    assert!(p < code::LOSS_BASE, "a normal redemption is never a proven loss (was {p})");
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, OZ_REDEEM, 3);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, OZ_REDEEM, &s);
    println!("[canary] armed claim: {out:?}");
    assert_eq!(out, Outcome::NotPaid(code::ALREADY_BROKEN), "outside the verifier's model: read broken, nothing paid");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "and the finder is not slashed for it");
}

#[test]
fn strategy_vault_moving_capital_inside_the_claims_frame_is_not_paid() {
    // Idle at registration and at v0; the exploit is one ordinary keeper call (`earn`) that moves half the idle
    // balance to the strategy inside the frame. total_assets does not change: nothing is lost, nothing is paid.
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_strategy::WASM, w.terms(BOND));
    let earn = w.call_exploit(&sp.pool, "earn", soroban_sdk::vec![&w.env, (VAULT_SEED / 2).into_val(&w.env)], 0);
    let p = err(sandbox::Client::new(&w.env, &w.sandbox).try_run(&sp.pool, &sp.verifier, &sp.guard, &earn));
    println!("[canary] probe of an open earn() inside the frame on an idle strategy vault: {p}");
    assert!(p < code::LOSS_BASE, "moving capital is not a loss (was {p})");
    let (payee, s) = (w.whitehat.clone(), salt(&w.env, 12));
    let h = w.reg().commitment_at(&payee, &sp.pool, &earn, &s);
    w.commit(&payee, &sp.pool, &h);
    w.advance(1);
    w.unsigned();
    let out = w.reg().claim_sealed_at(&payee, &sp.pool, &earn, &s);
    println!("[canary] sealed claim by address: {out:?}");
    assert!(matches!(out, Outcome::NotPaid(_)), "nothing paid: {out:?}");
}

// ------------------------------------------------------------------------------------- authorization bugs

#[test]
fn missing_auth_theft_of_the_canary_is_paid_and_frozen() {
    let mut w = W::new();
    let sp = w.spawn_vault_of(oz_noauth::WASM, w.terms(BOND));
    let steal = with_victim(OZ_STEAL, &sp.verifier);
    let p = probe(&w, &sp, &steal);
    println!("[canary] probe of the missing-auth theft of the canary: {p}");
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, &steal, 4);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, &steal, &s);
    println!("[canary] armed claim: {out:?}");
    assert_eq!(out, Outcome::Paid(w.terms(0).bounty, code::MAX_BPS, true, true), "the canary's whole position is gone");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
    assert!(w.vault_paused(&sp.pool), "frozen, and it stays frozen");
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Proven);
}

#[test]
fn missing_auth_theft_of_another_holder_is_not_paid_but_the_canary_reading_is_untouched() {
    // The documented limit: the canary sees the bug only when the exploit takes the canary. A finder who aims it
    // at another holder is not paid; the claim says so and the probe says so first.
    let mut w = W::new();
    let (sp, depositor) = {
        let sp = w.spawn_vault_of(oz_noauth::WASM, w.terms(0));
        let d = Address::generate(&w.env);
        w.vault_deposit(&sp.pool, &d, 10 * U);
        (sp, d)
    };
    let steal = with_victim(OZ_STEAL, &depositor);
    assert_eq!(probe(&w, &sp, &steal), code::NOT_PROVEN);
}

#[test]
fn vault_verifier_needs_its_canary_and_only_counts_up_to_it() {
    let mut w = W::new();
    let owner = w.owner.clone();
    let (pool, _) = w.bare_vault(&owner);
    let env: Env = w.env.clone();
    let p = pool.clone();
    let r = panic::catch_unwind(panic::AssertUnwindSafe(|| env.register(vault_verifier::WASM, (p.clone(),))));
    assert!(r.is_err(), "no canary: NoCanary");
    // Shares sent to the canary later count for nothing: the value never rises above the price.
    let sp = w.spawn_vault(w.terms(0));
    let v0 = w.vault_value(&sp);
    w.vault_deposit_for(&sp.pool, &sp.verifier, 100 * U);
    assert_eq!(w.vault_value(&sp), v0, "min(canary_now, R)");
    assert_eq!(vault_verifier::Client::new(&w.env, &sp.verifier).canary(), CANARY);
}
