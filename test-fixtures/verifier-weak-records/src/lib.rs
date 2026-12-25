//! TEST FIXTURE, the counter-example to the verifier template. WeakRecordsVerifier: "safe while Comet's own
//! records equal what the pool really holds", value = what it holds of its first token. It looks reasonable and
//! it is wrong: the 25 Aug 2026 attack ends with `gulp`, which makes the records equal the holdings again, so this
//! verifier reads `ok` on a drained pool and no claim can ever be proven. The conformance test shows it.
#![no_std]
use bg_iface::{CometClient, Reading};
use soroban_sdk::{contract, contractimpl, token, Address, Env};

#[contract]
pub struct WeakRecordsVerifier;

#[contractimpl]
impl WeakRecordsVerifier {
    pub fn reading(env: Env, pool: Address) -> Reading {
        let c = CometClient::new(&env, &pool);
        let tokens = c.get_tokens();
        let mut ok = true;
        for t in tokens.iter() {
            ok &= c.get_balance(&t) == token::TokenClient::new(&env, &t).balance(&pool);
        }
        let value = token::TokenClient::new(&env, &tokens.get_unchecked(0)).balance(&pool);
        Reading { ok, value }
    }
}
