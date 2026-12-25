// Write-byte pad (attack row 11): replay a real claim_armed simulation captured on testnet (fixtures/pad-claim-armed.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { ENTRY_OVERHEAD, PAD_FEE_MARGIN, applyPad, padWriteBytes, writePadFor } from "../src/index.js";
import { get } from "../src/util.js";
import { fixture } from "./helpers.js";

const fx = fixture("pad-claim-armed.json");

function simFromFixture(): any {
  return { transactionData: new SorobanDataBuilder(fx.simulation.transactionData), minResourceFee: fx.simulation.minResourceFee, latestLedger: fx.simulation.latestLedger };
}
const reader = { getLedgerEntries: async (..._keys: xdr.LedgerKey[]) => ({ entries: fx.entries.map((e: any) => ({ val: xdr.LedgerEntryData.fromXDR(e.val, "base64") })) }) };

test("fixture: the real claim needed the pad (unpadded failed on-chain, padded passed)", () => {
  assert.equal(fx.unpadded.ok, false);
  assert.match(fx.unpadded.error, /resource_limit_exceeded|byte-write/);
  assert.equal(fx.padded.ok, true);
  assert.ok(fx.entries.length > 0 && fx.entries.length <= fx.readWriteKeys);
});

test("padWriteBytes reproduces the pad computed on testnet", async () => {
  const sim = simFromFixture();
  const r = await padWriteBytes(sim, reader);
  assert.equal(r.pad, fx.padded.pad.pad);
  assert.equal(r.simWriteBytes, fx.padded.pad.simWriteBytes);
  assert.equal(r.writeBytes, r.simWriteBytes + r.pad);
  assert.equal(r.resourceFee, BigInt(fx.simulation.minResourceFee) + PAD_FEE_MARGIN);
  // The simulation object itself now declares the padded values (what assembleTransaction will use).
  const res = get(sim.transactionData.build(), "resources");
  assert.equal(Number(get(res, "writeBytes")), r.writeBytes);
  assert.equal(sim.minResourceFee, r.resourceFee.toString());
});

test("the pad is the XDR size of every existing read-write entry plus 8 bytes each", () => {
  const vals = fx.entries.map((e: any) => ({ val: xdr.LedgerEntryData.fromXDR(e.val, "base64") }));
  const raw = fx.entries.reduce((n: number, e: any) => n + Buffer.from(e.val, "base64").length, 0);
  assert.equal(writePadFor(vals), raw + ENTRY_OVERHEAD * vals.length);
});

test("the pad covers what the network charged (declared >= the on-chain need of the unpadded run)", () => {
  const m = /\((\d+), (\d+)\)/.exec(fx.unpadded.error);
  assert.ok(m, "unpadded error carries needed and declared byte counts");
  const [needed, declared] = [Number(m![1]), Number(m![2])];
  assert.equal(declared, fx.padded.pad.simWriteBytes);
  assert.ok(fx.padded.pad.writeBytes >= needed);
});

test("no existing read-write entry: nothing changes", async () => {
  const sim = simFromFixture();
  const before = sim.transactionData.build().toXDR("base64");
  const r = await padWriteBytes(sim, { getLedgerEntries: async () => ({ entries: [] }) });
  assert.equal(r.pad, 0);
  assert.equal(sim.transactionData.build().toXDR("base64"), before);
});

test("applyPad adds exactly the given bytes and margin", () => {
  const sim = simFromFixture();
  const r = applyPad(sim, 100, 5n);
  assert.equal(r.writeBytes, r.simWriteBytes + 100);
  assert.equal(r.resourceFee, BigInt(fx.simulation.minResourceFee) + 5n);
});
