//! A protocol's own verifier, end to end, outside the Break Glass workspace:
//!
//! - [`pool`]: a toy share pool (deposit a Stellar Asset Contract token, get shares; withdraw shares, get the token
//!   back) with one planted bug: `withdraw` burns at most the shares the caller holds but pays for every share it
//!   was asked for, so a holder of one share can withdraw the whole pool.
//! - [`verifier`]: its verifier, written from `docs/verifier-template.md`: assets per share at a virtual offset of
//!   one share, counting per token the smaller of the real holdings and the pool's own record (rule 2), with a
//!   fixed floor at the empty pool's price (rule 3). It passes the six conformance checks.
//! - [`weak`]: a verifier that only checks that the holdings cover the records and reports the raw balance. It
//!   fails check 3 (a normal withdrawal lowers its value) and check 6 (the drain leaves records equal to holdings).
//!
//! `tests/conformance.rs` runs `bg_verifier_conformance::check` on both. The three contracts share this crate
//! only to keep the example small; to deploy them, give each its own crate with `crate-type = ["cdylib"]`.
//!
//! Not shown here: a canary (rule 7, the shipped vault verifier holds one). Without it a theft of one holder's
//! position at the fair price is not caught, and an exit of every share reads the empty pool's price.
#![no_std]

pub mod pool {
    use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env};

    #[contracttype]
    enum Key {
        Asset,
        Assets,
        Supply,
        Shares(Address),
    }

    fn get(env: &Env, k: &Key) -> i128 {
        env.storage().instance().get(k).unwrap_or(0)
    }
    fn set(env: &Env, k: &Key, v: i128) {
        env.storage().instance().set(k, &v);
    }
    fn shares(env: &Env, who: &Address) -> i128 {
        env.storage().persistent().get(&Key::Shares(who.clone())).unwrap_or(0)
    }
    fn asset(env: &Env) -> token::TokenClient<'_> {
        token::TokenClient::new(env, &env.storage().instance().get::<_, Address>(&Key::Asset).unwrap())
    }

    #[contract]
    pub struct ToyPool;

    /// Shares are priced at a virtual offset of one asset unit and one share, `(assets + 1) / (supply + 1)`, and
    /// every conversion rounds against the caller, so normal use never lowers that price.
    #[contractimpl]
    impl ToyPool {
        pub fn __constructor(env: Env, asset: Address) {
            env.storage().instance().set(&Key::Asset, &asset);
        }

        pub fn deposit(env: Env, from: Address, amount: i128) -> i128 {
            from.require_auth();
            assert!(amount > 0, "amount");
            let (a, s) = (get(&env, &Key::Assets), get(&env, &Key::Supply));
            let minted = amount * (s + 1) / (a + 1);
            asset(&env).transfer(&from, env.current_contract_address(), &amount);
            set(&env, &Key::Assets, a + amount);
            set(&env, &Key::Supply, s + minted);
            env.storage().persistent().set(&Key::Shares(from.clone()), &(shares(&env, &from) + minted));
            minted
        }

        pub fn withdraw(env: Env, from: Address, shares_in: i128) -> i128 {
            from.require_auth();
            assert!(shares_in > 0, "shares");
            let (a, s) = (get(&env, &Key::Assets), get(&env, &Key::Supply));
            let out = (shares_in * (a + 1) / (s + 1)).min(a);
            // The planted bug: it burns at most what `from` holds, but pays for `shares_in`.
            let held = shares(&env, &from);
            let burned = shares_in.min(held);
            env.storage().persistent().set(&Key::Shares(from.clone()), &(held - burned));
            set(&env, &Key::Assets, a - out);
            set(&env, &Key::Supply, s - burned);
            asset(&env).transfer(&env.current_contract_address(), &from, &out);
            out
        }

        pub fn asset(env: Env) -> Address {
            env.storage().instance().get(&Key::Asset).unwrap()
        }
        pub fn total_assets(env: Env) -> i128 {
            get(&env, &Key::Assets)
        }
        pub fn total_supply(env: Env) -> i128 {
            get(&env, &Key::Supply)
        }
        pub fn shares_of(env: Env, who: Address) -> i128 {
            shares(&env, &who)
        }
    }
}

pub mod verifier {
    use bg_iface::Reading;
    use soroban_sdk::{
        contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, Executable,
    };

    /// The price of a share of the empty pool: the floor.
    pub const SCALE: i128 = 1_000_000_000;
    const TOL_BPS: i128 = 1;

    #[contracterror]
    #[derive(Copy, Clone, Debug, Eq, PartialEq)]
    #[repr(u32)]
    pub enum Error {
        WrongPool = 2,
        /// The pool's asset is not a Stellar Asset Contract (rule 4).
        NotSac = 3,
    }

    #[contracttype]
    enum Key {
        Pool,
        Asset,
    }

    #[contract]
    pub struct ToyVerifier;

    /// Assets per share, `(held + 1) * SCALE / (supply + 1)`, with `held` the smaller of the pool's balance and
    /// its own record: a donation (balance above the record) does not count, and a corrupted record cannot lift
    /// the value above what the pool holds. Three calls, no loop, no write.
    fn value_of(env: &Env) -> i128 {
        let s = env.storage().instance();
        let pool: Address = s.get(&Key::Pool).unwrap();
        let asset: Address = s.get(&Key::Asset).unwrap();
        let p = crate::pool::ToyPoolClient::new(env, &pool);
        let held = token::TokenClient::new(env, &asset).balance(&pool).min(p.total_assets()).max(0);
        let supply = p.total_supply().max(0);
        // held + 1 <= 2^127 and SCALE < 2^30: the product can overflow i128 only for absurd balances, where the
        // value saturates (it still never reads as a fall that did not happen).
        (held + 1).checked_mul(SCALE).map_or(i128::MAX, |x| x / (supply + 1))
    }

    #[contractimpl]
    impl ToyVerifier {
        pub fn __constructor(env: Env, pool: Address) {
            let asset = crate::pool::ToyPoolClient::new(&env, &pool).asset();
            if asset.executable() != Some(Executable::StellarAsset) {
                panic_with_error!(&env, Error::NotSac);
            }
            let s = env.storage().instance();
            s.set(&Key::Pool, &pool);
            s.set(&Key::Asset, &asset);
        }

        /// `ok`: the value is at the floor or above it, less 1 bp. The floor never moves (rule 3: the empty
        /// pool's price, which the pool's roundings never go under).
        pub fn reading(env: Env, pool: Address) -> Reading {
            if pool != env.storage().instance().get::<_, Address>(&Key::Pool).unwrap() {
                panic_with_error!(&env, Error::WrongPool);
            }
            let value = value_of(&env);
            Reading { ok: value.saturating_mul(10_000) >= SCALE * (10_000 - TOL_BPS), value }
        }
    }
}

pub mod weak {
    use bg_iface::Reading;
    use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env};

    #[contracttype]
    enum Key {
        Pool,
    }

    #[contract]
    pub struct WeakVerifier;

    /// What not to do (rules 1 and 2): "the holdings cover the records" and the raw balance as the value.
    #[contractimpl]
    impl WeakVerifier {
        pub fn __constructor(env: Env, pool: Address) {
            env.storage().instance().set(&Key::Pool, &pool);
        }

        pub fn reading(env: Env, pool: Address) -> Reading {
            let p = crate::pool::ToyPoolClient::new(&env, &pool);
            let balance = token::TokenClient::new(&env, &p.asset()).balance(&pool);
            Reading { ok: balance >= p.total_assets(), value: balance }
        }
    }
}
