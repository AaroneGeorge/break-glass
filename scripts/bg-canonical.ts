// D3: the canonical run, on the canonical pair that deploy.sh set aside in deployments/testnet.json, written to
// deployments/canonical.json for the README and the site's recorded panel (site/src/recorded.ts reads its fields;
// the record's shape and units are in sdk/src/node/canonical.ts: token amounts and the payout in stroops strings).
//   1. the August attack runs for real on the unprotected twin (it loses TUSDC; the thief is ahead)
//   2. the thief signs the same run against the protected pool, before any freeze, and holds it back
//   3. the finder arms (bond, freeze now) and reveals with claim_armed: paid by the loss, frozen, balances unchanged
//   4. the thief sends his signed run: refused with Comet's own error (#14)
//
// The record is written only when all 8 checks pass and it has the shape the site reads; otherwise the same record
// goes to canonical.failed.json next to it and the script exits 1 (F17).
//
// Resumable (F17). After every step the script saves what it measured to a state file next to the output
// (.canonical-state.json, git-ignored; the salt of the arm is saved BEFORE the arm is sent). Run the same command
// again and it continues where it stopped: it never runs the twin twice, never arms twice, and reveals an arm it
// already sent with the saved salt. If the arm's window has passed, or the pair was used by someone else, the pair
// cannot give a canonical record any more: it says so and how to record on a fresh spare pair (`--pair <id>`).
//
// The pair can be used once. A second run (no state, pair used) refuses unless --force.
// Usage: node sdk/dist/scripts/bg-canonical.js [--pair pair-07] [--out deployments/canonical.json]
//          [--deployment file] [--state file] [--force]
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { BreakGlass, COMET_FROZEN_ERROR, balanceAfter, balanceKey, bytesToHex, decodeEvents, explainOutcome, hexToBytes, parseError, parseTransfer, payoutFor, randomBytes, registryEvents, toJson, units } from "../sdk/src/index.js";
import { canonicalRecord, ensureFunded, fetchPrebuilt, gitCommit, loadDeployment, readWasm, recordedShapeProblems, repoRoot, runnerOp, sha256Hex, wasmSource, writeJson, XLM } from "../sdk/src/node/index.js";

const { values: o } = parseArgs({ options: { force: { type: "boolean", default: false }, out: { type: "string" }, deployment: { type: "string" }, pair: { type: "string" }, state: { type: "string" } } });
const ROOT = repoRoot();
const OUT = o.out ?? join(ROOT, "deployments/canonical.json");
const FAILED = OUT.replace(/(\.json)?$/, ".failed.json");
const STATE = o.state ?? join(dirname(OUT), ".canonical-state.json");

/** What a run measured so far. Amounts are decimal strings (bigints), the salt hex, the held run a signed XDR. */
type State = {
  registry: string;
  pool: string;
  startedAt: string;
  twin?: { ta0: string; tb0: string; th0: string; ta1: string; tb1: string; th1: string; tx: string };
  probe?: { raw: string; lossBps: number };
  simulated?: { before: string; after: string; source: "simulation" | "twin" };
  steal?: { xdr: string };
  armPending?: { salt: string; commitment: string };
  // `frozen` is read right after the arm and saved, so a resumed run (after the claim re-froze the pool) cannot
  // report it from a later reading; `t` is when the arm was sent (or the arm ledger's close time, recovered).
  arm?: { tx: string; ledger: number; until: number; fee: string; pa0: string; pb0: string; w0: string; t: number; frozen?: boolean };
  claim?: { tx: string; ledger?: number; outcome: unknown; claimed?: unknown; disarmed?: unknown; pad?: unknown; fee: string; freezeToResultMs: number };
};

const B = (v: string | bigint | number) => BigInt(v);

function saveState(s: State) {
  writeJson(STATE, s);
}

/** The hash of the transaction that armed `pool` at `ledger` (its `armed` event), if the RPC still has it. */
async function armTxAt(bg: BreakGlass, registry: string, pool: string, ledger: number): Promise<{ tx?: string; at?: number }> {
  try {
    const r = await bg.server.getEvents({ startLedger: ledger, endLedger: ledger + 1, filters: [{ type: "contract", contractIds: [registry] }], limit: 100 });
    for (const e of r.events) {
      const t = e.topic.map((x) => scValToNative(x));
      if (e.ledger === ledger && t[0] === "armed" && t[1] === pool) return { tx: e.txHash, at: Date.parse(e.ledgerClosedAt) || undefined };
    }
  } catch {
    // older RPCs, or the ledger left the RPC's window: fall back to a placeholder
  }
  return {};
}

async function main() {
  const t0 = Date.now();
  const d = loadDeployment(o.deployment);
  const c = o.pair ? d.pairs.find((p) => p.id === o.pair) : d.canonical;
  if (!c) throw new Error(o.pair ? `no pair "${o.pair}" in the deployment's pairs (cli/bg list --pairs shows them)` : "deployments/testnet.json has no canonical pair: run ./deploy.sh first");
  const bg = new BreakGlass({ deployment: d, rpcUrl: process.env.RPC_URL ?? d.rpcUrl });
  const A = d.contracts.tusdc;
  const Bt = d.contracts.tblnd;
  const P = c.protected;
  const [finder, whitehat, thief] = await Promise.all(["bg-alice", "bg-whitehat", "bg-thief"].map((a) => ensureFunded(bg, a)));
  const spare = `record on a fresh spare pair instead: node sdk/dist/scripts/bg-canonical.js --pair <id> (cli/bg list --pairs shows the fresh ones; the record then names that pair)`;

  let st: State | undefined = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : undefined;
  if (st && (st.registry !== d.contracts.registry || st.pool !== P)) throw new Error(`${STATE} belongs to another run (pool ${st.pool}); move it away to start this one`);
  const reg = await bg.registration(P);
  if (!reg) throw new Error(`the pool ${P} is not registered in ${d.contracts.registry}`);
  const open = await bg.armOf(P);
  if (!st) {
    if ((reg.paid || open) && !o.force) throw new Error(`the pair was already used (paid ${reg.paid}, armed ${!!open}) and there is no saved state to resume; ${spare}, or pass --force`);
    st = { registry: d.contracts.registry, pool: P, startedAt: new Date(t0).toISOString() };
    saveState(st);
  } else console.log(`resuming from ${STATE} (started ${st.startedAt})`);
  const S = st;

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
    if (!r.ok) throw new Error(`${what}: ${r.error}${S.arm ? `. Saved: ${STATE}; run the same command again to continue` : ""}`);
    console.log(`   ok ${what}`);
    return r;
  };

  step("1. the attack, for real, on the unprotected twin");
  const thiefAt = bg.runnerAddress(d.contracts.runner, c.twinSalt);
  if (!S.twin) {
    const [ta0, tb0, th0] = await bg.sacBalances([{ token: A, holder: c.twin }, { token: Bt, holder: c.twin }, { token: A, holder: thiefAt }]);
    const twinRun = must(await bg.send(thief, runnerOp(d.contracts.runner, wasm, c.twin, c.twinSalt)), "runner.run(exploit_comet, twin)");
    const [ta1, tb1, th1] = await bg.sacBalances([{ token: A, holder: c.twin }, { token: Bt, holder: c.twin }, { token: A, holder: thiefAt }]);
    S.twin = { ta0: `${ta0}`, tb0: `${tb0}`, th0: `${th0}`, ta1: `${ta1}`, tb1: `${tb1}`, th1: `${th1}`, tx: twinRun.hash! };
    saveState(S);
  } else console.log(`   done before: tx ${S.twin.tx}`);
  const tw = S.twin;
  console.log(`   twin TUSDC ${units(tw.ta0)} -> ${units(tw.ta1)}; thief +${units(B(tw.th1) - B(tw.th0))}`);

  step("2. the thief signs the same run against the protected pool, before the freeze");
  const stealOp = runnerOp(d.contracts.runner, wasm, P, c.stealSalt);
  if (!S.arm && !S.armPending) {
    const probe = await bg.probe(P, wasm);
    console.log(`   probe: ${probe.raw}: ${explainOutcome(probe.outcome)}`);
    // What the attack would do to this pool (the site's "1,000 -> 885.44"): the simulation's state changes.
    const [simBefore] = await bg.sacBalances([{ token: A, holder: P }]);
    const sim = await bg.simulate(thief.publicKey(), stealOp);
    const simAfter = rpc.Api.isSimulationError(sim) ? undefined : balanceAfter(sim, balanceKey(A, P));
    S.simulated = simAfter !== undefined ? { before: `${simBefore}`, after: `${simAfter}`, source: "simulation" } : { before: tw.ta0, after: tw.ta1, source: "twin" };
    const stealPrep = await bg.prepare(thief, stealOp);
    if (!stealPrep.ok) throw new Error(`the thief's run does not simulate before the freeze: ${stealPrep.error}`);
    S.probe = { raw: `${probe.raw}`, lossBps: probe.outcome.paid ? probe.outcome.lossBps : 0 };
    S.steal = { xdr: stealPrep.tx.toXDR() };
    saveState(S);
    console.log("   signed and held back");
  } else console.log("   done before (the run was signed before the arm)");
  const sm = S.simulated!;
  console.log(`   simulated on the protected pool (${sm.source}): TUSDC ${units(sm.before)} -> ${units(sm.after)}`);

  step("3. arm (freeze now) and reveal");
  if (!S.arm) {
    if (S.armPending) {
      // A crash or a timeout after the arm was sent: did it land?
      const a = await bg.armOf(P);
      if (a && bytesToHex(a.hash) === S.armPending.commitment) {
        const found = await armTxAt(bg, d.contracts.registry, P, Number(a.at));
        S.arm = { tx: found.tx ?? "(sent before the restart)", ledger: Number(a.at), until: Number(a.until), fee: "0", pa0: "0", pb0: "0", w0: "0", t: found.at ?? Date.now() };
        // The arm is still open here, so the pool's state now is the arm's freeze.
        S.arm.frozen = (await bg.cometFrozen(P, A, Bt)).frozen;
        const [pa0, pb0] = await bg.sacBalances([{ token: A, holder: P }, { token: Bt, holder: P }]);
        Object.assign(S.arm, { pa0: `${pa0}`, pb0: `${pb0}`, w0: `${await bg.xlmBalance(whitehat.publicKey())}` });
        saveState(S);
      } else if (a) throw new Error(`the pool is armed by someone else (${a.finder}); ${spare}`);
      else delete S.armPending;
    }
  }
  if (!S.arm) {
    const [pa0, pb0] = await bg.sacBalances([{ token: A, holder: P }, { token: Bt, holder: P }]);
    const w0 = await bg.xlmBalance(whitehat.publicKey());
    const salt = randomBytes(32);
    S.armPending = { salt: bytesToHex(salt), commitment: bytesToHex(bg.commitment(whitehat.publicKey(), P, wasm, salt)) };
    saveState(S);
    const tArm = Date.now();
    const armed = must(await bg.arm(finder, { pool: P, payee: whitehat.publicKey(), wasm, salt }), "registry.arm");
    S.arm = { tx: armed.hash!, ledger: armed.ledger!, until: Number(armed.until), fee: `${armed.feeCharged ?? 0n}`, pa0: `${pa0}`, pb0: `${pb0}`, w0: `${w0}`, t: tArm };
    saveState(S);
    S.arm.frozen = (await bg.cometFrozen(P, A, Bt)).frozen;
    saveState(S);
  } else if (!S.claim) console.log(`   armed before (tx ${S.arm.tx}, until ledger ${S.arm.until}): revealing with the saved salt`);
  const ar = S.arm;
  // Saved right after the arm. A state from before this field: read now only if the claim has not run yet.
  ar.frozen ??= S.claim ? undefined : (await bg.cometFrozen(P, A, Bt)).frozen;
  const frozenAfterArm = ar.frozen === true;
  if (!S.claim) {
    const open2 = await bg.armOf(P);
    if (!open2) {
      const paid = (await bg.registration(P))?.paid;
      throw new Error(
        paid
          ? `the arm was revealed and paid, but the run stopped before it saved the result (find the claim on ${d.explorer ?? "stellar.expert"} for ${P}); this pair cannot give a full record; ${spare}`
          : `the arm is no longer open (it expired or was revealed by someone else): ${spare}`,
      );
    }
    if ((await bg.latestLedger()) > ar.until) throw new Error(`the arm's window ended at ledger ${ar.until}: anyone may expire it (cli/bg expire ${P}); ${spare}`);
    const salt = hexToBytes(S.armPending!.salt);
    const claim = must(await bg.claimArmed(finder, { pool: P, payee: whitehat.publicKey(), wasm, salt }, { armedAtLedger: ar.ledger }), "registry.claim_armed");
    S.claim = { tx: claim.hash!, ledger: claim.ledger, outcome: claim.outcome, claimed: claim.claimed, disarmed: claim.disarmed, pad: claim.pad, fee: `${claim.feeCharged ?? 0n}`, freezeToResultMs: Date.now() - ar.t };
    saveState(JSON.parse(toJson(S)));
  } else console.log(`   revealed before: tx ${S.claim.tx}`);
  const cl = S.claim;
  const oc = cl.outcome as any as { paid: boolean; frozen: boolean; lossBps: number; amount?: bigint | string; code?: number };
  const paidAmount = oc.paid ? B(oc.amount as any) : 0n;
  const [pa1, pb1] = await bg.sacBalances([{ token: A, holder: P }, { token: Bt, holder: P }]);
  const w1 = await bg.xlmBalance(whitehat.publicKey());
  console.log(`   ${explainOutcome({ ...(oc as any), ...(oc.paid ? { amount: paidAmount } : {}) })} Pool TUSDC ${units(ar.pa0)} -> ${units(pa1)}`);

  step("4. the thief sends his signed run");
  let steal: { ok: boolean; hash?: string; ledger?: number; error?: string } = { ok: false, error: "no signed run saved" };
  if (S.steal) {
    const held = TransactionBuilder.fromXDR(S.steal.xdr, bg.passphrase) as any;
    steal = await bg.submit({ ok: true, tx: held, t0: Date.now() } as any);
  }
  let se = parseError(steal.error);
  if (!steal.ok && se?.kind !== "Contract") {
    // The held run expired (a resumed run, past its time bound): show the refusal by simulating the same run now.
    const sim = await bg.simulate(thief.publicKey(), stealOp);
    if (rpc.Api.isSimulationError(sim)) {
      se = parseError(sim.error);
      steal = { ok: false, error: `${steal.error}; the same run simulated now: ${sim.error}` };
    }
  }
  console.log(`   ${steal.ok ? "DRAINED (unexpected)" : steal.error}`);
  const [pa2] = await bg.sacBalances([{ token: A, holder: P }]);
  const frozenAtEnd = (await bg.cometFrozen(P, A, Bt)).frozen;

  const events = decodeEvents(await bg.server.getTransaction(cl.tx));
  const checks = {
    twinDrained: B(tw.ta1) < B(tw.ta0) && B(tw.tb1) === B(tw.tb0),
    thiefAhead: B(tw.th1) > B(tw.th0),
    frozenAtArm: frozenAfterArm,
    paidByLoss: oc.paid && paidAmount === payoutFor(BigInt(d.terms.bountyXlm) * XLM, oc.lossBps, d.terms.fullAtBps),
    payeeReceived: B(ar.w0) > 0n ? w1 - B(ar.w0) === paidAmount : false,
    protectedUnchanged: pa1 === B(ar.pa0) && pb1 === B(ar.pb0) && pa2 === B(ar.pa0),
    thiefRefusedWithCometError: !steal.ok && se?.kind === "Contract" && se.code === COMET_FROZEN_ERROR,
    stillFrozen: frozenAtEnd,
  };
  const out = canonicalRecord({
    date: new Date(Date.parse(S.startedAt)),
    commit: gitCommit(ROOT),
    network: d.network,
    explorer: d.explorer ?? "https://stellar.expert/explorer/testnet",
    registry: d.contracts.registry,
    deploymentDate: d.date,
    pair: { protected: P, twin: c.twin, guard: c.guard, verifier: c.verifier },
    wasm: { exploit: d.exploitWasm, sha256: d.exploitSha256, comet: d.wasmSha256.comet_ef4cbfad },
    terms: { bountyXlm: d.terms.bountyXlm, bondXlm: d.terms.bondXlm, fullAtBps: d.terms.fullAtBps, minLossBps: d.terms.minLossBps, armWindow: d.terms.armWindow },
    twin: { before: B(tw.ta0), after: B(tw.ta1), tblnd: B(tw.tb1), thiefProfit: B(tw.th1) - B(tw.th0), tx: tw.tx },
    simulated: { before: B(sm.before), after: B(sm.after), source: sm.source },
    probe: { raw: S.probe?.raw ?? "", lossBps: S.probe?.lossBps ?? 0 },
    protected: { before: B(ar.pa0), after: pa1, afterThief: pa2, tblndBefore: B(ar.pb0), tblndAfter: pb1, frozen: frozenAtEnd },
    claim: {
      armTx: ar.tx,
      armLedger: ar.ledger,
      tx: cl.tx,
      ledger: cl.ledger,
      lossBps: oc.lossBps,
      paid: paidAmount,
      code: (cl.claimed as any)?.code,
      frozen: oc.frozen,
      text: explainOutcome({ ...(oc as any), ...(oc.paid ? { amount: paidAmount } : {}) }),
      writeBytes: cl.pad,
      fees: B(ar.fee) + B(cl.fee),
      event: cl.claimed,
    },
    steal: { tx: steal.hash, ledger: steal.ledger, error: se?.text ?? steal.error, detail: steal.error },
    events: { claimed: cl.claimed, disarmed: cl.disarmed, registry: registryEvents(events, d.contracts.registry), transfers: events.map(parseTransfer).filter(Boolean) },
    waits: { freezeToResultMs: cl.freezeToResultMs },
    checks,
  });
  const shape = recordedShapeProblems(JSON.parse(toJson(out)));
  if (shape.length) console.log(`   the record does not match what the site reads: ${shape.join("; ")}`);
  const bad = [...Object.entries(checks).filter(([, v]) => !v), ...shape.map((p) => [p, false] as const)];
  const summary = `${Object.keys(checks).length - (bad.length - shape.length)}/${Object.keys(checks).length} checks`;
  if (bad.length) {
    writeJson(FAILED, out);
    console.log(`\nFAILED: ${bad.map(([k]) => k).join(", ")} (${summary}). Nothing written to ${OUT}; the record is in ${FAILED}; the run's state stays in ${STATE}.`);
    process.exit(1);
  }
  writeJson(OUT, out);
  rmSync(STATE, { force: true });
  rmSync(FAILED, { force: true });
  console.log(`\nwrote ${OUT}; ${summary}`);
}

main().catch((e) => {
  console.error(`bg-canonical: ${e?.message ?? e}`);
  process.exit(1);
});
