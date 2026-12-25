//! TEST FIXTURE. OpenZeppelin's own tokenized vault example, `examples/fungible-vault/src/contract.rs` of
//! OpenZeppelin/stellar-contracts at bb10b0a (MIT), copied as is (only rustfmt): `FungibleVault` (ERC-4626) on the
//! stock `Vault` contract type, so `total_assets` is the vault's balance of its asset and shares convert with OZ's virtual
//! offset. It has no pause and no bug. The tests use it to show that `bg-verifier-vault` reads any OZ standard vault:
//! it registers, reads healthy, and normal use and donations never read as a loss.
#![no_std]
use soroban_sdk::{contract, contractimpl, Address, Env, MuxedAddress, String};
use stellar_tokens::{
    fungible::{total_supply::FungibleTotalSupply, Base, Compose, FungibleToken},
    vault::{FungibleVault, Vault},
};

#[contract]
pub struct ExampleContract;

#[contractimpl]
impl ExampleContract {
    pub fn __constructor(e: &Env, name: String, symbol: String, asset: Address, decimals_offset: u32) {
        // Asset and decimal offset should be configured once during
        // initialization.
        Vault::set_asset(e, asset);
        Vault::set_decimals_offset(e, decimals_offset);
        // Vault overrides the decimals function by default.
        // Decimal offset must be set prior to metadata initialization.
        Base::set_metadata(e, Self::decimals(e), name, symbol);
    }
}

#[contractimpl(contracttrait)]
impl FungibleToken for ExampleContract {
    type ContractType = Compose<(Vault,)>;

    // Allows override of decimals and other base functions.

    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for ExampleContract {}

#[contractimpl(contracttrait)]
impl FungibleVault for ExampleContract {}
