//! TEST FIXTURE. A vault that deploys capital, as yield and lending vaults do: OpenZeppelin `FungibleVault` whose
//! `total_assets` is the idle balance plus what the owner moved to a strategy (`deploy_capital`). Redemptions pay
//! at that NAV out of the idle balance. Nothing here is a bug.
//!
//! `earn` is open to anyone (a keeper call): inside a claim's frame it moves idle balance to the strategy while
//! `total_assets` stays the same.
//!
//! The vault verifier (`bg-verifier-vault`) counted `min(balance, total_assets)`, so on this vault a normal
//! redemption lowered the value it reads and was paid as a loss, and so did an `earn` inside a claim's frame. The verifier now supports only vaults whose
//! `total_assets` is backed by idle balance: it refuses this one at construction, and reads it broken (pays
//! nothing) if it starts deploying capital after registration.
//!
//! Pause: OZ `Pausable` gated by a `pauser()` getter, the same role shape as `contracts/examples/oz-vault`, so a
//! Guard can hold it and the vault can be registered.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, MuxedAddress, String,
};
use stellar_access::ownable::{self as ownable, Ownable};
use stellar_contract_utils::pausable::{self as pausable, Pausable};
use stellar_macros::only_owner;
use stellar_tokens::{
    fungible::{
        total_supply::{total_supply, FungibleTotalSupply},
        Base, Compose, FungibleToken,
    },
    vault::{emit_withdraw, FungibleVault, Vault},
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum StrategyVaultError {
    BadAmount = 2,
    NotPauser = 3,
}

#[contracttype]
enum Key {
    Pauser,
    Deployed,
}

#[contract]
pub struct StrategyVault;

fn deployed(e: &Env) -> i128 {
    e.storage().instance().get(&Key::Deployed).unwrap_or(0)
}

fn only_pauser(e: &Env, caller: &Address) {
    caller.require_auth();
    let p: Address = e.storage().instance().get(&Key::Pauser).unwrap();
    if *caller != p {
        panic_with_error!(e, StrategyVaultError::NotPauser);
    }
}

#[contractimpl]
impl StrategyVault {
    pub fn __constructor(e: &Env, owner: Address, asset: Address, pauser: Address) {
        Vault::set_asset(e, asset);
        Vault::set_decimals_offset(e, 0);
        Base::set_metadata(e, Self::decimals(e), String::from_str(e, "Strategy vault"), String::from_str(e, "sVLT"));
        ownable::set_owner(e, &owner);
        e.storage().instance().set(&Key::Pauser, &pauser);
    }

    pub fn pauser(e: &Env) -> Address {
        e.storage().instance().get(&Key::Pauser).unwrap()
    }

    #[only_owner]
    pub fn set_pauser(e: &Env, pauser: Address) {
        e.storage().instance().set(&Key::Pauser, &pauser);
    }

    /// Owner only: move `amount` of the idle balance to the owner (standing in for a strategy) and keep counting it
    /// in `total_assets`.
    #[only_owner]
    pub fn deploy_capital(e: &Env, amount: i128) {
        let owner = ownable::get_owner(e).unwrap();
        token::TokenClient::new(e, &Vault::query_asset(e)).transfer(&e.current_contract_address(), &owner, &amount);
        e.storage().instance().set(&Key::Deployed, &(deployed(e) + amount));
    }

    /// Anyone (a keeper call, as yield vaults have): move `amount` of the idle balance to the strategy, as
    /// `deploy_capital` does. Normal use: `total_assets` does not change.
    pub fn earn(e: &Env, amount: i128) {
        let owner = ownable::get_owner(e).unwrap();
        token::TokenClient::new(e, &Vault::query_asset(e)).transfer(&e.current_contract_address(), &owner, &amount);
        e.storage().instance().set(&Key::Deployed, &(deployed(e) + amount));
    }

    /// What the strategy holds for the vault.
    pub fn deployed(e: &Env) -> i128 {
        deployed(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleToken for StrategyVault {
    type ContractType = Compose<(Vault,)>;

    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for StrategyVault {}

#[contractimpl(contracttrait)]
impl FungibleVault for StrategyVault {
    /// The idle balance plus what the strategy holds.
    fn total_assets(e: &Env) -> i128 {
        Vault::total_assets(e) + deployed(e)
    }

    /// Redeem at NAV (`total_assets` per share, rounded down), paid from the idle balance.
    fn redeem(e: &Env, shares: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        operator.require_auth();
        if shares <= 0 || shares > Base::balance(e, &owner) {
            panic_with_error!(e, StrategyVaultError::BadAmount);
        }
        let assets = shares * (Self::total_assets(e) + 1) / (total_supply(e) + 1);
        Vault::withdraw_internal(e, &receiver, &owner, assets, shares, &operator);
        emit_withdraw(e, &operator, &receiver, &owner, assets, shares);
        assets
    }
}

#[contractimpl]
impl Pausable for StrategyVault {
    fn paused(e: &Env) -> bool {
        pausable::paused(e)
    }

    fn pause(e: &Env, caller: Address) {
        only_pauser(e, &caller);
        pausable::pause(e);
    }

    fn unpause(e: &Env, caller: Address) {
        only_pauser(e, &caller);
        pausable::unpause(e);
    }
}

#[contractimpl(contracttrait)]
impl Ownable for StrategyVault {}
