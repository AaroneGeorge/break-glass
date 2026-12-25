//! TEST FIXTURE: the toy pool's interface, shared by the toy exploits and the toy verifier.
#![no_std]
use soroban_sdk::{contractclient, Address, Env};

#[contractclient(name = "ToyPoolClient")]
pub trait ToyPoolIface {
    fn token(env: Env) -> Address;
    fn total_deposits(env: Env) -> i128;
    fn deposit(env: Env, from: Address, amount: i128);
    fn withdraw(env: Env, from: Address, amount: i128);
    fn is_paused(env: Env) -> bool;
}
