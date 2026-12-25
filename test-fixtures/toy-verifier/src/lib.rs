//! TEST FIXTURE. ToyVerifier: the toy pool's safety rule and the value it protects. Stateless.
//! `ok`: the pool holds at least what it owes depositors. `value`: the pool's token balance.
#![no_std]
use bg_fixture_iface::ToyPoolClient;
use bg_iface::Reading;
use soroban_sdk::{contract, contractimpl, token, Address, Env};

#[contract]
pub struct ToyVerifier;

#[contractimpl]
impl ToyVerifier {
    pub fn reading(env: Env, pool: Address) -> Reading {
        let p = ToyPoolClient::new(&env, &pool);
        let held = token::TokenClient::new(&env, &p.token()).balance(&pool);
        Reading { ok: held >= p.total_deposits(), value: held }
    }
}
