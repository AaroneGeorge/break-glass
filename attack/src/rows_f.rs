//! Rows 23 to 27: the round-5 reviews (code quality R1 to R5, innovation, market fit).
//!
//! - Row 23 (F8): a stranger can never lift a freeze he did not create. Before the fix `arm` never asked whether the
//!   pool was already frozen, and a slashed or expired arm called `Guard.unpause`, so for one bond anyone could
//!   lift a freeze the team made during an incident, a found-broken freeze (1003), or an OZ vault's pause.
//! - Row 24 (F9): zero supply and a supply restart never read as broken (the OZ vault verifier after a full exit,
//!   an emptied Comet pool).
//! - Row 25 (F10): the owner cannot dodge a sealed claim by freezing just before the reveal: the sealed path thaws
//!   inside the erased frame too, and the pool stays frozen after the proof.
//! - Row 26 (F11): under an arm, a proven loss that does not pay (under the floor, 1007; or the verifier reads broken
//!   after, 1006) keeps the pool frozen under a hold and returns the bond. A reveal that proves nothing (1002) still
//!   slashes and lifts the arm's own freeze.
//! - Row 27 (F12): the arm bond doubles after each slashed or expired arm on a pool, decays one step per
//!   `STRIKE_DECAY_LEDGERS`, and is capped at `2^MAX_STRIKES` bonds.
use crate::common::*;
use bg_iface::code;
use bg_testkit::*;
use soroban_sdk::{testutils::Address as _, token, vec, Address, BytesN, IntoVal};

/// The team freezes its own pool through the Guard (Comet: `set_freeze_status(true)`, the Guard's freeze list).
fn team_freeze(w: &W, g: &Address) {
    w.forward(g, "set_freeze_status", vec![&w.env, true.into_val(&w.env)]);
}

/// `arm` signed by `finder` with a bond transfer of `bond`; Ok(until) or the contract error.
fn arm_paying(w: &W, finder: &Address, pool: &Address, hash: &BytesN<32>, bond: i128) -> Result<u32, u32> {
    w.sign(finder, w.arm_inv(finder, pool, hash, bond));
    match w.reg().try_arm(finder, pool, hash) {
        Ok(Ok(u)) => Ok(u),
        Err(Ok(e)) => Err(e.get_code()),
        other => panic!("arm: {other:?}"),
    }
}

/// A protected OzVault in the main Registry (as `spawn_vault`), and the depositor of its 1,000 TUSDC seed.
fn vault_with_depositor(w: &mut W, t: Terms) -> (Spawned, Address) {
    let owner = w.owner.clone();
    let (pool, depositor) = w.bare_vault(&owner);
    let v = w.vault_verifier(&pool);
    let s = salt(&w.env, 120u8.wrapping_add(w.n));
    let (f, u, r) = (w.oz_freeze_calls(), w.oz_unfreeze_calls(), w.oz_role());
    let g = w.new_guard_with(&w.registry, &owner, &pool, &f, &u, &r, &s);
    w.set_pauser(&pool, &g);
    w.register_in(&w.registry, &pool, &g, &v, &w.xlm, &t);
    (Spawned { pool, guard: g, verifier: v }, depositor)
}

/// Yield paid into the vault (1% of the seed). OZ's `total_assets` is the vault's balance, so it counts at once and
/// the share price rises above where it started.
fn vault_yield(w: &W, sp: &Spawned) {
    w.donate(&w.a, &sp.pool, 10 * U);
    assert!(w.vault_value(sp) > 1_000_000_000, "the yield raised the share price");
}

/// A stranger (the thief) tries to arm `pool` with the do-nothing Wasm; Ok(salt) if the arm went through.
fn stranger_arms(w: &W, pool: &Address, n: u8) -> Result<BytesN<32>, u32> {
    let s = salt(&w.env, n);
    let h = w.commitment(&w.thief, pool, HARMLESS, &s);
    arm_paying(w, &w.thief, pool, &h, BOND).map(|_| s)
}

// ------------------------------------------------------------------------------------------------ row 23 (F8)

#[test]
fn row23_team_freeze_is_not_lifted_by_a_strangers_junk_reveal() {
    // R1: the team freezes during an incident; a stranger arms and reveals a do-nothing Wasm one ledger later.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    team_freeze(&w, &sp.guard);
    assert!(w.frozen(&sp.pool));
    let arm = stranger_arms(&w, &sp.pool, 1);
    if let Ok(s) = &arm {
        w.advance(1);
        w.unsigned();
        let out = w.reg().claim_armed(&w.thief, &sp.pool, &bytes(&w.env, HARMLESS), s);
        std::println!("[row23] team froze; the stranger's arm went through and his junk reveal returned {out:?}");
    }
    let before = w.bal(&w.a, &sp.pool);
    let drained = w.run_for_real(EXPLOIT_COMET, &sp.pool, 2).is_some();
    std::println!(
        "[row23] team freeze, stranger's arm: {arm:?}; frozen after: {}; a thief's drain ran: {drained}",
        w.frozen(&sp.pool)
    );
    assert!(w.frozen(&sp.pool), "the team's freeze was lifted by a stranger");
    assert!(!drained && w.bal(&w.a, &sp.pool) == before, "the pool was drained after the stranger lifted the freeze");
    assert_eq!(arm.err(), Some(29), "arm on a frozen pool is refused with Frozen (29)");
}

#[test]
fn row23_found_broken_freeze_is_not_lifted_by_arm_and_expire() {
    // R2: a thief hit the pool; a do-nothing sealed claim reports it (1003, frozen); a stranger arms and expires.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 3).is_some());
    assert_eq!(w.sealed(&w.whitehat.clone(), &sp.pool, HARMLESS, 4), Outcome::NotPaid(code::ALREADY_BROKEN));
    assert!(w.frozen(&sp.pool));
    let arm = stranger_arms(&w, &sp.pool, 5);
    if arm.is_ok() {
        w.advance(WINDOW + 1);
        w.expire(&sp.pool);
    }
    let before = w.bal(&w.a, &sp.pool);
    let drained = w.run_for_real(EXPLOIT_COMET, &sp.pool, 6).is_some();
    std::println!(
        "[row23] found broken, stranger's arm: {arm:?}; frozen after expiry: {}; second drain ran: {drained}",
        w.frozen(&sp.pool)
    );
    assert!(w.frozen(&sp.pool), "a found-broken freeze was lifted by a stranger's arm and expire");
    assert!(!drained && w.bal(&w.a, &sp.pool) == before);
    assert_eq!(arm.err(), Some(29));
}

#[test]
fn row23_oz_team_pause_is_not_lifted_by_arm_and_expire() {
    // R3: the OZ vault's team pauses through the Guard; a stranger arms and lets it expire.
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(BOND));
    w.forward(&sp.guard, "pause", w.v((w.sym("__self"),)));
    assert!(w.vault_paused(&sp.pool));
    let arm = stranger_arms(&w, &sp.pool, 7);
    if arm.is_ok() {
        w.advance(WINDOW + 1);
        w.expire(&sp.pool);
    }
    let drain = w.try_run_for_real(EXPLOIT_OZ, &sp.pool, 8);
    std::println!(
        "[row23] OZ team pause, stranger's arm: {arm:?}; paused after: {}; drain: {drain:?}",
        w.vault_paused(&sp.pool)
    );
    assert!(w.vault_paused(&sp.pool), "the team's pause was lifted by a stranger");
    assert_eq!(drain, Err(OZ_ENFORCED_PAUSE));
    assert_eq!(arm.err(), Some(29));
}

#[test]
fn row23_owner_freeze_during_an_arm_survives_the_slash_and_the_expiry() {
    // The arm froze an unfrozen pool (its own freeze). The team then freezes too, as a hold of its own: neither a
    // junk reveal (slashed) nor an expiry may lift the team's freeze.
    let mut w = W::new();
    let p1 = w.spawn(w.terms(BOND));
    let p2 = w.spawn(w.terms(BOND));
    let s1 = stranger_arms(&w, &p1.pool, 9).expect("p1 is unfrozen: the arm goes through");
    let _s2 = stranger_arms(&w, &p2.pool, 10).expect("p2 is unfrozen: the arm goes through");
    team_freeze(&w, &p1.guard);
    team_freeze(&w, &p2.guard);
    w.advance(1);
    w.unsigned();
    let out = w.reg().claim_armed(&w.thief, &p1.pool, &bytes(&w.env, HARMLESS), &s1);
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN), "slashed");
    w.advance(WINDOW + 1);
    w.expire(&p2.pool);
    std::println!(
        "[row23] team froze during the arm: after the slash frozen={}, after the expiry frozen={}",
        w.frozen(&p1.pool),
        w.frozen(&p2.pool)
    );
    assert!(w.frozen(&p1.pool), "a slashed arm lifted the team's own freeze");
    assert!(w.frozen(&p2.pool), "an expired arm lifted the team's own freeze");
}

#[test]
fn row23_only_the_owner_releases_a_hold_and_arming_works_again_after() {
    // A found-broken freeze (1003) is a hold: only the owner lifts it (its `forward` of the unfreeze list).
    // Afterwards the pool is unfrozen with no hold, so an arm goes through again and its own freeze is the one a
    // later expiry lifts.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    assert!(w.run_for_real(EXPLOIT_COMET, &sp.pool, 11).is_some());
    assert_eq!(w.sealed(&w.whitehat.clone(), &sp.pool, HARMLESS, 12), Outcome::NotPaid(code::ALREADY_BROKEN));
    assert_eq!(stranger_arms(&w, &sp.pool, 13).err(), Some(29), "held: arm refused");
    owner_unfreeze(&w, &sp.guard);
    assert!(!w.frozen(&sp.pool));
    let s = stranger_arms(&w, &sp.pool, 14).expect("released: the arm goes through");
    assert!(w.frozen(&sp.pool));
    w.advance(WINDOW + 1);
    w.expire(&sp.pool);
    assert!(!w.frozen(&sp.pool), "the arm's own freeze is lifted at expiry");
    let _ = s;
}

#[test]
fn row23_a_pool_held_under_its_old_guard_stays_held_under_a_new_one() {
    // The round-3 review of F8: a payout's hold is recorded in the old Guard. The owner withdraws, moves Comet's
    // controller to a new Guard and registers again. A new Guard records `Nobody` and Comet has no getter for its
    // freeze, so before the fix a stranger could arm, reveal junk and have the slash lift the payout's freeze.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    assert!(matches!(w.sealed(&w.whitehat.clone(), &sp.pool, EXPLOIT_COMET, 1), Outcome::Paid(..)));
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Proven);
    w.withdraw(&sp.pool);
    let owner = w.owner.clone();
    let g2 = w.new_guard_in(&w.registry.clone(), &owner, &sp.pool, true, &salt(&w.env, 77));
    w.forward(&sp.guard, "set_controller", vec![&w.env, g2.clone().into_val(&w.env)]);
    let t = w.terms(BOND);
    let (reg, xlm) = (w.registry.clone(), w.xlm.clone());
    let refused = w.try_register_in(&reg, &sp.pool, &g2, &sp.verifier, &xlm, &t);
    std::println!("[row23] re-register a pool held under its old Guard with a new Guard: {refused}");
    assert_eq!(refused, 29, "Frozen: hold it through the new Guard first");
    w.hold(&g2);
    w.register_in(&reg, &sp.pool, &g2, &sp.verifier, &xlm, &t);
    assert_eq!(stranger_arms(&w, &sp.pool, 78), Err(29), "the hold carried over: no stranger can arm");
    assert!(w.frozen(&sp.pool));
}

#[test]
fn row23_forwarding_one_call_of_a_longer_unfreeze_list_keeps_the_hold() {
    // The round-3 review of F8: with an unfreeze list of several calls, one forwarded call may leave the others
    // still holding the freeze. Only a one-call list is cleared by a forward; otherwise the owner's hold stays until
    // `release` runs the whole list, so no arm can start (and later lift what the owner kept).
    let mut w = W::new();
    let pool = w.twin();
    let owner = w.owner.clone();
    let mut un = w.unfreeze_calls();
    un.push_back(un.get(0).unwrap());
    let g = w.new_guard_with(&w.registry.clone(), &owner, &pool, &w.freeze_calls(), &un, &w.role(), &salt(&w.env, 79));
    w.set_controller(&pool, &owner, &g);
    w.hold(&g);
    owner_unfreeze(&w, &g);
    std::println!("[row23] forward of one call of a two-call unfreeze list: record {:?}", w.frozen_by(&g));
    assert_eq!(w.frozen_by(&g), FrozenBy::Owner, "one call of a longer unfreeze list does not clear the hold");
    w.release(&g);
    assert_eq!(w.frozen_by(&g), FrozenBy::Nobody);
    // A one-call list is cleared by its forward, as before.
    let sp = w.spawn(w.terms(0));
    w.hold(&sp.guard);
    owner_unfreeze(&w, &sp.guard);
    assert_eq!(w.frozen_by(&sp.guard), FrozenBy::Nobody);
}

// ------------------------------------------------------------------------------------------------ row 24 (F9)

#[test]
fn row24_vault_full_exit_after_yield_then_a_new_deposit_never_reads_broken() {
    // R4: yield lifts the share price, everybody leaves, someone new deposits. The price starts again; the vault is
    // healthy, so a do-nothing claim must not read 1003 (a free pause, repeatable).
    let mut w = W::new();
    let t = w.terms(0);
    let (sp, depositor) = vault_with_depositor(&mut w, t);
    vault_yield(&w, &sp);
    let max = w.vault(&sp.pool).max_withdraw(&depositor);
    w.try_vault_withdraw(&sp.pool, &depositor, max).expect("a full exit");
    let alice = Address::generate(&w.env);
    w.vault_deposit(&sp.pool, &alice, 500 * U);
    let r = vault_verifier::Client::new(&w.env, &sp.verifier).reading(&sp.pool);
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, HARMLESS, 15);
    std::println!(
        "[row24] yield, full exit, new deposit: reading {r:?}; do-nothing claim {out:?}; paused {}",
        w.vault_paused(&sp.pool)
    );
    assert!(r.ok, "a healthy vault reads broken after a supply restart");
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool));
}

#[test]
fn row24_emptied_vault_reads_healthy() {
    let mut w = W::new();
    let t = w.terms(0);
    let (sp, depositor) = vault_with_depositor(&mut w, t);
    let max = w.vault(&sp.pool).max_withdraw(&depositor);
    w.try_vault_withdraw(&sp.pool, &depositor, max).expect("a full exit");
    let r = vault_verifier::Client::new(&w.env, &sp.verifier).reading(&sp.pool);
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, HARMLESS, 16);
    std::println!("[row24] emptied vault: reading {r:?}; do-nothing claim {out:?}");
    assert!(r.ok && r.value >= 1_000_000_000, "an empty vault is not broken, and reads OZ's price for its next share");
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool));
}

#[test]
fn row24_emptied_comet_pool_reads_healthy() {
    // The same zero-supply class on Comet: every LP exits. Comet cannot be joined again (its join divides by the
    // supply), so the pool is dead, not broken.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let shares = lp_balance(&w, &sp.pool, &w.owner);
    let min = vec![&w.env, 0i128, 0i128];
    w.sign(&w.owner, inv(&sp.pool, "exit_pool", w.v((shares, min.clone(), w.owner.clone()))));
    w.comet(&sp.pool).exit_pool(&shares, &min, &w.owner);
    assert_eq!(w.comet(&sp.pool).get_total_supply(), 0);
    let (ok, value) = reading(&w, &sp);
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, HARMLESS, 17);
    std::println!("[row24] emptied Comet pool: reading ok={ok} value={value}; do-nothing claim {out:?}");
    assert!(ok && value == i128::MAX);
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.frozen(&sp.pool));
    // Comet cannot be joined again (the same fully signed join works on a live pool: the state machine's round
    // trips), so the reading never comes back down from i128::MAX.
    let lp = Trader::new(&w);
    assert!(!lp.join(&w, &sp.pool, 1_0000000), "an emptied Comet pool took a join");
    assert_eq!(reading(&w, &sp), (true, i128::MAX));
    let live = w.spawn(w.terms(0));
    assert!(lp.join(&w, &live.pool, 1_0000000), "the control: the same join on a live pool");
    // Comet's two single-sided joins: no LP share is minted on the empty pool (each fails), while the same signed
    // calls mint shares on a live pool.
    for pool in [&live.pool, &sp.pool] {
        let s0 = w.comet(pool).get_total_supply();
        let amt = 10 * U;
        let ap = inv(&w.a, "approve", w.v((lp.who.clone(), pool.clone(), amt, live_until(&w))));
        w.sign(
            &lp.who,
            inv(pool, "dep_tokn_amt_in_get_lp_tokns_out", w.v((w.a.clone(), amt, 0i128, lp.who.clone()))).child(ap),
        );
        let r1 = w.comet(pool).try_dep_tokn_amt_in_get_lp_tokns_out(&w.a, &amt, &0, &lp.who);
        let s1 = w.comet(pool).get_total_supply();
        let out = 1_000i128;
        let max_in = 10 * U;
        let ap = inv(&w.a, "approve", w.v((lp.who.clone(), pool.clone(), max_in, live_until(&w))));
        w.sign(
            &lp.who,
            inv(pool, "dep_lp_tokn_amt_out_get_tokn_in", w.v((w.a.clone(), out, max_in, lp.who.clone()))).child(ap),
        );
        let r2 = w.comet(pool).try_dep_lp_tokn_amt_out_get_tokn_in(&w.a, &out, &max_in, &lp.who);
        let s2 = w.comet(pool).get_total_supply();
        std::println!("[row24] single-sided joins (supply {s0}): token in -> {r1:?} (supply {s1}); LP out -> {r2:?} (supply {s2})");
        if *pool == live.pool {
            assert!(s1 > s0 && s2 > s1, "the control: both single-sided joins mint on a live pool");
        } else {
            assert_eq!((s1, s2), (0, 0), "an emptied Comet pool minted an LP share");
            assert_eq!(reading(&w, &sp), (true, i128::MAX));
        }
    }
}

#[test]
fn row24_an_exploit_holding_every_vault_share_redeems_them_and_is_not_paid() {
    // The round-3 review of the F9 fix: a vault with no share read value 0, so an exploit that held every share
    // of an otherwise empty vault and redeemed them all (normal use: nobody else loses anything) read as a 100%
    // loss and took the whole bounty. OZ's own price at zero supply, `(held + 1) * SCALE`, never falls on an exit.
    let mut w = W::new();
    let t = w.terms(0);
    let (sp, depositor) = vault_with_depositor(&mut w, t);
    let max = w.vault(&sp.pool).max_withdraw(&depositor);
    w.try_vault_withdraw(&sp.pool, &depositor, max).expect("a full exit");
    let alice = Address::generate(&w.env);
    let shares = w.vault_deposit(&sp.pool, &alice, 500 * U);
    let me = soroban_sdk::Symbol::new(&w.env, "__self").into_val(&w.env);
    let ex = caller(&w, &sp.pool, "redeem", vec![&w.env, shares.into_val(&w.env), me, me, me]);
    w.sign(&alice, inv(&sp.pool, "transfer", w.v((alice.clone(), ex.clone(), shares))));
    token::TokenClient::new(&w.env, &sp.pool).transfer(&alice, &ex, &shares);
    assert_eq!(w.vault(&sp.pool).total_supply(), shares, "the exploit holds every share");
    let out = sealed_at(&w, &w.whitehat.clone(), &sp.pool, &ex, 18);
    std::println!("[row24] an exploit holding every vault share redeems them all: {out:?}");
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.vault_paused(&sp.pool));
}

#[test]
fn row24_an_exploit_holding_every_comet_lp_share_exits_and_is_not_paid() {
    // The same on Comet: an exploit that holds every LP share and exits them all harms nobody.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let shares = lp_balance(&w, &sp.pool, &w.owner);
    let e = w.env.clone();
    let me = soroban_sdk::Symbol::new(&e, "__self").into_val(&e);
    let min = vec![&e, 0i128, 0i128];
    let ex = caller(&w, &sp.pool, "exit_pool", vec![&e, shares.into_val(&e), min.into_val(&e), me]);
    w.sign(&w.owner, inv(&sp.pool, "transfer", w.v((w.owner.clone(), ex.clone(), shares))));
    token::TokenClient::new(&e, &sp.pool).transfer(&w.owner, &ex, &shares);
    assert_eq!(w.comet(&sp.pool).get_total_supply(), shares, "the exploit holds every LP share");
    let out = sealed_at(&w, &w.whitehat.clone(), &sp.pool, &ex, 19);
    std::println!("[row24] an exploit holding every Comet LP share exits them all: {out:?}");
    assert_eq!(out, Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.frozen(&sp.pool));
}

// ------------------------------------------------------------------------------------------------ row 25 (F10)

#[test]
fn row25_owner_freeze_just_before_a_sealed_reveal_still_proves_and_pays() {
    // R5: the team freezes the pool just before a finder's sealed reveal of the real exploit, so that the exploit
    // fails on the freeze and the Wasm is public for nothing. The sealed path thaws in the erased frame too.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    team_freeze(&w, &sp.guard);
    let (a0, wh0) = (w.bal(&w.a, &sp.pool), w.bal(&w.xlm, &w.whitehat));
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, EXPLOIT_COMET, 18);
    std::println!("[row25] team froze before the sealed reveal: {out:?}; frozen after {}", w.frozen(&sp.pool));
    let Outcome::Paid(amount, _, frozen) = out else { panic!("the owner dodged the sealed claim: {out:?}") };
    assert!(frozen && w.frozen(&sp.pool), "the pool stays frozen after the proof");
    assert_eq!(w.bal(&w.xlm, &w.whitehat) - wh0, amount);
    assert_eq!(w.bal(&w.a, &sp.pool), a0, "the exploit ran only in the erased frame");
}

#[test]
fn row25_oz_owner_pause_just_before_a_sealed_reveal_still_pays() {
    let mut w = W::new();
    let sp = w.spawn_vault(w.terms(0));
    w.fund_inline_with(EXPLOIT_OZ, VAULT_EXPLOIT_CAPITAL);
    w.forward(&sp.guard, "pause", w.v((w.sym("__self"),)));
    let out = w.sealed(&w.whitehat.clone(), &sp.pool, EXPLOIT_OZ, 19);
    std::println!("[row25] OZ team paused before the sealed reveal: {out:?}");
    assert_eq!(out, Outcome::Paid(BOUNTY, code::MAX_BPS, true));
    assert!(w.vault_paused(&sp.pool));
}

// ------------------------------------------------------------------------------------------------ row 26 (F11)

#[test]
fn row26_proven_under_the_floor_under_an_arm_keeps_the_freeze_and_returns_the_bond() {
    // The real one-round Comet attack under terms whose floor is 100%: proven, under the floor (1007). The exploit
    // is public now; the freeze must stay and the finder must not lose the bond for a real loss.
    let mut w = W::new();
    let t = Terms { full_at_bps: 10_000, min_loss_bps: 10_000, ..w.terms(BOND) };
    let sp = w.spawn(t);
    w.fund_inline(EXPLOIT_COMET_ONE);
    let f0 = w.bal(&w.xlm, &w.finder);
    let s = w.armed(&sp.pool, EXPLOIT_COMET_ONE, 20);
    w.advance(1);
    let out = w.claim_armed(&sp.pool, EXPLOIT_COMET_ONE, &s);
    std::println!(
        "[row26] proven under the floor under an arm: {out:?}; frozen {}; finder's bond back: {}",
        w.frozen(&sp.pool),
        w.bal(&w.xlm, &w.finder) == f0
    );
    assert_eq!(out, Outcome::NotPaid(code::BELOW_FLOOR));
    assert!(w.frozen(&sp.pool), "a proven loss under an arm was unfrozen with the exploit public");
    assert_eq!(w.bal(&w.xlm, &w.finder), f0, "the finder was slashed for a real loss");
    assert!(w.run_for_real(EXPLOIT_COMET_ONE, &sp.pool, 21).is_none(), "the thief is still refused");
}

#[test]
fn row26_fake_codes_1006_and_1007_under_an_arm_keep_the_freeze() {
    for c in [code::PROVEN_NO_LOSS, 100_005] {
        let mut w = W::new();
        let (reg, _fake, pool, _g) = fake_kit(&mut w, c, BOND);
        let f0 = w.bal(&w.xlm, &w.finder);
        let s = salt(&w.env, 22);
        let h = w.reg_at(&reg).commitment(&w.whitehat, &pool, &bytes(&w.env, HARMLESS), &s);
        arm_in(&w, &reg, &w.finder.clone(), &pool, &h);
        w.advance(1);
        w.unsigned();
        let out = w.reg_at(&reg).claim_armed(&w.whitehat, &pool, &bytes(&w.env, HARMLESS), &s);
        std::println!("[row26] Sandbox code {c} under an arm: {out:?}; frozen {}", w.frozen(&pool));
        assert!(w.frozen(&pool), "code {c}: unfrozen");
        assert_eq!(w.bal(&w.xlm, &w.finder), f0, "code {c}: slashed");
    }
}

#[test]
fn row26_not_proven_under_an_arm_still_slashes_and_lifts_the_arms_own_freeze() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let (f0, o0) = (w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner));
    let s = w.armed(&sp.pool, HARMLESS, 23);
    w.advance(1);
    assert_eq!(w.claim_armed(&sp.pool, HARMLESS, &s), Outcome::NotPaid(code::NOT_PROVEN));
    assert!(!w.frozen(&sp.pool), "the arm's own freeze is lifted");
    assert_eq!((f0 - w.bal(&w.xlm, &w.finder), w.bal(&w.xlm, &w.owner) - o0), (BOND, BOND), "slashed to the team");
}

// ------------------------------------------------------------------------------------------------ row 27 (F12)

#[test]
fn row27_the_arm_bond_doubles_after_each_slashed_or_expired_arm() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let mut paid = std::vec::Vec::new();
    // Eight arms in a row: 1, 2, 4, ..., 64 bonds, then the cap (`MAX_STRIKES` = 6) holds it at 64.
    for i in 0..8u8 {
        let bond = BOND << i.min(6);
        assert_eq!(w.bond_of(&sp.pool), bond, "the arm_bond view says what the arm will take");
        let r0 = w.bal(&w.xlm, &w.registry);
        let r = arm_paying(&w, &w.thief.clone(), &sp.pool, &BytesN::from_array(&w.env, &[40 + i; 32]), bond);
        paid.push((bond, r.map(|_| w.bal(&w.xlm, &w.registry) - r0)));
        if r.is_err() {
            break;
        }
        w.advance(WINDOW + 1);
        w.expire(&sp.pool);
        w.advance(2);
    }
    std::println!("[row27] bonds asked and taken for eight griefing arms in a row: {paid:?}");
    assert_eq!(paid.len(), 8);
    for (bond, got) in &paid {
        assert_eq!(*got, Ok(*bond), "an arm right after a slashed or expired one costs double, up to 64 bonds");
    }
    assert_eq!(w.bond_of(&sp.pool), BOND << 6, "capped at 64 bonds");
}
