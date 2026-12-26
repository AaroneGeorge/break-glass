// Claims whose simulation would neither pay nor return the bond are refused before anything is signed (claimVerdict,
// the claim helpers' `vet`, `force`). Offline: a stub RPC answers the simulations; a sent transaction is recorded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, SorobanDataBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { BOND_BACK, BreakGlass, CODE, claimVerdict, decodeOutcome, randomBytes } from "../src/index.js";
import { get } from "../src/util.js";
import { fixture } from "./helpers.js";

const V = fixture("vectors.json");
const POOL = V.commitment.pool;
const PAYEE = V.commitment.payee;

test("claimVerdict: armed claims go only when they pay or return the bond", () => {
  const paid = decodeOutcome(["Paid", 120_500_000n, 241, true, true]);
  assert.equal(claimVerdict(paid, "armed").send, true);
  assert.equal(claimVerdict(paid, "sealed").send, true);
  for (const c of BOND_BACK) {
    const v = claimVerdict(decodeOutcome(["NotPaid", c]), "armed");
    assert.equal(v.send, true, `code ${c}`);
    assert.match(v.reason, /returns the bond/, `code ${c}`);
  }
  for (const c of [CODE.NOT_PROVEN, CODE.VERIFIER_FAILED, CODE.DEPLOY_FAILED, 0, 1010, 4242]) {
    const v = claimVerdict(decodeOutcome(["NotPaid", c]), "armed");
    assert.equal(v.send, false, `code ${c}`);
    assert.match(v.reason, new RegExp(`NotPaid\\(${c}\\)`));
    assert.match(v.reason, /neither pay nor return the bond/);
    assert.match(v.reason, /exploit Wasm becomes public/);
  }
});

test("claimVerdict: sealed claims go only when they pay, or freeze a pool found broken (1003)", () => {
  assert.equal(claimVerdict(decodeOutcome(["NotPaid", CODE.ALREADY_BROKEN]), "sealed").send, true);
  for (const c of [CODE.NOT_PROVEN, CODE.VERIFIER_FAILED, CODE.DEPLOY_FAILED, CODE.PROVEN_NO_LOSS, CODE.UNDER_FLOOR, CODE.PIN_CHANGED, 0]) {
    const v = claimVerdict(decodeOutcome(["NotPaid", c]), "sealed");
    assert.equal(v.send, false, `code ${c}`);
    assert.match(v.reason, /pay nothing/);
  }
});

// ---------- the client, against a stub RPC ----------

const outcomeVal = (o: ["Paid", bigint, number, boolean, boolean] | ["NotPaid", number]): xdr.ScVal =>
  o[0] === "Paid"
    ? xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Paid"), nativeToScVal(o[1], { type: "i128" }), xdr.ScVal.scvU32(o[2]), xdr.ScVal.scvBool(o[3]), xdr.ScVal.scvBool(o[4])])
    : xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("NotPaid"), xdr.ScVal.scvU32(o[1])]);

/** The function an operation of `tx` calls. */
const fnOf = (tx: any): string => String(get(get(get(tx.operations[0], "func"), "invokeContract"), "functionName"));

/** A stub RPC: `answers[fn]` is the retval (or an error string) the simulation of `fn` gives. Records what is sent. */
function stub(answers: Record<string, xdr.ScVal | string>) {
  const sent: string[] = [];
  const simulated: string[] = [];
  const b = new BreakGlass({ registry: V.registry, pollMs: 1 });
  (b as any).server = {
    getLatestLedger: async () => ({ sequence: 100 }),
    getAccount: async (pub: string) => new Account(pub, "1"),
    getLedgerEntries: async () => ({ latestLedger: 100, entries: [] }),
    simulateTransaction: async (tx: any) => {
      const fn = fnOf(tx);
      simulated.push(fn);
      const a = answers[fn];
      if (a === undefined) throw new Error(`stub: no answer for ${fn}`);
      if (typeof a === "string") return { _parsed: true, id: "1", latestLedger: 100, events: [], error: a } as any;
      return { _parsed: true, id: "1", latestLedger: 100, events: [], minResourceFee: "100", transactionData: new SorobanDataBuilder(), result: { auth: [], retval: a } } as any;
    },
    sendTransaction: async (tx: any) => {
      sent.push(fnOf(tx));
      return { status: "PENDING", hash: "ab".repeat(32) };
    },
    getTransaction: async () => ({ status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 101, returnValue: answers[sent.at(-1)!] }),
  };
  return { b, sent, simulated };
}

const finder = Keypair.random();
const claim = { pool: POOL, payee: PAYEE, wasm: new Uint8Array([0, 97, 115, 109]), salt: randomBytes(32) };

test("claimArmed refuses a slashed reveal (1002): nothing signed or sent, the simulated outcome and why", async () => {
  const { b, sent, simulated } = stub({ claim_armed: outcomeVal(["NotPaid", 1002]) });
  const r = await b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90 });
  assert.equal(r.ok, false);
  assert.deepEqual(sent, []);
  assert.deepEqual(simulated, ["claim_armed"]);
  assert.equal(r.refused?.send, false);
  assert.equal(r.refused?.kind, "armed");
  assert.equal(r.outcome?.paid, false);
  assert.equal(r.outcome?.code, 1002);
  assert.match(r.error ?? "", /NotPaid\(1002\) NotProven/);
});

test("claimArmed sends a paying reveal and one that returns the bond (1007)", async () => {
  for (const o of [["Paid", 120_500_000n, 241, true, true], ["NotPaid", 1007]] as const) {
    const { b, sent } = stub({ claim_armed: outcomeVal(o as any) });
    const r = await b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90 });
    assert.deepEqual(sent, ["claim_armed"], String(o));
    assert.equal(r.ok, true);
    assert.equal(r.refused, undefined);
    assert.equal(r.outcome?.code, o[0] === "Paid" ? 100_241 : 1007);
  }
});

test("claimArmed with force sends a reveal that would be slashed", async () => {
  const { b, sent } = stub({ claim_armed: outcomeVal(["NotPaid", 1004]) });
  const r = await b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90, force: true });
  assert.deepEqual(sent, ["claim_armed"]);
  assert.equal(r.ok, true);
  assert.equal(r.outcome?.code, 1004);
});

test("claimSealed and claimSealedAt refuse a claim that pays nothing; 1003 (found broken) is sent", async () => {
  const s1 = stub({ claim_sealed: outcomeVal(["NotPaid", 1005]) });
  const r1 = await s1.b.claimSealed(finder, claim, { allowPinChange: true });
  assert.deepEqual(s1.sent, []);
  assert.equal(r1.refused?.kind, "sealed");
  assert.equal(r1.outcome?.code, 1005);
  const s2 = stub({ claim_sealed_at: outcomeVal(["NotPaid", 1002]) });
  const r2 = await s2.b.claimSealedAt(finder, { pool: POOL, payee: PAYEE, exploit: V.registry, salt: claim.salt }, { allowPinChange: true });
  assert.deepEqual(s2.sent, []);
  assert.equal(r2.refused?.outcome.code, 1002);
  const s3 = stub({ claim_sealed: outcomeVal(["NotPaid", 1003]) });
  const r3 = await s3.b.claimSealed(finder, claim, { allowPinChange: true });
  assert.deepEqual(s3.sent, ["claim_sealed"]);
  assert.equal(r3.ok, true);
});

test("a simulation error is still an error, not a refusal", async () => {
  const { b, sent } = stub({ claim_armed: "HostError: Error(Contract, #22)" });
  const r = await b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90 });
  assert.deepEqual(sent, []);
  assert.equal(r.refused, undefined);
  assert.equal(r.errorCode, 22);
});
