//! Round-1 and round-2 spoof and payout tests, ported to the final Registry (sealed claims only).
use bg_testkit::*;
use soroban_sdk::{Address, BytesN, String};

/// A Comet pool whose verifier runs behind a Protocol 28 executable reference owned by `RefPublisher`.
/// Returns (publisher, pool).
pub fn behind_ref(w: &mut W, bond: i128) -> (Address, Spawned) {
    let rp = w.env.register(refpub::WASM, (w.owner.clone(),));
    let tag = String::from_str(&w.env, "comet-verifier");
    let vh = w.env.deployer().upload_contract_wasm(verifier::WASM);
    w.sign(&w.owner, inv(&rp, "publish", w.v((tag.clone(), vh.clone()))));
    refpub::Client::new(&w.env, &rp).publish(&tag, &vh);
    let t = w.terms(bond);
    let sp = w.manual(
        |w, pool| {
            let e = &w.env;
            let args = soroban_sdk::vec![
                e,
                soroban_sdk::IntoVal::into_val(pool, e),
                soroban_sdk::IntoVal::into_val(&soroban_sdk::vec![e, w.a.clone(), w.b.clone()], e),
                soroban_sdk::IntoVal::into_val(&soroban_sdk::vec![e, 1u32, 4u32], e)
            ];
            refpub::Client::new(e, &rp).deploy(&tag, &BytesN::from_array(e, &[5; 32]), &args)
        },
        None,
        t,
    );
    (rp, sp)
}

/// The publisher repoints the reference to an always-fine verifier (no call on the verifier itself).
pub fn repoint_to_ok(w: &W, rp: &Address) {
    let tag = String::from_str(&w.env, "comet-verifier");
    let ok_hash = w.env.deployer().upload_contract_wasm(VERIFIER_OK);
    w.sign(&w.owner, inv(rp, "publish", w.v((tag.clone(), ok_hash.clone()))));
    refpub::Client::new(&w.env, rp).publish(&tag, &ok_hash);
}
