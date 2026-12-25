//! ATTACK FIXTURE. Burner: an exploit that attacks the claim's resources instead of the pool. Modes (constructor):
//!   1 memory bomb: grow a host vector until the memory budget runs out
//!   2 deep call stack: call itself recursively through the host until the depth limit
//!   3 write bomb: write `n` persistent entries of 1 KB each
//!   4 event spam: publish `n` events
//!   5 burn `n` rounds of CPU, then return normally (to size an exploit so that settlement runs out after it)
//!   6 burn `n` rounds of CPU inside the frame, then fail with a paying code (110000)
//! Every mode must leave the claim either settled normally or failed whole, never half.
#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, vec, Address, Bytes, Env, Error, IntoVal, Symbol, Val, Vec,
};

#[contractevent]
pub struct Spam {
    #[topic]
    pub i: u32,
}

#[contracttype]
enum Key {
    Mode,
    N,
    Slot(u32),
}

#[contract]
pub struct Burner;

fn burn(n: u32) -> u64 {
    let mut x: u64 = 1;
    for i in 0..n as u64 {
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407 ^ i);
    }
    x
}

#[contractimpl]
impl Burner {
    pub fn __constructor(env: Env, mode: u32, n: u32) {
        env.storage().instance().set(&Key::Mode, &mode);
        env.storage().instance().set(&Key::N, &n);
    }

    pub fn deeper(env: Env, left: u32) -> u32 {
        if left == 0 {
            return 0;
        }
        let me = env.current_contract_address();
        let args: Vec<Val> = vec![&env, (left - 1).into_val(&env)];
        env.invoke_contract::<u32>(&me, &Symbol::new(&env, "deeper"), args) + 1
    }

    pub fn exploit(env: Env, _pool: Address) -> Result<(), Error> {
        let mode: u32 = env.storage().instance().get(&Key::Mode).unwrap_or(0);
        let n: u32 = env.storage().instance().get(&Key::N).unwrap_or(0);
        match mode {
            1 => {
                let mut v: Vec<Bytes> = Vec::new(&env);
                let chunk = Bytes::from_array(&env, &[7u8; 1024]);
                loop {
                    v.push_back(chunk.clone());
                    if v.len() == u32::MAX {
                        break;
                    }
                }
            }
            2 => {
                Self::deeper(env.clone(), n);
            }
            3 => {
                let blob = Bytes::from_array(&env, &[9u8; 1024]);
                for i in 0..n {
                    env.storage().persistent().set(&Key::Slot(i), &blob);
                }
            }
            4 => {
                for i in 0..n {
                    Spam { i }.publish(&env);
                }
            }
            5 => {
                if burn(n) == 3 {
                    return Err(Error::from_contract_error(1));
                }
            }
            6 => {
                let _ = burn(n);
                return Err(Error::from_contract_error(110_000));
            }
            _ => {}
        }
        Ok(())
    }
}
