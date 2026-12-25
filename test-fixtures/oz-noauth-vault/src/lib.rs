//! TEST FIXTURE. The bug class a value-per-share verifier cannot see on its own: `contracts/examples/oz-vault`'s
//! shape (OpenZeppelin `FungibleVault`, `Pausable`, `Ownable`, a `pauser()` getter the Guard holds), with one
//! deliberate bug in `withdraw`: it calls OZ's `Vault::withdraw_internal` with the owner as the operator and never
//! asks for the operator's authorization (OZ documents that function as "assumes prior authorization"). Anyone can
//! withdraw any holder's position to themselves: `withdraw(max_withdraw(victim), me, victim, victim)`.
//!
//! The theft is at the fair share price, so value per share does not move. The vault verifier now also watches a
//! canary position it holds itself, so taking that position reads as a loss.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Executable, MuxedAddress,
    String,
};
use stellar_access::ownable::{self as ownable, Ownable};
use stellar_contract_utils::pausable::{self as pausable, Pausable};
use stellar_macros::{only_owner, when_not_paused};
use stellar_tokens::{
    fungible::{total_supply::FungibleTotalSupply, Base, Compose, FungibleToken},
    vault::{emit_withdraw, FungibleVault, Vault, VaultTokenError},
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum NoAuthVaultError {
    NotSac = 1,
    NotPauser = 3,
}

#[contracttype]
enum Key {
    Pauser,
}

#[contract]
pub struct NoAuthVault;

fn only_pauser(e: &Env, caller: &Address) {
    caller.require_auth();
    let p: Address = e.storage().instance().get(&Key::Pauser).unwrap();
    if *caller != p {
        panic_with_error!(e, NoAuthVaultError::NotPauser);
    }
}

#[contractimpl]
impl NoAuthVault {
    pub fn __constructor(e: &Env, owner: Address, asset: Address, pauser: Address) {
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(e, NoAuthVaultError::NotSac);
        }
        Vault::set_asset(e, asset);
        Vault::set_decimals_offset(e, 0);
        Base::set_metadata(e, Self::decimals(e), String::from_str(e, "No-auth vault"), String::from_str(e, "nVLT"));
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
}

#[contractimpl(contracttrait)]
impl FungibleToken for NoAuthVault {
    type ContractType = Compose<(Vault,)>;

    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for NoAuthVault {}

#[contractimpl(contracttrait)]
impl FungibleVault for NoAuthVault {
    #[when_not_paused]
    fn deposit(e: &Env, assets: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        Vault::deposit(e, assets, receiver, from, operator)
    }

    /// DELIBERATE BUG: no `operator.require_auth()`, and the owner is passed as the operator, so no allowance is
    /// spent either. The amount checks are OZ's own.
    #[when_not_paused]
    fn withdraw(e: &Env, assets: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        if assets > Vault::max_withdraw(e, owner.clone()) {
            panic_with_error!(e, VaultTokenError::VaultExceededMaxWithdraw);
        }
        let shares = Vault::preview_withdraw(e, assets);
        Vault::withdraw_internal(e, &receiver, &owner, assets, shares, &owner);
        emit_withdraw(e, &operator, &receiver, &owner, assets, shares);
        shares
    }

    #[when_not_paused]
    fn redeem(e: &Env, shares: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        Vault::redeem(e, shares, receiver, owner, operator)
    }
}

#[contractimpl]
impl Pausable for NoAuthVault {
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
impl Ownable for NoAuthVault {}
