// The code table and the Outcome decoder (docs/API.md "The code table").
import { test } from "node:test";
import assert from "node:assert/strict";
import { RegistryError } from "../src/bindings/registry.js";
import { CometVerifierError } from "../src/bindings/verifier-comet.js";
import { COMET_VERIFIER_ERRORS, CODE, OUTCOME_TABLE, REGISTRY_ERRORS, SLASHED, decodeLoss, decodeOutcome, describeCode, errorText, explainOutcome, fmtBps, parseError, payoutFor } from "../src/index.js";

test("decodeLoss: only 100_001..=110_000 is a proven loss", () => {
  assert.equal(decodeLoss(100_000), undefined);
  assert.equal(decodeLoss(100_001), 1);
  assert.equal(decodeLoss(100_241), 241);
  assert.equal(decodeLoss(110_000), 10_000);
  assert.equal(decodeLoss(110_001), undefined);
  assert.equal(decodeLoss(0), undefined);
  assert.equal(decodeLoss(1002), undefined);
});

test("describeCode follows the API table: paid and frozen flags", () => {
  const row = (c: number) => describeCode(c);
  assert.deepEqual([row(100_241).paid, row(100_241).frozen, row(100_241).lossBps], [true, true, 241]);
  assert.deepEqual([row(CODE.NOT_PROVEN).paid, row(CODE.NOT_PROVEN).frozen], [false, false]);
  assert.deepEqual([row(CODE.ALREADY_BROKEN).paid, row(CODE.ALREADY_BROKEN).frozen], [false, true]);
  for (const c of [1004, 1005, 1006, 1007, 1008, 1009]) assert.deepEqual([row(c).paid, row(c).frozen], [false, false], `code ${c}`);
  assert.match(row(CODE.ALREADY_BROKEN).armed, /stays frozen, bond back/);
  assert.match(row(CODE.PIN_CHANGED).armed, /stays frozen, bond back/);
  assert.match(row(CODE.NOT_PROVEN).armed, /unfrozen if the arm froze it .*bond to the protocol/);
  for (const c of [0, 1, 1001, 1010, 99_999, 110_001]) assert.equal(row(c).name, "Unknown");
});

test("the armed column follows the Registry: who gets the bond, and whether the freeze is lifted", () => {
  // registry settle(): FoundBroken, RoleLost (1008), PinChanged, Proven and Unpaid (1006, 1007) return the bond and
  // never unpause; every other result is Slashed: bond to the protocol, a strike, the arm's own freeze lifted.
  const back = [100_241, CODE.ALREADY_BROKEN, CODE.UNFREEZE_FAILED, CODE.PIN_CHANGED, CODE.PROVEN_NO_LOSS, CODE.UNDER_FLOOR];
  const slashed = [CODE.NOT_PROVEN, CODE.VERIFIER_FAILED, CODE.DEPLOY_FAILED, 0, 1010];
  for (const c of back) {
    assert.match(describeCode(c).armed, /bond back to the finder/, `code ${c}`);
    assert.doesNotMatch(describeCode(c).armed, /unfrozen|to the protocol/, `code ${c}`);
  }
  for (const c of slashed) assert.equal(describeCode(c).armed, SLASHED, `code ${c}`);
  assert.match(describeCode(CODE.UNFREEZE_FAILED).armed, /RoleLost/);
  const row1008 = OUTCOME_TABLE.find((r) => r.code === "1008");
  assert.equal(row1008?.armed, describeCode(CODE.UNFREEZE_FAILED).armed);
  for (const r of OUTCOME_TABLE) {
    const c = r.code === "other" ? 1010 : r.code.includes("..") ? 100_241 : Number(r.code);
    assert.equal(r.armed, describeCode(c).armed, r.name);
  }
});

test("the plain-language table has a row per code and avoids jargon", () => {
  assert.equal(OUTCOME_TABLE.length, 10);
  for (const r of OUTCOME_TABLE) assert.doesNotMatch(r.text, /\b(sandbox|verdict|rollback|bps|LP)\b/i, r.name);
});

test("payoutFor: bounty x min(loss, full_at) / full_at", () => {
  const XLM = 10_000_000n;
  assert.equal(payoutFor(50n * XLM, 241, 1000), 120_500_000n); // 12.05 XLM, the demo
  assert.equal(payoutFor(50n * XLM, 121, 1000), 60_500_000n); // 6.05 XLM, the one-round attack
  assert.equal(payoutFor(50n * XLM, 5000, 1000), 50n * XLM); // capped at the bounty
  assert.equal(payoutFor(20n * XLM, 909, 10_000), 18_180_000n); // the DeFindex drill before the F7 fix (9.09%)
  assert.equal(payoutFor(20n * XLM, 477, 10_000), 9_540_000n); // the DeFindex drill on 540fc01: 0.954 XLM
});

test("decodeOutcome reads every native form", () => {
  const fromBindings = decodeOutcome({ tag: "Paid", values: [120_500_000n, 241, true] });
  const fromNative = decodeOutcome(["Paid", 120_500_000n, 241, true]);
  assert.deepEqual(fromBindings, fromNative);
  assert.deepEqual(fromNative, { paid: true, amount: 120_500_000n, lossBps: 241, frozen: true, code: 100_241 });
  const np = decodeOutcome({ tag: "NotPaid", values: [1003] });
  assert.equal(np.paid, false);
  assert.equal(np.code, 1003);
  assert.equal(np.frozen, true);
  assert.equal(decodeOutcome(np), np);
  assert.throws(() => decodeOutcome({ tag: "Other", values: [] }));
});

test("explainOutcome: one sentence", () => {
  assert.equal(explainOutcome(decodeOutcome(["Paid", 120_500_000n, 241, true])), "Paid 12.05 XLM for a 2.41% loss; the pool is frozen.");
  assert.match(explainOutcome(decodeOutcome(["Paid", 120_500_000n, 241, false])), /NOT frozen/);
  assert.match(explainOutcome(decodeOutcome(["NotPaid", 1002])), /^Not proven/);
  assert.equal(fmtBps(1000), "10%");
});

test("parseError and errorText", () => {
  assert.deepEqual(parseError("HostError: Error(Contract, #14)\n..."), { kind: "Contract", code: 14, text: "Error(Contract, #14)" });
  assert.equal(parseError("Error(WasmVm, InvalidAction)")?.text, "Error(WasmVm, InvalidAction)");
  assert.equal(parseError("nothing"), undefined);
  assert.equal(errorText("first line\nsecond"), "first line");
});

test("Registry error names match the generated bindings", () => {
  const fromBindings = Object.fromEntries(Object.entries(RegistryError).map(([k, v]: [string, any]) => [Number(k), v.message]));
  assert.deepEqual(REGISTRY_ERRORS, fromBindings);
});

test("CometVerifier error names match the generated bindings", () => {
  assert.deepEqual(COMET_VERIFIER_ERRORS, Object.fromEntries(Object.entries(CometVerifierError).map(([k, v]: [string, any]) => [Number(k), v.message])));
});

test("OZ vault errors match contracts/examples/oz-vault and OpenZeppelin's EnforcedPause is 1000", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { repoRoot } = await import("../src/node/index.js");
  const { OZ_ENFORCED_PAUSE, OZ_VAULT_ERRORS } = await import("../src/index.js");
  const src = readFileSync(join(repoRoot(), "contracts/examples/oz-vault/src/lib.rs"), "utf8");
  const body = /pub enum VaultError \{([\s\S]*?)\n\}/.exec(src)![1];
  const fromRust = Object.fromEntries([...body.matchAll(/^\s*(\w+) = (\d+),/gm)].map((m) => [Number(m[2]), m[1]]));
  for (const [k, v] of Object.entries(fromRust)) assert.equal(OZ_VAULT_ERRORS[Number(k)], v, `VaultError ${k}`);
  assert.equal(OZ_ENFORCED_PAUSE, 1000);
  assert.equal(OZ_VAULT_ERRORS[OZ_ENFORCED_PAUSE], "EnforcedPause");
  assert.match(explainOutcome(decodeOutcome(["Paid", 500_000_000n, 10_000, true])), /100% loss/);
});
