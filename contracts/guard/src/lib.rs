//! Guard: holds ONE emergency role on a target (for Comet: the pool's controller) and splits it three ways.
//!
//! | Who                     | May call                          | What it runs on the target                       |
//! |-------------------------|-----------------------------------|--------------------------------------------------|
//! | the kit's Registry      | `pause`, `unpause`, `lock`        | the fixed freeze list / the fixed unfreeze list  |
//! | the kit's Sandbox       | `thaw`, `refreeze`                | unfreeze / freeze, only inside its failing frame |
//! | the owner (protocol)    | `hold`, `release`, `forward`      | freeze, unfreeze, any call the role allows       |
//!
//! Nobody else can call any of them. The call lists are fixed at deployment, at most `MAX_CALLS` calls of at
//! most `MAX_ARGS` arguments each. An empty unfreeze list means the Guard cannot be used for freeze-first claims
//! (`can_unfreeze() == false`).
//!
//! **Who holds the freeze** (`frozen_by`, finding F8). The Guard records who froze the pool through it:
//! - `Arm`: the Registry's `pause`, for an arm. It is refused unless nothing is recorded and the target does not
//!   report itself paused, so an arm can only ever freeze an open pool.
//! - `Owner`: the owner's `hold`, or a `forward` of a call in the freeze list (so `forward(set_freeze_status, [true])`
//!   counts). Also what an `Arm` becomes when the owner took the role back during the arm.
//! - `FoundBroken`, `Proven`, `PinChanged`: the Registry's `lock`, after a found-broken claim, a proven loss, or a pin
//!   change under an arm.
//! - `Grace`: the Registry's `grace(until)`, when an arm ends with its bond slashed (a claim that proved nothing, or
//!   an expiry): the arm's own freeze stays, as a hold until ledger `until`, because the revealed Wasm may be public.
//!
//! The Registry's `unpause` lifts only `Arm`, and its `end_grace` only a `Grace` whose ledger has passed: the only
//! freezes a third party can ever cause to be lifted, and always ones an arm made. Every other freeze is a hold
//! that only the owner lifts, with `release` or a `forward` of the call of a one-call unfreeze list (the owner
//! may lift a `Grace` at any time the same way). A freeze the owner makes around the Guard (after taking the role back) is not recorded; on a target with
//! an OZ style `paused()` getter the Guard still sees it, on Comet the owner must `hold` after handing the role
//! back. A pool registered again with a new Guard while its old Guard still records a hold is refused (`Frozen`)
//! until the owner holds through the new one.
//!
//! **Targets that report their pause.** If the target answered `paused()` with a bool when the Guard was deployed
//! (OpenZeppelin `Pausable`), the Guard asks it before each list and runs a list only when it changes something:
//! OZ's own `pause` fails on a paused contract and `unpause` on an unpaused one, so a stock OZ `Pausable` works.
//! Targets without the getter (Comet) get every list run; their freeze calls must be idempotent.
//!
//! **Role check.** Two shapes, fixed at deployment:
//! - a getter that names the role holder (`Registry.new_guard`): `armed()` calls the target's getter `role` with no
//!   arguments and is true only if it returns this Guard's address (for Comet: `get_controller()`; for
//!   `contracts/examples/oz-vault`: `pauser()`).
//! - an OpenZeppelin `AccessControl` role (`Registry.new_role_guard`): `armed()` calls the target's
//!   `has_role(account, role) -> Option<u32>`, OZ's exact signature, and is true only if it answers `Some` for this
//!   Guard and `None` for the Sandbox. The Sandbox holds no role on any target, so a query that ignores its
//!   account (which would let a squatter's Guard read as armed) never reads armed.
//!
//! `pauser()` is the Registry only while `armed()` holds.
#![no_std]
use bg_iface::{Call, FrozenBy, MAX_ARGS, MAX_CALLS};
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
    /// `pause` (an arm) on a pool that is already frozen, by anyone.
    Frozen = 5,
    /// `lock` with `Nobody`, `Arm` or `Grace`.
    BadHold = 6,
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
    FrozenBy,
    /// The target answered `paused()` with a bool at deployment.
    Reports,
    /// The last ledger of the current (or last) grace hold.
    GraceUntil,
    /// The role is an OZ `AccessControl` role, read with `has_role(account, role)`.
    HasRole,
}

/// The owner used its role through the Guard (for example to unfreeze, or to take the role back).
#[contractevent]
pub struct Forwarded {
    #[topic]
    pub target: Address,
    pub func: Symbol,
}

/// The record of who holds the freeze changed.
#[contractevent]
pub struct FreezeHeld {
    #[topic]
    pub target: Address,
    pub by: FrozenBy,
}

#[contract]
pub struct Guard;

fn get<T: TryFromVal<Env, Val>>(env: &Env, k: Key) -> T {
    env.storage().instance().get(&k).unwrap()
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn frozen_by(env: &Env) -> FrozenBy {
    env.storage().instance().get(&Key::FrozenBy).unwrap_or(FrozenBy::Nobody)
}

fn set_frozen_by(env: &Env, by: FrozenBy) {
    if frozen_by(env) != by {
        env.storage().instance().set(&Key::FrozenBy, &by);
        FreezeHeld { target: get(env, Key::Target), by }.publish(env);
    }
}

/// The target's `paused()`, if it reported one at deployment and still answers with a bool.
fn target_paused(env: &Env) -> Option<bool> {
    if !env.storage().instance().get::<_, bool>(&Key::Reports).unwrap_or(false) {
        return None;
    }
    let target: Address = get(env, Key::Target);
    probe_paused(env, &target)
}

fn probe_paused(env: &Env, target: &Address) -> Option<bool> {
    match env.try_invoke_contract::<bool, soroban_sdk::Error>(target, &Symbol::new(env, "paused"), Vec::new(env)) {
        Ok(Ok(b)) => Some(b),
        _ => None,
    }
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

/// Run the freeze list, unless the target reports it is paused already.
fn freeze(env: &Env) {
    if target_paused(env) != Some(true) {
        run(env, Key::Freeze);
    }
}

/// Run the unfreeze list, unless the target reports it is not paused.
fn unfreeze(env: &Env) {
    if target_paused(env) != Some(false) {
        run(env, Key::Unfreeze);
    }
}

fn armed(env: &Env) -> bool {
    let role: Symbol = get(env, Key::Role);
    let target: Address = get(env, Key::Target);
    if env.storage().instance().get(&Key::HasRole).unwrap_or(false) {
        let sandbox: Address = get(env, Key::Sandbox);
        return holds(env, &target, &env.current_contract_address(), &role) == Some(true)
            && holds(env, &target, &sandbox, &role) == Some(false);
    }
    match env.try_invoke_contract::<Val, soroban_sdk::Error>(&target, &role, Vec::new(env)) {
        Ok(Ok(v)) => Address::try_from_val(env, &v).map(|a| a == env.current_contract_address()).unwrap_or(false),
        _ => false,
    }
}

/// OZ `AccessControl`'s `has_role(account, role) -> Option<u32>` on the target: `Some(true)` for `Some(_)`,
/// `Some(false)` for `None`, `None` if the call fails or answers anything else.
fn holds(env: &Env, target: &Address, account: &Address, role: &Symbol) -> Option<bool> {
    let args = soroban_sdk::vec![env, account.to_val(), role.to_val()];
    match env.try_invoke_contract::<Option<u32>, soroban_sdk::Error>(target, &Symbol::new(env, "has_role"), args) {
        Ok(Ok(r)) => Some(r.is_some()),
        _ => None,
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
        has_role: bool,
    ) {
        if freeze.is_empty() {
            panic_with_error!(&env, GuardError::EmptyFreeze);
        }
        check_list(&env, &freeze);
        check_list(&env, &unfreeze);
        let reports = probe_paused(&env, &target).is_some();
        let s = env.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::Target, &target);
        s.set(&Key::Registry, &registry);
        s.set(&Key::Sandbox, &sandbox);
        s.set(&Key::Freeze, &freeze);
        s.set(&Key::Unfreeze, &unfreeze);
        s.set(&Key::Role, &role);
        s.set(&Key::FrozenBy, &FrozenBy::Nobody);
        s.set(&Key::Reports, &reports);
        s.set(&Key::HasRole, &has_role);
        bump(&env);
    }

    /// Registry only, for an arm: freeze an open pool and record `Arm`. Refused (`Frozen`) if any freeze is
    /// recorded or the target reports itself paused: an arm never takes over a freeze it did not make.
    pub fn pause(env: Env) {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        if !Self::unfrozen(env.clone()) {
            panic_with_error!(&env, GuardError::Frozen);
        }
        run(&env, Key::Freeze);
        set_frozen_by(&env, FrozenBy::Arm);
    }

    /// Registry only, when an arm ends without a proven loss: lift the freeze only if it is still the arm's own
    /// (`Arm`). Anything else (the owner's hold, a lock, nothing) is left as it is. If the owner took the role back
    /// during the arm, the freeze is the owner's now (`Owner`) and nothing runs. True if the freeze was lifted.
    pub fn unpause(env: Env) -> bool {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        if frozen_by(&env) != FrozenBy::Arm {
            return false;
        }
        if !armed(&env) {
            set_frozen_by(&env, FrozenBy::Owner);
            return false;
        }
        unfreeze(&env);
        set_frozen_by(&env, FrozenBy::Nobody);
        true
    }

    /// Registry only, when an arm ends with its bond slashed: keep the freeze if it is still the arm's own, as a
    /// grace hold until ledger `until` (`Grace`). If the owner took the role back during the arm, the freeze is
    /// the owner's now (`Owner`). Anything else is left as it is. True if the grace hold was set.
    pub fn grace(env: Env, until: u32) -> bool {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        if frozen_by(&env) != FrozenBy::Arm {
            return false;
        }
        if !armed(&env) {
            set_frozen_by(&env, FrozenBy::Owner);
            return false;
        }
        env.storage().instance().set(&Key::GraceUntil, &until);
        set_frozen_by(&env, FrozenBy::Grace);
        true
    }

    /// Registry only (its `end_grace`, open to anyone): lift a grace hold once its last ledger has passed. If the
    /// owner took the role back meanwhile, the freeze is the owner's now and nothing runs. True if it lifted it.
    pub fn end_grace(env: Env) -> bool {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        if frozen_by(&env) != FrozenBy::Grace || env.ledger().sequence() <= Self::grace_until(env.clone()) {
            return false;
        }
        if !armed(&env) {
            set_frozen_by(&env, FrozenBy::Owner);
            return false;
        }
        unfreeze(&env);
        set_frozen_by(&env, FrozenBy::Nobody);
        true
    }

    /// The last ledger of the current (or last) grace hold; 0 if there never was one.
    pub fn grace_until(env: Env) -> u32 {
        env.storage().instance().get(&Key::GraceUntil).unwrap_or(0)
    }

    /// Registry only: freeze (unless the target reports it is paused already) and record a hold that only the
    /// owner lifts: `FoundBroken`, `Proven` or `PinChanged`.
    pub fn lock(env: Env, why: FrozenBy) {
        get::<Address>(&env, Key::Registry).require_auth();
        bump(&env);
        if matches!(why, FrozenBy::Nobody | FrozenBy::Arm | FrozenBy::Grace) {
            panic_with_error!(&env, GuardError::BadHold);
        }
        freeze(&env);
        set_frozen_by(&env, why);
    }

    /// Sandbox only: lift the freeze for the Sandbox's frame. The Sandbox never returns Ok, so this never persists.
    pub fn thaw(env: Env) {
        get::<Address>(&env, Key::Sandbox).require_auth();
        unfreeze(&env);
    }

    /// Sandbox only: freeze again at the end of its frame.
    pub fn refreeze(env: Env) {
        get::<Address>(&env, Key::Sandbox).require_auth();
        freeze(&env);
    }

    /// Owner only: freeze the pool and hold it (`Owner`). An open arm's freeze becomes the owner's: its end will not
    /// lift it.
    pub fn hold(env: Env) {
        get::<Address>(&env, Key::Owner).require_auth();
        bump(&env);
        freeze(&env);
        set_frozen_by(&env, FrozenBy::Owner);
    }

    /// Owner only: lift any freeze (a hold, a lock, a grace hold or an open arm's) and record `Nobody`.
    pub fn release(env: Env) {
        get::<Address>(&env, Key::Owner).require_auth();
        bump(&env);
        unfreeze(&env);
        set_frozen_by(&env, FrozenBy::Nobody);
    }

    /// Owner only: any call the role allows, for example `set_controller(owner)` to take the role back (then
    /// `armed()` is false and claims stop). A call equal to one in the freeze list records an owner hold, as `hold`
    /// does. A call equal to a one-call unfreeze list lifts the record, as `release` does; with a longer unfreeze
    /// list one call may leave the rest holding the freeze, so the record stays until `release` runs them all.
    pub fn forward(env: Env, func: Symbol, args: Vec<Val>) -> Val {
        get::<Address>(&env, Key::Owner).require_auth();
        bump(&env);
        let target: Address = get(&env, Key::Target);
        let r = env.invoke_contract::<Val>(&target, &func, args_for(&env, &args));
        let c = Call { func: func.clone(), args };
        if get::<Vec<Call>>(&env, Key::Freeze).contains(&c) {
            set_frozen_by(&env, FrozenBy::Owner);
        } else {
            let un: Vec<Call> = get(&env, Key::Unfreeze);
            if un.len() == 1 && un.contains(&c) {
                set_frozen_by(&env, FrozenBy::Nobody);
            }
        }
        Forwarded { target, func }.publish(&env);
        r
    }

    /// True while the target's role getter names this Guard.
    pub fn armed(env: Env) -> bool {
        armed(&env)
    }

    pub fn can_unfreeze(env: Env) -> bool {
        !get::<Vec<Call>>(&env, Key::Unfreeze).is_empty()
    }

    /// Who holds the freeze, by this Guard's record.
    pub fn frozen_by(env: Env) -> FrozenBy {
        frozen_by(&env)
    }

    /// No freeze recorded, and the target does not report itself paused.
    pub fn unfrozen(env: Env) -> bool {
        frozen_by(&env) == FrozenBy::Nobody && target_paused(&env) != Some(true)
    }

    /// True if the target answered `paused()` at deployment (the Guard then asks it before each list).
    pub fn reports_pause(env: Env) -> bool {
        env.storage().instance().get(&Key::Reports).unwrap_or(false)
    }

    pub fn owner(env: Env) -> Address {
        get(&env, Key::Owner)
    }

    pub fn pauser(env: Env) -> Option<Address> {
        if armed(&env) {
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

    /// The role getter (`new_guard`) or the OZ `AccessControl` role name (`new_role_guard`, see `has_role_check`).
    pub fn role(env: Env) -> Symbol {
        get(&env, Key::Role)
    }

    /// True for a Guard made by `new_role_guard`: `armed()` asks the target's `has_role(this, role)`.
    pub fn has_role_check(env: Env) -> bool {
        env.storage().instance().get(&Key::HasRole).unwrap_or(false)
    }

    pub fn freeze_calls(env: Env) -> Vec<Call> {
        get(&env, Key::Freeze)
    }

    pub fn unfreeze_calls(env: Env) -> Vec<Call> {
        get(&env, Key::Unfreeze)
    }
}
