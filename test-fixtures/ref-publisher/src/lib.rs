//! TEST FIXTURE. RefPublisher: publishes an executable reference (Protocol 28 shared code, `env.executable_refs()`) and deploys
//! contracts that run whatever Wasm the reference points at. Used to show that the Registry's code-hash pin sees
//! through a reference: repointing the tag changes every dependant contract's code without that contract calling
//! any upgrade function, and `Address::executable()` reports the new hash.
//! `admin` alone may repoint. Test and drill use only.
#![no_std]
use soroban_sdk::{
    contract, contractimpl, contracttype, Address, BytesN, ContractExecutable, ContractExecutableRef, Env, String, Val,
    Vec,
};

#[contracttype]
enum Key {
    Admin,
}

#[contract]
pub struct RefPublisher;

#[contractimpl]
impl RefPublisher {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
    }

    /// Create or repoint the reference `tag` to `wasm_hash` (already uploaded).
    pub fn publish(env: Env, tag: String, wasm_hash: BytesN<32>) {
        env.storage().instance().get::<_, Address>(&Key::Admin).unwrap().require_auth();
        env.executable_refs().set(&tag, &wasm_hash);
    }

    pub fn current(env: Env, tag: String) -> Option<BytesN<32>> {
        env.executable_refs().get(&tag)
    }

    /// Deploy a contract whose executable is the reference `tag`, with constructor `args`.
    pub fn deploy(env: Env, tag: String, salt: BytesN<32>, args: Vec<Val>) -> Address {
        env.deployer().with_current_contract(salt).deploy_contract(
            ContractExecutable::ExternalRef(ContractExecutableRef { owner: env.current_contract_address(), tag }),
            args,
        )
    }
}
