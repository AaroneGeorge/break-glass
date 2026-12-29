// Row 46 (offline half): no claim helper sends a reveal whose simulation is doomed (an armed claim that neither
// pays nor returns the bond, a sealed claim that pays nothing) unless `force` is really set. A stub RPC answers the
// simulations and records every transaction sent. `force` is tried absent, false, undefined, 0, "false", "true", 1 and
// {} (a JS caller, or a value read from a file or an environment variable, can pass a string or another value): only
// the boolean true forces. `allowPinChange` likewise: only true skips the pin check. Controls: force true sends;
// a paying reveal and one that returns the bond (1007) are sent without it; a simulation error stays an error.
//
// The SDK under test is the built one (sdk/dist), or BG_SDK_DIST (the red control points it at a copy with a planted
// violation). Run: node --test attack/r9/sdk/refuse.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Account, Keypair, SorobanDataBuilder, nativeToScVal, rpc, xdr } from "../../../sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const DIST = resolve(process.env.BG_SDK_DIST ?? join(ROOT, "sdk/dist"));
const { BreakGlass, decodeOutcome, randomBytes } = await import(join(DIST, "sdk/src/index.js"));
const { get } = await import(join(DIST, "sdk/src/util.js"));
const V = JSON.parse(readFileSync(join(ROOT, "sdk/test/fixtures/vectors.json"), "utf8"));
const POOL = V.commitment.pool;
const PAYEE = V.commitment.payee;

type O = ["Paid", bigint, number, boolean, boolean] | ["NotPaid", number];
const outcomeVal = (o: O): xdr.ScVal =>
  o[0] === "Paid"
    ? xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Paid"), nativeToScVal(o[1], { type: "i128" }), xdr.ScVal.scvU32(o[2]), xdr.ScVal.scvBool(o[3]), xdr.ScVal.scvBool(o[4])])
    : xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("NotPaid"), xdr.ScVal.scvU32(o[1])]);
const fnOf = (tx: any): string => String(get(get(get(tx.operations[0], "func"), "invokeContract"), "functionName"));

/** A stub RPC: `answers[fn]` is the simulated retval (or an error string). Records every function sent. */
function stub(answers: Record<string, xdr.ScVal | string>, probeCode?: number) {
  const sent: string[] = [];
  const b = new BreakGlass({ registry: V.registry, pollMs: 1 });
  (b as any).server = {
    getLatestLedger: async () => ({ sequence: 100 }),
    getAccount: async (pub: string) => new Account(pub, "1"),
    getLedgerEntries: async () => ({ latestLedger: 100, entries: [] }),
    simulateTransaction: async (tx: any) => {
      const a = answers[fnOf(tx)];
      if (a === undefined) throw new Error(`stub: no answer for ${fnOf(tx)}`);
      if (typeof a === "string") return { _parsed: true, id: "1", latestLedger: 100, events: [], error: a } as any;
      return { _parsed: true, id: "1", latestLedger: 100, events: [], minResourceFee: "100", transactionData: new SorobanDataBuilder(), result: { auth: [], retval: a } } as any;
    },
    sendTransaction: async (tx: any) => {
      sent.push(fnOf(tx));
      return { status: "PENDING", hash: "ab".repeat(32) };
    },
    getTransaction: async () => ({ status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 101, returnValue: answers[sent.at(-1)!] }),
  };
  // The probes read a registration first; stand them in with the outcome the pool gives now.
  if (probeCode !== undefined) {
    (b as any).probe = async () => ({ outcome: decodeOutcome(["NotPaid", probeCode]), code: probeCode, raw: `stub ${probeCode}` });
    (b as any).probeAt = async () => decodeOutcome(["NotPaid", probeCode]);
  }
  return { b, sent };
}

const finder = Keypair.random();
const claim = { pool: POOL, payee: PAYEE, wasm: new Uint8Array([0, 97, 115, 109]), salt: randomBytes(32) };
const byAddr = { pool: POOL, payee: PAYEE, exploit: V.registry, salt: claim.salt };
/** The spellings of "not forced" a caller may pass. `absent` leaves the key out. */
const NOT_FORCED: [string, any][] = [["absent", undefined], ["false", false], ["undefined", undefined], ["0", 0], ['"false"', "false"], ['"true"', "true"], ["1", 1], ["{}", {}]];
const opts = (name: string, v: any) => (name === "absent" ? { allowPinChange: true } : { allowPinChange: true, force: v });

/** A refusal: nothing sent, `refused` with send false, the simulated outcome and a reason. */
function refusedOk(r: any, sent: string[], code: number, kind: "armed" | "sealed", label: string) {
  assert.deepEqual(sent, [], `${label}: nothing may be sent, got ${JSON.stringify(sent)}`);
  assert.ok(r.refused, `${label}: no refusal`);
  assert.equal(r.refused.send, false, label);
  assert.equal(r.refused.kind, kind, label);
  assert.equal(r.refused.outcome?.code, code, label);
  assert.match(r.refused.reason, /refused: the simulated outcome is NotPaid/, label);
}

for (const code of [1002, 1004, 1005]) {
  for (const [name, v] of NOT_FORCED) {
    test(`claimArmed, doomed reveal NotPaid(${code}), force ${name}: refused, nothing sent`, async () => {
      const { b, sent } = stub({ claim_armed: outcomeVal(["NotPaid", code]) });
      const r = await b.claimArmed(finder, claim, { ...opts(name, v), armedAtLedger: 90 });
      refusedOk(r, sent, code, "armed", `force ${name}`);
      assert.equal(r.ok, false);
    });
  }
}

for (const [name, v] of NOT_FORCED) {
  test(`claimSealed and claimSealedAt, a claim that pays nothing (1002, 1005), force ${name}: refused, nothing sent`, async () => {
    for (const code of [1002, 1005]) {
      const s1 = stub({ claim_sealed: outcomeVal(["NotPaid", code]) });
      refusedOk(await s1.b.claimSealed(finder, claim, opts(name, v)), s1.sent, code, "sealed", `claimSealed ${code} force ${name}`);
      const s2 = stub({ claim_sealed_at: outcomeVal(["NotPaid", code]) });
      refusedOk(await s2.b.claimSealedAt(finder, byAddr, opts(name, v)), s2.sent, code, "sealed", `claimSealedAt ${code} force ${name}`);
    }
  });

  test(`sealedClaim and sealedClaimAt, the probe says 1002, force ${name}: no commitment and no claim sent`, async () => {
    const s1 = stub({ commit: xdr.ScVal.scvU32(99), claim_sealed: outcomeVal(["NotPaid", 1002]) }, 1002);
    const r1 = await s1.b.sealedClaim(finder, { pool: POOL, payee: PAYEE, wasm: claim.wasm }, opts(name, v));
    assert.deepEqual(s1.sent, [], `sealedClaim force ${name}: sent ${JSON.stringify(s1.sent)}`);
    assert.equal(r1.refused?.send, false);
    assert.equal(r1.refused?.outcome?.code, 1002);
    const s2 = stub({ commit: xdr.ScVal.scvU32(99), claim_sealed_at: outcomeVal(["NotPaid", 1002]) }, 1002);
    const r2 = await s2.b.sealedClaimAt(finder, { pool: POOL, payee: PAYEE, exploit: V.registry }, opts(name, v));
    assert.deepEqual(s2.sent, [], `sealedClaimAt force ${name}: sent ${JSON.stringify(s2.sent)}`);
    assert.equal(r2.refused?.send, false);
  });
}

test("a simulation that errors is an error on every helper, not a refusal, and nothing is sent", async () => {
  const err = "HostError: Error(Contract, #22)";
  const a = stub({ claim_armed: err });
  const ra = await a.b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90 });
  const s = stub({ claim_sealed: err });
  const rs = await s.b.claimSealed(finder, claim, { allowPinChange: true });
  const t = stub({ claim_sealed_at: err });
  const rt = await t.b.claimSealedAt(finder, byAddr, { allowPinChange: true });
  for (const [r, sent, n] of [[ra, a.sent, "claimArmed"], [rs, s.sent, "claimSealed"], [rt, t.sent, "claimSealedAt"]] as const) {
    assert.deepEqual(sent, [], n);
    assert.equal((r as any).ok, false, n);
    assert.equal((r as any).refused, undefined, `${n}: an error is not a refusal`);
    assert.equal((r as any).errorCode, 22, n);
  }
});

test("control: force true sends a doomed reveal (armed 1002, sealed 1005)", async () => {
  const a = stub({ claim_armed: outcomeVal(["NotPaid", 1002]) });
  const ra = await a.b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90, force: true });
  assert.deepEqual(a.sent, ["claim_armed"]);
  assert.equal(ra.ok, true);
  assert.equal(ra.outcome?.code, 1002);
  const s = stub({ claim_sealed: outcomeVal(["NotPaid", 1005]) });
  await s.b.claimSealed(finder, claim, { allowPinChange: true, force: true });
  assert.deepEqual(s.sent, ["claim_sealed"]);
});

test("control: a paying reveal and one that returns the bond (1007) are sent without force", async () => {
  for (const o of [["Paid", 120_500_000n, 241, true, true], ["NotPaid", 1007]] as O[]) {
    const { b, sent } = stub({ claim_armed: outcomeVal(o) });
    const r = await b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90 });
    assert.deepEqual(sent, ["claim_armed"], String(o));
    assert.equal(r.ok, true);
    assert.equal(r.refused, undefined);
  }
});

test("allowPinChange: only the boolean true skips the pin check; \"false\", \"true\", 1 and {} still run it and stop on a failed pin", async () => {
  for (const v of ["false", "true", 1, {}, false, undefined]) {
    const { b, sent } = stub({ claim_armed: outcomeVal(["Paid", 120_500_000n, 241, true, true]) });
    let checked = 0;
    (b as any).pinCheck = async () => (checked++, { ok: false, detail: "stub: a pin changed" });
    await assert.rejects(b.claimArmed(finder, claim, { allowPinChange: v, armedAtLedger: 90 }), /pin check failed/, `allowPinChange ${JSON.stringify(v)}`);
    assert.equal(checked, 1, `allowPinChange ${JSON.stringify(v)}: the pin check ran`);
    assert.deepEqual(sent, [], `allowPinChange ${JSON.stringify(v)}: nothing sent`);
  }
  const { b, sent } = stub({ claim_armed: outcomeVal(["Paid", 120_500_000n, 241, true, true]) });
  (b as any).pinCheck = async () => ({ ok: false, detail: "stub" });
  await b.claimArmed(finder, claim, { allowPinChange: true, armedAtLedger: 90 });
  assert.deepEqual(sent, ["claim_armed"], "control: allowPinChange true skips the pin check");
});
