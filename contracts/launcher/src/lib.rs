//! Launcher: uploads and deploys an inline exploit for the Sandbox. It exists so that the Sandbox reaches the
//! deploy (and the exploit's constructor) through a `try_` call. Everything it creates during a claim is rolled
//! back with the Sandbox frame.
//!
//! The deploy address is bound to the caller: salt = sha256(caller XDR || sha256(wasm)), and `launch` needs the
//! caller's authorization. So only a Sandbox can deploy at its own exploit address. Without this, anyone could
//! deploy the exploit for real at the shared address once, and every later inline claim with the same Wasm would
//! fail with 1005 (the address would already be taken). The finder funds `address_for(sandbox, hash)` with the
//! exploit's capital before a claim.
#![no_std]
use soroban_sdk::{contract, contractimpl, xdr::ToXdr, Address, Bytes, BytesN, ContractExecutable, Env};

#[contract]
pub struct Launcher;

fn salt_for(env: &Env, caller: &Address, wasm_hash: &BytesN<32>) -> BytesN<32> {
    let mut pre = caller.clone().to_xdr(env);
    pre.append(&Bytes::from(wasm_hash.clone()));
    env.crypto().sha256(&pre).to_bytes()
}

#[contractimpl]
impl Launcher {
    pub fn launch(env: Env, caller: Address, wasm: Bytes) -> Address {
        caller.require_auth();
        let hash = env.deployer().upload_contract_wasm(wasm);
        let salt = salt_for(&env, &caller, &hash);
        env.deployer().with_current_contract(salt).deploy_contract(ContractExecutable::Wasm(hash), ())
    }

    /// Where `launch(caller, wasm)` deploys a Wasm with this hash.
    pub fn address_for(env: Env, caller: Address, wasm_hash: BytesN<32>) -> Address {
        let salt = salt_for(&env, &caller, &wasm_hash);
        env.deployer().with_current_contract(salt).deployed_address()
    }
}
