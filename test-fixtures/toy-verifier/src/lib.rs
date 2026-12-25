//! TEST FIXTURE. ToyVerifier: the toy pool's safety rule and the value it protects. Stateless.
//! `ok`: the pool holds at least what it owes depositors. `value`: what one deposited unit is backed by, capped at
//! 1 (scaled by 1e9): `min(held, owed) * 1e9 / owed`. A deposit or a withdrawal keeps it; only a loss lowers it
//! (the Sandbox pays a fall of `value`, so it must not be a raw balance that normal withdrawals lower).
#![no_std]
use bg_fixture_iface::ToyPoolClient;
use bg_iface::Reading;
use soroban_sdk::{contract, contractimpl, token, Address, Env};

const SCALE: i128 = 1_000_000_000;

#[contract]
pub struct ToyVerifier;

#[contractimpl]
impl ToyVerifier {
    pub fn reading(env: Env, pool: Address) -> Reading {
        let p = ToyPoolClient::new(&env, &pool);
        let held = token::TokenClient::new(&env, &p.token()).balance(&pool);
        let owed = p.total_deposits();
        let value = if owed <= 0 { SCALE } else { held.clamp(0, owed) * SCALE / owed };
        Reading { ok: held >= owed, value }
    }
}
