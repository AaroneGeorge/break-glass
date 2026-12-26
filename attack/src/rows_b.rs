//! Rows 8 to 13: overflow and arithmetic, 1-bp griefing and the cost table, auth replay, write bytes (unit part),
//! testnet reset and archival, hostile tokens.
use crate::common::*;
use bg_iface::{payout, MAX_BOUNTY};
use bg_testkit::*;
use soroban_sdk::{
    testutils::{storage::Instance as _, Address as _, Ledger},
    token, vec, Address, BytesN, IntoVal, String,
};
use std::panic::{catch_unwind, AssertUnwindSafe};

// ------------------------------------------------------------------------------------------------ row 8: overflow

#[test]
fn row08_terms_out_of_range_are_refused() {
    let mut w = W::new();
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    let g = w.new_guard_in(&w.registry, &w.owner, &pool, true, &salt(&w.env, 81));
    w.set_controller(&pool, &w.owner, &g);
    let base = w.terms(BOND);
    let long_url = String::from_str(&w.env, &"x".repeat(257));
    let cases: std::vec::Vec<(Terms, u32, &str)> = std::vec![
        (Terms { bounty: 10_000_000 - 1, ..base.clone() }, 4, "bounty under MIN_BOUNTY"),
        (Terms { bounty: MAX_BOUNTY + 1, ..base.clone() }, 4, "bounty over MAX_BOUNTY"),
        (Terms { bounty: -1, ..base.clone() }, 4, "negative bounty"),
        (Terms { full_at_bps: 0, ..base.clone() }, 8, "full_at 0"),
        (Terms { full_at_bps: 10_001, ..base.clone() }, 8, "full_at over 100%"),
        (Terms { min_loss_bps: 9, ..base.clone() }, 18, "floor under 10 bps"),
        (Terms { min_loss_bps: FULL_AT + 1, ..base.clone() }, 18, "floor above full_at"),
        (Terms { bond: -1, ..base.clone() }, 19, "negative bond"),
        (Terms { bond: MAX_BOUNTY + 1, ..base.clone() }, 19, "bond over MAX_BOUNTY"),
        (Terms { arm_window: 0, ..base.clone() }, 19, "window 0 with a bond"),
        (Terms { arm_window: 17_281, ..base.clone() }, 19, "window over MAX_ARM_WINDOW"),
        (Terms { notice_ledgers: u32::MAX, ..base.clone() }, 9, "notice u32::MAX (the second spike's hole)"),
        (Terms { doc_url: long_url, ..base.clone() }, 28, "doc URL over 256 bytes"),
        (Terms { grace_ledgers: 17_281, ..base.clone() }, 30, "grace over MAX_GRACE_LEDGERS"),
        (Terms { grace_ledgers: u32::MAX, ..base.clone() }, 30, "grace u32::MAX"),
    ];
    for (t, code, what) in cases {
        let got = if t.bounty > 0 {
            w.try_register_in(&w.registry.clone(), &pool, &g, &v, &w.xlm.clone(), &t)
        } else {
            w.unsigned();
            err(w.reg().try_register(&pool, &g, &v, &w.xlm, &t))
        };
        assert_eq!(got, code, "{what}");
    }
}

#[test]
fn row08_largest_bounty_pays_exactly_without_overflow() {
    let mut w = W::new();
    for (code, full_at) in [(110_000u32, 10_000u32), (105_000, 10_000), (100_010, 10), (110_000, 10)] {
        let mut t = w.terms(0);
        t.bounty = MAX_BOUNTY;
        t.full_at_bps = full_at;
        t.min_loss_bps = 10;
        let (reg, _f, pool) = fake_kit_terms(&mut w, code, &t);
        let out = w.sealed_in(&reg, &w.whitehat.clone(), &pool, HARMLESS, 1);
        let want = payout(MAX_BOUNTY, code - 100_000, t.full_at_bps);
        // The fake Sandbox's freeze check fails with the same code: freeze_blocks is false.
        assert_eq!(out, Outcome::Paid(want, code - 100_000, true, false), "code {code} full_at {}", t.full_at_bps);
        assert!(want <= MAX_BOUNTY);
        assert_eq!(w.reg_at(&reg).registration(&pool).unwrap().escrow, MAX_BOUNTY - want);
    }
}

#[test]
fn row08_payout_maths_at_the_edges() {
    assert_eq!(payout(MAX_BOUNTY, 10_000, 10_000), MAX_BOUNTY);
    assert_eq!(payout(MAX_BOUNTY, 10_000, 1), MAX_BOUNTY, "loss above full_at is capped");
    assert_eq!(payout(MAX_BOUNTY + 1, 10_000, 10_000), 0, "out-of-range terms pay nothing");
    assert_eq!(payout(1, 1, 10_000), 0, "rounding goes down, never above the bounty");
    assert_eq!(payout(10_000_000, 9_999, 10_000), 9_999_000);
    assert_eq!(bg_iface::loss_bps(i128::MAX, 0), 10_000);
    assert_eq!(bg_iface::loss_bps(i128::MAX, i128::MAX - 1), 1, "a real loss lost to scaling still counts");
    assert_eq!(bg_iface::loss_bps(-5, -10), 0, "a non-positive before has nothing to lose");
    assert_eq!(bg_iface::decode_loss(bg_iface::encode_loss(10_000)), Some(10_000));
}

// ------------------------------------------------------------------------------------------------ row 9: griefing

#[test]
fn row09_floor_refuses_scraps_and_keeps_the_registration() {
    let mut w = W::new();
    let (reg, fake, pool, _g) = fake_kit(&mut w, 100_001, 0);
    for (i, bps) in [1u32, 5, 9].into_iter().enumerate() {
        set_code(&w, &fake, 100_000 + bps);
        assert_eq!(
            w.sealed_in(&reg, &w.whitehat.clone(), &pool, HARMLESS, i as u8),
            Outcome::NotPaid(1007),
            "{bps} bp"
        );
    }
    let r = w.reg_at(&reg).registration(&pool).unwrap();
    assert!(!r.paid && r.escrow == BOUNTY);
    assert!(!w.frozen(&pool), "no freeze for a scrap");
    set_code(&w, &fake, 100_500);
    assert!(matches!(w.sealed_in(&reg, &w.whitehat.clone(), &pool, HARMLESS, 9), Outcome::Paid(_, 500, true, _)));
}

#[test]
fn row09_arm_spam_costs_a_rising_bond_and_waits_out_a_cooldown() {
    // F12: each slashed or expired arm doubles the next arm's bond (1, 2, 4 bonds for three griefing freezes), and a
    // strike decays every STRIKE_DECAY_LEDGERS after the last.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let (o0, t0) = (w.bal(&w.xlm, &w.owner), w.bal(&w.xlm, &w.thief));
    for i in 0..3u8 {
        assert_eq!(w.reg().arm_bond(&sp.pool), BOND << i);
        w.arm(&w.thief, &sp.pool, &BytesN::from_array(&w.env, &[i; 32]));
        assert!(w.frozen(&sp.pool));
        w.advance(WINDOW + 1);
        w.expire(&sp.pool);
        assert!(!w.frozen(&sp.pool));
        assert_eq!(w.try_arm(&w.thief, &sp.pool, &BytesN::from_array(&w.env, &[9; 32])), 23, "cooldown");
        w.advance(2);
    }
    assert_eq!(w.bal(&w.xlm, &w.owner) - o0, 7 * BOND, "three griefing freezes paid the protocol 1 + 2 + 4 bonds");
    assert_eq!(t0 - w.bal(&w.xlm, &w.thief), 7 * BOND);
    assert_eq!(w.reg().arm_bond(&sp.pool), 8 * BOND);
    w.advance(720);
    assert_eq!(w.reg().arm_bond(&sp.pool), 4 * BOND, "one strike decays per 720 ledgers");
    w.advance(3 * 720);
    assert_eq!(w.reg().arm_bond(&sp.pool), BOND, "all decayed");
}

#[test]
fn row09_cost_table() {
    // The resources of every finder-side call, for the report's cost table (attacker's cost per action).
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let ar = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let line = |w: &W, what: &str| {
        let r = w.env.cost_estimate().resources();
        std::println!(
            "[cost] {what} | {} | {} | {} | {} | {}",
            r.instructions,
            r.mem_bytes,
            r.disk_read_bytes,
            r.write_entries,
            r.write_bytes
        );
    };
    let s = salt(&w.env, 1);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, HARMLESS, &s));
    line(&w, "commit");
    w.advance(1);
    w.unsigned();
    assert_eq!(w.reg().claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, HARMLESS), &s), Outcome::NotPaid(1002));
    line(&w, "claim_sealed, not proven (do-nothing Wasm)");
    w.unsigned();
    let out = {
        let s2 = salt(&w.env, 2);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s2));
        w.advance(1);
        w.unsigned();
        w.reg().claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s2)
    };
    assert!(matches!(out, Outcome::Paid(..)));
    line(&w, "claim_sealed, proven (Comet attack, 2 rounds)");
    let s3 = salt(&w.env, 3);
    w.arm(&w.finder, &ar.pool, &w.commitment(&w.whitehat, &ar.pool, HARMLESS, &s3));
    line(&w, "arm (bond + freeze)");
    w.advance(WINDOW + 1);
    w.expire(&ar.pool);
    line(&w, "expire (bond to protocol + unfreeze)");
    w.advance(2);
    let s4 = w.armed(&ar.pool, EXPLOIT_COMET, 4);
    w.advance(1);
    assert!(matches!(w.claim_armed(&ar.pool, EXPLOIT_COMET, &s4), Outcome::Paid(..)));
    line(&w, "claim_armed, proven (thaw, attack, refreeze)");
    w.unsigned();
    w.reg().bump(&ar.pool);
    line(&w, "bump");
}

// ------------------------------------------------------------------------------------------------ row 10: auth

#[test]
fn row10_claims_need_no_signature_inside_the_frame() {
    // Enforcing mode with NO signatures at all: the sealed and the armed claim still pay, so no path needs an
    // account signature inside the frame (whose nonce would be rolled back with the frame and stay replayable),
    // and the in-frame thaw runs on the Sandbox's contract auth only.
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let sp2 = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 6);
    w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
    w.arm(&w.finder, &sp2.pool, &w.commitment(&w.whitehat, &sp2.pool, EXPLOIT_COMET, &s));
    w.advance(1);
    let wasm = bytes(&w.env, EXPLOIT_COMET);
    w.unsigned();
    assert!(matches!(w.reg().claim_sealed(&w.whitehat, &sp.pool, &wasm, &s), Outcome::Paid(..)));
    w.unsigned();
    assert!(matches!(w.reg().claim_armed(&w.whitehat, &sp2.pool, &wasm, &s), Outcome::Paid(..)));
}

#[test]
fn row10_a_signature_binds_its_exact_arguments() {
    let mut w = W::new();
    let p1 = w.spawn(w.terms(BOND));
    let p2 = w.spawn(w.terms(BOND));
    let (h1, h2) = (BytesN::from_array(&w.env, &[1; 32]), BytesN::from_array(&w.env, &[2; 32]));
    // commit: signed for h1, sent with h2.
    w.sign(&w.whitehat, inv(&w.registry, "commit", w.v((w.whitehat.clone(), p1.pool.clone(), h1.clone()))));
    assert!(auth_err(w.reg().try_commit(&w.whitehat, &p1.pool, &h2)));
    // arm: signed for pool 1, sent for pool 2 (it would move the finder's bond).
    w.sign(&w.finder, w.arm_inv(&w.finder, &p1.pool, &h1, BOND));
    assert!(auth_err(w.reg().try_arm(&w.finder, &p2.pool, &h1)));
    assert!(w.reg().arm_of(&p2.pool).is_none());
    // forward: the owner signed an unfreeze; it cannot be turned into handing the role away.
    let f = sym(&w.env, "set_freeze_status");
    let a: soroban_sdk::Vec<soroban_sdk::Val> = vec![&w.env, false.into_val(&w.env)];
    w.sign(&w.owner, inv(&p1.guard, "forward", w.v((f.clone(), a.clone()))));
    let to_thief: soroban_sdk::Vec<soroban_sdk::Val> = vec![&w.env, w.thief.clone().into_val(&w.env)];
    assert!(auth_err(w.guard(&p1.guard).try_forward(&sym(&w.env, "set_controller"), &to_thief)));
    assert_eq!(w.comet(&p1.pool).get_controller(), p1.guard);
    // withdraw: a signature for pool 1 does not withdraw pool 2.
    w.sign(&w.owner, inv(&w.registry, "request_withdraw", w.v((p1.pool.clone(),))));
    assert!(auth_err(w.reg().try_request_withdraw(&p2.pool)));
}

// ------------------------------------------------------------------------------------------------ row 11: write bytes

#[test]
fn row11_claims_touch_a_bounded_set_of_entries() {
    // The unit half of row 11 (the testnet half is attack/scripts/testnet.ts): what a claim writes. The client
    // pads simulation's write bytes by the size of every read-write footprint entry; this records how many there
    // are so the padding stays bounded.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    let s = w.armed(&sp.pool, EXPLOIT_COMET, 1);
    w.advance(1);
    assert!(matches!(w.claim_armed(&sp.pool, EXPLOIT_COMET, &s), Outcome::Paid(..)));
    let r = w.env.cost_estimate().resources();
    std::println!("[row11] claim_armed: write_entries={} write_bytes={}", r.write_entries, r.write_bytes);
    assert!(r.write_entries <= 16, "a claim writes a small, fixed set of entries");
}

// ------------------------------------------------------------------------------------------------ row 12: archival

/// Extend the TTL of the SAC balance entries a claim needs: they belong to the token, not the Registry, so `bump`
/// cannot reach them. A 0-amount self-transfer by a holder would; on testnet the RPC restores them instead.
fn advance_far(w: &W, ledgers: u32, step: u32, pool: &Address) {
    let mut left = ledgers;
    while left > 0 {
        let d = left.min(step);
        w.env.ledger().with_mut(|l| l.sequence_number += d);
        left -= d;
        w.unsigned();
        w.reg().bump(pool);
    }
}

#[test]
fn row12_bump_keeps_the_registration_and_contracts_alive_past_every_ttl() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    // 1.6 million ledgers (about 92 days), three times the Registry's 518,400-ledger extension, bumping every
    // 400,000 ledgers (a weekly keep-alive job is far more often than that).
    advance_far(&w, 1_600_000, 400_000, &sp.pool);
    let r = catch_unwind(AssertUnwindSafe(|| {
        w.fund_inline(EXPLOIT_COMET);
        let s = w.armed(&sp.pool, EXPLOIT_COMET, 1);
        w.advance(1);
        w.claim_armed(&sp.pool, EXPLOIT_COMET, &s)
    }));
    match r {
        Ok(out) => assert!(matches!(out, Outcome::Paid(_, _, true, _)), "{out:?}"),
        Err(_) => panic!("after 1.6M ledgers with bumps, a claim must still settle"),
    }
}

#[test]
fn row12_measure_idle_without_bumps() {
    // Measurement (always passes): the Registry's instance TTL after `register`, and whether the test host lets a
    // call through after that many idle ledgers. The test host does not archive entries, so the archival half of
    // this row is the testnet health check (attack/scripts/testnet.ts, `ttl` step).
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    let ttl = w.env.as_contract(&w.registry, || w.env.storage().instance().get_ttl());
    w.env.ledger().with_mut(|l| l.sequence_number += ttl + 1);
    let r = catch_unwind(AssertUnwindSafe(|| {
        w.unsigned();
        w.reg().try_bump(&sp.pool)
    }));
    std::println!(
        "[row12] Registry instance TTL after register: {ttl} ledgers; bump after {} idle ledgers in the test host: {}",
        ttl + 1,
        if matches!(r, Ok(Ok(Ok(())))) { "ok (the test host does not archive)" } else { "refused (archived)" }
    );
}

#[test]
fn row12_commitments_expire_and_can_be_made_again() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.fund_inline(EXPLOIT_COMET);
    let s = salt(&w.env, 2);
    let h = w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s);
    w.commit(&w.whitehat, &sp.pool, &h);
    advance_far(&w, 17_281, 17_281, &sp.pool);
    let wasm = bytes(&w.env, EXPLOIT_COMET);
    w.unsigned();
    let code = err(w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &wasm, &s));
    assert!(code == 14 || code == 12, "too old or gone: {code}");
    w.commit(&w.whitehat, &sp.pool, &h);
    w.advance(1);
    w.fund_inline(EXPLOIT_COMET);
    w.unsigned();
    assert!(matches!(w.reg().claim_sealed(&w.whitehat, &sp.pool, &wasm, &s), Outcome::Paid(..)), "recreated");
}

#[test]
fn row12_withdraw_works_after_a_long_idle_with_bumps() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(0));
    w.request_withdraw(&sp.pool);
    advance_far(&w, 1_200_000, 400_000, &sp.pool);
    assert_eq!(w.withdraw(&sp.pool), BOUNTY);
}

// ------------------------------------------------------------------------------------------------ row 13: tokens

#[test]
fn row13_bounty_token_must_be_a_stellar_asset() {
    let mut w = W::new();
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    let g = w.new_guard_in(&w.registry, &w.owner, &pool, true, &salt(&w.env, 131));
    w.set_controller(&pool, &w.owner, &g);
    for (fee, neg) in [(0i128, false), (100, false), (0, true)] {
        let tok = w.env.register(odd::WASM, (w.owner.clone(), fee, neg));
        assert_eq!(
            w.try_register_in(&w.registry.clone(), &pool, &g, &v, &tok, &w.terms(0)),
            15,
            "NotSac fee {fee} neg {neg}"
        );
    }
}

#[test]
fn row13_limit_clawback_asset_as_escrow_blocks_payment_whole() {
    // LIMIT (documented, shown on the board): an issuer with clawback can take the escrow back. The claim that
    // follows fails whole; the Registry never pays out of nothing or half-settles.
    let mut w = W::new();
    let issuer = Address::generate(&w.env);
    let sac = w.env.register_stellar_asset_contract_v2(issuer.clone());
    sac.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::ClawbackEnabledFlag);
    let tok = sac.address();
    w.sign(&issuer, inv(&tok, "mint", w.v((w.owner.clone(), BOUNTY))));
    token::StellarAssetClient::new(&w.env, &tok).mint(&w.owner, &BOUNTY);
    let sp = w.manual(|w, pool| w.comet_verifier(pool), Some(tok.clone()), w.terms(0));
    w.sign(&issuer, inv(&tok, "clawback", w.v((w.registry.clone(), BOUNTY))));
    let clawed = token::StellarAssetClient::new(&w.env, &tok).try_clawback(&w.registry, &BOUNTY).is_ok();
    std::println!("[row13] clawback from the Registry's escrow: {}", if clawed { "succeeded" } else { "refused" });
    if clawed {
        w.fund_inline(EXPLOIT_COMET);
        let s = salt(&w.env, 1);
        w.commit(&w.whitehat, &sp.pool, &w.commitment(&w.whitehat, &sp.pool, EXPLOIT_COMET, &s));
        w.advance(1);
        w.unsigned();
        let r = w.reg().try_claim_sealed(&w.whitehat, &sp.pool, &bytes(&w.env, EXPLOIT_COMET), &s);
        assert!(r.is_err(), "the payout transfer fails, so the claim fails whole: {r:?}");
        assert!(!w.registration(&sp.pool).paid);
        assert!(!w.frozen(&sp.pool));
    }
}

/// A live Comet pool whose first token is an OddToken (a Wasm SEP-41 token with a transfer fee and a balance it can
/// lie about), with no verifier yet. Returns (pool, its tokens, the token's admin).
fn odd_comet(w: &mut W) -> (Address, soroban_sdk::Vec<Address>, Address) {
    let e = w.env.clone();
    let admin = Address::generate(&e);
    let tok = e.register(odd::WASM, (admin.clone(), 0i128, false));
    let oc = odd::Client::new(&e, &tok);
    let owner = w.owner.clone();
    w.sign(&admin, inv(&tok, "mint", w.v((owner.clone(), POOL_A))));
    oc.mint(&owner, &POOL_A);
    w.mint(&w.b, &owner, POOL_B);
    let pool = e.register(comet::WASM, ());
    let tokens = vec![&e, tok.clone(), w.b.clone()];
    let weights = vec![&e, 2_000_000i128, 8_000_000i128];
    let bals = vec![&e, POOL_A, POOL_B];
    w.sign(
        &owner,
        inv(&pool, "init", w.v((owner.clone(), tokens.clone(), weights.clone(), bals.clone(), 30_000i128)))
            .child(inv(&tok, "transfer", w.v((owner.clone(), pool.clone(), POOL_A))))
            .child(w.transfer_inv(&w.b, &owner, &pool, POOL_B)),
    );
    w.comet(&pool).init(&owner, &tokens, &weights, &bals, &30_000);
    (pool, tokens, admin)
}

/// Try to construct the Comet verifier on `pool` with `tokens`; the panic text if it is refused.
fn verifier_refusal(w: &W, pool: &Address, tokens: &soroban_sdk::Vec<Address>) -> Option<std::string::String> {
    let e = w.env.clone();
    let (p, t) = (pool.clone(), tokens.clone());
    let at = Address::generate(&e);
    w.comet_canary(pool, &at);
    let r = catch_unwind(AssertUnwindSafe(move || e.register_at(&at, verifier::WASM, (p, t, vec![&e, 1u32, 4u32]))));
    r.err().map(|x| {
        x.downcast_ref::<std::string::String>()
            .cloned()
            .or_else(|| x.downcast_ref::<&str>().map(|s| std::string::String::from(*s)))
            .unwrap_or_default()
    })
}

// F6 (found in run 0 on 9d8d51c, fixed in d9a17be): the verifier read any pool token. A 10% fee-on-transfer token
// made normal swaps a "proven loss" (Paid 66 XLM, 132 bps) and a token that lies about balance(pool) made a
// healthy pool read broken (a free 1003 freeze). Now the verifier refuses any pool token that is not a Stellar
// Asset Contract, so such a pool can never be registered with it.

#[test]
fn row13_verifier_refuses_a_fee_on_transfer_pool_token() {
    let mut w = W::new();
    let (pool, tokens, admin) = odd_comet(&mut w);
    let tok = tokens.get_unchecked(0);
    w.sign(&admin, inv(&tok, "set_fee", w.v((1_000i128,))));
    odd::Client::new(&w.env, &tok).set_fee(&1_000);
    let why = verifier_refusal(&w, &pool, &tokens).expect("the verifier was built on a fee-on-transfer token");
    std::println!("[row13] fee-on-transfer token: verifier refused ({})", why.lines().next().unwrap_or(""));
    // The test host reports a failed constructor as Error(Context, InvalidAction); the contract's own code (NotSac,
    // #3) is in the diagnostic log. The control test below builds the same verifier on SAC tokens, and an honest
    // Wasm token is refused too, so the refusal is about the token kind.
}

#[test]
fn row13_verifier_refuses_a_lying_pool_token() {
    let mut w = W::new();
    let (pool, tokens, admin) = odd_comet(&mut w);
    let tok = tokens.get_unchecked(0);
    w.sign(&admin, inv(&tok, "set_lie", w.v((pool.clone(), -POOL_A / 2))));
    odd::Client::new(&w.env, &tok).set_lie(&pool, &(-POOL_A / 2));
    assert!(
        verifier_refusal(&w, &pool, &tokens).is_some(),
        "the verifier was built on a token that lies about balances"
    );
    // An honest Wasm token (no fee, no lie) is refused too: the rule is "Stellar Asset Contracts only".
    let (pool2, tokens2, _) = odd_comet(&mut w);
    assert!(verifier_refusal(&w, &pool2, &tokens2).is_some(), "a Wasm token of any kind is refused");
}

#[test]
fn row13_verifier_accepts_stellar_asset_pool_tokens() {
    // Control: the same construction with two SACs works, so the refusals above are about the token, not the setup.
    let mut w = W::new();
    let pool = w.twin();
    let tokens = w.comet(&pool).get_tokens();
    assert!(verifier_refusal(&w, &pool, &tokens).is_none());
}
