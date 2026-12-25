//! Coverage-guided fuzzing of the one verdict parser and the payout arithmetic (bg-iface), with overflow checks
//! on: any panic is a finding. The same properties as attack/src/fuzz.rs `fuzz_codec`, driven by libFuzzer.
#![no_main]
use bg_iface::{decode_loss, encode_loss, loss_bps, payout, MAX_BOUNTY};
use libfuzzer_sys::fuzz_target;

fn i128_at(d: &[u8], at: usize) -> i128 {
    let mut b = [0u8; 16];
    for (i, x) in b.iter_mut().enumerate() {
        *x = d.get(at + i).copied().unwrap_or(0);
    }
    i128::from_le_bytes(b)
}

fn u32_at(d: &[u8], at: usize) -> u32 {
    let mut b = [0u8; 4];
    for (i, x) in b.iter_mut().enumerate() {
        *x = d.get(at + i).copied().unwrap_or(0);
    }
    u32::from_le_bytes(b)
}

fuzz_target!(|d: &[u8]| {
    let (c, bps, full_at) = (u32_at(d, 0), u32_at(d, 4) % 20_000, u32_at(d, 8) % 20_000);
    let (before, after, after2, bounty) = (i128_at(d, 12), i128_at(d, 28), i128_at(d, 44), i128_at(d, 60));

    match decode_loss(c) {
        Some(b) => {
            assert!((100_001..=110_000).contains(&c) && b == c - 100_000);
            assert_eq!(encode_loss(b), c);
        }
        None => assert!(!(100_001..=110_000).contains(&c)),
    }

    let l = loss_bps(before, after);
    assert!(l <= 10_000);
    assert_eq!(l == 0, before <= 0 || after >= before);
    let (lo, hi) = if after <= after2 { (after, after2) } else { (after2, after) };
    assert!(loss_bps(before, lo) >= loss_bps(before, hi));

    let p = payout(bounty, bps, full_at);
    assert!(p >= 0 && (p == 0 || p <= bounty));
    if bounty > 0 && bounty <= MAX_BOUNTY && (1..=10_000).contains(&full_at) {
        assert!(payout(bounty, bps + 1, full_at) >= p);
        if bps >= full_at {
            assert_eq!(p, bounty);
        }
    } else {
        assert_eq!(p, 0);
    }
});
