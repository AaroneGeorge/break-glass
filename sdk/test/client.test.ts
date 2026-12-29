// Offline client tests: commitments and addresses against values the deployed contracts returned, the health
// check's states against a stub RPC, and the browser-safety rule for the core.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BreakGlass, bytesToHex, hexToBytes, instanceKey, codeKey, keyId, parseUnits, units, type Deployment } from "../src/index.js";
import { repoRoot } from "../src/node/index.js";
import { fixture } from "./helpers.js";

const V = fixture("vectors.json");
const bg = new BreakGlass({ registry: V.registry });

test("commitment matches Registry.commitment on testnet", () => {
  const c = V.commitment;
  assert.equal(bytesToHex(bg.commitment(c.payee, c.pool, new TextEncoder().encode(c.wasmUtf8), hexToBytes(c.saltHex))), c.expected);
});

test("commitmentAt matches Registry.commitment_at on testnet", () => {
  const c = V.commitmentAt;
  assert.equal(bytesToHex(bg.commitmentAt(c.payee, c.pool, c.exploit, hexToBytes(c.saltHex))), c.expected);
});

test("launcherAddressFor(launcher, sandbox, sha256(wasm)) matches Registry.exploit_address", () => {
  assert.equal(bg.launcherAddressFor(V.launcher, V.sandbox, hexToBytes(V.exploitAddress.wasmSha256)), V.exploitAddress.expected);
});

test("units and parseUnits", () => {
  assert.equal(units(120_500_000n), "12.05");
  assert.equal(units(-1_145_569_530n), "-114.556953");
  assert.equal(units(0n), "0");
  assert.equal(parseUnits("12.05"), 120_500_000n);
  assert.equal(parseUnits("2000"), 20_000_000_000n);
  assert.throws(() => parseUnits("1.123456789"));
});

// ---------- health against a stub RPC ----------
const WASM = "aa".repeat(32);
const OTHER = "bb".repeat(32);
const dep = (over: Partial<Deployment> = {}): Deployment =>
  ({ date: "2026-12-26T00:00:00Z", ledger: 1000, instances: { registry: { id: V.registry, wasm: WASM }, sandbox: { id: V.sandbox, wasm: WASM } }, wasmSha256: { registry: WASM }, ...over }) as any;
const inst = (wasm: string) => ({ contractData: { val: { instance: { executable: { type: "contractExecutableWasm", wasmHash: { value: hexToBytes(wasm) } } } } } });

function stub(latest: number, entries: Record<string, { val: any; liveUntil: number }>, down = false) {
  const b = new BreakGlass({ registry: V.registry });
  (b as any).server = {
    getLatestLedger: async () => {
      if (down) throw new Error("connect ECONNREFUSED");
      return { sequence: latest };
    },
    getLedgerEntries: async (...keys: any[]) => ({
      latestLedger: latest,
      entries: keys.filter((k) => entries[keyId(k)]).map((k) => ({ key: k, val: entries[keyId(k)].val, liveUntilLedgerSeq: entries[keyId(k)].liveUntil })),
    }),
  };
  return b;
}
const all = (ttl: number, wasm = WASM) => ({
  [keyId(instanceKey(V.registry))]: { val: inst(wasm), liveUntil: 5000 + ttl },
  [keyId(instanceKey(V.sandbox))]: { val: inst(WASM), liveUntil: 5000 + ttl },
  [keyId(codeKey(WASM))]: { val: {}, liveUntil: 5000 + ttl },
});

test("health OK when everything is live for long", async () => {
  const h = await stub(5000, all(3_000_000)).health(dep());
  assert.equal(h.state, "OK");
  assert.equal(h.checked, 3);
  assert.equal(h.minTtl, 3_000_000);
});

test("health EXPIRING under the threshold", async () => {
  const h = await stub(5000, all(10_000)).health(dep());
  assert.equal(h.state, "EXPIRING");
  assert.equal(h.expiring.length, 3);
});

test("health ARCHIVED when some entries are gone or past their TTL", async () => {
  const e = all(3_000_000);
  delete e[keyId(codeKey(WASM))];
  assert.equal((await stub(5000, e).health(dep())).state, "ARCHIVED");
  const e2 = all(3_000_000);
  e2[keyId(instanceKey(V.sandbox))].liveUntil = 4000;
  assert.equal((await stub(5000, e2).health(dep())).state, "ARCHIVED");
});

test("health RESET: nothing left, ledgers restarted, or an id running other code", async () => {
  assert.equal((await stub(5000, {}).health(dep())).state, "RESET");
  const r = await stub(500, all(3_000_000)).health(dep());
  assert.equal(r.state, "RESET");
  assert.match(r.message, /recorded run of 2026-12-26/);
  const w = await stub(5000, all(3_000_000, OTHER)).health(dep());
  assert.equal(w.state, "RESET");
  assert.equal(w.wrongCode[0].name, "registry");
});

test("health RPC_DOWN when the RPC does not answer, within its deadline even while the retries are still going", async () => {
  assert.equal((await stub(0, {}, true).health(dep())).state, "RPC_DOWN");
  const b = stub(0, {});
  (b as any).server.getLatestLedger = () => new Promise(() => {}); // an RPC whose retries never end
  const t0 = Date.now();
  const h = await b.health(dep(), { answerWithinMs: 200 });
  assert.equal(h.state, "RPC_DOWN");
  assert.match(h.message, /no answer within 0.2 s/);
  assert.ok(Date.now() - t0 < 2000);
});

test("the browser-safe core imports no Node API", () => {
  const dir = join(repoRoot(), "sdk/src");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const src = readFileSync(join(dir, f), "utf8");
    assert.doesNotMatch(src, /from "node:|require\(|process\.|\bBuffer\.from\b/, f);
  }
});

test("RPC calls are retried on transient errors, not on others", async () => {
  const { withRetry, transientRpcError } = await import("../src/index.js");
  let n = 0;
  const fake: any = { getLatestLedger: async () => { if (++n < 3) throw { code: -32004, message: "preflight queue full; retry later" }; return { sequence: 7 }; }, getAccount: async () => { n++; throw new Error("Account not found"); } };
  const s: any = withRetry(fake);
  assert.deepEqual(await s.getLatestLedger(), { sequence: 7 });
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(s.getAccount("G"), /Account not found/);
  assert.equal(n, 1);
  assert.equal(transientRpcError({ code: -32004 }), true);
  assert.equal(transientRpcError({ code: "ERR_BAD_RESPONSE", message: "Request failed with status code 503", response: { status: 503 } }), true);
  assert.equal(transientRpcError(new Error("Error(Contract, #14)")), false);
});
