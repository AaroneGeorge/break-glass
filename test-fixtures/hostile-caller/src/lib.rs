//! TEST FIXTURE. HostileCaller: an outside contract that calls the Sandbox's open `run_armed` with a real,
//! armed pool's Guard and verifier, then tries to use the pool in the same transaction. If the Sandbox's thaw
//! could outlast its frame, the swap after the call would get past Comet's freeze check.
//! Returns (the Sandbox's code, the code of the swap attempted after it; 14 = still frozen).
#![no_std]
use bg_iface::{CometClient, SandboxClient};
use soroban_sdk::{contract, contractimpl, xdr::ScErrorType, Address, Bytes, Env, InvokeError};

#[contract]
pub struct HostileCaller;

fn code_of<T, C>(r: Result<Result<T, C>, Result<soroban_sdk::Error, InvokeError>>) -> u32 {
    match r {
        Err(Ok(e)) if e.is_type(ScErrorType::Contract) => e.get_code(),
        Err(Err(InvokeError::Contract(c))) => c,
        Err(_) => 1,
        Ok(_) => 0,
    }
}

#[contractimpl]
impl HostileCaller {
    pub fn go(env: Env, sandbox: Address, pool: Address, verifier: Address, guard: Address, wasm: Bytes) -> (u32, u32) {
        let c = code_of(SandboxClient::new(&env, &sandbox).try_run_armed(&pool, &verifier, &guard, &wasm));
        let comet = CometClient::new(&env, &pool);
        let a = comet.get_tokens().get_unchecked(0);
        let b = comet.get_tokens().get_unchecked(1);
        let me = env.current_contract_address();
        let s = code_of(comet.try_swap_exact_amount_in(&a, &1, &b, &0, &i128::MAX, &me));
        (c, s)
    }
}
