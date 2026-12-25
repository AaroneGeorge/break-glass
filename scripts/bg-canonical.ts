// D3: the canonical run, on the canonical pair that deploy.sh set aside in deployments/testnet.json, written to
// deployments/canonical.json for the README and the site's recorded panel (site/src/recorded.ts reads its fields;
// the record's shape and units are in sdk/src/node/canonical.ts: token amounts and the payout in stroops strings).
//   1. the August attack runs for real on the unprotected twin (it loses TUSDC; the thief is ahead)
//   2. the thief signs the same run against the protected pool, before any freeze, and holds it back
//   3. the finder arms (bond, freeze now) and reveals with claim_armed: paid by the loss, frozen, balances unchanged
//   4. the thief sends his signed run: refused with Comet's own error (#14)
// The pair can be used once. A second run refuses unless --force (it would then record a refusal, not a payout).
// Usage: node sdk/dist/scripts/bg-canonical.js [--force] [--out deployments/canonical.json] [--deployment file]
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { rpc } from "@stellar/stellar-sdk";
import { BreakGlass, COMET_FROZEN_ERROR, balanceAfter, balanceKey, decodeEvents, explainOutcome, parseError, parseTransfer, payoutFor, registryEvents, units } from "../sdk/src/index.js";
import { canonicalRecord, ensureFunded, fetchPrebuilt, gitCommit, loadDeployment, readWasm, recordedShapeProblems, repoRoot, runnerOp, sha256Hex, wasmSource, writeJson, XLM } from "../sdk/src/node/index.js";

const { values: o } = parseArgs({ options: { force: { type: "boolean", default: false }, out: { type: "string" }, deployment: { type: "string" } } });
const ROOT = repoRoot();
const OUT = o.out ?? join(ROOT, "deployments/canonical.json");

async function main() {
  const t0 = Date.now();
  const d = loadDeployment(o.deployment);
  const c = d.canonical;
  if (!c) throw new Error("deployments/testnet.json has no canonical pair: run ./deploy.sh first");
  const bg = new BreakGlass({ deployment: d, rpcUrl: process.env.RPC_URL ?? d.rpcUrl });
  const A = d.contracts.tusdc;
  const B = d.contracts.tblnd;
  const [finder, whitehat, thief] = await Promise.all(["bg-alice", "bg-whitehat", "bg-thief"].map((a) => ensureFunded(bg, a)));

  const reg = await bg.registration(c.protected);
  if (!reg) throw new Error(`the canonical pool ${c.protected} is not registered in ${d.contracts.registry}`);
  if ((reg.paid || (await bg.armOf(c.protected))) && !o.force) throw new Error(`the canonical pair was already used (paid ${reg.paid}); redeploy, or pass --force`);

  // The exploit Wasm: the local build if its hash matches the deployment, else fetched by hash from testnet.
  let wasm: Uint8Array | undefined;
  const local = join(wasmSource(ROOT, "build").dir, "bg_exploit_comet.wasm");
  if (existsSync(local)) {
    const w = readWasm(wasmSource(ROOT, "build"), "exploit_comet");
    if (sha256Hex(w) === d.exploitSha256) wasm = w;
  }
  if (!wasm) wasm = readWasm(await fetchPrebuilt(bg, { exploit_comet: d.exploitSha256 }, ROOT), "exploit_comet");

  const step = (s: string) => console.log(`\n== ${s}`);
  const must = <T extends { ok: boolean; error?: string }>(r: T, what: string) => {
    if (!r.ok) throw new Error(`${what}: ${r.error}`);
    console.log(`   ok ${what}`);
    return r;
  };

  step("1. the attack, for real, on the unprotected twin");
  const thiefAt = bg.runnerAddress(d.contracts.runner, c.twinSalt);
  const [ta0, tb0, th0] = await bg.sacBalances([{ token: A, holder: c.twin }, { token: B, holder: c.twin }, { token: A, holder: thiefAt }]);
  const twinRun = must(await bg.send(thief, runnerOp(d.contracts.runner, wasm, c.twin, c.twinSalt)), "runner.run(exploit_comet, twin)");
  const [ta1, tb1, th1] = await bg.sacBalances([{ token: A, holder: c.twin }, { token: B, holder: c.twin }, { token: A, holder: thiefAt }]);
  console.log(`   twin TUSDC ${units(ta0)} -> ${units(ta1)}; thief +${units(th1 - th0)}`);

  step("2. the thief signs the same run against the protected pool, before the freeze");
  const P = c.protected;
  const probe = await bg.probe(P, wasm);
  console.log(`   probe: ${probe.raw}: ${explainOutcome(probe.outcome)}`);
  const stealOp = runnerOp(d.contracts.runner, wasm, P, c.stealSalt);
  // What the attack would do to this pool (the site's "1,000 -> 885.44"): the simulation's state changes.
  const [simBefore] = await bg.sacBalances([{ token: A, holder: P }]);
  const sim = await bg.simulate(thief.publicKey(), stealOp);
  const simAfter = rpc.Api.isSimulationError(sim) ? undefined : balanceAfter(sim, balanceKey(A, P));
  const simulated = simAfter !== undefined ? { before: simBefore, after: simAfter, source: "simulation" as const } : { before: ta0, after: ta1, source: "twin" as const };
  console.log(`   simulated on the protected pool (${simulated.source}): TUSDC ${units(simulated.before)} -> ${units(simulated.after)}`);
  const stealPrep = await bg.prepare(thief, stealOp);
  if (!stealPrep.ok) throw new Error(`the thief's run does not simulate before the freeze: ${stealPrep.error}`);
  console.log("   signed and held back");

  step("3. arm (freeze now) and reveal");
  const [pa0, pb0] = await bg.sacBalances([{ token: A, holder: P }, { token: B, holder: P }]);
  const w0 = await bg.xlmBalance(whitehat.publicKey());
  const tArm = Date.now();
  const armed = must(await bg.arm(finder, { pool: P, payee: whitehat.publicKey(), wasm }), "registry.arm");
  const frozenAfterArm = (await bg.cometFrozen(P, A, B)).frozen;
  const claim = must(await bg.claimArmed(finder, { pool: P, payee: whitehat.publicKey(), wasm, salt: armed.salt }, { armedAtLedger: armed.ledger }), "registry.claim_armed");
  const freezeToResultMs = Date.now() - tArm;
  const oc = claim.outcome!;
  if (!oc.paid) throw new Error(`the canonical claim did not pay: ${explainOutcome(oc)}`);
  const [pa1, pb1] = await bg.sacBalances([{ token: A, holder: P }, { token: B, holder: P }]);
  const w1 = await bg.xlmBalance(whitehat.publicKey());
  console.log(`   ${explainOutcome(oc)} Pool TUSDC ${units(pa0)} -> ${units(pa1)}`);

  step("4. the thief sends his signed run");
  const steal = await bg.submit(stealPrep);
  const se = parseError(steal.error);
  console.log(`   ${steal.ok ? "DRAINED (unexpected)" : steal.error}`);
  const [pa2] = await bg.sacBalances([{ token: A, holder: P }]);
  const frozenAtEnd = (await bg.cometFrozen(P, A, B)).frozen;

  const events = decodeEvents(await bg.server.getTransaction(claim.hash!));
  const checks = {
    twinDrained: ta1 < ta0 && tb1 === tb0,
    thiefAhead: th1 > th0,
    frozenAtArm: frozenAfterArm,
    paidByLoss: oc.paid && oc.amount === payoutFor(BigInt(d.terms.bountyXlm) * XLM, oc.lossBps, d.terms.fullAtBps),
    payeeReceived: w1 - w0 === oc.amount,
    protectedUnchanged: pa1 === pa0 && pb1 === pb0 && pa2 === pa0,
    thiefRefusedWithCometError: !steal.ok && se?.kind === "Contract" && se.code === COMET_FROZEN_ERROR,
    stillFrozen: frozenAtEnd,
  };
  const out = canonicalRecord({
    date: new Date(t0),
    commit: gitCommit(ROOT),
    network: d.network,
    explorer: d.explorer ?? "https://stellar.expert/explorer/testnet",
    registry: d.contracts.registry,
    deploymentDate: d.date,
    pair: { protected: P, twin: c.twin, guard: c.guard, verifier: c.verifier },
    wasm: { exploit: d.exploitWasm, sha256: d.exploitSha256, comet: d.wasmSha256.comet_ef4cbfad },
    terms: { bountyXlm: d.terms.bountyXlm, bondXlm: d.terms.bondXlm, fullAtBps: d.terms.fullAtBps, minLossBps: d.terms.minLossBps, armWindow: d.terms.armWindow },
    twin: { before: ta0, after: ta1, tblnd: tb1, thiefProfit: th1 - th0, tx: twinRun.hash! },
    simulated,
    probe: { raw: probe.raw, lossBps: probe.outcome.paid ? probe.outcome.lossBps : 0 },
    protected: { before: pa0, after: pa1, afterThief: pa2, tblndBefore: pb0, tblndAfter: pb1, frozen: frozenAtEnd },
    claim: {
      armTx: armed.hash!,
      armLedger: armed.ledger,
      tx: claim.hash!,
      ledger: claim.ledger,
      lossBps: oc.lossBps,
      paid: oc.amount,
      code: claim.claimed?.code,
      frozen: oc.frozen,
      text: explainOutcome(oc),
      writeBytes: claim.pad,
      fees: (armed.feeCharged ?? 0n) + (claim.feeCharged ?? 0n),
      event: claim.claimed,
    },
    steal: { tx: steal.hash, ledger: steal.ledger, error: se?.text ?? steal.error, detail: steal.error },
    events: { claimed: claim.claimed, disarmed: claim.disarmed, registry: registryEvents(events, d.contracts.registry), transfers: events.map(parseTransfer).filter(Boolean) },
    waits: { freezeToResultMs },
    checks,
  });
  const shape = recordedShapeProblems(JSON.parse(JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  if (shape.length) console.log(`   the record does not match what the site reads: ${shape.join("; ")}`);
  writeJson(OUT, out);
  const bad = [...Object.entries(checks).filter(([, v]) => !v), ...shape.map((p) => [p, false] as const)];
  console.log(`\nwrote ${OUT}; ${Object.keys(checks).length - bad.length}/${Object.keys(checks).length} checks${bad.length ? `; FAILED: ${bad.map(([k]) => k).join(", ")}` : ""}`);
  if (bad.length) process.exit(1);
}

main().catch((e) => {
  console.error(`bg-canonical: ${e?.message ?? e}`);
  process.exit(1);
});

