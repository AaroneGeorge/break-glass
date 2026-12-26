//! The second pool shape: `contracts/examples/oz-vault`, a vault on OpenZeppelin Stellar Contracts' `FungibleVault`
//! (ERC-4626), `Pausable` and `Ownable`, with a narrow `pauser` role held by the Guard (freeze `[pause(__self)]`,
//! unfreeze `[unpause(__self)]`, role getter `pauser`). Its planted bug (`withdraw` burns `min(needed, held)` shares)
//! lets `bg-exploit-oz-vault` take the whole vault for a 1 TUSDC deposit.
//!
//! - claims: sealed and armed claims are paid and frozen; the thief's real run is refused with OZ's
//!   `EnforcedPause` (#1000); the unprotected twin is drained for real.
//! - normal use: deposits, withdrawals and redemptions inside a claim's frame read 1002 and pay nothing; in any
//!   order, with donations, they never lower the value or read broken (fixed floor, F9).
//! - donations: a donation before or under an arm does not block a real claim.
//! - role: only the pauser pauses; only the owner moves the role; the Guard reads armed only while it holds it.
//! - conformance: the verifier template's checks for `bg-verifier-vault`, also on OZ's own unmodified example vault.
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
        &sp.guard,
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
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true, true));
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
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true, true));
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
    RedeemHalf(u8),
    /// Redeem every share the user holds; user 3 is the seed depositor, so the supply can reach zero (and restart).
    RedeemAll(u8),
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0u8..3, 1i128..5_000 * U).prop_map(|(u, a)| Op::Deposit(u, a)),
        (0u8..3, 1u8..100).prop_map(|(u, p)| Op::WithdrawPart(u, p)),
        (0u8..3).prop_map(Op::WithdrawAll),
        (1i128..500 * U).prop_map(Op::Donate),
        (0u8..3).prop_map(Op::RedeemHalf),
        (0u8..4).prop_map(Op::RedeemAll),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 24, ..ProptestConfig::default() })]
    /// Deposits, partial and full withdrawals and redemptions by three users and the seed depositor (so the supply
    /// can reach zero and start again), and donations, in any order: the reading never fails, never reads broken,
    /// and the value never falls (so no normal use is ever paid, also the last exit).
    #[test]
    fn oz_vault_normal_use_never_lowers_assets_per_share(ops in prop::collection::vec(op(), 1..16)) {
        let mut w = W::new();
        let (sp, seed) = w.spawn_vault_with(w.terms(0));
        let mut users: std::vec::Vec<Address> = (0..3).map(|_| Address::generate(&w.env)).collect();
        users.push(seed);
        let vv = vault_verifier::Client::new(&w.env, &sp.verifier);
        let mut peak = w.vault_value(&sp);
        for o in &ops {
            match o {
                Op::Deposit(u, a) => {
                    // OZ refuses a deposit that would mint no share (411 VaultZeroShares, e.g. into an emptied vault
                    // that kept donations): a refusal, not a change.
                    let who = &users[*u as usize];
                    w.mint(&w.a, who, *a);
                    w.sign(who, inv(&sp.pool, "deposit", w.v((*a, who.clone(), who.clone(), who.clone())))
                        .child(w.transfer_inv(&w.a, who, &sp.pool, *a)));
                    let d = w.vault(&sp.pool).try_deposit(a, who, who, who);
                    prop_assert!(matches!(d, Ok(Ok(_))) || format!("{d:?}").contains("#411"), "{o:?}: {d:?}");
                }
                Op::WithdrawPart(u, p) => {
                    let m = w.vault(&sp.pool).max_withdraw(&users[*u as usize]) * *p as i128 / 100;
                    if m > 0 { prop_assert!(w.try_vault_withdraw(&sp.pool, &users[*u as usize], m).is_ok()); }
                }
                Op::WithdrawAll(u) => {
                    let m = w.vault(&sp.pool).max_withdraw(&users[*u as usize]);
                    if m > 0 { prop_assert!(w.try_vault_withdraw(&sp.pool, &users[*u as usize], m).is_ok()); }
                }
                Op::Donate(a) => w.donate(&w.a, &sp.pool, *a),
                Op::RedeemHalf(u) | Op::RedeemAll(u) => {
                    let who = &users[*u as usize];
                    let max = w.vault(&sp.pool).max_redeem(who);
                    let sh = if matches!(o, Op::RedeemAll(_)) { max } else { max / 2 };
                    if sh > 0 {
                        w.sign(who, inv(&sp.pool, "redeem", w.v((sh, who.clone(), who.clone(), who.clone()))));
                        prop_assert!(w.vault(&sp.pool).try_redeem(&sh, who, who, who).is_ok());
                    }
                }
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
fn oz_vault_a_donation_under_an_arm_does_not_block_the_claim() {
    // OZ's `total_assets` is the vault's balance: a donation counts at once, here 20% while paused. It is in v0, the
    // claim's own first reading, so the drain still reads 100%.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_OZ, 11);
    w.advance(1);
    let v = w.vault_value(&sp);
    w.donate(&w.a, &sp.pool, VAULT_SEED / 5);
    assert!(w.vault_value(&sp) > v, "a donation counts at once");
    let out = w.claim_armed(&sp.pool, EXPLOIT_OZ, &s);
    println!("[oz] 20% donated under an arm: {out:?}");
    assert_eq!(out, Outcome::Paid(payout_full(&w), code::MAX_BPS, true, true));
    assert_eq!(w.bal(&w.xlm, &w.finder), f0);
    assert_eq!(w.bal(&w.a, &sp.pool), VAULT_SEED + CANARY + VAULT_SEED / 5, "rolled back, donation still there");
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
    // A second pause is OZ's EnforcedPause (stock OZ `pause`; the Guard asks `paused()` first, so it never sends
    // one). Deposits get OZ's EnforcedPause too.
    w.sign(&pauser, inv(&pool, "pause", w.v((pauser.clone(),))));
    assert_eq!(err(w.vault(&pool).try_pause(&pauser)), OZ_ENFORCED_PAUSE);
    assert!(w.vault_paused(&pool));
    let alice = Address::generate(&w.env);
    w.mint(&w.a, &alice, U);
    let d = w.v((U, alice.clone(), alice.clone(), alice.clone()));
    w.sign(&alice, inv(&pool, "deposit", d).child(w.transfer_inv(&w.a, &alice, &pool, U)));
    assert_eq!(err(w.vault(&pool).try_deposit(&U, &alice, &alice, &alice)), OZ_ENFORCED_PAUSE);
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
    pub fn query_asset(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn decimals(_env: Env) -> u32 {
        7
    }
    pub fn total_assets(_env: Env) -> i128 {
        1
    }
    pub fn total_supply(_env: Env) -> i128 {
        1
    }
}

/// The OzVault twin for the conformance check (`bg-verifier-conformance`): deposits, withdrawals and redemptions
/// by two holders, a donation, then the planted drain run for real. With `steal`, the attack is instead the
/// missing-auth theft of the canary on the no-auth fixture (`test-fixtures/oz-noauth-vault`).
struct VaultSubject {
    w: W,
    pool: Address,
    v: Address,
    holders: [Address; 2],
    attack: std::vec::Vec<u8>,
}

impl bg_verifier_conformance::Subject for VaultSubject {
    fn env(&self) -> &Env {
        &self.w.env
    }
    fn pool(&self) -> &Address {
        &self.pool
    }
    fn verifier(&self) -> &Address {
        &self.v
    }
    fn steps(&self) -> usize {
        6
    }
    fn step(&mut self, i: usize) -> bool {
        let (w, p, [a, b]) = (&self.w, &self.pool, &self.holders);
        match i {
            0 => w.vault_deposit(p, a, 77 * U) > 0,
            1 => w.vault_deposit(p, b, 3 * U + 1) > 0,
            2 => w.try_vault_withdraw(p, a, 20 * U).is_ok(),
            3 => {
                w.donate(&w.a, p, 5 * U);
                true
            }
            4 => w.try_vault_withdraw(p, b, U).is_ok(),
            _ => w.try_vault_withdraw(p, a, w.vault(p).max_withdraw(a)).is_ok(),
        }
    }
    fn attack(&mut self) -> bool {
        self.w.try_run_for_real(&self.attack, &self.pool, 33).is_ok()
    }
}

fn vault_subject(wasm: &[u8], steal: bool) -> VaultSubject {
    let mut w = W::new();
    let owner = w.owner.clone();
    let (pool, _) = w.bare_vault_of(wasm, &owner);
    let v = w.vault_verifier(&pool);
    let holders = [Address::generate(&w.env), Address::generate(&w.env)];
    let attack = if steal { with_victim(OZ_STEAL, &v) } else { EXPLOIT_OZ.to_vec() };
    VaultSubject { w, pool, v, holders, attack }
}

#[test]
fn vault_verifier_conforms() {
    let mut s = vault_subject(oz_vault::WASM, false);
    let r = bg_verifier_conformance::check(&mut s, &bg_verifier_conformance::Options::default());
    println!("[conformance] vault, planted drain: {r:?}");
    assert!(r.all(), "{r:?}");
    assert_eq!(r.after_attack, 0, "the drain takes everything");
    // The same checks with the canary theft as the attack, on the no-auth vault.
    let mut s = vault_subject(oz_noauth::WASM, true);
    let r = bg_verifier_conformance::check(&mut s, &bg_verifier_conformance::Options::default());
    println!("[conformance] vault, missing-auth theft of the canary: {r:?}");
    assert!(r.all(), "{r:?}");
    // 7. refuses an asset that is not a Stellar Asset Contract, in the verifier and in the vault.
    let w = W::new();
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
    let r0 = vv.reading(&p);
    println!("[conformance] a vault holding only the canary: {r0:?}");
    assert!(r0.ok && r0.value == 1_000_000_000, "OZ's price for a share: {r0:?}");
    let tiny = Address::generate(&w.env);
    w.vault_deposit(&p, &tiny, 1);
    // Donated up to i128::MAX over the canary and one more share: the reading saturates, it does not fail.
    w.donate(&w.a, &p, i128::MAX - CANARY - 1);
    let r = vv.try_reading(&p);
    println!("[conformance] vault at i128::MAX assets: {r:?}");
    assert!(matches!(r, Ok(Ok(ref x)) if x.value == i128::MAX && x.ok));
    assert_eq!(vv.floor(), 1_000_000_000, "the floor is fixed");
    // A canary of i128::MAX - 1 shares (the largest the asset allows) at one asset per share: exact, no overflow.
    let q = w.env.register(oz_vault::WASM, (owner.clone(), w.a.clone(), owner.clone()));
    let at = Address::generate(&w.env);
    w.vault_deposit_for(&q, &at, i128::MAX - 1);
    let qv = vault_verifier::Client::new(&w.env, &w.env.register_at(&at, vault_verifier::WASM, (q.clone(),)));
    let r = qv.try_reading(&q);
    println!("[conformance] canary of i128::MAX - 1 shares: {r:?}");
    assert!(matches!(r, Ok(Ok(ref x)) if x.value == 1_000_000_000 && x.ok));
}

// ------------------------------------------------------------------------------------------- OZ's own vault

/// `who` deposits `amt` of TUSDC into an OZ FungibleVault with OZ's own signature, `deposit(assets, receiver, from,
/// operator)`, as its own operator.
fn oz_deposit(w: &W, pool: &Address, who: &Address, amt: i128) -> i128 {
    w.mint(&w.a, who, amt);
    w.sign(
        who,
        inv(pool, "deposit", w.v((amt, who.clone(), who.clone(), who.clone())))
            .child(w.transfer_inv(&w.a, who, pool, amt)),
    );
    oz_stock::Client::new(&w.env, pool).deposit(&amt, who, who, who)
}

#[test]
fn vault_verifier_reads_a_stock_oz_fungible_vault() {
    // OpenZeppelin's own FungibleVault example, unmodified (test-fixtures/oz-stock-vault): `query_asset`, and
    // `total_assets` = the vault's balance. The verifier must read it, and normal use and donations never lower it.
    let w = W::new();
    let e = &w.env;
    let p = e.register(
        oz_stock::WASM,
        (
            soroban_sdk::String::from_str(e, "Vault TUSDC"),
            soroban_sdk::String::from_str(e, "vTUSDC"),
            w.a.clone(),
            0u32,
        ),
    );
    let alice = Address::generate(e);
    oz_deposit(&w, &p, &alice, 1_000 * U);
    // The canary: shares deposited for the verifier's address before it is constructed.
    let at = Address::generate(e);
    w.mint(&w.a, &alice, CANARY);
    w.sign(
        &alice,
        inv(&p, "deposit", w.v((CANARY, at.clone(), alice.clone(), alice.clone())))
            .child(w.transfer_inv(&w.a, &alice, &p, CANARY)),
    );
    oz_stock::Client::new(e, &p).deposit(&CANARY, &at, &alice, &alice);
    let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        e.register_at(&at, vault_verifier::WASM, (p.clone(),))
    }));
    println!("[oz] vault verifier on OZ's own FungibleVault: constructed = {}", made.is_ok());
    let v = made.expect("the vault verifier cannot be constructed on OZ's own FungibleVault");
    let vv = vault_verifier::Client::new(e, &v);
    let r0 = vv.reading(&p);
    assert!(r0.ok && r0.value == 1_000_000_000, "{r0:?}");
    // A donation counts at once (total_assets is the balance) and only lifts the value.
    w.donate(&w.a, &p, 100 * U);
    let r1 = vv.reading(&p);
    assert!(r1.ok && r1.value > r0.value, "{r1:?}");
    // Normal use: another deposit, and a withdrawal with OZ's signature; the value never falls.
    let bob = Address::generate(e);
    oz_deposit(&w, &p, &bob, 333 * U);
    let c = oz_stock::Client::new(e, &p);
    let m = c.max_withdraw(&bob);
    w.sign(&bob, inv(&p, "withdraw", w.v((m, bob.clone(), bob.clone(), bob.clone()))));
    c.withdraw(&m, &bob, &bob, &bob);
    let r2 = vv.reading(&p);
    assert!(r2.ok && loss_bps(r1.value, r2.value) == 0, "{r1:?} -> {r2:?}");
}
