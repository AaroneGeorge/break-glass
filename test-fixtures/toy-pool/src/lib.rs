//! TEST FIXTURE. ToyPool (the spike's VulnerablePool): a toy deposit pool with a deliberate bug, pausable by one pauser address (the Registry).
//!
//! The bug: `withdraw` debits the caller's credit only up to what they deposited, but transfers the full amount
//! asked for. Anyone with zero credit can drain the pool. The safety rule the verifier checks is solvency:
//! `token.balance(pool) >= total_deposits`.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PoolError {
    Paused = 1,
    BadAmount = 2,
    NoPauser = 3,
}

#[contracttype]
enum Key {
    Admin,
    Token,
    Pauser,
    Paused,
    Total,
    Dep(Address),
}

#[contractevent]
pub struct PausedBy {
    pub pauser: Address,
}

#[contract]
pub struct ToyPool;

fn not_paused(env: &Env) {
    if env.storage().instance().get::<_, bool>(&Key::Paused).unwrap_or(false) {
        panic_with_error!(env, PoolError::Paused);
    }
}

fn total(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Total).unwrap_or(0)
}

fn token_addr(env: &Env) -> Address {
    env.storage().instance().get(&Key::Token).unwrap()
}

#[contractimpl]
impl ToyPool {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Token, &token);
        s.set(&Key::Total, &0i128);
        s.set(&Key::Paused, &false);
    }

    /// The protocol grants its pause right (here: to a Break Glass Guard).
    pub fn set_pauser(env: Env, pauser: Address) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&Key::Pauser, &pauser);
    }

    pub fn deposit(env: Env, from: Address, amount: i128) {
        from.require_auth();
        not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, PoolError::BadAmount);
        }
        token::TokenClient::new(&env, &token_addr(&env)).transfer(&from, env.current_contract_address(), &amount);
        let k = Key::Dep(from);
        let d: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        env.storage().persistent().set(&k, &(d + amount));
        env.storage().instance().set(&Key::Total, &(total(&env) + amount));
    }

    pub fn withdraw(env: Env, from: Address, amount: i128) {
        from.require_auth();
        not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, PoolError::BadAmount);
        }
        let k = Key::Dep(from.clone());
        let d: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        // BUG (on purpose): the credit is clamped at what was deposited, but the transfer is not.
        // The fix is `if amount > d { panic }`.
        let debit = if amount > d { d } else { amount };
        env.storage().persistent().set(&k, &(d - debit));
        env.storage().instance().set(&Key::Total, &(total(&env) - debit));
        token::TokenClient::new(&env, &token_addr(&env)).transfer(&env.current_contract_address(), &from, &amount);
    }

    pub fn pause(env: Env) {
        let pauser: Address =
            env.storage().instance().get(&Key::Pauser).unwrap_or_else(|| panic_with_error!(&env, PoolError::NoPauser));
        pauser.require_auth();
        env.storage().instance().set(&Key::Paused, &true);
        PausedBy { pauser }.publish(&env);
    }

    pub fn unpause(env: Env) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&Key::Paused, &false);
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage().instance().get(&Key::Paused).unwrap_or(false)
    }

    pub fn total_deposits(env: Env) -> i128 {
        total(&env)
    }

    pub fn deposit_of(env: Env, who: Address) -> i128 {
        env.storage().persistent().get(&Key::Dep(who)).unwrap_or(0)
    }

    pub fn token(env: Env) -> Address {
        token_addr(&env)
    }

    /// Since the second spike: the Registry binds a registration to this address's auth (no squatting).
    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    pub fn pauser(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::Pauser)
    }
}
