//! Time-boxed fuzzing of verdict decoding and claim inputs (proptest generators, no shrinking: the loop runs until
//! the time is up and prints the first failing input in full).
//!
//! - `fuzz_codec`: `decode_loss`, `encode_loss`, `loss_bps` and `payout` over random and boundary values.
//! - `fuzz_verdicts_through_the_registry`: a fake Sandbox fails with a random code under random terms; the
//!   Registry's outcome, escrow, freeze and registration must match the code table exactly.
//! - `fuzz_claim_inputs`: claims on a real Comet kit with random Wasm (random bytes, truncated or bit-flipped
//!   exploits, the do-nothing Wasm), wrong salts, wrong payees and young commitments; nothing pays without a
//!   matching commitment, and every outcome conserves the escrow and freezes on a payout.
//!
//! `BG_FUZZ_SECS` sets the time per target (default 5). `BG_FUZZ_SEED` (hex, 32 bytes) replays a run; the seed of
//! every run is printed.
use crate::common::*;
use bg_iface::{decode_loss, encode_loss, loss_bps, payout, MAX_BOUNTY};
use bg_testkit::*;
use proptest::prelude::*;
use proptest::strategy::ValueTree;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
use soroban_sdk::{Bytes, BytesN};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::time::{Duration, Instant};

const MIN_CASES: u64 = 12;

fn secs() -> u64 {
    std::env::var("BG_FUZZ_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(5)
}

fn seed() -> [u8; 32] {
    if let Ok(h) = std::env::var("BG_FUZZ_SEED") {
        let mut s = [0u8; 32];
        for (i, b) in s.iter_mut().enumerate() {
            *b = u8::from_str_radix(h.get(2 * i..2 * i + 2).unwrap_or("00"), 16).unwrap_or(0);
        }
        return s;
    }
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let mut s = [0u8; 32];
    s[..16].copy_from_slice(&t.to_le_bytes());
    s
}

/// Draw values from `strat` and run `check` on each until the time is up. Returns the number of cases.
fn time_boxed<S: Strategy>(name: &str, strat: S, mut check: impl FnMut(S::Value)) -> u64
where
    S::Value: std::fmt::Debug + Clone,
{
    let sd = seed();
    let hex: std::string::String = sd.iter().map(|b| std::format!("{b:02x}")).collect();
    let mut runner = TestRunner::new_with_rng(Config::default(), TestRng::from_seed(RngAlgorithm::ChaCha, &sd));
    let (t0, limit) = (Instant::now(), Duration::from_secs(secs()));
    let mut n = 0u64;
    // Run for the time given, and at least MIN_CASES cases however slow the machine (debug builds of the test
    // host make the contract-level targets slow).
    while t0.elapsed() < limit || n < MIN_CASES {
        let v = strat.new_tree(&mut runner).expect("strategy").current();
        let keep = v.clone();
        if let Err(e) = catch_unwind(AssertUnwindSafe(|| check(v))) {
            std::println!("[fuzz] {name}: FAILED on case {n} (seed {hex}): {keep:?}");
            std::panic::resume_unwind(e);
        }
        n += 1;
    }
    std::println!("[fuzz] {name}: {n} cases in {:.1} s, 0 failures (seed {hex})", t0.elapsed().as_secs_f64());
    n
}

/// u32 codes, weighted to the edges of every range the decoder cares about.
fn code() -> impl Strategy<Value = u32> {
    prop_oneof![
        3 => any::<u32>(),
        3 => 99_990u32..=110_010,
        2 => 990u32..=1_020,
        1 => prop::sample::select(std::vec![0u32, 1, 100_000, 100_001, 110_000, 110_001, u32::MAX, u32::MAX - 1]),
    ]
}

fn amount() -> impl Strategy<Value = i128> {
    prop_oneof![
        2 => any::<i128>(),
        2 => -10i128..=10,
        2 => 0i128..=MAX_BOUNTY,
        1 => prop::sample::select(std::vec![i128::MIN, i128::MAX, MAX_BOUNTY, MAX_BOUNTY + 1, i128::MAX / 10_000 * 10_000]),
    ]
}

#[test]
fn fuzz_codec() {
    let strat = (code(), amount(), amount(), amount(), 0u32..=10_010, 0u32..=10_010, amount());
    let n = time_boxed("codec", strat, |(c, before, after, bounty, bps, full_at, after2)| {
        // decode_loss: Some only for 100001..=110000, and it round-trips.
        match decode_loss(c) {
            Some(b) => {
                assert!((100_001..=110_000).contains(&c) && b == c - 100_000 && (1..=10_000).contains(&b));
                assert_eq!(encode_loss(b), c);
            }
            None => assert!(!(100_001..=110_000).contains(&c)),
        }
        // loss_bps: in range, zero exactly when nothing was lost, monotonic in `after`.
        let l = loss_bps(before, after);
        assert!(l <= 10_000);
        assert_eq!(l == 0, before <= 0 || after >= before, "zero iff no loss: {before} {after}");
        let (lo, hi) = if after <= after2 { (after, after2) } else { (after2, after) };
        assert!(loss_bps(before, lo) >= loss_bps(before, hi), "monotonic in after");
        if before > 0 && after <= 0 {
            assert_eq!(l, 10_000);
        }
        // payout: never above the bounty, never negative, monotonic in bps, 0 for terms the Registry refuses.
        let p = payout(bounty, bps, full_at);
        assert!(p >= 0 && (p == 0 || p <= bounty));
        let valid = bounty > 0 && bounty <= MAX_BOUNTY && (1..=10_000).contains(&full_at);
        if !valid {
            assert_eq!(p, 0);
        } else {
            assert!(payout(bounty, bps.saturating_add(1), full_at) >= p);
            if bps >= full_at {
                assert_eq!(p, bounty);
            }
        }
    });
    assert!(n >= MIN_CASES);
}

#[derive(Debug, Clone)]
struct VerdictCase {
    code: u32,
    bounty: i128,
    full_at: u32,
    floor: u32,
}

#[test]
fn fuzz_verdicts_through_the_registry() {
    let strat = (code(), 10_000_000i128..=50_000 * 10_000_000, 10u32..=10_000, 10u32..=10_000)
        .prop_map(|(code, bounty, full_at, f)| VerdictCase { code, bounty, full_at, floor: 10 + f % (full_at - 9) });
    let mut w = W::new();
    let mut used = 0u32;
    let n = time_boxed("verdicts", strat, |c| {
        // A fresh world every 40 kits keeps the test host's storage small.
        used += 1;
        if used.is_multiple_of(40) {
            w = W::new();
        }
        let mut t = w.terms(0);
        t.bounty = c.bounty;
        t.full_at_bps = c.full_at;
        t.min_loss_bps = c.floor;
        let (reg, _fake, pool) = fake_kit_terms(&mut w, c.code, &t);
        let payee = w.whitehat.clone();
        let (p0, r0) = (w.bal(&w.xlm, &payee), w.bal(&w.xlm, &reg));
        let out = w.sealed_in(&reg, &payee, &pool, HARMLESS, (used % 250) as u8);
        let r = w.reg_at(&reg).registration(&pool).unwrap();
        let paid = w.bal(&w.xlm, &payee) - p0;
        assert_eq!(r0 - w.bal(&w.xlm, &reg), paid, "escrow out == payee in");
        match decode_loss(c.code) {
            Some(bps) if bps >= c.floor => {
                // The fake Sandbox fails its freeze check with the same paying code: the freeze does not block it.
                assert_eq!(out, Outcome::Paid(payout(c.bounty, bps, c.full_at), bps, true, false));
                assert!(r.paid && r.escrow == c.bounty - paid && w.frozen(&pool));
            }
            Some(_) => {
                assert_eq!(out, Outcome::NotPaid(1007));
                assert!(!r.paid && paid == 0 && !w.frozen(&pool));
            }
            None => {
                assert!(matches!(out, Outcome::NotPaid(_)), "{out:?}");
                assert!(!r.paid && paid == 0 && r.escrow == c.bounty);
                assert_eq!(w.frozen(&pool), c.code == 1003, "only found-broken freezes");
            }
        }
    });
    assert!(n >= MIN_CASES);
}

#[derive(Debug, Clone)]
enum WasmKind {
    Random(std::vec::Vec<u8>),
    Truncated(usize),
    Flipped(std::vec::Vec<(usize, u8)>),
    Harmless,
    Exploit,
}

#[derive(Debug, Clone)]
struct ClaimCase {
    wasm: WasmKind,
    wrong_salt: bool,
    wrong_payee: bool,
    reveal_other_wasm: bool,
    wait: u32,
    salt: [u8; 32],
}

fn wasm_kind() -> impl Strategy<Value = WasmKind> {
    prop_oneof![
        2 => prop::collection::vec(any::<u8>(), 0..512).prop_map(WasmKind::Random),
        1 => prop::collection::vec(any::<u8>(), 0..64).prop_map(|mut v| {
            v.splice(0..0, [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
            WasmKind::Random(v)
        }),
        2 => (0usize..EXPLOIT_COMET.len()).prop_map(WasmKind::Truncated),
        3 => prop::collection::vec((0usize..EXPLOIT_COMET.len(), 1u8..=255), 1..4).prop_map(WasmKind::Flipped),
        1 => Just(WasmKind::Harmless),
        1 => Just(WasmKind::Exploit),
    ]
}

fn materialize(k: &WasmKind) -> std::vec::Vec<u8> {
    match k {
        WasmKind::Random(v) => v.clone(),
        WasmKind::Truncated(n) => EXPLOIT_COMET[..*n].to_vec(),
        WasmKind::Flipped(f) => {
            let mut v = EXPLOIT_COMET.to_vec();
            for (i, x) in f {
                v[*i] ^= x;
            }
            v
        }
        WasmKind::Harmless => HARMLESS.to_vec(),
        WasmKind::Exploit => EXPLOIT_COMET.to_vec(),
    }
}

#[test]
fn fuzz_claim_inputs() {
    let strat = (
        wasm_kind(),
        prop::bool::weighted(0.15),
        prop::bool::weighted(0.15),
        prop::bool::weighted(0.1),
        0u32..=2,
        any::<[u8; 32]>(),
    )
        .prop_map(|(wasm, wrong_salt, wrong_payee, reveal_other_wasm, wait, salt)| ClaimCase {
            wasm,
            wrong_salt,
            wrong_payee,
            reveal_other_wasm,
            wait,
            salt,
        });
    let fresh = || {
        let mut w = W::new();
        let sp = w.spawn(w.terms(0));
        w.fund_inline(EXPLOIT_COMET);
        (w, sp)
    };
    let (mut w, mut sp) = fresh();
    let mut stats = [0u32; 5]; // paid, not paid, refused (no commitment / too young), deploy failed, cases
    let n = time_boxed("claim-inputs", strat, |c| {
        stats[4] += 1;
        let wasm = materialize(&c.wasm);
        let e = w.env.clone();
        let s = BytesN::from_array(&e, &c.salt);
        let payee = w.whitehat.clone();
        let h = w.commitment(&payee, &sp.pool, &wasm, &s);
        w.commit(&payee, &sp.pool, &h);
        w.advance(c.wait);
        let mut s2 = c.salt;
        s2[31] ^= 1;
        let reveal_salt = if c.wrong_salt { BytesN::from_array(&e, &s2) } else { s.clone() };
        let reveal_payee = if c.wrong_payee { w.thief.clone() } else { payee.clone() };
        let reveal_wasm = if c.reveal_other_wasm { EXPLOIT_COMET.to_vec() } else { wasm.clone() };
        let matches = !c.wrong_salt && !c.wrong_payee && (!c.reveal_other_wasm || reveal_wasm == wasm);
        let before = snap(&w, &sp);
        let rp0 = w.bal(&w.xlm, &reveal_payee);
        w.unsigned();
        let r = w.reg().try_claim_sealed(&reveal_payee, &sp.pool, &Bytes::from_slice(&e, &reveal_wasm), &reveal_salt);
        let after = snap(&w, &sp);
        match r {
            Ok(Ok(Outcome::Paid(amount, bps, frozen, _))) => {
                assert!(matches, "paid without a matching commitment");
                assert!(after.frozen && frozen, "frozen after a payout");
                assert_eq!(amount, payout(BOUNTY, bps, FULL_AT));
                assert_eq!(w.bal(&w.xlm, &reveal_payee) - rp0, amount, "the committed payee gets it");
                assert_eq!(before.registry_xlm - after.registry_xlm, amount);
                stats[0] += 1;
                (w, sp) = fresh();
            }
            Ok(Ok(Outcome::NotPaid(code))) => {
                assert!(matches, "settled without a matching commitment");
                assert_eq!(after.registry_xlm, before.registry_xlm);
                assert_eq!(after.frozen, code == 1003);
                assert_ne!(code, 1003, "a healthy pool read broken");
                stats[if code == 1005 { 3 } else { 1 }] += 1;
            }
            Ok(Err(_)) | Err(_) => {
                // Refused (NoCommitment 12, CommitTooYoung 13, ...): nothing changed.
                assert!(!matches || c.wait == 0, "a matching, old enough commitment was refused: {r:?}");
                assert_eq!(after, before, "a refused claim changes nothing");
                stats[2] += 1;
            }
        }
    });
    std::println!(
        "[fuzz] claim-inputs outcomes: paid {} not-paid {} deploy-failed {} refused {} (of {})",
        stats[0],
        stats[1],
        stats[3],
        stats[2],
        stats[4]
    );
    assert!(n >= MIN_CASES);
}
