//! Break Glass attack suite: one or more tests per row of the attack table, against the built Wasm, with auth in
//! enforcing mode (`bg_testkit`, no `mock_all_auths`).
//!
//! Test names start with the row (`row01_` .. `row34_`), the state machine (`sm_`) or the fuzz targets (`fuzz_`),
//! so `attack/run.sh` can print pass/fail per row and write `docs/attack-report.md`.
//!
//! - Rows 1 to 13: the attack table of the plan (spoofed verdict, re-entry, budget burn, copiers, squatting,
//!   verifier swap, notice abuse, overflow, griefing, auth replay, write bytes, archival, hostile tokens).
//! - Rows 14 to 20: from the code-quality review: commit spam, ratchet and rounding drift, a hostile caller of
//!   `Sandbox.run_armed`, a squatter's Guard with a forged role getter, found-broken (1003) misuse, arm-window
//!   expiry and bond logic, the thaw-failed path.
//! - Row 21: from the round-4 review (finding F7): the loss is measured in the claim's frame, so fees, donations
//!   and `gulp` can neither hide a real loss nor make normal use read as one.
//! - Row 22: the second pool shape, OpenZeppelin's own `FungibleVault` on OZ `Pausable` with the Guard as its
//!   `pauser`: the thief refused with OZ's `EnforcedPause`, the role moved by the vault's owner, a re-pause after
//!   the owner unpaused, a squatter's Guard, donations before and under an arm, normal use in the frame.
//! - Rows 23 to 27: from the round-5 review (findings F8 to F12): nobody lifts a freeze he did not make, an empty
//!   pool reads healthy, an owner freeze before a sealed reveal cannot dodge paying, an unpaid loss under an arm
//!   keeps the freeze and returns the bond, and the arm bond rises.
//! - Rows 28 to 31: from the round-6 reviews (findings F14 to F16): a vault that deploys capital, an authorization
//!   bug caught by the verifier's canary, the grace hold after a slashed or expired arm, and the `has_role` Guard
//!   on OpenZeppelin `AccessControl`.
//! - Rows 32 to 34: findings F17 to F19, found in review: a copier who arms with the Wasm of a pending
//!   sealed reveal gains nothing on any claim path, the freeze check (the same exploit run again against the frozen
//!   pool), and the arm budget that bounds how long arms can keep a pool frozen.
//! - `sm`: a state-machine property test over the Registry lifecycle with eight named invariants (seven safety, one
//!   liveness).
//! - `fuzz`: time-boxed random inputs to verdict decoding, payout and claims (`BG_FUZZ_SECS`). The same codec
//!   properties also run under libFuzzer (`attack/fuzz`, cargo-fuzz, nightly).
//!
//! Rows 3, 4, 6, 11 and 12 also have a testnet half (`attack/scripts/testnet.ts`, through the SDK). `attack/run.sh`
//! runs everything on a clean export of one commit and writes `docs/attack-report.md`.
//!
//! A test marked `#[ignore = "OPEN: ..."]` asserts the safe behaviour of an open finding: it fails today and is
//! reported as FAIL by `attack/run.sh` (which runs ignored tests too); `cargo test --workspace` skips it so CI
//! stays green until the contract fix lands.
//!
//! Needs `stellar contract build` and `scripts/fetch-comet.sh` first. The hostile fixtures in `fixtures/` are
//! committed as Wasm (`fixtures/wasm/`); `fixtures/build.sh` rebuilds them.
#![no_std]
#[cfg(test)]
extern crate std;
#[cfg(test)]
mod common;
#[cfg(test)]
mod fuzz;
#[cfg(test)]
mod rows_a;
#[cfg(test)]
mod rows_b;
#[cfg(test)]
mod rows_c;
#[cfg(test)]
mod rows_d;
#[cfg(test)]
mod rows_e;
#[cfg(test)]
mod rows_f;
#[cfg(test)]
mod rows_g;
#[cfg(test)]
mod rows_h;
#[cfg(test)]
mod sm;
