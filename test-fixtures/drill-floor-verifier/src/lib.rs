//! TEST FIXTURE (DeFindex drill). FloorVerifier: a TRIPWIRE verifier for protocols we did not write (E2, the real DeFindex vault). It says the
//! protocol is safe while it holds at least `floor` of `token`, and reports `min(balance, floor)` as the protected
//! value: a withdrawal that leaves at least the floor changes nothing (the Sandbox pays a fall of `value`), and
//! the loss is measured below the floor.
//! It does not detect a bug: it lets us show the real freeze path (Registry -> Guard -> the vault's own
//! EmergencyManager `rescue`) with a claim that breaks a threshold the test sets.
#![no_std]
use bg_iface::Reading;
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env};

#[contracttype]
enum Key {
    Token,
    Floor,
}

#[contract]
pub struct DrillFloorVerifier;

#[contractimpl]
impl DrillFloorVerifier {
    pub fn __constructor(env: Env, token: Address, floor: i128) {
        env.storage().instance().set(&Key::Token, &token);
        env.storage().instance().set(&Key::Floor, &floor);
    }

    pub fn reading(env: Env, pool: Address) -> Reading {
        let t: Address = env.storage().instance().get(&Key::Token).unwrap();
        let floor: i128 = env.storage().instance().get(&Key::Floor).unwrap();
        let held = token::TokenClient::new(&env, &t).balance(&pool);
        Reading { ok: held >= floor, value: held.min(floor) }
    }
}
