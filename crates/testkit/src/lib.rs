//! Test world for Break Glass, shared by `bg-tests` and `bg-attack`.
//!
//! Every contract runs as its built Wasm (`contractimport!`), so the tests exercise the same bytes that are
//! deployed. Auth is ENFORCING everywhere: there is no `mock_all_auths`. Each signed call goes through
//! [`W::sign`] with the exact invocation tree the signer approves ([`Inv`]), as a wallet would sign it, so a call
//! that needs anyone else's signature fails like it would on-chain.
//!
//! Needs `stellar contract build` and `scripts/fetch-comet.sh` first (Comet's Wasm is built from its own
//! repository and is not part of this one).
#![allow(clippy::too_many_arguments)]
extern crate std;

use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger, MockAuth, MockAuthInvoke},
    token,
    xdr::{ScErrorType, ToXdr},
    Address, Bytes, BytesN, Env, Error, IntoVal, InvokeError, String, Symbol, Val, Vec,
};
use std::{boxed::Box, println, vec::Vec as StdVec};

pub mod comet {
    soroban_sdk::contractimport!(file = "../../target/comet/comet_ef4cbfad.wasm");
}
pub mod registry {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_registry.wasm");
}
pub mod sandbox {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_sandbox.wasm");
}
pub mod guard {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_guard.wasm");
}
pub mod launcher {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_launcher.wasm");
}
pub mod factory {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_kit_factory.wasm");
}
pub mod cometkit {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_cometkit.wasm");
}
pub mod verifier {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_verifier_comet.wasm");
}
pub mod fake {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_sandbox_fake.wasm");
}
pub mod naive {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_sandbox_naive.wasm");
}
pub mod call {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_exploit_call.wasm");
}
pub mod spoof {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_exploit_spoof.wasm");
}
pub mod refpub {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_ref_publisher.wasm");
}
pub mod runner {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_runner.wasm");
}
pub mod hostile {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_hostile_caller.wasm");
}
pub mod toy_pool {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_toy_pool.wasm");
}
pub mod toy_verifier {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_toy_verifier.wasm");
}
pub mod weak {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_verifier_weak_records.wasm");
}
pub mod oz_vault {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_oz_vault.wasm");
}
pub mod oz_stock {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_oz_stock_vault.wasm");
}
pub mod oz_strategy {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_oz_strategy_vault.wasm");
}
pub mod oz_role {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_oz_role_vault.wasm");
}
pub mod oz_noauth {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_oz_noauth_vault.wasm");
}
/// The no-auth vault with exits open during a pause: the freeze does not cover its bug (F18).
pub mod oz_exit {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_oz_exit_vault.wasm");
}
pub mod vault_verifier {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/bg_verifier_vault.wasm");
}

macro_rules! wasm_bytes {
    ($c:ident, $f:literal) => {
        pub const $c: &[u8] = include_bytes!(concat!("../../../target/wasm32v1-none/release/", $f, ".wasm"));
    };
}
wasm_bytes!(EXPLOIT_COMET, "bg_exploit_comet");
wasm_bytes!(EXPLOIT_COMET_ONE, "bg_exploit_comet_one_round");
wasm_bytes!(EXPLOIT_COMET_GULP, "bg_exploit_comet_gulp");
wasm_bytes!(HARMLESS, "bg_exploit_harmless");
wasm_bytes!(VERIFIER_OK, "bg_verifier_ok");
wasm_bytes!(CTOR_SPOOF, "bg_exploit_ctor_spoof");
wasm_bytes!(DRAIN, "bg_exploit_drain");
wasm_bytes!(SKIM, "bg_exploit_skim");
wasm_bytes!(TO_ACCOUNT, "bg_exploit_to_account");
wasm_bytes!(GUARD_WASM, "bg_guard");
wasm_bytes!(EXPLOIT_OZ, "bg_exploit_oz_vault");
wasm_bytes!(OZ_NORMAL, "bg_exploit_oz_normal");
wasm_bytes!(OZ_STEAL, "bg_exploit_oz_steal");
wasm_bytes!(OZ_REDEEM, "bg_exploit_oz_redeem");

/// The placeholder `test-fixtures/exploit-oz-steal` carries where its victim's address goes (56 bytes).
pub const VICTIM_PLACEHOLDER: &[u8; 56] = b"CVICTIMPLACEHOLDERBREAKGLASSXXXXXXXXXXXXXXXXXXXXXXXXXXXX";

/// `wasm` (an exploit with `VICTIM_PLACEHOLDER`) with the victim's strkey compiled in, as a finder would build it.
pub fn with_victim(wasm: &[u8], victim: &Address) -> StdVec<u8> {
    let s = victim.to_string();
    let mut key = [0u8; 56];
    assert_eq!(s.len(), 56, "a strkey is 56 characters");
    s.copy_into_slice(&mut key);
    let at = wasm.windows(56).position(|w| w == VICTIM_PLACEHOLDER).expect("the Wasm carries the victim placeholder");
    let mut out = wasm.to_vec();
    out[at..at + 56].copy_from_slice(&key);
    out
}

pub use guard::FrozenBy;
pub use registry::{Budget, ClaimKind, DisarmReason, Outcome, Registration, Terms};

pub const U: i128 = 1_0000000; // one unit of a 7-decimal token
pub const POOL_A: i128 = 1_000 * U; // "USDC"
pub const POOL_B: i128 = 100_000 * U; // "BLND"
pub const CAPITAL: i128 = 2_000 * U;
pub const BOUNTY: i128 = 500 * U;
pub const BOND: i128 = 20 * U;
pub const FULL_AT: u32 = 1_000;
pub const NOTICE: u32 = 10;
pub const WINDOW: u32 = 5;
/// The grace hold of `terms_grace`: ledgers a pool stays frozen after a slashed or expired arm.
pub const GRACE: u32 = 30;
pub const FLOAT: i128 = 1_000_000 * U;
/// What the OzVault's first depositor puts in (TUSDC), and the capital its exploit needs.
pub const VAULT_SEED: i128 = 1_000 * U;
pub const VAULT_EXPLOIT_CAPITAL: i128 = U;
/// The canary position the vault verifier holds itself: TUSDC deposited for its address before it is constructed.
pub const CANARY: i128 = U;
/// OpenZeppelin `PausableError::EnforcedPause`: what a paused OzVault answers a deposit or withdraw with.
pub const OZ_ENFORCED_PAUSE: u32 = 1000;

// ------------------------------------------------------------------------------------------- enforcing auth

/// One invocation a signer approves, with the sub-invocations that need the same signer (owned, so trees can be
/// built by helpers).
#[derive(Clone)]
pub struct Inv {
    pub contract: Address,
    pub func: &'static str,
    pub args: Vec<Val>,
    pub subs: StdVec<Inv>,
}

pub fn inv(contract: &Address, func: &'static str, args: Vec<Val>) -> Inv {
    Inv { contract: contract.clone(), func, args, subs: StdVec::new() }
}

impl Inv {
    pub fn child(mut self, s: Inv) -> Inv {
        self.subs.push(s);
        self
    }
}

fn leak(i: &Inv) -> MockAuthInvoke<'static> {
    let subs: StdVec<MockAuthInvoke<'static>> = i.subs.iter().map(leak).collect();
    MockAuthInvoke {
        contract: Box::leak(Box::new(i.contract.clone())),
        fn_name: i.func,
        args: i.args.clone(),
        sub_invokes: Box::leak(subs.into_boxed_slice()),
    }
}

/// The contract error code of a failed `try_` call (panics on anything else).
pub fn err<T: core::fmt::Debug, C: core::fmt::Debug>(r: Result<Result<T, C>, Result<Error, InvokeError>>) -> u32 {
    match r {
        Err(Ok(e)) if e.is_type(ScErrorType::Contract) => e.get_code(),
        Err(Err(InvokeError::Contract(c))) => c,
        other => panic!("expected a contract error, got {:?}", other),
    }
}

/// True for an authorization failure (what a call without the right signature gets).
pub fn auth_err<T: core::fmt::Debug, C: core::fmt::Debug>(r: Result<Result<T, C>, Result<Error, InvokeError>>) -> bool {
    match r {
        Err(Ok(e)) => e.is_type(ScErrorType::Auth) || e.is_type(ScErrorType::Context),
        Err(Err(InvokeError::Abort)) => true,
        _ => false,
    }
}

// ------------------------------------------------------------------------------------------- world

pub struct Spawned {
    pub pool: Address,
    pub guard: Address,
    pub verifier: Address,
}

pub struct W {
    pub env: Env,
    pub issuer: Address,
    pub xlm: Address,
    pub a: Address,
    pub b: Address,
    pub owner: Address,
    pub finder: Address,
    pub whitehat: Address,
    pub thief: Address,
    pub launcher: Address,
    pub factory: Address,
    pub registry: Address,
    pub sandbox: Address,
    pub kit: Address,
    pub runner: Address,
    pub comet_hash: BytesN<32>,
    pub attack_hash: BytesN<32>,
    pub attack1_hash: BytesN<32>,
    pub n: u8,
}

pub fn salt(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

impl Default for W {
    fn default() -> Self {
        Self::new()
    }
}

impl W {
    pub fn new() -> W {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().with_mut(|l| l.sequence_number = 1_000);
        let issuer = Address::generate(&env);
        let xlm = env.register_stellar_asset_contract_v2(issuer.clone());
        // Revocable, so a test can make an account unable to receive (as a merged account or a removed trustline
        // would on the network): `W::cannot_receive`.
        xlm.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
        let xlm = xlm.address();
        let a = env.register_stellar_asset_contract_v2(issuer.clone()).address();
        let b = env.register_stellar_asset_contract_v2(issuer.clone()).address();
        let owner = Address::generate(&env);
        let finder = Address::generate(&env);
        let whitehat = Address::generate(&env);
        let thief = Address::generate(&env);
        let launcher = env.register(launcher::WASM, ());
        let sb = env.deployer().upload_contract_wasm(sandbox::WASM);
        let rg = env.deployer().upload_contract_wasm(registry::WASM);
        let gd = env.deployer().upload_contract_wasm(guard::WASM);
        let factory = env.register(factory::WASM, (sb, rg, gd, launcher.clone()));
        let comet_hash = env.deployer().upload_contract_wasm(comet::WASM);
        let vh = env.deployer().upload_contract_wasm(verifier::WASM);
        let attack_hash = env.deployer().upload_contract_wasm(EXPLOIT_COMET);
        let attack1_hash = env.deployer().upload_contract_wasm(EXPLOIT_COMET_ONE);
        let attacks: Vec<BytesN<32>> = soroban_sdk::vec![&env, attack_hash.clone(), attack1_hash.clone()];
        let kit = env.register(cometkit::WASM, (comet_hash.clone(), vh, attacks, CAPITAL));
        let runner = env.register(runner::WASM, ());
        let placeholder = Address::generate(&env);
        let mut w = W {
            env,
            issuer,
            xlm,
            a,
            b,
            owner,
            finder,
            whitehat,
            thief,
            launcher,
            factory,
            registry: placeholder.clone(),
            sandbox: placeholder,
            kit,
            runner,
            comet_hash,
            attack_hash,
            attack1_hash,
            n: 0,
        };
        for who in [&w.owner, &w.finder, &w.whitehat, &w.thief] {
            w.mint(&w.xlm, who, 1_000_000 * U);
        }
        w.mint(&w.a, &w.kit, FLOAT);
        let k = w.deploy_kit(&w.owner.clone(), &salt(&w.env, 200));
        w.registry = k.registry;
        w.sandbox = k.sandbox;
        w
    }

    /// The default terms of these tests with `bond` (0 = no freeze-first arming) and no grace hold (the tests of
    /// the grace hold use `terms_grace`).
    pub fn terms(&self, bond: i128) -> Terms {
        Terms {
            bounty: BOUNTY,
            full_at_bps: FULL_AT,
            min_loss_bps: 10,
            notice_ledgers: NOTICE,
            bond,
            arm_window: WINDOW,
            grace_ledgers: 0,
            doc_hash: BytesN::from_array(&self.env, &[0xd0; 32]),
            doc_url: String::from_str(&self.env, "https://example.org/terms.md"),
        }
    }

    /// `terms(bond)` with a grace hold of `GRACE` ledgers after a slashed or expired arm.
    pub fn terms_grace(&self, bond: i128) -> Terms {
        Terms { grace_ledgers: GRACE, ..self.terms(bond) }
    }

    /// Set the auth for the NEXT call: `who` approves exactly `i` (enforcing mode).
    pub fn sign(&self, who: &Address, i: Inv) {
        let invoke: &'static MockAuthInvoke<'static> = Box::leak(Box::new(leak(&i)));
        let who: &'static Address = Box::leak(Box::new(who.clone()));
        self.env.mock_auths(&[MockAuth { address: who, invoke }]);
    }

    /// Several signers for the next call.
    pub fn sign_all(&self, s: &[(&Address, Inv)]) {
        let list: StdVec<MockAuth<'static>> = s
            .iter()
            .map(|(who, i)| MockAuth {
                address: Box::leak(Box::new((*who).clone())),
                invoke: Box::leak(Box::new(leak(i))),
            })
            .collect();
        self.env.mock_auths(&list);
    }

    /// No signatures at all for the next call.
    pub fn unsigned(&self) {
        self.env.set_auths(&[]);
    }

    pub fn v<T: IntoVal<Env, Vec<Val>>>(&self, args: T) -> Vec<Val> {
        args.into_val(&self.env)
    }

    pub fn transfer_inv(&self, tok: &Address, from: &Address, to: &Address, amt: i128) -> Inv {
        inv(tok, "transfer", self.v((from.clone(), to.clone(), amt)))
    }

    /// `who` can no longer receive XLM (the issuer deauthorizes its balance), as an account merged after it armed,
    /// or a trustline removed, could not on the network.
    pub fn cannot_receive(&self, who: &Address) {
        self.sign(&self.issuer, inv(&self.xlm, "set_authorized", self.v((who.clone(), false))));
        token::StellarAssetClient::new(&self.env, &self.xlm).set_authorized(who, &false);
    }

    pub fn mint(&self, t: &Address, to: &Address, amt: i128) {
        self.sign(&self.issuer, inv(t, "mint", self.v((to.clone(), amt))));
        token::StellarAssetClient::new(&self.env, t).mint(to, &amt);
    }

    pub fn bal(&self, t: &Address, who: &Address) -> i128 {
        token::TokenClient::new(&self.env, t).balance(who)
    }

    pub fn deploy_kit(&self, protocol: &Address, s: &BytesN<32>) -> factory::Kit {
        self.sign(protocol, inv(&self.factory, "deploy_kit", self.v((protocol.clone(), s.clone()))));
        factory::Client::new(&self.env, &self.factory).deploy_kit(protocol, s)
    }

    pub fn reg(&self) -> registry::Client<'_> {
        registry::Client::new(&self.env, &self.registry)
    }
    pub fn reg_at(&self, r: &Address) -> registry::Client<'_> {
        registry::Client::new(&self.env, r)
    }
    pub fn comet(&self, p: &Address) -> comet::Client<'_> {
        comet::Client::new(&self.env, p)
    }
    pub fn ckit(&self) -> cometkit::Client<'_> {
        cometkit::Client::new(&self.env, &self.kit)
    }
    pub fn guard(&self, g: &Address) -> guard::Client<'_> {
        guard::Client::new(&self.env, g)
    }

    pub fn spec(&self) -> cometkit::PoolSpec {
        let e = &self.env;
        cometkit::PoolSpec {
            tokens: soroban_sdk::vec![e, self.a.clone(), self.b.clone()],
            weights: soroban_sdk::vec![e, 2_000_000i128, 8_000_000i128],
            vweights: soroban_sdk::vec![e, 1u32, 4u32],
            balances: soroban_sdk::vec![e, POOL_A, POOL_B],
            swap_fee: 30_000,
        }
    }

    pub fn kit_terms(t: &Terms) -> cometkit::Terms {
        cometkit::Terms {
            bounty: t.bounty,
            full_at_bps: t.full_at_bps,
            min_loss_bps: t.min_loss_bps,
            notice_ledgers: t.notice_ledgers,
            bond: t.bond,
            arm_window: t.arm_window,
            grace_ledgers: t.grace_ledgers,
            doc_hash: t.doc_hash.clone(),
            doc_url: t.doc_url.clone(),
        }
    }

    // ---- addresses the kit and Registry will deploy at (so a signer can approve the exact tree)

    fn derive(&self, owner: &Address, s: &BytesN<32>, tag: u8) -> BytesN<32> {
        let mut pre = owner.clone().to_xdr(&self.env);
        pre.append(&Bytes::from(s.clone()));
        pre.push_back(tag);
        self.env.crypto().sha256(&pre).to_bytes()
    }
    pub fn kit_addr(&self, owner: &Address, s: &BytesN<32>, tag: u8) -> Address {
        self.env.deployer().with_address(self.kit.clone(), self.derive(owner, s, tag)).deployed_address()
    }
    pub fn guard_addr(&self, registry: &Address, owner: &Address, s: &BytesN<32>) -> Address {
        let mut pre = owner.clone().to_xdr(&self.env);
        pre.append(&Bytes::from(s.clone()));
        let h = self.env.crypto().sha256(&pre).to_bytes();
        self.env.deployer().with_address(registry.clone(), h).deployed_address()
    }

    pub fn freeze_calls(&self) -> Vec<registry::Call> {
        let e = &self.env;
        soroban_sdk::vec![
            e,
            registry::Call { func: Symbol::new(e, "set_freeze_status"), args: soroban_sdk::vec![e, true.into_val(e)] }
        ]
    }
    pub fn unfreeze_calls(&self) -> Vec<registry::Call> {
        let e = &self.env;
        soroban_sdk::vec![
            e,
            registry::Call { func: Symbol::new(e, "set_freeze_status"), args: soroban_sdk::vec![e, false.into_val(e)] }
        ]
    }
    pub fn role(&self) -> Symbol {
        Symbol::new(&self.env, "get_controller")
    }

    fn pool_pull(&self, owner: &Address) -> [Inv; 2] {
        [self.transfer_inv(&self.a, owner, &self.kit, POOL_A), self.transfer_inv(&self.b, owner, &self.kit, POOL_B)]
    }

    fn protected_subs(&self, owner: &Address, registry: &Address, t: &Terms, s: &BytesN<32>) -> (StdVec<Inv>, Spawned) {
        let pool = self.kit_addr(owner, s, 0);
        let verifier = self.kit_addr(owner, s, 1);
        let guard = self.guard_addr(registry, owner, s);
        let [pa, pb] = self.pool_pull(owner);
        let ng = inv(
            registry,
            "new_guard",
            self.v((owner.clone(), pool.clone(), self.freeze_calls(), self.unfreeze_calls(), self.role(), s.clone())),
        );
        let rg = inv(
            registry,
            "register",
            self.v((pool.clone(), guard.clone(), verifier.clone(), self.xlm.clone(), t.clone())),
        )
        .child(self.transfer_inv(&self.xlm, owner, registry, t.bounty));
        (std::vec![pa, pb, ng, rg], Spawned { pool, guard, verifier })
    }

    /// A protected Comet pool through CometKit (Guard = controller, registered with `t`), signed by the owner.
    pub fn spawn(&mut self, t: Terms) -> Spawned {
        self.n += 1;
        let (owner, registry, s) = (self.owner.clone(), self.registry.clone(), salt(&self.env, self.n));
        self.mint(&self.a, &owner, POOL_A);
        self.mint(&self.b, &owner, POOL_B);
        let (subs, sp) = self.protected_subs(&owner, &registry, &t, &s);
        let mut root = inv(
            &self.kit,
            "spawn",
            self.v((owner.clone(), registry.clone(), self.spec(), self.xlm.clone(), Self::kit_terms(&t), s.clone())),
        );
        root.subs = subs;
        self.sign(&owner, root);
        let got = self.ckit().spawn(&owner, &registry, &self.spec(), &self.xlm, &Self::kit_terms(&t), &s);
        assert_eq!(
            (got.pool.clone(), got.guard.clone(), got.verifier.clone()),
            (sp.pool.clone(), sp.guard.clone(), sp.verifier.clone())
        );
        sp
    }

    /// A protected pool and its unprotected twin in one transaction (the site's spare pair).
    pub fn spawn_pair(&mut self, t: Terms) -> (Spawned, Address) {
        self.n += 1;
        let (owner, registry, s) = (self.owner.clone(), self.registry.clone(), salt(&self.env, self.n));
        self.mint(&self.a, &owner, 2 * POOL_A);
        self.mint(&self.b, &owner, 2 * POOL_B);
        let (mut subs, sp) = self.protected_subs(&owner, &registry, &t, &s);
        subs.extend(self.pool_pull(&owner));
        let mut root = inv(
            &self.kit,
            "spawn_pair",
            self.v((owner.clone(), registry.clone(), self.spec(), self.xlm.clone(), Self::kit_terms(&t), s.clone())),
        );
        root.subs = subs;
        self.sign(&owner, root);
        let p = self.ckit().spawn_pair(&owner, &registry, &self.spec(), &self.xlm, &Self::kit_terms(&t), &s);
        assert_eq!(p.protected.pool, sp.pool);
        (sp, p.twin)
    }

    /// An unprotected twin through CometKit: the owner is the controller.
    pub fn kit_twin(&mut self) -> Address {
        self.n += 1;
        let (owner, s) = (self.owner.clone(), salt(&self.env, self.n));
        self.mint(&self.a, &owner, POOL_A);
        self.mint(&self.b, &owner, POOL_B);
        let mut root = inv(&self.kit, "spawn_twin", self.v((owner.clone(), self.spec(), s.clone())));
        root.subs = self.pool_pull(&owner).to_vec();
        self.sign(&owner, root);
        self.ckit().spawn_twin(&owner, &self.spec(), &s)
    }

    /// A bare Comet pool initialised by the owner (the owner is controller and holds the LP shares).
    pub fn twin(&mut self) -> Address {
        self.n += 1;
        let p = self.env.register(comet::WASM, ());
        let owner = self.owner.clone();
        self.mint(&self.a, &owner, POOL_A);
        self.mint(&self.b, &owner, POOL_B);
        let s = self.spec();
        self.sign(
            &owner,
            inv(
                &p,
                "init",
                self.v((owner.clone(), s.tokens.clone(), s.weights.clone(), s.balances.clone(), s.swap_fee)),
            )
            .child(self.transfer_inv(&self.a, &owner, &p, POOL_A))
            .child(self.transfer_inv(&self.b, &owner, &p, POOL_B)),
        );
        self.comet(&p).init(&owner, &s.tokens, &s.weights, &s.balances, &s.swap_fee);
        p
    }

    /// The owner deploys a Guard on `pool` in `registry`.
    pub fn new_guard_in(
        &self,
        registry: &Address,
        owner: &Address,
        pool: &Address,
        unfreeze: bool,
        s: &BytesN<32>,
    ) -> Address {
        let un = if unfreeze { self.unfreeze_calls() } else { Vec::new(&self.env) };
        self.new_guard_with(registry, owner, pool, &self.freeze_calls(), &un, &self.role(), s)
    }

    /// The owner deploys a Guard on `pool` in `registry` with any call lists and role getter.
    pub fn new_guard_with(
        &self,
        registry: &Address,
        owner: &Address,
        pool: &Address,
        freeze: &Vec<registry::Call>,
        unfreeze: &Vec<registry::Call>,
        role: &Symbol,
        s: &BytesN<32>,
    ) -> Address {
        self.sign(
            owner,
            inv(
                registry,
                "new_guard",
                self.v((owner.clone(), pool.clone(), freeze.clone(), unfreeze.clone(), role.clone(), s.clone())),
            ),
        );
        self.reg_at(registry).new_guard(owner, pool, freeze, unfreeze, role, s)
    }

    /// Comet's own `set_controller`, signed by the current controller.
    pub fn set_controller(&self, pool: &Address, by: &Address, to: &Address) {
        self.sign(by, inv(pool, "set_controller", self.v((to.clone(),))));
        self.comet(pool).set_controller(to);
    }

    /// `register` signed by the protocol owner.
    pub fn register_in(
        &self,
        registry: &Address,
        pool: &Address,
        guard: &Address,
        verifier: &Address,
        tok: &Address,
        t: &Terms,
    ) {
        self.sign(
            &self.owner,
            inv(registry, "register", self.v((pool.clone(), guard.clone(), verifier.clone(), tok.clone(), t.clone())))
                .child(self.transfer_inv(tok, &self.owner, registry, t.bounty)),
        );
        self.reg_at(registry).register(pool, guard, verifier, tok, t);
    }

    pub fn try_register_in(
        &self,
        registry: &Address,
        pool: &Address,
        guard: &Address,
        verifier: &Address,
        tok: &Address,
        t: &Terms,
    ) -> u32 {
        self.sign(
            &self.owner,
            inv(registry, "register", self.v((pool.clone(), guard.clone(), verifier.clone(), tok.clone(), t.clone())))
                .child(self.transfer_inv(tok, &self.owner, registry, t.bounty)),
        );
        err(self.reg_at(registry).try_register(pool, guard, verifier, tok, t))
    }

    /// The owner sends 1/1000 of its LP shares of `pool` to `at`, where a Comet verifier will be deployed.
    pub fn comet_canary(&self, pool: &Address, at: &Address) {
        let lp = token::TokenClient::new(&self.env, pool);
        let amt = lp.balance(&self.owner) / 1_000;
        self.sign(&self.owner, self.transfer_inv(pool, &self.owner, at, amt));
        lp.transfer(&self.owner, at, &amt);
    }

    /// The Comet verifier for a pool whose LP shares the owner holds, with its canary: 1/1000 of the owner's LP
    /// shares sent to the verifier's address before it is constructed (what CometKit does).
    pub fn comet_verifier(&self, pool: &Address) -> Address {
        let e = &self.env;
        let at = Address::generate(e);
        self.comet_canary(pool, &at);
        e.register_at(
            &at,
            verifier::WASM,
            (pool.clone(), soroban_sdk::vec![e, self.a.clone(), self.b.clone()], soroban_sdk::vec![e, 1u32, 4u32]),
        )
    }

    /// A Comet pool with a Guard of the main Registry as controller, registered by hand with the verifier
    /// `verifier_of` returns and bounty token `tok` (XLM if None).
    pub fn manual(
        &mut self,
        verifier_of: impl FnOnce(&W, &Address) -> Address,
        tok: Option<Address>,
        t: Terms,
    ) -> Spawned {
        let pool = self.twin();
        let v = verifier_of(self, &pool);
        self.n += 1;
        let g =
            self.new_guard_in(&self.registry, &self.owner, &pool, true, &salt(&self.env, 150u8.wrapping_add(self.n)));
        self.set_controller(&pool, &self.owner, &g);
        let tok = tok.unwrap_or(self.xlm.clone());
        self.register_in(&self.registry, &pool, &g, &v, &tok, &t);
        Spawned { pool, guard: g, verifier: v }
    }

    // ---- finder side

    pub fn commitment(&self, payee: &Address, pool: &Address, wasm: &[u8], s: &BytesN<32>) -> BytesN<32> {
        self.reg().commitment(payee, pool, &Bytes::from_slice(&self.env, wasm), s)
    }

    pub fn commit(&self, by: &Address, pool: &Address, hash: &BytesN<32>) -> u32 {
        self.sign(by, inv(&self.registry, "commit", self.v((by.clone(), pool.clone(), hash.clone()))));
        self.reg().commit(by, pool, hash)
    }

    pub fn try_commit(&self, by: &Address, pool: &Address, hash: &BytesN<32>) -> u32 {
        self.sign(by, inv(&self.registry, "commit", self.v((by.clone(), pool.clone(), hash.clone()))));
        err(self.reg().try_commit(by, pool, hash))
    }

    /// Commit, wait a ledger, claim inline (no signature needed for the claim itself).
    pub fn sealed(&self, payee: &Address, pool: &Address, wasm: &[u8], n: u8) -> Outcome {
        let s = salt(&self.env, n);
        self.commit(payee, pool, &self.commitment(payee, pool, wasm, &s));
        self.advance(1);
        self.unsigned();
        self.reg().claim_sealed(payee, pool, &Bytes::from_slice(&self.env, wasm), &s)
    }

    pub fn arm_inv(&self, finder: &Address, pool: &Address, hash: &BytesN<32>, bond: i128) -> Inv {
        inv(&self.registry, "arm", self.v((finder.clone(), pool.clone(), hash.clone()))).child(self.transfer_inv(
            &self.xlm,
            finder,
            &self.registry,
            bond,
        ))
    }

    /// What the next arm on `pool` costs in the main Registry (`arm_bond`); `BOND` if it cannot be read.
    pub fn bond_of(&self, pool: &Address) -> i128 {
        match self.reg().try_arm_bond(pool) {
            Ok(Ok(b)) => b,
            _ => BOND,
        }
    }

    /// `finder` arms `pool`, signing the transfer of the bond it costs now.
    pub fn arm(&self, finder: &Address, pool: &Address, hash: &BytesN<32>) -> u32 {
        self.sign(finder, self.arm_inv(finder, pool, hash, self.bond_of(pool)));
        self.reg().arm(finder, pool, hash)
    }

    pub fn try_arm(&self, finder: &Address, pool: &Address, hash: &BytesN<32>) -> u32 {
        self.sign(finder, self.arm_inv(finder, pool, hash, self.bond_of(pool)));
        err(self.reg().try_arm(finder, pool, hash))
    }

    /// Arm `pool` for `payee` with `wasm`; returns the salt.
    pub fn armed(&self, pool: &Address, wasm: &[u8], n: u8) -> BytesN<32> {
        let s = salt(&self.env, n);
        self.arm(&self.finder, pool, &self.commitment(&self.whitehat, pool, wasm, &s));
        s
    }

    pub fn claim_armed(&self, pool: &Address, wasm: &[u8], s: &BytesN<32>) -> Outcome {
        self.unsigned();
        self.reg().claim_armed(&self.whitehat, pool, &Bytes::from_slice(&self.env, wasm), s)
    }

    pub fn expire(&self, pool: &Address) -> i128 {
        self.unsigned();
        self.reg().expire(pool)
    }

    pub fn request_withdraw(&self, pool: &Address) -> u32 {
        self.sign(&self.owner, inv(&self.registry, "request_withdraw", self.v((pool.clone(),))));
        self.reg().request_withdraw(pool)
    }

    pub fn withdraw(&self, pool: &Address) -> i128 {
        self.sign(&self.owner, inv(&self.registry, "withdraw", self.v((pool.clone(),))));
        self.reg().withdraw(pool)
    }

    pub fn try_withdraw(&self, pool: &Address) -> u32 {
        self.sign(&self.owner, inv(&self.registry, "withdraw", self.v((pool.clone(),))));
        err(self.reg().try_withdraw(pool))
    }

    /// The owner's `forward` through a Guard.
    pub fn forward(&self, g: &Address, func: &str, args: Vec<Val>) {
        let f = Symbol::new(&self.env, func);
        self.sign(&self.owner, inv(g, "forward", self.v((f.clone(), args.clone()))));
        self.guard(g).forward(&f, &args);
    }

    /// The owner freezes and holds the pool through its Guard (`Guard.hold`).
    pub fn hold(&self, g: &Address) {
        self.sign(&self.owner, inv(g, "hold", Vec::new(&self.env)));
        self.guard(g).hold();
    }

    /// The owner lifts any freeze through its Guard (`Guard.release`).
    pub fn release(&self, g: &Address) {
        self.sign(&self.owner, inv(g, "release", Vec::new(&self.env)));
        self.guard(g).release();
    }

    /// Who holds the freeze, by the Guard's record.
    pub fn frozen_by(&self, g: &Address) -> FrozenBy {
        self.guard(g).frozen_by()
    }

    pub fn registration(&self, pool: &Address) -> Registration {
        self.reg().registration(pool).expect("registered")
    }

    /// Where the Sandbox's Launcher deploys `wasm` during a claim: fund it so the exploit has capital.
    pub fn inline_addr(&self, wasm: &[u8]) -> Address {
        let h = self.env.crypto().sha256(&Bytes::from_slice(&self.env, wasm)).to_bytes();
        self.reg().exploit_address(&h)
    }
    pub fn fund_inline(&self, wasm: &[u8]) {
        let at = self.inline_addr(wasm);
        self.mint(&self.a, &at, CAPITAL);
    }

    pub fn runner_addr(&self, s: &BytesN<32>) -> Address {
        self.env.deployer().with_address(self.runner.clone(), s.clone()).deployed_address()
    }

    /// Run `wasm` for real against `pool` (what a thief does). Funds the deploy address first.
    pub fn run_for_real(&self, wasm: &[u8], pool: &Address, n: u8) -> Option<Address> {
        let s = salt(&self.env, n);
        self.mint(&self.a, &self.runner_addr(&s), CAPITAL);
        self.unsigned();
        match runner::Client::new(&self.env, &self.runner).try_run(&Bytes::from_slice(&self.env, wasm), pool, &s) {
            Ok(Ok(a)) => Some(a),
            _ => None,
        }
    }

    /// Anyone sends `amt` of token `t` straight to `pool`: a donation, which Comet books only on `gulp`.
    pub fn donate(&self, t: &Address, pool: &Address, amt: i128) {
        let who = Address::generate(&self.env);
        self.mint(t, &who, amt);
        self.sign(&who, self.transfer_inv(t, &who, pool, amt));
        token::TokenClient::new(&self.env, t).transfer(&who, pool, &amt);
    }

    /// Comet's `gulp(t)`: open to anyone (no signature) and allowed while the pool is frozen.
    pub fn gulp(&self, pool: &Address, t: &Address) {
        self.unsigned();
        self.comet(pool).gulp(t);
    }

    pub fn advance(&self, n: u32) {
        self.env.ledger().with_mut(|l| l.sequence_number += n);
    }

    pub fn value(&self, sp: &Spawned) -> i128 {
        verifier::Client::new(&self.env, &sp.verifier).reading(&sp.pool).value
    }

    /// Comet has no freeze getter: a frozen pool refuses a swap with ErrFreezeOnlyWithdrawals (#14) right after
    /// the user's own `require_auth`.
    pub fn frozen(&self, pool: &Address) -> bool {
        let probe = Address::generate(&self.env);
        let args = self.v((self.a.clone(), 1i128, self.b.clone(), 0i128, i128::MAX, probe.clone()));
        self.sign(&probe, inv(pool, "swap_exact_amount_in", args));
        let r = self.comet(pool).try_swap_exact_amount_in(&self.a, &1, &self.b, &0, &i128::MAX, &probe);
        matches!(r, Err(Ok(ref er)) if er.is_type(ScErrorType::Contract) && er.get_code() == 14)
    }

    pub fn report(&self, label: &str) {
        let r = self.env.cost_estimate().resources();
        println!(
            "[cost] {label}: instructions={} mem_bytes={} write_entries={} write_bytes={} disk_read_bytes={}",
            r.instructions, r.mem_bytes, r.write_entries, r.write_bytes, r.disk_read_bytes
        );
    }

    pub fn call_exploit(&self, target: &Address, func: &str, args: Vec<Val>, fail: u32) -> Address {
        self.env.register(call::WASM, (target.clone(), Symbol::new(&self.env, func), args, fail))
    }

    pub fn sym(&self, s: &str) -> Val {
        Symbol::new(&self.env, s).into_val(&self.env)
    }

    /// A Registry for the owner whose "Sandbox" is `sandbox_like` (a fake or naive Sandbox), with a Comet pool
    /// registered in it. Returns (registry, pool).
    pub fn registry_with_sandbox(&mut self, sandbox_like: &Address) -> (Address, Address) {
        let gh = self.env.deployer().upload_contract_wasm(GUARD_WASM);
        let reg = self.env.register(registry::WASM, (self.owner.clone(), sandbox_like.clone(), gh));
        let pool = self.pool_in(&reg);
        (reg, pool)
    }

    /// A fresh Comet pool with a Guard of `reg`, registered there with the default terms and no bond.
    pub fn pool_in(&mut self, reg: &Address) -> Address {
        let pool = self.twin();
        let v = self.comet_verifier(&pool);
        let g = self.new_guard_in(reg, &self.owner, &pool, true, &salt(&self.env, self.n));
        self.set_controller(&pool, &self.owner, &g);
        self.register_in(reg, &pool, &g, &v, &self.xlm, &self.terms(0));
        pool
    }

    /// Sealed claim through any Registry (commit, one ledger, claim).
    pub fn sealed_in(&self, registry: &Address, payee: &Address, pool: &Address, wasm: &[u8], n: u8) -> Outcome {
        let r = self.reg_at(registry);
        let s = salt(&self.env, n);
        let h = r.commitment(payee, pool, &Bytes::from_slice(&self.env, wasm), &s);
        self.sign(payee, inv(registry, "commit", self.v((payee.clone(), pool.clone(), h.clone()))));
        r.commit(payee, pool, &h);
        self.advance(1);
        self.unsigned();
        r.claim_sealed(payee, pool, &Bytes::from_slice(&self.env, wasm), &s)
    }
}

// ------------------------------------------------------------------------------------------- OzVault

/// The second pool shape: `contracts/examples/oz-vault`, a share vault on OpenZeppelin FungibleVault and Pausable
/// with a `pauser` role. The Guard holds `pauser`: freeze `[pause(__self)]`, unfreeze `[unpause(__self)]`, role getter `pauser`.
impl W {
    pub fn vault(&self, p: &Address) -> oz_vault::Client<'_> {
        oz_vault::Client::new(&self.env, p)
    }

    pub fn oz_freeze_calls(&self) -> Vec<registry::Call> {
        let e = &self.env;
        soroban_sdk::vec![
            e,
            registry::Call { func: Symbol::new(e, "pause"), args: soroban_sdk::vec![e, self.sym("__self")] }
        ]
    }
    pub fn oz_unfreeze_calls(&self) -> Vec<registry::Call> {
        let e = &self.env;
        soroban_sdk::vec![
            e,
            registry::Call { func: Symbol::new(e, "unpause"), args: soroban_sdk::vec![e, self.sym("__self")] }
        ]
    }
    pub fn oz_role(&self) -> Symbol {
        Symbol::new(&self.env, "pauser")
    }

    /// `who` deposits `amt` TUSDC (minted to it first) with OZ `FungibleVault`'s `deposit(assets, receiver, from,
    /// operator)`, as its own operator, signing the deposit and the vault's pull.
    pub fn vault_deposit(&self, pool: &Address, who: &Address, amt: i128) -> i128 {
        self.mint(&self.a, who, amt);
        self.sign(
            who,
            inv(pool, "deposit", self.v((amt, who.clone(), who.clone(), who.clone())))
                .child(self.transfer_inv(&self.a, who, pool, amt)),
        );
        self.vault(pool).deposit(&amt, who, who, who)
    }

    /// `who` withdraws `amt` TUSDC of its own (OZ's `withdraw(assets, receiver, owner, operator)`); the contract
    /// error code on failure.
    pub fn try_vault_withdraw(&self, pool: &Address, who: &Address, amt: i128) -> Result<i128, u32> {
        self.sign(who, inv(pool, "withdraw", self.v((amt, who.clone(), who.clone(), who.clone()))));
        match self.vault(pool).try_withdraw(&amt, who, who, who) {
            Ok(Ok(s)) => Ok(s),
            r => Err(err(r)),
        }
    }

    /// A fresh OzVault on TUSDC owned by the protocol owner, with `pauser` as its pauser and `VAULT_SEED` deposited
    /// by a depositor (returned too). Not registered.
    pub fn bare_vault(&mut self, pauser: &Address) -> (Address, Address) {
        self.bare_vault_of(oz_vault::WASM, pauser)
    }

    /// `bare_vault` with any vault Wasm whose constructor is `(owner, asset, pauser)` (the OzVault, the strategy
    /// and the no-auth fixtures).
    pub fn bare_vault_of(&mut self, wasm: &[u8], pauser: &Address) -> (Address, Address) {
        self.n += 1;
        let p = self.env.register(wasm, (self.owner.clone(), self.a.clone(), pauser.clone()));
        let depositor = Address::generate(&self.env);
        self.vault_deposit(&p, &depositor, VAULT_SEED);
        (p, depositor)
    }

    /// A fresh depositor puts `amt` TUSDC into `pool` with the shares minted to `receiver` (any address, a contract
    /// that does not exist yet included).
    pub fn vault_deposit_for(&self, pool: &Address, receiver: &Address, amt: i128) -> i128 {
        let who = Address::generate(&self.env);
        self.mint(&self.a, &who, amt);
        self.sign(
            &who,
            inv(pool, "deposit", self.v((amt, receiver.clone(), who.clone(), who.clone())))
                .child(self.transfer_inv(&self.a, &who, pool, amt)),
        );
        self.vault(pool).deposit(&amt, receiver, &who, &who)
    }

    /// The strategy fixture's owner moves `amt` of its idle balance to the strategy (still counted in
    /// `total_assets`).
    pub fn deploy_capital(&self, pool: &Address, amt: i128) {
        self.sign(&self.owner, inv(pool, "deploy_capital", self.v((amt,))));
        oz_strategy::Client::new(&self.env, pool).deploy_capital(&amt);
    }

    /// A protected vault of any `(owner, asset, pauser)` vault Wasm in the main Registry, as `spawn_vault` does.
    pub fn spawn_vault_of(&mut self, wasm: &[u8], t: Terms) -> Spawned {
        let owner = self.owner.clone();
        let (pool, _) = self.bare_vault_of(wasm, &owner);
        let v = self.vault_verifier(&pool);
        let s = salt(&self.env, 100u8.wrapping_add(self.n));
        let g = self.new_guard_with(
            &self.registry,
            &owner,
            &pool,
            &self.oz_freeze_calls(),
            &self.oz_unfreeze_calls(),
            &self.oz_role(),
            &s,
        );
        self.set_pauser(&pool, &g);
        self.register_in(&self.registry, &pool, &g, &v, &self.xlm, &t);
        Spawned { pool, guard: g, verifier: v }
    }

    /// The owner's `set_pauser` (OZ `#[only_owner]`).
    /// A fresh OzRoleVault (OZ AccessControl, pause gated by role `pauser`) on TUSDC, the protocol owner its admin,
    /// with `VAULT_SEED` deposited by a depositor (returned too). Nobody holds `pauser` yet.
    pub fn bare_role_vault(&mut self) -> (Address, Address) {
        self.n += 1;
        let p = self.env.register(oz_role::WASM, (self.owner.clone(), self.a.clone()));
        let depositor = Address::generate(&self.env);
        self.vault_deposit(&p, &depositor, VAULT_SEED);
        (p, depositor)
    }

    /// The admin (the owner) grants or revokes OZ role `pauser` on an OzRoleVault.
    pub fn set_role(&self, pool: &Address, to: &Address, grant: bool) {
        let role = Symbol::new(&self.env, "pauser");
        let f = if grant { "grant_role" } else { "revoke_role" };
        self.sign(&self.owner, inv(pool, f, self.v((to.clone(), role.clone(), self.owner.clone()))));
        let c = oz_role::Client::new(&self.env, pool);
        if grant {
            c.grant_role(to, &role, &self.owner);
        } else {
            c.revoke_role(to, &role, &self.owner);
        }
    }

    /// The owner deploys a `has_role` Guard (`new_role_guard`, role `pauser`, OZ pause lists) on `pool`.
    pub fn new_role_guard(&self, pool: &Address, s: &BytesN<32>) -> Address {
        let (f, u, role) = (self.oz_freeze_calls(), self.oz_unfreeze_calls(), self.oz_role());
        self.sign(
            &self.owner,
            inv(
                &self.registry,
                "new_role_guard",
                self.v((self.owner.clone(), pool.clone(), f.clone(), u.clone(), role.clone(), s.clone())),
            ),
        );
        self.reg().new_role_guard(&self.owner, pool, &f, &u, &role, s)
    }

    /// A protected OzRoleVault in the main Registry: `has_role` Guard, `grant_role(guard, pauser)`, the vault
    /// verifier with its canary, `register(t)`.
    pub fn spawn_role_vault(&mut self, t: Terms) -> Spawned {
        let (pool, _) = self.bare_role_vault();
        let v = self.vault_verifier(&pool);
        let g = self.new_role_guard(&pool, &salt(&self.env, 120u8.wrapping_add(self.n)));
        self.set_role(&pool, &g, true);
        self.register_in(&self.registry, &pool, &g, &v, &self.xlm, &t);
        Spawned { pool, guard: g, verifier: v }
    }

    pub fn set_pauser(&self, pool: &Address, to: &Address) {
        self.sign(&self.owner, inv(pool, "set_pauser", self.v((to.clone(),))));
        self.vault(pool).set_pauser(to);
    }

    /// The vault verifier for `pool`, with its canary: `CANARY` of vault shares deposited for the verifier's
    /// address before it is constructed (the order the SDK uses on testnet: precompute, deposit, deploy).
    pub fn vault_verifier(&self, pool: &Address) -> Address {
        let at = Address::generate(&self.env);
        self.vault_deposit_for(pool, &at, CANARY);
        self.env.register_at(&at, vault_verifier::WASM, (pool.clone(),))
    }

    /// The vault verifier for `pool` with no canary placed (the constructor refuses it).
    pub fn vault_verifier_bare(&self, pool: &Address) -> Address {
        self.env.register(vault_verifier::WASM, (pool.clone(),))
    }

    /// A protected OzVault in the main Registry: Guard (OZ call lists), `set_pauser(guard)`, verifier, `register(t)`.
    pub fn spawn_vault(&mut self, t: Terms) -> Spawned {
        self.spawn_vault_with(t).0
    }

    /// `spawn_vault`, and the depositor of the vault's `VAULT_SEED`.
    pub fn spawn_vault_with(&mut self, t: Terms) -> (Spawned, Address) {
        let owner = self.owner.clone();
        let (pool, depositor) = self.bare_vault(&owner);
        let v = self.vault_verifier(&pool);
        let s = salt(&self.env, 100u8.wrapping_add(self.n));
        let g = self.new_guard_with(
            &self.registry,
            &owner,
            &pool,
            &self.oz_freeze_calls(),
            &self.oz_unfreeze_calls(),
            &self.oz_role(),
            &s,
        );
        self.set_pauser(&pool, &g);
        self.register_in(&self.registry, &pool, &g, &v, &self.xlm, &t);
        (Spawned { pool, guard: g, verifier: v }, depositor)
    }

    /// An unprotected twin: the owner is its pauser, nothing registered.
    pub fn vault_twin(&mut self) -> Address {
        let owner = self.owner.clone();
        self.bare_vault(&owner).0
    }

    pub fn vault_value(&self, sp: &Spawned) -> i128 {
        vault_verifier::Client::new(&self.env, &sp.verifier).reading(&sp.pool).value
    }

    pub fn vault_paused(&self, pool: &Address) -> bool {
        self.vault(pool).paused()
    }

    /// Fund `wasm`'s in-claim address with `amt` TUSDC.
    pub fn fund_inline_with(&self, wasm: &[u8], amt: i128) {
        let at = self.inline_addr(wasm);
        self.mint(&self.a, &at, amt);
    }

    /// A thief runs `wasm` for real against `pool` through the Runner: the exploit's address, or the contract error.
    pub fn try_run_for_real(&self, wasm: &[u8], pool: &Address, n: u8) -> Result<Address, u32> {
        let s = salt(&self.env, n);
        self.mint(&self.a, &self.runner_addr(&s), CAPITAL);
        self.unsigned();
        match runner::Client::new(&self.env, &self.runner).try_run(&Bytes::from_slice(&self.env, wasm), pool, &s) {
            Ok(Ok(a)) => Ok(a),
            r => Err(err(r)),
        }
    }
}
