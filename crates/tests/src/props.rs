//! Properties of the code table and the payout maths in `bg-iface` (20,000 cases each), ported from the spike.
use bg_iface::{code, decode_loss, encode_loss, loss_bps, payout, MAX_BOUNTY};
use proptest::prelude::*;

const LO: u32 = code::LOSS_BASE + 1;
const HI: u32 = code::LOSS_BASE + code::MAX_BPS;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(20_000))]

    /// Only 100_001..=110_000 decodes; every decoded value round-trips.
    #[test]
    fn only_the_loss_range_decodes(c in any::<u32>()) {
        match decode_loss(c) {
            Some(bps) => {
                prop_assert!((LO..=HI).contains(&c));
                prop_assert!((1..=code::MAX_BPS).contains(&bps));
                prop_assert_eq!(encode_loss(bps), c);
            }
            None => prop_assert!(!(LO..=HI).contains(&c)),
        }
    }

    /// Payout is within 0..=bounty, and exactly the bounty at or above full_at.
    #[test]
    fn payout_is_bounded(bounty in 1i128..=MAX_BOUNTY, bps in 1u32..=10_000, full_at in 1u32..=10_000) {
        let p = payout(bounty, bps, full_at);
        prop_assert!(p >= 0 && p <= bounty);
        if bps >= full_at {
            prop_assert_eq!(p, bounty);
        }
    }

    /// Payout never drops when the loss grows.
    #[test]
    fn payout_is_monotonic(bounty in 1i128..=MAX_BOUNTY, a in 0u32..=10_000, b in 0u32..=10_000, full_at in 1u32..=10_000) {
        let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
        prop_assert!(payout(bounty, lo, full_at) <= payout(bounty, hi, full_at));
    }

    /// Bad terms pay nothing (the Registry refuses them at register anyway).
    #[test]
    fn bad_terms_pay_nothing(bounty in any::<i128>(), bps in any::<u32>(), full_at in any::<u32>()) {
        let valid = bounty > 0 && bounty <= MAX_BOUNTY && (1..=10_000).contains(&full_at);
        let p = payout(bounty, bps, full_at);
        if !valid {
            prop_assert_eq!(p, 0);
        } else {
            prop_assert!(p >= 0 && p <= bounty);
        }
    }

    /// Measured loss is in 0..=10000, is 0 exactly when nothing was lost, and grows as `after` shrinks.
    #[test]
    fn loss_is_bounded_and_monotonic(before in any::<i128>(), a in any::<i128>(), b in any::<i128>()) {
        let la = loss_bps(before, a);
        prop_assert!(la <= code::MAX_BPS);
        prop_assert_eq!(la == 0, before <= 0 || a >= before);
        let (small, big) = if a <= b { (a, b) } else { (b, a) };
        prop_assert!(loss_bps(before, small) >= loss_bps(before, big));
    }

    /// The normal path with realistic balances (the any::<i128>() case above mostly hits the edges).
    #[test]
    fn loss_on_realistic_balances(before in 1i128..=1_000_000_000_000_000_000_000_000_000_000, fa in 0u64..=1_000_000, fb in 0u64..=1_000_000) {
        let a = before - before / 1_000_000 * fa as i128; // 0..=before in 1e-6 steps
        let b = before - before / 1_000_000 * fb as i128;
        let (la, lb) = (loss_bps(before, a), loss_bps(before, b));
        prop_assert!(la <= code::MAX_BPS && lb <= code::MAX_BPS);
        prop_assert_eq!(la == 0, a >= before);
        if a <= b { prop_assert!(la >= lb) } else { prop_assert!(la <= lb) }
        // Rounded up: never below the exact fraction, at most 1 bp above it.
        let exact_num = (before - a) * 10_000;
        prop_assert!(la as i128 * before >= exact_num);
        prop_assert!((la as i128 - 1) * before < exact_num || la == 0);
    }

    /// End to end: a proven loss turned into a code and back pays exactly the formula.
    #[test]
    fn measured_loss_round_trips(before in 1i128..=1_000_000_000_000_000, frac in 0u32..=20_000, bounty in 1i128..=1_000_000_000_000, full_at in 1u32..=10_000) {
        let after = before - before * frac as i128 / 10_000; // frac > 10000 means more than everything was taken
        let bps = loss_bps(before, after);
        if bps == 0 {
            return Ok(());
        }
        let c = encode_loss(bps);
        let decoded = decode_loss(c).unwrap();
        prop_assert_eq!(decoded, bps);
        let expected = bounty * core::cmp::min(decoded, full_at) as i128 / full_at as i128;
        prop_assert_eq!(payout(bounty, decoded, full_at), expected);
    }
}

#[test]
fn boundaries() {
    for c in [0, 1, 1001, 1002, 1003, 1004, 1005, 1006, 99_999, 100_000, 110_001, 110_002, 200_000, u32::MAX] {
        assert_eq!(decode_loss(c), None, "{c}");
    }
    assert_eq!(decode_loss(100_001), Some(1));
    assert_eq!(decode_loss(110_000), Some(10_000));
    assert_eq!(loss_bps(100, 95), 500);
    assert_eq!(loss_bps(100, 0), 10_000);
    assert_eq!(loss_bps(100, -50), 10_000);
    assert_eq!(loss_bps(1_000_000, 999_999), 1, "any real loss rounds up to 1 bp");
    assert_eq!(loss_bps(0, -1), 0);
    assert_eq!(loss_bps(i128::MAX, i128::MIN), 10_000);
    assert_eq!(payout(50_0000000, 500, 10_000), 2_5000000);
    assert_eq!(payout(50_0000000, 10_000, 10_000), 50_0000000);
    assert_eq!(payout(50_0000000, 500, 1_000), 25_0000000);
    assert_eq!(payout(MAX_BOUNTY, 10_000, 10_000), MAX_BOUNTY);
    assert_eq!(payout(MAX_BOUNTY + 1, 10_000, 10_000), 0);
}
