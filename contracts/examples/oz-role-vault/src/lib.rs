//! EXAMPLE TARGET, never deploy with real money. OzRoleVault: a share vault built only from OpenZeppelin Stellar
//! Contracts (MIT): OZ's `FungibleVault` (ERC-4626, stock `Vault` contract type), OZ `Pausable` and OZ
//! `AccessControl`, with pause and unpause gated by an OZ role (`#[only_role(caller, "pauser")]`). There is no
//! `pauser()` getter: a Break Glass Guard holds the role in its `has_role` mode (`Registry.new_role_guard`), which
//! checks OZ's own `has_role(guard, "pauser")`. It is the third pool shape, after Comet and `contracts/examples/oz-vault`.
//!
//! | Who                    | May call                                                                     |
//! |------------------------|------------------------------------------------------------------------------|
//! | anyone                 | OZ's `deposit`, `mint`, `withdraw`, `redeem` (`when_not_paused`), share transfers, getters |
//! | holders of `pauser`    | `pause(caller)`, `unpause(caller)` (OZ `Pausable`), and nothing else         |
//! | the admin              | OZ `AccessControl`: `grant_role`, `revoke_role`, the two-step admin transfer |
//!
//! **What a protocol does for Break Glass**: nothing in its code. The admin grants `pauser` to a Guard made with
//! `new_role_guard(owner, vault, [pause(__self)], [unpause(__self)], "pauser", salt)`, and can revoke it at any time.
//!
//! **DELIBERATE BUG (the target of `test-fixtures/exploit-oz-steal`).** `withdraw` is overridden and calls OZ's
//! `Vault::withdraw_internal` with the owner as the operator, without `operator.require_auth()` (OZ documents that
//! function as "assumes prior authorization"). Anyone can take any holder's position:
//! `withdraw(max_withdraw(victim), me, victim, victim)`. The share price does not move, so only a verifier that
//! watches a position of its own (the vault verifier's canary) sees it.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Address, Env, Executable, MuxedAddress, String, Symbol,
    Vec,
};
use stellar_access::access_control::{self as access_control, AccessControl};
use stellar_contract_utils::pausable::{self as pausable, Pausable};
use stellar_macros::{only_role, when_not_paused};
use stellar_tokens::{
    fungible::{total_supply::FungibleTotalSupply, Base, Compose, FungibleToken},
    vault::{emit_withdraw, FungibleVault, Vault, VaultTokenError},
};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RoleVaultError {
    /// The asset is not a Stellar Asset Contract.
    NotSac = 1,
}

#[contract]
pub struct OzRoleVault;

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[contractimpl]
impl OzRoleVault {
    /// `admin` manages the roles (OZ AccessControl). Nobody holds `pauser` until the admin grants it.
    pub fn __constructor(env: &Env, admin: Address, asset: Address) {
        if asset.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(env, RoleVaultError::NotSac);
        }
        Vault::set_asset(env, asset);
        Vault::set_decimals_offset(env, 0);
        Base::set_metadata(
            env,
            Self::decimals(env),
            String::from_str(env, "Break Glass role vault"),
            String::from_str(env, "bgRVLT"),
        );
        access_control::set_admin(env, &admin);
        bump(env);
    }
}

#[contractimpl(contracttrait)]
impl FungibleToken for OzRoleVault {
    type ContractType = Compose<(Vault,)>;

    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for OzRoleVault {}

#[contractimpl(contracttrait)]
impl FungibleVault for OzRoleVault {
    #[when_not_paused]
    fn deposit(e: &Env, assets: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        bump(e);
        Vault::deposit(e, assets, receiver, from, operator)
    }

    #[when_not_paused]
    fn mint(e: &Env, shares: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        bump(e);
        Vault::mint(e, shares, receiver, from, operator)
    }

    /// Pay `assets` to `receiver` and burn the shares they are worth from `owner`. Returns the shares burnt.
    #[when_not_paused]
    fn withdraw(e: &Env, assets: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        bump(e);
        if assets > Vault::max_withdraw(e, owner.clone()) {
            panic_with_error!(e, VaultTokenError::VaultExceededMaxWithdraw);
        }
        let shares = Vault::preview_withdraw(e, assets);
        // DELIBERATE BUG (see the crate docs): the operator's authorization is never asked for, and the owner is
        // passed as the operator, so no allowance is spent either.
        Vault::withdraw_internal(e, &receiver, &owner, assets, shares, &owner);
        emit_withdraw(e, &operator, &receiver, &owner, assets, shares);
        shares
    }

    #[when_not_paused]
    fn redeem(e: &Env, shares: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        bump(e);
        Vault::redeem(e, shares, receiver, owner, operator)
    }
}

#[contractimpl]
impl Pausable for OzRoleVault {
    fn paused(e: &Env) -> bool {
        pausable::paused(e)
    }

    /// Holders of OZ role `pauser` only. OZ's own `pause` (fails with `EnforcedPause` on a paused vault).
    #[only_role(caller, "pauser")]
    fn pause(e: &Env, caller: Address) {
        pausable::pause(e);
    }

    /// Holders of OZ role `pauser` only. OZ's own `unpause` (fails with `ExpectedPause` on an open vault).
    #[only_role(caller, "pauser")]
    fn unpause(e: &Env, caller: Address) {
        pausable::unpause(e);
    }
}

#[contractimpl(contracttrait)]
impl AccessControl for OzRoleVault {}
