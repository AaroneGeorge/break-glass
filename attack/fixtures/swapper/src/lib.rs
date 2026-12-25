//! ATTACK FIXTURE. Swapper: an "exploit" that is only normal use. It swaps everything it holds of the pool's first
//! token for the second, in slices under Comet's 1/3 input cap, acting as its own address (like the demo attack:
//! the `approve` Comet asks for is pre-authorized as this contract). No constructor, so it also works inline.
//!
//! Used to check that normal use of a pool can never be proven as a loss, and to show the cases where it can
//! (a pool whose holdings exceed its records, a pool with a fee-on-transfer token).
#![no_std]
use bg_iface::CometClient;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractimpl, token, vec, Address, Env, IntoVal, Symbol,
};

#[contract]
pub struct Swapper;

fn swap(env: &Env, p: &CometClient, t_in: &Address, amount: i128, t_out: &Address) {
    let me = env.current_contract_address();
    let live_until = (env.ledger().sequence() / 100_000 + 1) * 100_000;
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: t_in.clone(),
                fn_name: Symbol::new(env, "approve"),
                args: (me.clone(), p.address.clone(), amount, live_until).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    p.swap_exact_amount_in(t_in, &amount, t_out, &0, &i128::MAX, &me);
}

#[contractimpl]
impl Swapper {
    pub fn exploit(env: Env, pool: Address) {
        let p = CometClient::new(&env, &pool);
        let tokens = p.get_tokens();
        let (a, b) = (tokens.get_unchecked(0), tokens.get_unchecked(1));
        let me = env.current_contract_address();
        let ta = token::TokenClient::new(&env, &a);
        for _ in 0..8 {
            let amt = ta.balance(&me).min(p.get_balance(&a) / 3);
            if amt <= 0 {
                break;
            }
            swap(&env, &p, &a, amt, &b);
        }
    }
}
