//! CometKit (demo): makes Comet pools for the demo in one transaction each, and runs attacks on them for real.
//!
//! Comet is built from CometDEX/comet-contracts-v1 at ef4cbfad (AGPL-3.0) by `scripts/fetch-comet.sh`; its source
//! and Wasm are not part of this repository. This kit only deploys that Wasm by hash.
//!
//! - `spawn`: a **protected** pool. Pulls the starting balances from the owner, deploys and `init`s the pool with
//!   this kit as first controller, deploys a value-per-share verifier, asks the owner's Registry for a Guard
//!   (freeze = `set_freeze_status(true)`, unfreeze = `set_freeze_status(false)`, role getter =
//!   `get_controller`), hands the controller to the Guard with Comet's own `set_controller`, gives the LP shares to
//!   the owner (less 1/1000 sent to the verifier first, its canary) and registers the pool. The owner signs one
//!   auth tree.
//! - `spawn_twin`: an **unprotected twin** with the same spec; the owner is its controller.
//! - `spawn_pair`: both, recorded in the kit's pair list (the site's spare pairs).
//! - `attack`: deploys one of the kit's approved attack Wasms and runs it FOR REAL against a pool. On a twin of
//!   this kit the attack gets `capital` of the pool's first token from the kit's float (at most
//!   `MAX_TWIN_RUNS` runs per twin, so the float cannot be drained); on any other pool it gets nothing, which is
//!   what a thief without capital would see (on a frozen pool it fails at the first swap). Profits stay in the
//!   attack contract.
#![no_std]
use bg_iface::{Call, CometClient, ExploitClient, RegistrySetupClient, Terms};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, ContractExecutable, Env, IntoVal, Symbol, Vec,
};

pub const MAX_TWIN_RUNS: u32 = 3;
pub const MAX_PAGE: u32 = 50;
/// The verifier's canary is 1 / CANARY_PART of a protected pool's LP shares.
pub const CANARY_PART: i128 = 1_000;
const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CometKitError {
    NotAnAttack = 1,
    NoRunsLeft = 2,
    BadSpec = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolSpec {
    pub tokens: Vec<Address>,
    /// Comet weights (7 decimals), e.g. [2_000_000, 8_000_000] for 20/80.
    pub weights: Vec<i128>,
    /// The same weights as small integers for the verifier (20/80 = [1, 4] in token order).
    pub vweights: Vec<u32>,
    pub balances: Vec<i128>,
    pub swap_fee: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Spawned {
    pub pool: Address,
    pub guard: Address,
    pub verifier: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pair {
    pub protected: Spawned,
    pub twin: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AttackRun {
    pub exploit: Address,
    /// True if the kit gave the attack its capital (twins only).
    pub funded: bool,
    /// The pool's balance of its first token before and after the run.
    pub before: i128,
    pub after: i128,
}

#[contracttype]
enum Key {
    CometWasm,
    VerifierWasm,
    Attacks,
    Capital,
    Nonce,
    PairCount,
    PairAt(u32),
    Twin(Address),
}

#[contractevent]
pub struct PairSpawned {
    #[topic]
    pub protected: Address,
    pub twin: Address,
    pub index: u32,
}

#[contractevent]
pub struct AttackRan {
    #[topic]
    pub pool: Address,
    pub exploit: Address,
    pub funded: bool,
    pub before: i128,
    pub after: i128,
}

#[contract]
pub struct CometKit;

fn inst<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: Key) -> T {
    env.storage().instance().get(&k).unwrap()
}

fn keep(env: &Env, k: &Key) {
    env.storage().persistent().extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND);
}

fn derive(env: &Env, owner: &Address, salt: &BytesN<32>, tag: u8) -> BytesN<32> {
    let mut pre = owner.clone().to_xdr(env);
    pre.append(&Bytes::from(salt.clone()));
    pre.push_back(tag);
    env.crypto().sha256(&pre).to_bytes()
}

/// Deploy and `init` a Comet pool from `spec`, with this kit as controller and the owner's balances.
fn new_pool(env: &Env, owner: &Address, spec: &PoolSpec, salt: BytesN<32>) -> Address {
    let n = spec.tokens.len();
    if n < 2 || spec.weights.len() != n || spec.vweights.len() != n || spec.balances.len() != n {
        panic_with_error!(env, CometKitError::BadSpec);
    }
    let me = env.current_contract_address();
    let pool = env
        .deployer()
        .with_current_contract(salt)
        .deploy_contract(ContractExecutable::Wasm(inst(env, Key::CometWasm)), ());
    let mut auths = Vec::new(env);
    for i in 0..n {
        let (t, amt) = (spec.tokens.get_unchecked(i), spec.balances.get_unchecked(i));
        token::TokenClient::new(env, &t).transfer(owner, &me, &amt);
        // Comet's init pulls the starting balances from the controller (this kit) with `transfer`.
        auths.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: t,
                fn_name: Symbol::new(env, "transfer"),
                args: (me.clone(), pool.clone(), amt).into_val(env),
            },
            sub_invocations: vec![env],
        }));
    }
    env.authorize_as_current_contract(auths);
    CometClient::new(env, &pool).init(&me, &spec.tokens, &spec.weights, &spec.balances, &spec.swap_fee);
    pool
}

fn give_lp(env: &Env, pool: &Address, owner: &Address) {
    let me = env.current_contract_address();
    let lp = token::TokenClient::new(env, pool);
    lp.transfer(&me, owner, &lp.balance(&me));
}

fn protected(
    env: &Env,
    owner: &Address,
    registry: &Address,
    spec: &PoolSpec,
    bounty_token: &Address,
    terms: &Terms,
    salt: &BytesN<32>,
) -> Spawned {
    let pool = new_pool(env, owner, spec, derive(env, owner, salt, 0));
    // The verifier's canary: a part of the LP shares sent to its address before it is deployed (it reads them as
    // its fixed position at construction).
    let at = env.deployer().with_current_contract(derive(env, owner, salt, 1));
    let lp = token::TokenClient::new(env, &pool);
    let me = env.current_contract_address();
    lp.transfer(&me, at.deployed_address(), &(lp.balance(&me) / CANARY_PART));
    let verifier = at.deploy_contract(
        ContractExecutable::Wasm(inst(env, Key::VerifierWasm)),
        (pool.clone(), spec.tokens.clone(), spec.vweights.clone()),
    );
    let set = Symbol::new(env, "set_freeze_status");
    let freeze = vec![env, Call { func: set.clone(), args: vec![env, true.into_val(env)] }];
    let unfreeze = vec![env, Call { func: set, args: vec![env, false.into_val(env)] }];
    let reg = RegistrySetupClient::new(env, registry);
    let guard = reg.new_guard(owner, &pool, &freeze, &unfreeze, &Symbol::new(env, "get_controller"), salt);
    CometClient::new(env, &pool).set_controller(&guard);
    give_lp(env, &pool, owner);
    reg.register(&pool, &guard, &verifier, bounty_token, terms);
    Spawned { pool, guard, verifier }
}

fn twin(env: &Env, owner: &Address, spec: &PoolSpec, salt: &BytesN<32>) -> Address {
    let pool = new_pool(env, owner, spec, derive(env, owner, salt, 2));
    CometClient::new(env, &pool).set_controller(owner);
    give_lp(env, &pool, owner);
    let k = Key::Twin(pool.clone());
    env.storage().persistent().set(&k, &0u32);
    keep(env, &k);
    pool
}

#[contractimpl]
impl CometKit {
    /// `attacks`: Wasm hashes (already uploaded) that `attack` may run. `capital`: what a twin run gets.
    pub fn __constructor(
        env: Env,
        comet_wasm: BytesN<32>,
        verifier_wasm: BytesN<32>,
        attacks: Vec<BytesN<32>>,
        capital: i128,
    ) {
        let s = env.storage().instance();
        s.set(&Key::CometWasm, &comet_wasm);
        s.set(&Key::VerifierWasm, &verifier_wasm);
        s.set(&Key::Attacks, &attacks);
        s.set(&Key::Capital, &capital);
        s.set(&Key::Nonce, &0u32);
        s.set(&Key::PairCount, &0u32);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// A protected pool, registered in `registry` (the owner's kit) with `terms`.
    pub fn spawn(
        env: Env,
        owner: Address,
        registry: Address,
        spec: PoolSpec,
        bounty_token: Address,
        terms: Terms,
        salt: BytesN<32>,
    ) -> Spawned {
        owner.require_auth();
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        protected(&env, &owner, &registry, &spec, &bounty_token, &terms, &salt)
    }

    /// An unprotected twin: same code and spec, the owner is its controller, nothing registered.
    pub fn spawn_twin(env: Env, owner: Address, spec: PoolSpec, salt: BytesN<32>) -> Address {
        owner.require_auth();
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        twin(&env, &owner, &spec, &salt)
    }

    /// A protected pool and its twin, added to the pair list. The owner pays both pools' balances.
    pub fn spawn_pair(
        env: Env,
        owner: Address,
        registry: Address,
        spec: PoolSpec,
        bounty_token: Address,
        terms: Terms,
        salt: BytesN<32>,
    ) -> Pair {
        owner.require_auth();
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let p = Pair {
            protected: protected(&env, &owner, &registry, &spec, &bounty_token, &terms, &salt),
            twin: twin(&env, &owner, &spec, &salt),
        };
        let n: u32 = inst(&env, Key::PairCount);
        let k = Key::PairAt(n);
        env.storage().persistent().set(&k, &p);
        keep(&env, &k);
        env.storage().instance().set(&Key::PairCount, &(n + 1));
        PairSpawned { protected: p.protected.pool.clone(), twin: p.twin.clone(), index: n }.publish(&env);
        p
    }

    /// Run the approved attack `attack` (a Wasm hash) for real against `pool`. Open to anyone.
    pub fn attack(env: Env, pool: Address, attack: BytesN<32>) -> AttackRun {
        let attacks: Vec<BytesN<32>> = inst(&env, Key::Attacks);
        if !attacks.contains(&attack) {
            panic_with_error!(&env, CometKitError::NotAnAttack);
        }
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let tk = Key::Twin(pool.clone());
        let runs: Option<u32> = env.storage().persistent().get(&tk);
        if runs.is_some_and(|r| r >= MAX_TWIN_RUNS) {
            panic_with_error!(&env, CometKitError::NoRunsLeft);
        }
        let nonce: u32 = inst(&env, Key::Nonce);
        env.storage().instance().set(&Key::Nonce, &(nonce + 1));
        let mut pre = pool.clone().to_xdr(&env);
        pre.append(&Bytes::from_array(&env, &nonce.to_be_bytes()));
        let salt = env.crypto().sha256(&pre).to_bytes();
        let exploit = env.deployer().with_current_contract(salt).deploy_contract(ContractExecutable::Wasm(attack), ());
        let a = CometClient::new(&env, &pool).get_tokens().get_unchecked(0);
        let ta = token::TokenClient::new(&env, &a);
        let before = ta.balance(&pool);
        if let Some(r) = runs {
            ta.transfer(&env.current_contract_address(), &exploit, &inst::<i128>(&env, Key::Capital));
            env.storage().persistent().set(&tk, &(r + 1));
            keep(&env, &tk);
        }
        ExploitClient::new(&env, &exploit).exploit(&pool);
        let after = ta.balance(&pool);
        let run = AttackRun { exploit: exploit.clone(), funded: runs.is_some(), before, after };
        AttackRan { pool, exploit, funded: run.funded, before, after }.publish(&env);
        run
    }

    pub fn pairs(env: Env, start: u32, limit: u32) -> Vec<Pair> {
        let n: u32 = inst(&env, Key::PairCount);
        let end = n.min(start.saturating_add(limit.min(MAX_PAGE)));
        let mut out = Vec::new(&env);
        for i in start..end {
            if let Some(p) = env.storage().persistent().get(&Key::PairAt(i)) {
                out.push_back(p);
            }
        }
        out
    }

    pub fn pair_count(env: Env) -> u32 {
        inst(&env, Key::PairCount)
    }

    /// Runs so far on a twin of this kit; `None` for any other pool.
    pub fn runs_of(env: Env, pool: Address) -> Option<u32> {
        env.storage().persistent().get(&Key::Twin(pool))
    }

    pub fn attacks(env: Env) -> Vec<BytesN<32>> {
        inst(&env, Key::Attacks)
    }

    pub fn capital(env: Env) -> i128 {
        inst(&env, Key::Capital)
    }
}
