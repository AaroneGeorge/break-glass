//! TEST FIXTURE for the freeze check (finding F18): `oz-noauth-vault` (an OpenZeppelin `FungibleVault` whose
//! `withdraw` never asks for the operator's authorization) with one more choice many vaults make: exits stay open
//! during a pause, so holders can always leave. `withdraw` has no `#[when_not_paused]`; `deposit` and `redeem` keep
//! it. The pause therefore does not cover the exploited path: a theft of the verifier's canary works as well on the
//! paused vault, and a proven claim reports `freeze_blocks: false`.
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
pub enum ExitVaultError {
    NotSac = 1,
    NotPauser = 3,
}

#[contracttype]
enum Key {
    Pauser,
}

#[contract]
pub struct ExitVault;

fn only_pauser(e: &Env, caller: &Address) {
    caller.require_auth();
    let p: Address = e.storage().instance().get(&Key::Pauser).unwrap();
    if *caller != p {
        panic_with_error!(e, ExitVaultError::NotPauser);
    }
}

#[contractimpl]
impl ExitVault {
    pub fn __constructor(e: &Env, owner: Address, asset: Address, pauser: Address) {
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(e, ExitVaultError::NotSac);
        }
        Vault::set_asset(e, asset);
        Vault::set_decimals_offset(e, 0);
        Base::set_metadata(e, Self::decimals(e), String::from_str(e, "Open-exit vault"), String::from_str(e, "xVLT"));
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
impl FungibleToken for ExitVault {
    type ContractType = Compose<(Vault,)>;

    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for ExitVault {}

#[contractimpl(contracttrait)]
impl FungibleVault for ExitVault {
    #[when_not_paused]
    fn deposit(e: &Env, assets: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        Vault::deposit(e, assets, receiver, from, operator)
    }

    /// DELIBERATE BUG: no `operator.require_auth()`, and the owner is passed as the operator, so no allowance is
    /// spent either. The amount checks are OZ's own. And no `#[when_not_paused]`: exits stay open during a pause.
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
impl Pausable for ExitVault {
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
impl Ownable for ExitVault {}
