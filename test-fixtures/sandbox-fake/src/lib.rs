//! TEST FIXTURE, never deploy. FakeCode: Fails with whatever u32 code it holds, wherever it is plugged in:
//! as the Registry's Sandbox (`run`, `run_inline`, `run_armed` and the freeze check), as an exploit (`exploit`) or as a verifier (`reading`). Used
//! to test that the Registry pays only for codes in the proven-loss range, and that a callee's computed
//! code never leaks through the real Sandbox.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, Address, Bytes, BytesN, Env, Error};

#[contracttype]
enum Key {
    Code,
}

#[contract]
pub struct FakeCode;

fn fail(env: &Env) -> Error {
    Error::from_contract_error(env.storage().instance().get(&Key::Code).unwrap())
}

#[contractimpl]
impl FakeCode {
    pub fn __constructor(env: Env, code: u32) {
        env.storage().instance().set(&Key::Code, &code);
    }

    pub fn set_code(env: Env, code: u32) {
        env.storage().instance().set(&Key::Code, &code);
    }

    pub fn run(env: Env, _pool: Address, _verifier: Address, _guard: Address, _exploit: Address) -> Result<(), Error> {
        Err(fail(&env))
    }

    pub fn run_inline(
        env: Env,
        _pool: Address,
        _verifier: Address,
        _guard: Address,
        _wasm: Bytes,
    ) -> Result<(), Error> {
        Err(fail(&env))
    }

    pub fn run_armed(env: Env, _pool: Address, _verifier: Address, _guard: Address, _wasm: Bytes) -> Result<(), Error> {
        Err(fail(&env))
    }

    /// The freeze check fails with the same code: a paying code reads as "the freeze does not block it".
    pub fn run_frozen(
        env: Env,
        _pool: Address,
        _verifier: Address,
        _guard: Address,
        _wasm: Bytes,
    ) -> Result<(), Error> {
        Err(fail(&env))
    }

    pub fn run_frozen_at(
        env: Env,
        _pool: Address,
        _verifier: Address,
        _guard: Address,
        _exploit: Address,
    ) -> Result<(), Error> {
        Err(fail(&env))
    }

    /// So a Registry can be constructed with this as its Sandbox.
    pub fn launcher(env: Env) -> Address {
        env.current_contract_address()
    }

    pub fn exploit_address(env: Env, _wasm_hash: BytesN<32>) -> Address {
        env.current_contract_address()
    }

    pub fn exploit(env: Env, _pool: Address) -> Result<(), Error> {
        Err(fail(&env))
    }

    pub fn reading(env: Env, _pool: Address) -> Result<(), Error> {
        Err(fail(&env))
    }
}
