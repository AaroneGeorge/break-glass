//! The Sandbox's open entry points under a hostile outer caller.
//!
//! Invariant (stated in the Sandbox's docs): `run`, `run_inline` and `run_armed` never return Ok, so whoever calls
//! them, the host rolls back everything their frame did. The only Guard call that lifts a freeze for the Sandbox
//! (`thaw`) therefore cannot outlast the call, and no caller can turn a Sandbox call into a payout or a thawed
//! pool.
use bg_testkit::*;
use soroban_sdk::{Bytes, IntoVal};

#[test]
fn sandbox_hostile_outer_caller_changes_nothing() {
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    w.fund_inline(EXPLOIT_COMET);
    w.armed(&sp.pool, EXPLOIT_COMET, 9);
    assert!(w.frozen(&sp.pool));
    let at = w.inline_addr(EXPLOIT_COMET);
    let snapshot = |w: &W| {
        (
            w.bal(&w.a, &sp.pool),
            w.bal(&w.b, &sp.pool),
            w.bal(&w.xlm, &w.registry),
            w.bal(&w.a, &at),
            w.registration(&sp.pool),
            w.reg().arm_of(&sp.pool),
            w.guard(&sp.guard).armed(),
            w.comet(&sp.pool).get_controller(),
        )
    };
    let before = snapshot(&w);
    let hostile = w.env.register(hostile::WASM, ());
    w.unsigned();
    let (code, after_swap) = hostile::Client::new(&w.env, &hostile).go(
        &w.sandbox,
        &sp.pool,
        &sp.verifier,
        &sp.guard,
        &Bytes::from_slice(&w.env, EXPLOIT_COMET),
    );
    // Inside its own frame the Sandbox did thaw and run the attack (it reports a proven loss) ...
    assert!((100_010..=110_000).contains(&code), "code {code}");
    // ... but in the caller's frame, right after, the pool is frozen again: Comet refuses the swap with #14.
    assert_eq!(after_swap, 14);
    assert!(w.frozen(&sp.pool));
    assert_eq!(snapshot(&w), before, "pool, escrow, capital, registration, arm and Guard unchanged");
    // The same through run and run_inline, and a direct thaw by the hostile contract is refused.
    let sb = sandbox::Client::new(&w.env, &w.sandbox);
    assert!(sb.try_run_inline(&sp.pool, &sp.verifier, &sp.guard, &Bytes::from_slice(&w.env, EXPLOIT_COMET)).is_err());
    let ex = w.env.register(EXPLOIT_COMET, ());
    w.mint(&w.a, &ex, CAPITAL);
    assert!(sb.try_run(&sp.pool, &sp.verifier, &sp.guard, &ex).is_err());
    assert_eq!(w.bal(&w.a, &ex), CAPITAL);
    let caller = w.call_exploit(&sp.guard, "thaw", soroban_sdk::vec![&w.env], 0);
    let r = w.env.try_invoke_contract::<soroban_sdk::Val, soroban_sdk::Error>(
        &caller,
        &soroban_sdk::Symbol::new(&w.env, "exploit"),
        soroban_sdk::vec![&w.env, sp.pool.into_val(&w.env)],
    );
    assert!(r.is_err(), "only the Sandbox may thaw");
    assert!(w.frozen(&sp.pool));
    assert_eq!(snapshot(&w), before);
}

#[test]
fn sandbox_never_returns_ok() {
    // Every entry point, with a harmless exploit, a broken verifier and garbage Wasm: always an error code.
    let mut w = W::new();
    let sp = w.spawn(w.terms(BOND));
    let sb = sandbox::Client::new(&w.env, &w.sandbox);
    let harmless = w.env.register(HARMLESS, ());
    let junk = Bytes::from_slice(&w.env, b"\0asm not really");
    let fake_v = w.env.register(fake::WASM, (7u32,));
    for v in [sp.verifier.clone(), fake_v] {
        assert!(sb.try_run(&sp.pool, &v, &sp.guard, &harmless).is_err());
        assert!(sb.try_run_inline(&sp.pool, &v, &sp.guard, &Bytes::from_slice(&w.env, HARMLESS)).is_err());
        assert!(sb.try_run_inline(&sp.pool, &v, &sp.guard, &junk).is_err());
        assert!(sb.try_run_armed(&sp.pool, &v, &sp.guard, &junk).is_err());
    }
    assert_eq!(err(sb.try_run(&sp.pool, &sp.verifier, &sp.guard, &harmless)), 1002);
    assert_eq!(err(sb.try_run_inline(&sp.pool, &sp.verifier, &sp.guard, &junk)), 1005);
    // run_armed on an unarmed pool: the thaw works (the pool is not frozen), the harmless run proves nothing.
    assert_eq!(err(sb.try_run_armed(&sp.pool, &sp.verifier, &sp.guard, &Bytes::from_slice(&w.env, HARMLESS))), 1002);
}
