//! ATTACK FIXTURE. Liar: a fake "pool" whose role getter says whatever anyone last told it. `get_controller()`
//! returns the address set with `claim_role(who)` (no auth at all: a forged getter), `set_freeze_status` records
//! the flag, and `get_total_supply` answers 1 and `get_balance` 0 so a verifier can be pointed at it. A squatter uses it to make his
//! own Guard read as armed; the Registry must still refuse to let that Guard stand for a real pool.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

#[contracttype]
enum Key {
    Holder,
    Frozen,
}

#[contract]
pub struct Liar;

#[contractimpl]
impl Liar {
    pub fn claim_role(env: Env, who: Address) {
        env.storage().instance().set(&Key::Holder, &who);
    }

    pub fn get_controller(env: Env) -> Address {
        env.storage().instance().get(&Key::Holder).unwrap()
    }

    pub fn set_freeze_status(env: Env, val: bool) {
        env.storage().instance().set(&Key::Frozen, &val);
    }

    pub fn frozen(env: Env) -> bool {
        env.storage().instance().get(&Key::Frozen).unwrap_or(false)
    }

    pub fn get_total_supply(_env: Env) -> i128 {
        1
    }

    pub fn get_balance(_env: Env, _token: Address) -> i128 {
        0
    }
}
