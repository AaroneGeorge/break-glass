//! Helpers shared by the attack rows: the hostile fixtures, claims by address, a Comet trader, and snapshots of
//! everything a claim could change.
#![allow(dead_code)]
use bg_testkit::*;
use soroban_sdk::{
    testutils::Address as _, token, vec, Address, Bytes, BytesN, Env, IntoVal, String, Symbol, Val, Vec,
};

pub mod swapper {
    soroban_sdk::contractimport!(file = "fixtures/wasm/bg_attack_swapper.wasm");
}
pub mod burner {
    soroban_sdk::contractimport!(file = "fixtures/wasm/bg_attack_burner.wasm");
}
pub mod liar {
    soroban_sdk::contractimport!(file = "fixtures/wasm/bg_attack_liar.wasm");
}
pub mod hverifier {
    soroban_sdk::contractimport!(file = "fixtures/wasm/bg_attack_hostile_verifier.wasm");
}
pub mod odd {
    soroban_sdk::contractimport!(file = "fixtures/wasm/bg_attack_odd_token.wasm");
}

pub const SWAPPER: &[u8] = include_bytes!("../fixtures/wasm/bg_attack_swapper.wasm");

/// Sealed claim by address for `payee` (commit signed by the payee, one ledger, unsigned claim).
pub fn sealed_at(w: &W, payee: &Address, pool: &Address, ex: &Address, n: u8) -> Outcome {
    let s = salt(&w.env, n);
    let h = w.reg().commitment_at(payee, pool, ex, &s);
    w.commit(payee, pool, &h);
    w.advance(1);
    w.unsigned();
    w.reg().claim_sealed_at(payee, pool, ex, &s)
}

/// An exploit contract that makes one call (`bg_exploit_call`), as a deployed contract.
pub fn caller(w: &W, target: &Address, func: &str, args: Vec<Val>) -> Address {
    w.call_exploit(target, func, args, 0)
}

/// A deployed Swapper funded with `capital` of the pool's first token (normal use, no bug).
pub fn swapper_with(w: &W, capital: i128) -> Address {
    let ex = w.env.register(SWAPPER, ());
    w.mint(&w.a, &ex, capital);
    ex
}

/// The owner's `forward` of `set_controller(owner)`: the protocol takes its role back from the Guard.
pub fn take_role_back(w: &W, guard: &Address) {
    w.forward(guard, "set_controller", vec![&w.env, w.owner.clone().into_val(&w.env)]);
}

/// The owner's `forward` of `set_freeze_status(false)`.
pub fn owner_unfreeze(w: &W, guard: &Address) {
    w.forward(guard, "set_freeze_status", vec![&w.env, false.into_val(&w.env)]);
}

pub fn ratchet(w: &W, v: &Address) -> i128 {
    verifier::Client::new(&w.env, v).ratchet()
}

pub fn floor(w: &W, v: &Address) -> i128 {
    verifier::Client::new(&w.env, v).floor()
}

pub fn reading(w: &W, sp: &Spawned) -> (bool, i128) {
    let r = verifier::Client::new(&w.env, &sp.verifier).reading(&sp.pool);
    (r.ok, r.value)
}

/// Everything a claim on `sp` could change, for "nothing changed" checks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snap {
    pub pool_a: i128,
    pub pool_b: i128,
    pub registry_xlm: i128,
    pub registration: Option<Registration>,
    pub arm: Option<registry::ArmState>,
    pub frozen: bool,
    pub controller: Address,
    pub supply: i128,
}

pub fn snap(w: &W, sp: &Spawned) -> Snap {
    let c = w.comet(&sp.pool);
    Snap {
        pool_a: w.bal(&w.a, &sp.pool),
        pool_b: w.bal(&w.b, &sp.pool),
        registry_xlm: w.bal(&w.xlm, &w.registry),
        registration: w.reg().registration(&sp.pool),
        arm: w.reg().arm_of(&sp.pool),
        frozen: w.frozen(&sp.pool),
        controller: c.get_controller(),
        supply: c.get_total_supply(),
    }
}

/// A Comet trader with its own balances (Comet pulls with approve + transfer_from).
pub struct Trader {
    pub who: Address,
}

pub fn live_until(w: &W) -> u32 {
    (w.env.ledger().sequence() / 100_000 + 1) * 100_000
}

impl Trader {
    pub fn new(w: &W) -> Trader {
        let who = Address::generate(&w.env);
        w.mint(&w.a, &who, 1_000_000 * U);
        w.mint(&w.b, &who, 100_000_000 * U);
        Trader { who }
    }

    pub fn swap(&self, w: &W, pool: &Address, t_in: &Address, amt: i128, t_out: &Address) -> bool {
        let args = w.v((t_in.clone(), amt, t_out.clone(), 0i128, i128::MAX, self.who.clone()));
        let ap = inv(t_in, "approve", w.v((self.who.clone(), pool.clone(), amt, live_until(w))));
        w.sign(&self.who, inv(pool, "swap_exact_amount_in", args).child(ap));
        w.comet(pool).try_swap_exact_amount_in(t_in, &amt, t_out, &0, &i128::MAX, &self.who).is_ok()
    }

    pub fn exit(&self, w: &W, pool: &Address, shares: i128) -> bool {
        let min = vec![&w.env, 0i128, 0i128];
        w.sign(&self.who, inv(pool, "exit_pool", w.v((shares, min.clone(), self.who.clone()))));
        w.comet(pool).try_exit_pool(&shares, &min, &self.who).is_ok()
    }

    pub fn join(&self, w: &W, pool: &Address, shares: i128) -> bool {
        let max = vec![&w.env, i128::MAX / 4, i128::MAX / 4];
        let args = w.v((shares, max.clone(), self.who.clone()));
        let ap = |t: &Address| inv(t, "approve", w.v((self.who.clone(), pool.clone(), i128::MAX / 4, live_until(w))));
        w.sign(&self.who, inv(pool, "join_pool", args).child(ap(&w.a)).child(ap(&w.b)));
        w.comet(pool).try_join_pool(&shares, &max, &self.who).is_ok()
    }
}

/// A Comet pool whose verifier runs behind a Protocol 28 executable reference owned by `RefPublisher`.
/// Returns (publisher, pool).
pub fn behind_ref(w: &mut W, bond: i128) -> (Address, Spawned) {
    let rp = w.env.register(refpub::WASM, (w.owner.clone(),));
    let tag = String::from_str(&w.env, "comet-verifier");
    let vh = w.env.deployer().upload_contract_wasm(verifier::WASM);
    publish(w, &rp, &tag, &vh);
    let t = w.terms(bond);
    let sp = w.manual(
        |w, pool| {
            let e = &w.env;
            let args = vec![
                e,
                pool.into_val(e),
                vec![e, w.a.clone(), w.b.clone()].into_val(e),
                vec![e, 1u32, 4u32].into_val(e),
            ];
            let salt = BytesN::from_array(e, &[5; 32]);
            w.comet_canary(pool, &e.deployer().with_address(rp.clone(), salt.clone()).deployed_address());
            refpub::Client::new(e, &rp).deploy(&tag, &salt, &args)
        },
        None,
        t,
    );
    (rp, sp)
}

pub fn publish(w: &W, rp: &Address, tag: &String, h: &BytesN<32>) {
    w.sign(&w.owner, inv(rp, "publish", w.v((tag.clone(), h.clone()))));
    refpub::Client::new(&w.env, rp).publish(tag, h);
}

/// The publisher repoints the verifier's reference to `wasm` (no call on the verifier itself).
pub fn repoint(w: &W, rp: &Address, wasm: &[u8]) {
    let tag = String::from_str(&w.env, "comet-verifier");
    let h = w.env.deployer().upload_contract_wasm(wasm);
    publish(w, rp, &tag, &h);
}

/// A Registry whose "Sandbox" is the fake that fails with `code`, and one Comet pool registered there with `bond`.
/// Returns (registry, fake, pool, guard).
pub fn fake_kit(w: &mut W, code: u32, bond: i128) -> (Address, Address, Address, Address) {
    let fake = w.env.register(fake::WASM, (code,));
    let gh = w.env.deployer().upload_contract_wasm(GUARD_WASM);
    let reg = w.env.register(registry::WASM, (w.owner.clone(), fake.clone(), gh));
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    w.n += 1;
    let g = w.new_guard_in(&reg, &w.owner, &pool, true, &salt(&w.env, 210u8.wrapping_add(w.n)));
    w.set_controller(&pool, &w.owner, &g);
    w.register_in(&reg, &pool, &g, &v, &w.xlm, &w.terms(bond));
    (reg, fake, pool, g)
}

/// Like `fake_kit`, with any terms (the owner is minted the bounty first).
pub fn fake_kit_terms(w: &mut W, code: u32, t: &Terms) -> (Address, Address, Address) {
    let fake = w.env.register(fake::WASM, (code,));
    let gh = w.env.deployer().upload_contract_wasm(GUARD_WASM);
    let reg = w.env.register(registry::WASM, (w.owner.clone(), fake.clone(), gh));
    let pool = w.twin();
    let v = w.comet_verifier(&pool);
    w.n += 1;
    let g = w.new_guard_in(&reg, &w.owner, &pool, true, &salt(&w.env, 220u8.wrapping_add(w.n)));
    w.set_controller(&pool, &w.owner, &g);
    w.mint(&w.xlm, &w.owner, t.bounty);
    w.register_in(&reg, &pool, &g, &v, &w.xlm, t);
    (reg, fake, pool)
}

pub fn set_code(w: &W, fake_addr: &Address, code: u32) {
    fake::Client::new(&w.env, fake_addr).set_code(&code);
}

/// Arm `pool` in `reg` as `finder` with `hash` (bond BOND, signed by the finder).
pub fn arm_in(w: &W, reg: &Address, finder: &Address, pool: &Address, hash: &BytesN<32>) -> u32 {
    w.sign(
        finder,
        inv(reg, "arm", w.v((finder.clone(), pool.clone(), hash.clone())))
            .child(w.transfer_inv(&w.xlm, finder, reg, BOND)),
    );
    w.reg_at(reg).arm(finder, pool, hash)
}

/// The total XLM held by every account of the world plus the Registry (no minting happens in a test after setup).
pub fn xlm_total(w: &W, extra: &[&Address]) -> i128 {
    let mut t = 0;
    for a in [&w.owner, &w.finder, &w.whitehat, &w.thief, &w.registry] {
        t += w.bal(&w.xlm, a);
    }
    for a in extra {
        t += w.bal(&w.xlm, a);
    }
    t
}

pub fn bytes(env: &Env, b: &[u8]) -> Bytes {
    Bytes::from_slice(env, b)
}

pub fn sym(env: &Env, s: &str) -> Symbol {
    Symbol::new(env, s)
}

pub fn lp_balance(w: &W, pool: &Address, who: &Address) -> i128 {
    token::TokenClient::new(&w.env, pool).balance(who)
}
