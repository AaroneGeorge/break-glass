//! TEST FIXTURE. VerifierOk: an "always fine" verifier, the code a dishonest team would swap in after
//! registering so that no exploit can ever be proven. The Registry's code pins must refuse claims once it is in
//! place.
#![no_std]
use bg_iface::Reading;
use soroban_sdk::{contract, contractimpl, Address, Env};

#[contract]
pub struct VerifierOk;

#[contractimpl]
impl VerifierOk {
    pub fn reading(_env: Env, _pool: Address) -> Reading {
        Reading { ok: true, value: 1 }
    }

    pub fn ratchet(_env: Env) -> i128 {
        1
    }
}
