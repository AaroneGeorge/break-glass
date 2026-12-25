// The canonical record (deployments/canonical.json) in the units site/src/recorded.ts reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalRecord, recordedShapeProblems, type CanonicalInputs } from "../src/node/canonical.js";

const H = (c: string) => c.repeat(64);
const inputs: CanonicalInputs = {
  date: new Date("2026-12-26T09:30:00Z"),
  commit: "abcdef1234567",
  network: "testnet",
  explorer: "https://stellar.expert/explorer/testnet",
  registry: "CREG",
  pair: { protected: "CPROT", twin: "CTWIN" },
  wasm: {},
  terms: { bountyXlm: 50, bondXlm: 5, fullAtBps: 1000 },
  twin: { before: 10_000_000_000n, after: 8_854_430_470n, tblnd: 1_000_000_000_000n, thiefProfit: 1_145_569_530n, tx: H("a") },
  simulated: { before: 10_000_000_000n, after: 8_854_430_470n, source: "simulation" },
  probe: { raw: 100_241, lossBps: 241 },
  protected: { before: 10_000_000_000n, after: 10_000_000_000n, afterThief: 10_000_000_000n, tblndBefore: 1n, tblndAfter: 1n, frozen: true },
  claim: { armTx: H("b"), tx: H("c"), lossBps: 241, paid: 120_500_000n, code: 100_241, frozen: true, text: "Paid 12.05 XLM", fees: 12_345n },
  steal: { tx: H("d"), error: "Error(Contract, #14)" },
  waits: { freezeToResultMs: 21_400 },
  checks: { ok: true },
};

// The same reading as site/src/recorded.ts `amount()`: every integer string is stroops.
const amount = (v: any) => (typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) / 1e7 : Number(v));

test("canonical record: payout and every token amount are stroops strings, as the site reads them", () => {
  const r = canonicalRecord(inputs);
  assert.deepEqual(recordedShapeProblems(r), []);
  assert.equal(r.claim.paid, "120500000");
  assert.equal(Number(r.claim.paid) / 1e7, 12.05, "main.ts divides claim.paid by 1e7");
  assert.equal(r.claim.paidXlm, "12.05");
  assert.equal(r.claim.lossBps, 241);
  assert.deepEqual([amount(r.twin.before), amount(r.twin.after), amount(r.twin.thiefProfit)], [1000, 885.443047, 114.556953]);
  assert.deepEqual([amount(r.protected.before), amount(r.protected.after)], [1000, 1000]);
  assert.deepEqual([amount(r.simulated!.before), amount(r.simulated!.after)], [1000, 885.443047], "the 1,000 -> 885.44 explanation");
  assert.equal(r.waits.freezeToResultMs, 21_400);
  assert.equal(r.time, "09:30 UTC");
  assert.equal(r.date, "2026-12-26T09:30:00.000Z");
  assert.deepEqual(r.hashes, { twin: H("a"), arm: H("b"), claim: H("c"), steal: H("d") });
  assert.equal(r.claim.url, `${inputs.explorer}/tx/${H("c")}`);
  // JSON-safe: no bigint reaches the file.
  assert.doesNotThrow(() => JSON.stringify(r));
});

test("canonical record: the old display-unit payout and a missing explanation are caught", () => {
  const r: any = JSON.parse(JSON.stringify(canonicalRecord(inputs)));
  r.claim.paid = "12.05"; // the bug the site showed as "0.00 XLM paid"
  delete r.simulated;
  delete r.waits;
  const bad = recordedShapeProblems(r);
  assert.ok(bad.some((b) => b.startsWith("claim.paid")), bad.join("; "));
  assert.ok(bad.some((b) => b.startsWith("simulated.before")), bad.join("; "));
  assert.ok(bad.some((b) => b.startsWith("waits.freezeToResultMs")), bad.join("; "));
});

test("canonical record: steal.resigned says whether the held run was signed again (default false)", () => {
  assert.equal(canonicalRecord(inputs).steal.resigned, false);
  const r = canonicalRecord({ ...inputs, steal: { ...inputs.steal, resigned: true } });
  assert.equal(r.steal.resigned, true);
  assert.deepEqual(recordedShapeProblems(JSON.parse(JSON.stringify(r))), []);
});
