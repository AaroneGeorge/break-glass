//! The second pool shape: `contracts/examples/oz-vault`, a share vault on OpenZeppelin Stellar Contracts' `Pausable`
//! and `Ownable`, with a narrow `pauser` role held by the Guard (freeze `[pause(__self)]`, unfreeze
//! `[unpause(__self)]`, role getter `pauser`). Its planted bug (`withdraw` burns `min(needed, held)` shares) lets
//! `bg-exploit-oz-vault` take the whole vault for a 1 TUSDC deposit.
//!
//! - claims: sealed and armed claims are paid and frozen; the thief's real run is refused with OZ's
//!   `EnforcedPause` (#1000); the unprotected twin is drained for real.
//! - normal use: deposits, withdrawals and `sync` inside a claim's frame read 1002 and pay nothing.
//! - donations: a donation booked with `sync` under an arm, a ratchet, and a donation left for the exploit's own
//!   `sync` do not block a real claim.
//! - role: only the pauser pauses; only the owner moves the role; the Guard reads armed only while it holds it.
//! - conformance: the verifier template's checks for `bg-verifier-vault`.
use bg_iface::{code, loss_bps};
use bg_testkit::*;
use proptest::prelude::*;
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, Env};
use std::println;

fn payout_full(w: &W) -> i128 {
    w.terms(0).bounty
}

fn probe(w: &W, sp: &Spawned, wasm: &[u8]) -> u32 {
    err(sandbox::Client::new(&w.env, &w.sandbox).try_run_inline(
        &sp.pool,
        &sp.verifier,
        &soroban_sdk::Bytes::from_slice(&w.env, wasm),
    ))
}

// ------------------------------------------------------------------------------------------- claims

#[test]
fn oz_vault_twin_is_drained_for_real_for_one_tusdc() {
    let mut w = W::new();
    let twin = w.vault_twin();
    let before = w.bal(&w.a, &twin);
    let thief = w.try_run_for_real(EXPLOIT_OZ, &twin, 9).expect("the drain runs on the unprotected twin");
    let after = w.bal(&w.a, &twin);
    println!("[oz] twin {} -> {} TUSDC; the thief's contract holds {}", before / U, after / U, w.bal(&w.a, &thief) / U);
    assert_eq!(before, VAULT_SEED);
    assert_eq!(after, 0, "the whole vault left");
    assert_eq!(w.bal(&w.a, &thief), CAPITAL + VAULT_SEED, "everything on record, its own seed included");
    assert!(w.vault(&twin).total_supply() > 0, "the depositor's shares are left, worth nothing");
}

#[test]
fn oz_vault_sealed_claim_is_paid_and_frozen_and_the_thief_gets_enforced_pause() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(0));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let (bal0, w0) = (w.bal(&w.a, &sp.pool), w.bal(&w.xlm, &w.whitehat));
    assert_eq!(probe(&w, &sp, EXPLOIT_OZ), code::LOSS_BASE + code::MAX_BPS, "the probe proves a total loss");
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, EXPLOIT_OZ, 1);
    println!("[oz] sealed claim: {out:?}");
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true));
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - w0, payout_full(&w));
    assert!(w.vault_paused(&sp.pool), "frozen by the Guard through OZ's pause");
    assert_eq!(w.bal(&w.a, &sp.pool), bal0, "the drain ran only in the rolled-back frame");
    assert_eq!(w.try_run_for_real(EXPLOIT_OZ, &sp.pool, 2), Err(OZ_ENFORCED_PAUSE));
    assert_eq!(w.bal(&w.a, &sp.pool), bal0);
}

#[test]
fn oz_vault_armed_claim_freezes_first_pays_and_stays_frozen() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let (f0, bal0) = (w.bal(&w.xlm, &w.finder), w.bal(&w.a, &sp.pool));
    let s = w.armed(&sp.pool, EXPLOIT_OZ, 4);
    assert!(w.vault_paused(&sp.pool), "arm paused the vault at once");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0 - BOND);
    // A thief who copied the Wasm now: refused by OZ's own error, before any claim.
    assert_eq!(w.try_run_for_real(EXPLOIT_OZ, &sp.pool, 5), Err(OZ_ENFORCED_PAUSE));
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ, &s);
    println!("[oz] armed claim: {out:?}");
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "bond back");
    assert!(w.vault_paused(&sp.pool) && w.bal(&w.a, &sp.pool) == bal0);
    assert_eq!(w.try_run_for_real(EXPLOIT_OZ, &sp.pool, 6), Err(OZ_ENFORCED_PAUSE));
    // The owner unpauses afterwards through the Guard, the call any Comet owner makes with set_freeze_status.
    w.forward(&sp.guard, "unpause", w.v((w.sym("__self"),)));
    assert!(!w.vault_paused(&sp.pool));
}

#[test]
fn oz_vault_depositors_cannot_withdraw_while_frozen_and_can_after() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    let alice = Address::generate(&w.env);
    w.vault_deposit(&sp.pool, &alice, 10 * U);
    let _ = w.armed(&sp.pool, EXPLOIT_OZ, 4);
    assert_eq!(w.try_vault_withdraw(&sp.pool, &alice, U), Err(OZ_ENFORCED_PAUSE), "OZ pause stops withdrawals too");
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert!(!w.vault_paused(&sp.pool), "expiry unpaused through the Guard's unfreeze list");
    assert!(w.try_vault_withdraw(&sp.pool, &alice, U).is_ok());
}

// ------------------------------------------------------------------------------------------- normal use

#[test]
fn oz_vault_normal_use_in_the_frame_is_never_paid() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(OZ_NORMAL, VAULT_EXPLOIT_CAPITAL);
    assert_eq!(probe(&w, &sp, OZ_NORMAL), code::NOT_PROVEN);
    let s = w.armed(&sp.pool, OZ_NORMAL, 7);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, OZ_NORMAL, &s);
    println!("[oz] normal use as an armed claim: {out:?}");
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool), "a failed armed claim unpauses");
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, OZ_NORMAL, 8);
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool));
}

#[derive(Debug, Clone)]
enum Op {
    Deposit(u8, i128),
    WithdrawPart(u8, u8),
    WithdrawAll(u8),
    Donate(i128),
    Sync,
    Ratchet,
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0u8..3, 1i128..5_000 * U).prop_map(|(u, a)| Op::Deposit(u, a)),
        (0u8..3, 1u8..100).prop_map(|(u, p)| Op::WithdrawPart(u, p)),
        (0u8..3).prop_map(Op::WithdrawAll),
        (1i128..500 * U).prop_map(Op::Donate),
        Just(Op::Sync),
        Just(Op::Ratchet),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 24, ..ProptestConfig::default() })]
    /// Deposits, partial and full withdrawals by three users, donations, `sync` and the open ratchet, in any order:
    /// the reading never fails, never reads broken, and the value never falls (so no normal use is ever paid).
    #[test]
    fn oz_vault_normal_use_never_lowers_assets_per_share(ops in prop::collection::vec(op(), 1..16)) {
        let mut w = W::new();
        let sp = w.spawn_vault(w.terms(0));
        let users: std::vec::Vec<Address> = (0..3).map(|_| Address::generate(&w.env)).collect();
        let vv = vault_verifier::Client::new(&w.env, &sp.verifier);
        let mut peak = w.vault_value(&sp);
        for o in &ops {
            match o {
                Op::Deposit(u, a) => { w.vault_deposit(&sp.pool, &users[*u as usize], *a); }
                Op::WithdrawPart(u, p) => {
                    let m = w.vault(&sp.pool).max_withdraw(&users[*u as usize]) * *p as i128 / 100;
                    if m > 0 { prop_assert!(w.try_vault_withdraw(&sp.pool, &users[*u as usize], m).is_ok()); }
                }
                Op::WithdrawAll(u) => {
                    let m = w.vault(&sp.pool).max_withdraw(&users[*u as usize]);
                    if m > 0 { prop_assert!(w.try_vault_withdraw(&sp.pool, &users[*u as usize], m).is_ok()); }
                }
                Op::Donate(a) => w.donate(&w.a, &sp.pool, *a),
                Op::Sync => { w.unsigned(); w.vault(&sp.pool).sync(); }
                Op::Ratchet => { w.unsigned(); vv.ratchet(); }
            }
            let r = vv.try_reading(&sp.pool);
            prop_assert!(matches!(r, Ok(Ok(ref x)) if x.ok), "{o:?}: {r:?}");
            let v = w.vault_value(&sp);
            prop_assert!(loss_bps(peak, v) == 0, "{o:?} lowered the value {peak} -> {v}");
            peak = peak.max(v);
        }
    }
}

// ------------------------------------------------------------------------------------------- donations

#[test]
fn oz_vault_sync_of_a_donation_under_an_arm_does_not_block_the_claim() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    vault_verifier::Client::new(&w.env, &sp.verifier).ratchet();
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_OZ, 11);
    w.advance(1);
    // Anyone, while paused: 20% donated and booked with the open sync (allowed while paused).
    w.donate(&w.a, &sp.pool, VAULT_SEED / 5);
    w.unsigned();
    assert_eq!(w.vault(&sp.pool).sync(), VAULT_SEED / 5);
    let lift = loss_bps(w.vault_value(&sp), vault_verifier::Client::new(&w.env, &sp.verifier).floor());
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ, &s);
    println!("[oz] ratchet, 20% donated + sync under an arm (value {lift} bps over the floor): {out:?}");
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0);
}

#[test]
fn oz_vault_a_donation_left_unsynced_cannot_be_booked_inside_the_frame() {
    // Without `prepare`, an exploit ending in `sync` would book this donation after the drain and read a smaller
    // loss. With it, the donation is in v0 and the drain still takes 100%.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ_SYNC, VAULT_EXPLOIT_CAPITAL);
    let s = w.armed(&sp.pool, EXPLOIT_OZ_SYNC, 12);
    w.advance(1);
    let v = w.vault_value(&sp);
    w.donate(&w.a, &sp.pool, VAULT_SEED / 2);
    assert_eq!(w.vault_value(&sp), v, "an unsynced donation counts for nothing outside a claim");
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ_SYNC, &s);
    println!("[oz] 50% donated without sync under an arm; the drain ending in sync: {out:?}");
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true));
    assert_eq!(w.bal(&w.a, &sp.pool), VAULT_SEED + VAULT_SEED / 2, "rolled back, donation still there");
}

#[test]
fn oz_vault_a_donation_alone_never_freezes_or_pays() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(0));
    w.donate(&w.a, &sp.pool, VAULT_SEED);
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, HARMLESS, 13);
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool));
}

// ------------------------------------------------------------------------------------------- the role

#[test]
fn oz_vault_only_the_pauser_pauses_and_only_the_owner_moves_the_role() {
    let mut w = W::new();
    let owner = w.owner.clone();
    let pauser = Address::generate(&w.env);
    let (pool, _) = w.bare_vault(&pauser);
    // The owner is not the pauser: OZ Pausable's pause is gated by our only_pauser.
    w.sign(&owner, inv(&pool, "pause", w.v((owner.clone(),))));
    assert_eq!(err(w.vault(&pool).try_pause(&owner)), 3, "NotPauser");
    // Someone naming the pauser without its signature fails on auth.
    w.unsigned();
    assert!(auth_err(w.vault(&pool).try_pause(&pauser)));
    // Only the owner can move the role (OZ #[only_owner]).
    let thief = w.thief.clone();
    w.sign(&thief, inv(&pool, "set_pauser", w.v((thief.clone(),))));
    assert!(auth_err(w.vault(&pool).try_set_pauser(&thief)));
    w.sign(&pauser, inv(&pool, "pause", w.v((pauser.clone(),))));
    w.vault(&pool).pause(&pauser);
    assert!(w.vault_paused(&pool));
    // A second pause is a no-op (OZ's own pause would fail with EnforcedPause; the Registry pauses again after a
    // proven armed claim and must see it succeed). Deposits still get OZ's EnforcedPause.
    w.sign(&pauser, inv(&pool, "pause", w.v((pauser.clone(),))));
    w.vault(&pool).pause(&pauser);
    assert!(w.vault_paused(&pool));
    let alice = Address::generate(&w.env);
    w.mint(&w.a, &alice, U);
    w.sign(&alice, inv(&pool, "deposit", w.v((alice.clone(), U))).child(w.transfer_inv(&w.a, &alice, &pool, U)));
    assert_eq!(err(w.vault(&pool).try_deposit(&alice, &U)), OZ_ENFORCED_PAUSE);
}

#[test]
fn oz_vault_guard_is_armed_only_while_it_is_the_pauser() {
    let mut w = W::new();
    let owner = w.owner.clone();
    let (pool, _) = w.bare_vault(&owner);
    let v = w.vault_verifier(&pool);
    let g = w.new_guard_with(
        &w.registry,
        &owner,
        &pool,
        &w.oz_freeze_calls(),
        &w.oz_unfreeze_calls(),
        &w.oz_role(),
        &salt(&w.env, 90),
    );
    assert!(!w.guard(&g).armed());
    let before = w.try_register_in(&w.registry, &pool, &g, &v, &w.xlm, &w.terms(BOND));
    println!("[oz] register before the handover: {before}");
    assert_ne!(before, 0);
    w.set_pauser(&pool, &g);
    assert!(w.guard(&g).armed());
    w.register_in(&w.registry, &pool, &g, &v, &w.xlm, &w.terms(BOND));
    // The owner takes the role back: claims stop freezing; an arm is refused.
    w.set_pauser(&pool, &owner);
    assert!(!w.guard(&g).armed());
    let h = w.commitment(&w.whitehat, &pool, EXPLOIT_OZ, &salt(&w.env, 91));
    assert_ne!(w.try_arm(&w.finder.clone(), &pool, &h), 0);
}

// ------------------------------------------------------------------------------------------- conformance

/// A vault-shaped contract whose asset is a Wasm contract (the OzVault itself refuses one at construction).
#[contract]
pub struct WasmAssetVault;

#[contractimpl]
impl WasmAssetVault {
    pub fn __constructor(env: Env, asset: Address) {
        env.storage().instance().set(&0u32, &asset);
    }
    pub fn asset(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn total_assets(_env: Env) -> i128 {
        1
    }
    pub fn total_supply(_env: Env) -> i128 {
        1
    }
}

#[test]
fn vault_verifier_conforms() {
    let mut w = W::new();
    let twin = w.vault_twin();
    let v = w.vault_verifier(&twin);
    let vv = vault_verifier::Client::new(&w.env, &v);
    // 1. fresh: ok, positive.
    let r0 = vv.reading(&twin);
    assert!(r0.ok && r0.value == 1_000_000_000, "{r0:?}");
    // 2. total under normal use (also the proptest above), and at extreme balances.
    let alice = Address::generate(&w.env);
    w.vault_deposit(&twin, &alice, 77 * U);
    assert!(w.try_vault_withdraw(&twin, &alice, 20 * U).is_ok());
    assert!(vv.reading(&twin).ok);
    // 3. bounded and 4. read-only.
    w.env.cost_estimate().budget().reset_unlimited();
    let _ = vv.reading(&twin);
    let res = w.env.cost_estimate().resources();
    println!("[conformance] vault reading: {} instructions, {} write entries", res.instructions, res.write_entries);
    assert!(res.instructions < 5_000_000);
    assert_eq!(res.write_entries, 0);
    // 5. catches the real attack, run for real.
    let before = vv.reading(&twin).value;
    assert!(w.try_run_for_real(EXPLOIT_OZ, &twin, 33).is_ok());
    let after = vv.reading(&twin);
    assert!(!after.ok && after.value < before && after.value == 0, "{after:?}");
    // 6. refuses an asset that is not a Stellar Asset Contract, in the verifier and in the vault.
    let wasm_asset = w.registry.clone();
    let fake = w.env.register(WasmAssetVault, (wasm_asset.clone(),));
    let e = w.env.clone();
    let refused = |f: &dyn Fn()| std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).is_err();
    assert!(refused(&|| drop(e.register(vault_verifier::WASM, (fake.clone(),)))), "verifier: NotSac");
    let o = w.owner.clone();
    assert!(refused(&|| drop(e.register(oz_vault::WASM, (o.clone(), wasm_asset.clone(), o.clone())))), "vault: NotSac");
}

#[test]
fn vault_verifier_reading_is_total_at_extreme_balances() {
    let w = W::new();
    let owner = w.owner.clone();
    let p = w.env.register(oz_vault::WASM, (owner.clone(), w.a.clone(), owner.clone()));
    let v = w.vault_verifier(&p);
    let vv = vault_verifier::Client::new(&w.env, &v);
    assert_eq!(vv.reading(&p).value, 0, "an empty vault reads 0 (nothing to lose)");
    let tiny = Address::generate(&w.env);
    w.vault_deposit(&p, &tiny, 1);
    // i128::MAX - 1 donated and synced over a supply of one share: the reading saturates, it does not fail.
    w.donate(&w.a, &p, i128::MAX - 1);
    w.unsigned();
    w.vault(&p).sync();
    let r = vv.try_reading(&p);
    println!("[conformance] vault at i128::MAX assets over 1 share: {r:?}");
    assert!(matches!(r, Ok(Ok(ref x)) if x.value == i128::MAX && x.ok));
    w.unsigned();
    assert_eq!(vv.ratchet(), i128::MAX);
}
