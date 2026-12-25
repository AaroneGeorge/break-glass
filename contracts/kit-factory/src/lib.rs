//! KitFactory: deploys one Sandbox and one Registry PER PROTOCOL, from Wasm hashes fixed at the factory's
//! construction. Owned by nobody: no admin and no upgrade path. A bug or a drained escrow in one protocol's kit
//! cannot reach another protocol's escrow. The factory lists every kit it made, so a board can show which code
//! each kit runs and who asked for it. Guards are deployed afterwards by each kit's Registry (`new_guard`).
#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, Bytes, BytesN, ContractExecutable, Env,
    Vec,
};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;
pub const MAX_PAGE: u32 = 50;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Kit {
    pub protocol: Address,
    pub registry: Address,
    pub sandbox: Address,
}

/// The Wasm hashes every kit from this factory runs.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Code {
    pub sandbox: BytesN<32>,
    pub registry: BytesN<32>,
    pub guard: BytesN<32>,
    pub launcher: Address,
}

#[contracttype]
enum Key {
    Code,
    Count,
    Kit(Address),
    KitAt(u32),
}

#[contractevent]
pub struct KitDeployed {
    #[topic]
    pub protocol: Address,
    pub registry: Address,
    pub sandbox: Address,
}

#[contract]
pub struct KitFactory;

fn keep(env: &Env, k: &Key) {
    env.storage().persistent().extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND);
}

#[contractimpl]
impl KitFactory {
    pub fn __constructor(
        env: Env,
        sandbox_wasm: BytesN<32>,
        registry_wasm: BytesN<32>,
        guard_wasm: BytesN<32>,
        launcher: Address,
    ) {
        let s = env.storage().instance();
        s.set(&Key::Code, &Code { sandbox: sandbox_wasm, registry: registry_wasm, guard: guard_wasm, launcher });
        s.set(&Key::Count, &0u32);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Deploy a kit for `protocol` (its signature is required, so nobody makes a kit in a protocol's name).
    /// Salts are derived from the protocol and `salt`, so two protocols never collide.
    pub fn deploy_kit(env: Env, protocol: Address, salt: BytesN<32>) -> Kit {
        protocol.require_auth();
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let code: Code = env.storage().instance().get(&Key::Code).unwrap();
        let mut pre = protocol.clone().to_xdr(&env);
        pre.append(&Bytes::from(salt));
        let base = env.crypto().sha256(&pre).to_array();
        let mut s2 = base;
        s2[31] ^= 1;
        let sandbox = env
            .deployer()
            .with_current_contract(BytesN::from_array(&env, &base))
            .deploy_contract(ContractExecutable::Wasm(code.sandbox), (code.launcher,));
        let registry = env
            .deployer()
            .with_current_contract(BytesN::from_array(&env, &s2))
            .deploy_contract(ContractExecutable::Wasm(code.registry), (protocol.clone(), sandbox.clone(), code.guard));
        let kit = Kit { protocol: protocol.clone(), registry: registry.clone(), sandbox: sandbox.clone() };
        let n: u32 = env.storage().instance().get(&Key::Count).unwrap();
        for k in [Key::Kit(registry.clone()), Key::KitAt(n)] {
            env.storage().persistent().set(&k, &kit);
            keep(&env, &k);
        }
        env.storage().instance().set(&Key::Count, &(n + 1));
        KitDeployed { protocol, registry, sandbox }.publish(&env);
        kit
    }

    /// The kit a Registry belongs to, if this factory deployed it.
    pub fn kit(env: Env, registry: Address) -> Option<Kit> {
        env.storage().persistent().get(&Key::Kit(registry))
    }

    /// Every kit, in deployment order. At most 50 per page.
    pub fn kits(env: Env, start: u32, limit: u32) -> Vec<Kit> {
        let n: u32 = env.storage().instance().get(&Key::Count).unwrap();
        let end = n.min(start.saturating_add(limit.min(MAX_PAGE)));
        let mut out = Vec::new(&env);
        for i in start..end {
            if let Some(k) = env.storage().persistent().get(&Key::KitAt(i)) {
                out.push_back(k);
            }
        }
        out
    }

    pub fn kit_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap()
    }

    pub fn code(env: Env) -> Code {
        env.storage().instance().get(&Key::Code).unwrap()
    }
}
