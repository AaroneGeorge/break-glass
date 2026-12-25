//! ATTACK FIXTURE. OddToken: a Wasm token (not a Stellar Asset Contract) with the behaviours the 6 Dec 2026 class
//! of incidents relies on. SEP-41 shaped, so Comet can hold it:
//! - `fee_bps`: every transfer delivers `amount - amount * fee_bps / 10000` (fee-on-transfer; the fee is burned);
//! - `set_lie(holder, extra)`: `balance(holder)` reports `extra` more than it holds (a lying balance);
//! - `allow_negative`: transfers of negative amounts are accepted and move tokens backwards.
//! The admin is set at construction; nothing here is meant to be safe.
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, String};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum OddError {
    Insufficient = 1,
    Allowance = 2,
    Negative = 3,
}

#[contracttype]
enum Key {
    Admin,
    Fee,
    Neg,
    Bal(Address),
    Allow(Address, Address),
    Lie(Address),
}

#[contract]
pub struct OddToken;

fn bal(env: &Env, who: &Address) -> i128 {
    env.storage().persistent().get(&Key::Bal(who.clone())).unwrap_or(0)
}

fn set_bal(env: &Env, who: &Address, v: i128) {
    env.storage().persistent().set(&Key::Bal(who.clone()), &v);
}

fn move_(env: &Env, from: &Address, to: &Address, amount: i128) {
    let neg: bool = env.storage().instance().get(&Key::Neg).unwrap_or(false);
    if amount < 0 && !neg {
        panic_with_error!(env, OddError::Negative);
    }
    let fee_bps: i128 = env.storage().instance().get(&Key::Fee).unwrap_or(0);
    let have = bal(env, from);
    if amount > have {
        panic_with_error!(env, OddError::Insufficient);
    }
    let fee = amount * fee_bps / 10_000;
    set_bal(env, from, have - amount);
    set_bal(env, to, bal(env, to) + amount - fee);
}

#[contractimpl]
impl OddToken {
    pub fn __constructor(env: Env, admin: Address, fee_bps: i128, allow_negative: bool) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Fee, &fee_bps);
        s.set(&Key::Neg, &allow_negative);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        env.storage().instance().get::<_, Address>(&Key::Admin).unwrap().require_auth();
        set_bal(&env, &to, bal(&env, &to) + amount);
    }

    pub fn set_lie(env: Env, holder: Address, extra: i128) {
        env.storage().instance().get::<_, Address>(&Key::Admin).unwrap().require_auth();
        env.storage().persistent().set(&Key::Lie(holder), &extra);
    }

    pub fn set_fee(env: Env, fee_bps: i128) {
        env.storage().instance().get::<_, Address>(&Key::Admin).unwrap().require_auth();
        env.storage().instance().set(&Key::Fee, &fee_bps);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        let lie: i128 = env.storage().persistent().get(&Key::Lie(id.clone())).unwrap_or(0);
        bal(&env, &id) + lie
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        move_(&env, &from, &to, amount);
    }

    pub fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        let k = Key::Allow(from.clone(), spender);
        let a: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        if amount > a {
            panic_with_error!(&env, OddError::Allowance);
        }
        env.storage().persistent().set(&k, &(a - amount));
        move_(&env, &from, &to, amount);
    }

    pub fn approve(env: Env, from: Address, spender: Address, amount: i128, _live_until: u32) {
        from.require_auth();
        env.storage().persistent().set(&Key::Allow(from, spender), &amount);
    }

    pub fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        env.storage().persistent().get(&Key::Allow(from, spender)).unwrap_or(0)
    }

    pub fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        let have = bal(&env, &from);
        set_bal(&env, &from, have - amount);
    }

    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn name(env: Env) -> String {
        String::from_str(&env, "Odd")
    }

    pub fn symbol(env: Env) -> String {
        String::from_str(&env, "ODD")
    }
}
