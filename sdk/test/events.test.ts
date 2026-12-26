// Event decoding: build real ContractEvent XDR like the Registry's, decode it back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { fixture } from "./helpers.js";
import { decodeEvent, decodeEvents, diagnosticErrors, firstDiagnosticError, parseRegistryEvent, parseTransfer, registryEvents } from "../src/index.js";

const REG = "CDS3GR2O5GE2EMBZRYQXCXBSU3R7VEVU6U4BMCFWKV754SKDJPUEZP6G";
const POOL = "CBFEHO7Y2FF2DWSVBJ6AYAERO6EVU5GPCW3ESWJAJX6NICWIPAX57JIJ";
const PAYEE = "GCA77SMCV6G3HQE4VCRQ3FEIMTHWYIBRRXR47TIAB4DOZFLI35U2WDEM";
const sym = (s: string) => xdr.ScVal.scvSymbol(s);

const real = fixture("claim-events.json");
const realEvents = () => real.contractEventsXdr.map((b: string) => xdr.ContractEvent.fromXDR(b, "base64"));

test("a real claim's events decode: claimed, disarmed and the XLM transfers", () => {
  const evs = decodeEvents({ events: { contractEventsXdr: [realEvents()] } });
  assert.equal(evs.length, 4);
  const reg = registryEvents(evs, real.registry);
  const c = reg.find((e) => e.name === "claimed");
  assert.ok(c && c.name === "claimed");
  if (c?.name !== "claimed") return;
  assert.equal(c.kind, "Armed");
  assert.equal(c.code, 100_000 + c.lossBps);
  assert.ok(c.paid > 0n && c.frozen);
  assert.equal(c.info.name, "Proven");
  const d = reg.find((e) => e.name === "disarmed");
  assert.ok(d && d.name === "disarmed" && d.reason === "Proven" && d.bond === 50_000_000n && d.unfrozen === false);
  const transfers = evs.map(parseTransfer).filter(Boolean);
  assert.equal(transfers.length, 2, "payout and bond back");
  assert.ok(transfers.some((t) => t!.amount === c.paid && t!.to === c.payee));
  assert.equal(registryEvents(evs, "CA7CIRFXARMNYA4ZVZQFMDH4PAK56GAD62SE6WIODHUUQOAJTCD7U5T5").length, 0, "filtered by registry");
});

test("decodeEvent on one event, and no events", () => {
  const d = decodeEvent(realEvents().find((e: any) => decodeEvent(e).name === "claimed"));
  assert.equal(d.contract, real.registry);
  assert.equal(d.topics.length, 2);
  assert.deepEqual(decodeEvents({}), []);
});

test("typed events from decoded fields", () => {
  const disarmed = parseRegistryEvent({ contract: REG, name: "disarmed", topics: [POOL], data: { reason: ["Expired"], bond_to: PAYEE, bond: 50_000_000n, unfrozen: true } });
  assert.deepEqual(disarmed, { name: "disarmed", contract: REG, pool: POOL, reason: "Expired", bondTo: PAYEE, bond: 50_000_000n, unfrozen: true });
  const armed = parseRegistryEvent({ contract: REG, name: "armed", topics: [POOL, PAYEE], data: { hash: new Uint8Array(32), until: 100, bond: 50_000_000n } });
  assert.equal(armed?.name, "armed");
  assert.equal(parseRegistryEvent({ contract: REG, name: "something_else", topics: [], data: {} }), undefined);
  // The freeze check in `claimed`: present on new events, absent (undefined) on events from before it.
  const claimedData = { kind: ["Inline"], code: 110_000, loss_bps: 10_000, paid: 500_000_000n, frozen: true };
  const checked = parseRegistryEvent({ contract: REG, name: "claimed", topics: [POOL, PAYEE], data: { ...claimedData, freeze_blocks: false } });
  assert.ok(checked?.name === "claimed" && checked.freezeBlocks === false);
  const old = parseRegistryEvent({ contract: REG, name: "claimed", topics: [POOL, PAYEE], data: claimedData });
  assert.ok(old?.name === "claimed" && old.freezeBlocks === undefined);
  const superseded = parseRegistryEvent({ contract: REG, name: "disarmed", topics: [POOL], data: { reason: ["Superseded"], bond_to: PAYEE, bond: 50_000_000n, unfrozen: false } });
  assert.ok(superseded?.name === "disarmed" && superseded.reason === "Superseded");
  assert.deepEqual(parseTransfer({ contract: "C", name: "transfer", topics: ["A", "B", "native"], data: 5n }), { token: "C", from: "A", to: "B", amount: 5n });
});

test("the error that ended a transaction is the LAST error event", () => {
  const diag = (topics: xdr.ScVal[], data: xdr.ScVal) => ({ event: { body: { v0: { topics, data } } } });
  const err = (type: string, code: number) => xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: sym("code"), val: nativeToScVal(code, { type: "u32" }) }), new xdr.ScMapEntry({ key: sym("type"), val: xdr.ScVal.scvString(type) })]);
  // Shape of scValToNative on an error ScVal is {type, code}; feed that shape directly through a stub.
  const r = {
    diagnosticEventsXdr: [
      { event: { body: { v0: { topics: [sym("error"), err("contract", 100241)], data: xdr.ScVal.scvString("escalating") } } } },
      diag([sym("error"), err("system", 5)], xdr.ScVal.scvVec([xdr.ScVal.scvString("operation byte-write resources exceeds amount specified"), nativeToScVal(1988, { type: "u32" }), nativeToScVal(1740, { type: "u32" })])),
    ],
  };
  const all = diagnosticErrors(r);
  assert.equal(all.length, 2);
  assert.equal(firstDiagnosticError(r), "Error(System, #5) operation byte-write resources exceeds amount specified (1988, 1740)");
});
