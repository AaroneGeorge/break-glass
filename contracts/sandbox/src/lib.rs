//! Sandbox: runs an exploit between two readings of the protocol's verifier and ALWAYS fails, so the host rolls
//! back everything the frame did. The only thing that leaves is one u32 code (table in `bg_iface::code`).
//!
//! Rules this contract keeps, each with a test:
//! 1. `run`, `run_inline`, `run_armed`, `run_frozen` and `run_frozen_at` never return `Ok`. Every path ends in
//!    `fail(code)`.
//! 2. Every call into code it does not control (verifier, launcher, exploit, Guard) is a `try_` call, so no
//!    callee's error code can become this frame's code.
//! 3. The verifier is read before the exploit; a broken reading gives `ALREADY_BROKEN` (1003) without running it.
//! 4. The loss is measured inside the frame: proven means the value fell by more than `TOLERANCE_BPS` (1 bp)
//!    from `v0`, the reading taken just before the exploit. The verifier's `ok` (its floor) only decides rule 3,
//!    so a floor set long ago, and value that accrued since (swap fees, a donation booked with `gulp`), can never
//!    hide a real loss. Just before `v0` the Sandbox asks the verifier to `prepare` (for Comet: book any donation
//!    with `gulp`), so an exploit cannot book one inside the frame to cover what it takes either.
//!
//! 5. The freeze is lifted inside the frame before the exploit runs, so a frozen pool still proves a loss (F10):
//!    `run_armed` must thaw (an arm froze the pool; a failed thaw is 1008), `run` and `run_inline` try to and go on
//!    without it (the pool may be open, or the Guard may have lost the role). So an owner who freezes just before a
//!    sealed reveal no longer turns the real exploit into 1002: the claim proves the loss and pays.
//! 6. **The freeze check** (F18). After a proven loss the Registry calls `run_frozen` (`run_frozen_at` for a claim
//!    by address): the same steps with the pool frozen in the frame (`Guard.refreeze`; 1010 if the Guard cannot)
//!    instead of thawed. A loss code there means the freeze does not stop this exploit; 1002 or 1006 means it
//!    does. It is one more frame that always fails, started from the same state as the claim's own, so nothing of
//!    it stays. A finder controls the exploit, so "blocks" only says this exploit took nothing while frozen; "does
//!    not block" is a proof that the pool's freeze leaves the exploited path open.
//!
//! **Hostile callers.** These functions are open to anyone (the SDK's probe simulates `run_inline` directly), and
//! that is safe because of rule 1: whoever calls, the frame fails and the host undoes the thaw, the exploit, the
//! deploy and every transfer inside it. A caller learns the code and nothing else; the Registry pays only on a
//! code from the Sandbox address it stores. Each run asks the Guard to `thaw`, which only this Sandbox may call,
//! and that thaw cannot outlast the failed frame. Test: `sandbox_hostile_outer_caller_changes_nothing`.
//!
//! **Exploit capital is locked for good.** An inline exploit runs at `exploit_address(sha256(wasm))`, which the
//! finder funds in advance. The Launcher deploys there only with this Sandbox's authorization, and this Sandbox
//! calls it only inside frames that always fail, so no contract ever exists at that address outside a claim and
//! nothing can withdraw what was sent to it. Every later claim with the same Wasm on this kit (any pool, any
//! finder) can reuse it. `docs/threat-model.md` (limit 4) has a design note on returning it in a later version.
#![no_std]
use bg_iface::{
    code, encode_loss, loss_bps, ExploitClient, GuardClient, LauncherClient, Reading, ReadingVerifierClient,
};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Bytes, BytesN, Env, Error};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracttype]
enum Key {
    Launcher,
}

#[contract]
pub struct Sandbox;

fn fail(c: u32) -> Result<(), Error> {
    Err(Error::from_contract_error(c))
}

fn launcher(env: &Env) -> Address {
    env.storage().instance().get(&Key::Launcher).unwrap()
}

fn read(env: &Env, pool: &Address, verifier: &Address) -> Option<Reading> {
    match ReadingVerifierClient::new(env, verifier).try_reading(pool) {
        Ok(Ok(r)) => Some(r),
        _ => None,
    }
}

/// Rule 4: let the verifier book what anyone could book (a `try_` call: a verifier without `prepare` is read as
/// it is). Everything it does is rolled back with the frame.
fn prepare(env: &Env, pool: &Address, verifier: &Address) {
    let _ = ReadingVerifierClient::new(env, verifier).try_prepare(pool);
}

fn before(env: &Env, pool: &Address, verifier: &Address) -> Result<i128, u32> {
    prepare(env, pool, verifier);
    match read(env, pool, verifier) {
        Some(Reading { ok: true, value }) => Ok(value),
        Some(_) => Err(code::ALREADY_BROKEN),
        None => Err(code::VERIFIER_FAILED),
    }
}

/// Rule 4: proven only by a fall from `v0` of more than the tolerance; `ok` only tells 1002 from 1006.
fn verdict(env: &Env, pool: &Address, verifier: &Address, v0: i128) -> u32 {
    match read(env, pool, verifier) {
        Some(Reading { ok, value }) => match loss_bps(v0, value) {
            bps if bps > code::TOLERANCE_BPS => encode_loss(bps),
            _ if ok => code::NOT_PROVEN,
            _ => code::PROVEN_NO_LOSS,
        },
        None => code::VERIFIER_FAILED,
    }
}

/// Rule 5: lift the freeze for this frame; true if the Guard did.
fn thaw(env: &Env, guard: &Address) -> bool {
    matches!(GuardClient::new(env, guard).try_thaw(), Ok(Ok(())))
}

/// Rule 6: freeze the pool for this frame (a no-op on a pool that reports itself paused); true if the Guard did.
fn refreeze(env: &Env, guard: &Address) -> bool {
    matches!(GuardClient::new(env, guard).try_refreeze(), Ok(Ok(())))
}

fn launch(env: &Env, wasm: &Bytes) -> Option<Address> {
    match LauncherClient::new(env, &launcher(env)).try_launch(&env.current_contract_address(), wasm) {
        Ok(Ok(a)) => Some(a),
        _ => None,
    }
}

#[contractimpl]
impl Sandbox {
    pub fn __constructor(env: Env, launcher: Address) {
        env.storage().instance().set(&Key::Launcher, &launcher);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Claim by address: the exploit contract is already deployed. Thaws through `guard` if it can (rule 5).
    pub fn run(env: Env, pool: Address, verifier: Address, guard: Address, exploit: Address) -> Result<(), Error> {
        let v0 = match before(&env, &pool, &verifier) {
            Ok(v) => v,
            Err(c) => return fail(c),
        };
        let _ = thaw(&env, &guard);
        let _ = ExploitClient::new(&env, &exploit).try_exploit(&pool);
        fail(verdict(&env, &pool, &verifier, v0))
    }

    /// Inline claim: the exploit Wasm rides in the transaction and is deployed inside this frame. Thaws through
    /// `guard` if it can (rule 5).
    pub fn run_inline(env: Env, pool: Address, verifier: Address, guard: Address, wasm: Bytes) -> Result<(), Error> {
        let v0 = match before(&env, &pool, &verifier) {
            Ok(v) => v,
            Err(c) => return fail(c),
        };
        let _ = thaw(&env, &guard);
        let Some(exploit) = launch(&env, &wasm) else {
            return fail(code::DEPLOY_FAILED);
        };
        let _ = ExploitClient::new(&env, &exploit).try_exploit(&pool);
        fail(verdict(&env, &pool, &verifier, v0))
    }

    /// Freeze-first proof on a pool already frozen by `arm`: prepare and read `v0`, thaw (in this frame only),
    /// exploit, measure, refreeze, then fail with the code.
    pub fn run_armed(env: Env, pool: Address, verifier: Address, guard: Address, wasm: Bytes) -> Result<(), Error> {
        let v0 = match before(&env, &pool, &verifier) {
            Ok(v) => v,
            Err(c) => return fail(c),
        };
        if !thaw(&env, &guard) {
            return fail(code::THAW_FAILED);
        }
        let Some(exploit) = launch(&env, &wasm) else {
            return fail(code::DEPLOY_FAILED);
        };
        let _ = ExploitClient::new(&env, &exploit).try_exploit(&pool);
        let c = verdict(&env, &pool, &verifier, v0);
        let _ = refreeze(&env, &guard); // cosmetic: the whole frame is rolled back anyway
        fail(c)
    }

    /// Rule 6, the freeze check of an inline or armed claim: freeze (in this frame only), prepare and read `v0`,
    /// run the same exploit, measure, then fail with the code. A loss code: the freeze does not stop it.
    pub fn run_frozen(env: Env, pool: Address, verifier: Address, guard: Address, wasm: Bytes) -> Result<(), Error> {
        if !refreeze(&env, &guard) {
            return fail(code::FREEZE_FAILED);
        }
        let v0 = match before(&env, &pool, &verifier) {
            Ok(v) => v,
            Err(c) => return fail(c),
        };
        let Some(exploit) = launch(&env, &wasm) else {
            return fail(code::DEPLOY_FAILED);
        };
        let _ = ExploitClient::new(&env, &exploit).try_exploit(&pool);
        fail(verdict(&env, &pool, &verifier, v0))
    }

    /// Rule 6 for a claim by address: `run_frozen` with the exploit contract already deployed.
    pub fn run_frozen_at(
        env: Env,
        pool: Address,
        verifier: Address,
        guard: Address,
        exploit: Address,
    ) -> Result<(), Error> {
        if !refreeze(&env, &guard) {
            return fail(code::FREEZE_FAILED);
        }
        let v0 = match before(&env, &pool, &verifier) {
            Ok(v) => v,
            Err(c) => return fail(c),
        };
        let _ = ExploitClient::new(&env, &exploit).try_exploit(&pool);
        fail(verdict(&env, &pool, &verifier, v0))
    }

    pub fn launcher(env: Env) -> Address {
        launcher(&env)
    }

    /// Where an inline exploit with this Wasm hash runs during a claim through this Sandbox. Fund it with the
    /// exploit's capital before claiming. That capital is locked there for good: no claim spends it (the frame is
    /// rolled back), and nothing can ever move it out, because only this Sandbox may `launch` at the address and it
    /// does so only inside frames that fail. Any later claim with the same Wasm through this Sandbox reuses it.
    pub fn exploit_address(env: Env, wasm_hash: BytesN<32>) -> Address {
        LauncherClient::new(&env, &launcher(&env)).address_for(&env.current_contract_address(), &wasm_hash)
    }
}
