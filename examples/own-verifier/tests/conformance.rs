//! The conformance check (`bg-verifier-conformance`) on the toy pool: its own verifier passes all six checks, the
//! weak one fails check 3 (monotone) and check 6 (catches).
use bg_verifier_conformance::{check, Options, Report, Subject};
use own_verifier_example::{pool::ToyPool, pool::ToyPoolClient, verifier::ToyVerifier, weak::WeakVerifier};
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, token::TokenClient, Address, Env};

const U: i128 = 10_000_000; // one unit of a 7-decimal token

/// A pool seeded with 1,000 units, three holders, and the verifier under test.
struct Toy {
    env: Env,
    pool: Address,
    verifier: Address,
    asset: Address,
    alice: Address,
    bob: Address,
    thief: Address,
}

impl Toy {
    fn new(make_verifier: impl Fn(&Env, &Address) -> Address) -> Toy {
        let env = Env::default();
        // mock_all_auths keeps the example short; a real test mocks the exact auth tree of each step.
        env.mock_all_auths();
        let issuer = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(issuer).address();
        let pool = env.register(ToyPool, (asset.clone(),));
        let (seeder, alice, bob, thief) =
            (Address::generate(&env), Address::generate(&env), Address::generate(&env), Address::generate(&env));
        let mint = StellarAssetClient::new(&env, &asset);
        for who in [&seeder, &alice, &bob, &thief] {
            mint.mint(who, &(10_000 * U));
        }
        ToyPoolClient::new(&env, &pool).deposit(&seeder, &(1_000 * U));
        let verifier = make_verifier(&env, &pool);
        Toy { env, pool, verifier, asset, alice, bob, thief }
    }
    fn p(&self) -> ToyPoolClient<'_> {
        ToyPoolClient::new(&self.env, &self.pool)
    }
}

impl Subject for Toy {
    fn env(&self) -> &Env {
        &self.env
    }
    fn pool(&self) -> &Address {
        &self.pool
    }
    fn verifier(&self) -> &Address {
        &self.verifier
    }
    fn steps(&self) -> usize {
        7
    }
    /// Normal use: deposits, withdrawals of part and of all of a position, odd amounts, and a donation.
    fn step(&mut self, i: usize) -> bool {
        let p = self.p();
        match i {
            0 => p.try_deposit(&self.alice, &(500 * U)).is_ok(),
            1 => p.try_deposit(&self.bob, &(1_234_567)).is_ok(),
            2 => p.try_withdraw(&self.alice, &(p.shares_of(&self.alice) / 3)).is_ok(),
            3 => TokenClient::new(&self.env, &self.asset).try_transfer(&self.bob, &self.pool, &(77 * U)).is_ok(),
            4 => p.try_deposit(&self.alice, &7).is_ok(),
            5 => p.try_withdraw(&self.bob, &p.shares_of(&self.bob)).is_ok(),
            _ => p.try_withdraw(&self.alice, &p.shares_of(&self.alice)).is_ok(),
        }
    }
    /// The real exploit, for real: deposit 1 unit, then withdraw every share of the pool.
    fn attack(&mut self) -> bool {
        let p = self.p();
        p.try_deposit(&self.thief, &U).is_ok() && p.try_withdraw(&self.thief, &p.total_supply()).is_ok()
    }
}

fn run(make_verifier: impl Fn(&Env, &Address) -> Address) -> Report {
    let mut s = Toy::new(make_verifier);
    let r = check(&mut s, &Options::default());
    println!("{r:?}");
    r
}

#[test]
fn own_verifier_passes_all_six_checks() {
    let r = run(|env, pool| env.register(ToyVerifier, (pool.clone(),)));
    assert!(r.all(), "{r:?}");
    assert!(r.after_attack < r.before_attack / 100, "the drain reads as a fall of more than 99%: {r:?}");
}

#[test]
fn weak_verifier_fails_checks_3_and_6() {
    let r = run(|env, pool| env.register(WeakVerifier, (pool.clone(),)));
    assert_eq!(r.checks(), [true, true, false, true, true, false], "{r:?}");
}

#[test]
fn the_bug_is_real() {
    let mut s = Toy::new(|env, pool| env.register(ToyVerifier, (pool.clone(),)));
    let before = TokenClient::new(&s.env, &s.asset).balance(&s.thief);
    assert!(s.attack());
    let gain = TokenClient::new(&s.env, &s.asset).balance(&s.thief) - before;
    assert!(gain > 999 * U, "the thief took the pool: +{gain}");
}
