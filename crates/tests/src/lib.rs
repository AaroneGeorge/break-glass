//! Break Glass contract tests against the built Wasm, in enforcing auth mode (see `bg_testkit`).
//!
//! - `flows`: the claim flows of the final API (sealed inline, sealed by address, armed), found broken, pin
//!   changes, events, the demo kit (pairs, twins, the attack runner, two attacks with two amounts).
//! - `spoofs`: the first and second spikes' spoof and payout tests, ported to the final Registry.
//! - `hardening`: who may register what, terms checks, notice periods, commitment binding.
//! - `auth`: the auth matrix, one negative test per "must not".
//! - `sandbox`: the Sandbox under a hostile outer caller.
//! - `verifier`: the verifier template's conformance test and the ratchet property.
//! - `props`: properties of the code table and payout maths.
//! - `ozvault`: the second pool shape, a share vault on OpenZeppelin `Pausable` with a `pauser` role held by the
//!   Guard: claims, normal use, donations, the role, and its verifier's conformance.
//!
//! Needs `stellar contract build` and `scripts/fetch-comet.sh` first.
#![cfg(test)]
extern crate std;
mod auth;
mod canary;
mod flows;
mod grace;
mod hardening;
mod ozvault;
mod props;
mod role;
mod sandbox;
mod spoofs;
mod verifier;
