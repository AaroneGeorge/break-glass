//! TEST FIXTURE. Runner: uploads, deploys and runs an exploit Wasm FOR REAL in one transaction (no Sandbox,
//! nothing rolled back). It is what a thief who copied the Wasm out of a pending claim would use. The deploy salt
//! is chosen by the caller, so the caller can fund the exploit's address first.
#![no_std]
use bg_iface::ExploitClient;
use soroban_sdk::{contract, contractimpl, Address, Bytes, BytesN, ContractExecutable, Env};

#[contract]
pub struct Runner;

#[contractimpl]
impl Runner {
    pub fn run(env: Env, wasm: Bytes, pool: Address, salt: BytesN<32>) -> Address {
        let hash = env.deployer().upload_contract_wasm(wasm);
        let exploit = env.deployer().with_current_contract(salt).deploy_contract(ContractExecutable::Wasm(hash), ());
        ExploitClient::new(&env, &exploit).exploit(&pool);
        exploit
    }
}
