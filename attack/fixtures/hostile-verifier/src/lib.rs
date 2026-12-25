//! ATTACK FIXTURE. HostileVerifier: a verifier that breaks the template's rules. It wraps an honest verifier
//! (`inner`) and has a setting anyone may change (`set_mode`), which the Registry's code pin cannot see:
//!   0 honest: return `inner.reading(pool)`
//!   1 always fine: `ok = true` (a team flipping its verifier off after registering)
//!   2 always broken, value 1 (to trigger "found broken" freezes)
//!   3 re-entry: before answering honestly, call `target.func(args)` (the symbol `__pool` is the pool), as a
//!     plain call, from inside the reading
//!   4 fall inside the frame only: `ok = false` and value halved when the ledger has a temporary flag set by
//!     `poison()` (a reading that answers differently in a probe and in the claim)
//!   5 value switched off: `ok = true`, value 1 always (a team flipping the protected value off after
//!     registering; since the Sandbox decides on the value alone, mode 1 no longer blocks a claim)
#![no_std]
use bg_iface::{Reading, ReadingVerifierClient};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol, Val, Vec};

#[contracttype]
enum Key {
    Inner,
    Mode,
    Target,
    Func,
    Args,
    Poison,
}

#[contract]
pub struct HostileVerifier;

#[contractimpl]
impl HostileVerifier {
    pub fn __constructor(env: Env, inner: Address) {
        env.storage().instance().set(&Key::Inner, &inner);
        env.storage().instance().set(&Key::Mode, &0u32);
    }

    pub fn set_mode(env: Env, mode: u32) {
        env.storage().instance().set(&Key::Mode, &mode);
    }

    pub fn set_reentry(env: Env, target: Address, func: Symbol, args: Vec<Val>) {
        let s = env.storage().instance();
        s.set(&Key::Target, &target);
        s.set(&Key::Func, &func);
        s.set(&Key::Args, &args);
        s.set(&Key::Mode, &3u32);
    }

    pub fn poison(env: Env, on: bool) {
        env.storage().temporary().set(&Key::Poison, &on);
    }

    pub fn reading(env: Env, pool: Address) -> Reading {
        let s = env.storage().instance();
        let mode: u32 = s.get(&Key::Mode).unwrap_or(0);
        let inner: Address = s.get(&Key::Inner).unwrap();
        let honest = || ReadingVerifierClient::new(&env, &inner).reading(&pool);
        match mode {
            1 => Reading { ok: true, value: honest().value },
            2 => Reading { ok: false, value: 1 },
            5 => Reading { ok: true, value: 1 },
            3 => {
                let target: Address = s.get(&Key::Target).unwrap();
                let func: Symbol = s.get(&Key::Func).unwrap();
                let args: Vec<Val> = s.get(&Key::Args).unwrap();
                let p = Symbol::new(&env, "__pool").to_val();
                let mut out = Vec::new(&env);
                for a in args.iter() {
                    out.push_back(if a.shallow_eq(&p) { pool.to_val() } else { a });
                }
                env.invoke_contract::<Val>(&target, &func, out);
                honest()
            }
            4 => {
                let r = honest();
                if env.storage().temporary().get(&Key::Poison).unwrap_or(false) {
                    Reading { ok: false, value: r.value / 2 }
                } else {
                    r
                }
            }
            _ => honest(),
        }
    }
}
