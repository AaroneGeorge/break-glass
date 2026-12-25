//! TEST FIXTURE, never deploy. NaiveSandbox: the WRONG way, kept only to prove the spoofing rule. It calls the
//! exploit with a PLAIN call, so an exploit that fails with a paying code (e.g. 110000) makes this whole frame
//! fail with that code, which the Registry reads as a proven full loss.
#![no_std]
use bg_iface::{code, ExploitClient, ReadingVerifierClient};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Bytes, BytesN, ContractExecutable, Env, Error};

#[contracttype]
enum Key {
    Launcher,
}

#[contract]
pub struct NaiveSandbox;

fn verdict(env: &Env, pool: &Address, verifier: &Address) -> Result<(), Error> {
    let ok = ReadingVerifierClient::new(env, verifier).reading(pool).ok;
    Err(Error::from_contract_error(if ok { code::NOT_PROVEN } else { code::LOSS_BASE + code::MAX_BPS }))
}

#[contractimpl]
impl NaiveSandbox {
    pub fn __constructor(env: Env, launcher: Address) {
        env.storage().instance().set(&Key::Launcher, &launcher);
    }

    pub fn run(env: Env, pool: Address, verifier: Address, _guard: Address, exploit: Address) -> Result<(), Error> {
        ExploitClient::new(&env, &exploit).exploit(&pool); // plain call: a callee's error code escapes as ours
        verdict(&env, &pool, &verifier)
    }

    /// Deploys the inline Wasm itself, without a Launcher and without `try_`. (The host masks constructor error
    /// codes, so even this is not spoofable through a constructor; see `t5_direct_deploy_does_not_leak_*`.)
    pub fn run_inline(env: Env, pool: Address, verifier: Address, _guard: Address, wasm: Bytes) -> Result<(), Error> {
        let hash = env.deployer().upload_contract_wasm(wasm);
        let exploit =
            env.deployer().with_current_contract(hash.clone()).deploy_contract(ContractExecutable::Wasm(hash), ());
        let _ = ExploitClient::new(&env, &exploit).try_exploit(&pool);
        verdict(&env, &pool, &verifier)
    }

    pub fn launcher(env: Env) -> Address {
        env.storage().instance().get(&Key::Launcher).unwrap()
    }

    pub fn exploit_address(env: Env, _wasm_hash: BytesN<32>) -> Address {
        env.current_contract_address()
    }
}
