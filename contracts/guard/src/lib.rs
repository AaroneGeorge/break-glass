//! Guard: holds ONE emergency role on a target (for Comet: the pool's controller) and splits it three ways.
//!
//! | Who                     | May call                  | What it runs on the target                          |
//! |-------------------------|---------------------------|-----------------------------------------------------|
//! | the kit's Registry      | `pause`, `unpause`        | the fixed freeze list / the fixed unfreeze list     |
//! | the kit's Sandbox       | `thaw`, `refreeze`        | unfreeze / freeze, only inside its failing frame    |
//! | the owner (protocol)    | `forward(func, args)`     | any call the role allows (unfreeze, hand role back) |
//!
//! Nobody else can call any of them. The call lists are fixed at deployment, at most `MAX_CALLS` calls of at
//! most `MAX_ARGS` arguments each. An empty unfreeze list means the Guard cannot be used for freeze-first claims
//! (`can_unfreeze() == false`).
//!
//! **Role check.** `armed()` calls the target's getter `role` with no arguments and is true only if it returns
//! this Guard's address (for Comet: `get_controller()`). That is the only shape: a getter that names the role
//! holder. Checks that return `true`/`false` (e.g. `has_role(..)`) were removed, because they are only as honest
//! as the target's query, and a query that ignores its argument would let a squatter's Guard read as armed.
//! `pauser()` is the Registry only while `armed()` holds.
#![no_std]
use bg_iface::{Call, MAX_ARGS, MAX_CALLS};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address, Env, Symbol,
    TryFromVal, Val, Vec,
};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GuardError {
    EmptyFreeze = 1,
    TooManyCalls = 2,
    TooManyArgs = 3,
    NoUnfreeze = 4,
}

#[contracttype]
enum Key {
    Owner,
    Target,
    Registry,
    Sandbox,
    Freeze,
    Unfreeze,
    Role,
}

/// The owner used its role through the Guard (for example to unfreeze, or to take the role back).
#[contractevent]
pub struct Forwarded {
    #[topic]
    pub target: Address,
    pub func: Symbol,
}

#[contract]
pub struct Guard;

fn get<T: TryFromVal<Env, Val>>(env: &Env, k: Key) -> T {
    env.storage().instance().get(&k).unwrap()
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn args_for(env: &Env, args: &Vec<Val>) -> Vec<Val> {
    let me = Symbol::new(env, "__self").to_val();
    let mut out = Vec::new(env);
    for a in args.iter() {
        if a.shallow_eq(&me) {
            out.push_back(env.current_contract_address().to_val());
        } else {
            out.push_back(a);
        }
    }
    out
}

fn run(env: &Env, k: Key) {
    let calls: Vec<Call> = get(env, k);
    if calls.is_empty() {
        panic_with_error!(env, GuardError::NoUnfreeze);
    }
    let target: Address = get(env, Key::Target);
    for c in calls.iter() {
        env.invoke_contract::<Val>(&target, &c.func, args_for(env, &c.args));
    }
}

fn check_list(env: &Env, calls: &Vec<Call>) {
    if calls.len() > MAX_CALLS {
        panic_with_error!(env, GuardError::TooManyCalls);
    }
    if calls.iter().any(|c| c.args.len() > MAX_ARGS) {
        panic_with_error!(env, GuardError::TooManyArgs);
    }
}

#[contractimpl]
impl Guard {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        owner: Address,
        target: Address,
        registry: Address,
        sandbox: Address,
        freeze: Vec<Call>,
        unfreeze: Vec<Call>,
        role: Symbol,
    ) {
        if freeze.is_empty() {
            panic_with_error!(&env, GuardError::EmptyFreeze);
        }
        check_list(&env, &freeze);
        check_list(&env, &unfreeze);
        let s = env.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::Target, &target);
        s.set(&Key::Registry, &registry);
        s.set(&Key::Sandbox, &sandbox);
        s.set(&Key::Freeze, &freeze);
        s.set(&Key::Unfreeze, &unfreeze);
        s.set(&Key::Role, &role);
        bump(&env);
    }

    /// Registry only: run the freeze list.
    pub fn pause(env: Env) {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        run(&env, Key::Freeze);
    }

    /// Registry only: run the unfreeze list (an armed claim failed or expired).
    pub fn unpause(env: Env) {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        run(&env, Key::Unfreeze);
    }

    /// Sandbox only: lift the freeze for the Sandbox's frame. The Sandbox never returns Ok, so this never persists.
    pub fn thaw(env: Env) {
        get::<Address>(&env, Key::Sandbox).require_auth();
        run(&env, Key::Unfreeze);
    }

    /// Sandbox only: freeze again at the end of its frame.
    pub fn refreeze(env: Env) {
        get::<Address>(&env, Key::Sandbox).require_auth();
        run(&env, Key::Freeze);
    }

    /// Owner only: any call the role allows, for example `set_freeze_status(false)` after a payout, or
    /// `set_controller(owner)` to take the role back (then `armed()` is false and claims stop).
    pub fn forward(env: Env, func: Symbol, args: Vec<Val>) -> Val {
        get::<Address>(&env, Key::Owner).require_auth();
        bump(&env);
        let target: Address = get(&env, Key::Target);
        let r = env.invoke_contract::<Val>(&target, &func, args_for(&env, &args));
        Forwarded { target, func }.publish(&env);
        r
    }

    /// True while the target's role getter names this Guard.
    pub fn armed(env: Env) -> bool {
        let role: Symbol = get(&env, Key::Role);
        let target: Address = get(&env, Key::Target);
        match env.try_invoke_contract::<Val, soroban_sdk::Error>(&target, &role, Vec::new(&env)) {
            Ok(Ok(v)) => Address::try_from_val(&env, &v).map(|a| a == env.current_contract_address()).unwrap_or(false),
            _ => false,
        }
    }

    pub fn can_unfreeze(env: Env) -> bool {
        !get::<Vec<Call>>(&env, Key::Unfreeze).is_empty()
    }

    pub fn owner(env: Env) -> Address {
        get(&env, Key::Owner)
    }

    pub fn pauser(env: Env) -> Option<Address> {
        if Self::armed(env.clone()) {
            Some(get(&env, Key::Registry))
        } else {
            None
        }
    }

    pub fn registry(env: Env) -> Address {
        get(&env, Key::Registry)
    }

    pub fn sandbox(env: Env) -> Address {
        get(&env, Key::Sandbox)
    }

    pub fn target(env: Env) -> Address {
        get(&env, Key::Target)
    }

    pub fn role(env: Env) -> Symbol {
        get(&env, Key::Role)
    }

    pub fn freeze_calls(env: Env) -> Vec<Call> {
        get(&env, Key::Freeze)
    }

    pub fn unfreeze_calls(env: Env) -> Vec<Call> {
        get(&env, Key::Unfreeze)
    }
}
