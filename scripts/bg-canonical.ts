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
// The pair can be used once. Before anything is sent the script checks that the pair is untouched: both pools at
// exactly 1,000 TUSDC (stack.ts POOL_A), the registration unpaid, no open arm, no withdraw requested, the Guard's
// frozen_by Nobody and the pins intact; on a resumed run the pools are checked against the state's saved figures
// instead. If not, it stops (exit 2) naming what is wrong and a fresh spare pair to use (--force skips the check).
//
// The thief's held run has a time bound (the SDK's timeoutSec, 60 s). If it has passed when step 4 comes (a
// resumed run, or a slow one), the same run is signed again: the same operation, auth entries and Soroban data
// (footprint and resources, from the simulation before the freeze; simulating now would fail on the frozen pool)
// with the thief's next sequence number and a fresh time bound. The record says so (steal.resigned).
//
// Usage: node sdk/dist/scripts/bg-canonical.js [--pair pair-07] [--out deployments/canonical.json]
//          [--deployment file] [--state file] [--ids bg] [--force]
//   --ids <prefix>: the stellar CLI identities <prefix>-alice (finder), <prefix>-whitehat (payee), <prefix>-thief.
//   Test only: BG_CANONICAL_STOP_AFTER=twin|sign|arm|claim exits (code 75) right after that step's state is saved.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { Account, Keypair, Transaction, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { BreakGlass, COMET_FROZEN_ERROR, balanceAfter, balanceKey, bytesToHex, decodeEvents, explainOutcome, hexToBytes, parseError, parseTransfer, payoutFor, randomBytes, registryEvents, toJson, units } from "../sdk/src/index.js";
import { POOL_A, canonicalRecord, ensureFunded, fetchPrebuilt, gitCommit, loadDeployment, readWasm, recordedShapeProblems, repoRoot, runnerOp, sha256Hex, wasmSource, writeJson, XLM } from "../sdk/src/node/index.js";
import type { DeployedPair, Deployment } from "../sdk/src/index.js";

const { values: o } = parseArgs({ options: { force: { type: "boolean", default: false }, out: { type: "string" }, deployment: { type: "string" }, pair: { type: "string" }, state: { type: "string" }, ids: { type: "string" } } });
const IDS = o.ids ?? "bg";
const STOP_AFTER = process.env.BG_CANONICAL_STOP_AFTER;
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

/** Test only (BG_CANONICAL_STOP_AFTER): stop right after `step`'s state is saved, as a crash there would. */
function stopAfter(step: string) {
  if (STOP_AFTER !== step) return;
  console.log(`\nBG_CANONICAL_STOP_AFTER=${step}: stopping after the ${step} step (state saved in ${STATE}); run the same command again to resume`);
  process.exit(75);
}

/** The command to run this record again on another pair (the same options, the state file moved aside first). */
function spareCommand(pair: string): string {
  const keep = [o.deployment && `--deployment ${o.deployment}`, o.out && `--out ${o.out}`, o.state && `--state ${o.state}`, o.ids && `--ids ${o.ids}`].filter(Boolean).join(" ");
  const aside = existsSync(STATE) ? `mv ${STATE} ${STATE}.${Date.now()}.bak && ` : "";
  return `${aside}node sdk/dist/scripts/bg-canonical.js --pair ${pair}${keep ? ` ${keep}` : ""}`;
}

/** What is wrong with a pair for a fresh canonical run (empty: untouched). `before` replaces 1,000 TUSDC per pool. */
async function pairProblems(bg: BreakGlass, d: Deployment, c: DeployedPair, before: { twin?: bigint; protected?: bigint } = {}, untouched = true): Promise<string[]> {
  const bad: string[] = [];
  const A = d.contracts.tusdc;
  const [twinA, protA] = await bg.sacBalances([{ token: A, holder: c.twin }, { token: A, holder: c.protected }]);
  const wantTwin = before.twin ?? POOL_A;
  const wantProt = before.protected ?? POOL_A;
  if (twinA !== wantTwin) bad.push(`the twin ${c.twin} holds ${units(twinA)} TUSDC, not ${units(wantTwin)}${before.twin === undefined ? " (it was attacked or traded before)" : " (the state's figure: it changed since)"}`);
  if (protA !== wantProt) bad.push(`the protected pool ${c.protected} holds ${units(protA)} TUSDC, not ${units(wantProt)}${before.protected === undefined ? "" : " (the state's figure: it changed since)"}`);
  if (!untouched) return bad;
  const reg = await bg.registration(c.protected);
  if (!reg) return [...bad, `the protected pool ${c.protected} is not registered in ${bg.registryId}`];
  if (reg.paid) bad.push("its registration already paid out");
  if (await bg.armOf(c.protected)) bad.push("it has an open arm");
  if (reg.withdraw_at !== undefined && reg.withdraw_at !== null) bad.push(`a withdraw was requested (at ledger ${reg.withdraw_at})`);
  const by = await bg.frozenBy(reg.guard).catch((e) => `unreadable (${e?.message ?? e})`);
  if (by !== "Nobody") bad.push(`its Guard records a freeze (frozen_by ${by})`);
  if (!(await bg.pinsOk(c.protected))) bad.push("its pinned code hashes changed");
  return bad;
}

/** The highest-numbered spare pair that passes pairProblems, for the messages that send a run elsewhere. */
async function freshPair(bg: BreakGlass, d: Deployment, not: string): Promise<string> {
  const num = (p: DeployedPair) => Number(/(\d+)$/.exec(p.id)?.[1] ?? 0);
  for (const p of [...d.pairs].filter((p) => p.id !== not).sort((a, b) => num(b) - num(a)).slice(0, 8)) {
    if (!(await pairProblems(bg, d, p).catch(() => ["unreadable"])).length) return p.id;
  }
  return "<id> (cli/bg list --pairs shows the fresh ones)";
}

/**
 * Sign the thief's held run again: the same operations (with their auth entries) and the same Soroban data
 * (footprint, resources, resource fee) from the simulation before the freeze, the same inclusion fee, the thief's
 * next sequence number and a fresh time bound. Simulating it again cannot work: the pool is frozen by now.
 */
async function resign(bg: BreakGlass, thief: Keypair, held: Transaction): Promise<Transaction> {
  const env: any = held.toEnvelope();
  const ext = env.value?.tx?.ext;
  const sorobanData = ext?.type === "sorobanData" ? ext.value : undefined;
  if (!sorobanData) throw new Error("the held run has no Soroban data to reuse");
  const resourceFee = BigInt(sorobanData.resourceFee.toString());
  const perOp = (BigInt(held.fee) - resourceFee) / BigInt(held.operations.length);
  const acct = await bg.server.getAccount(thief.publicKey());
  const b = new TransactionBuilder(new Account(thief.publicKey(), acct.sequenceNumber()), {
    fee: perOp.toString(),
    networkPassphrase: bg.passphrase,
    timebounds: { minTime: 0, maxTime: Math.floor(Date.now() / 1000) + bg.timeoutSec },
  });
  for (const op of env.value.tx.operations) b.addOperation(op);
  b.setSorobanData(sorobanData);
  const tx = b.build();
  tx.sign(thief);
  return tx;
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
  const [finder, whitehat, thief] = await Promise.all(["alice", "whitehat", "thief"].map((a) => ensureFunded(bg, `${IDS}-${a}`)));
  const spare = `record on a fresh spare pair instead (cli/bg list --pairs shows the fresh ones; the record then names that pair): ${spareCommand("<id>")}`;

  let st: State | undefined = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : undefined;
  if (st && (st.registry !== d.contracts.registry || st.pool !== P)) throw new Error(`${STATE} belongs to another run (pool ${st.pool}); move it away to start this one`);
  if (st) console.log(`resuming from ${STATE} (started ${st.startedAt})`);

  // The pair must start untouched (both pools at 1,000 TUSDC, unpaid, unarmed, no withdraw, not frozen, pins
  // intact); a resumed run checks the pools against what the state saved. Checked before any state is written.
  if (!o.force) {
    const before = { twin: st?.twin ? B(st.twin.ta1) : undefined, protected: st?.arm ? B(st.arm.pa0) : undefined };
    const problems = await pairProblems(bg, d, c, before, !st?.arm && !st?.armPending);
    if (problems.length) {
      const next = await freshPair(bg, d, c.id);
      console.error(`bg-canonical: ${c.id} cannot give a canonical record: ${problems.join("; ")}.\nRecord on a fresh spare pair instead${st ? " (the state file is moved aside first)" : ""}:\n  ${spareCommand(next)}`);
      process.exit(2);
    }
    console.log(`${c.id}: ${st?.twin || st?.arm ? "the pools are as the state saved them" : "untouched, both pools at 1,000 TUSDC"}`);
  } else if (!(await bg.registration(P))) throw new Error(`the pool ${P} is not registered in ${d.contracts.registry}`);
  if (!st) {
    st = { registry: d.contracts.registry, pool: P, startedAt: new Date(t0).toISOString() };
    saveState(st);
  }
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
    stopAfter("twin");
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
    stopAfter("sign");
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
    stopAfter("arm");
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
    stopAfter("claim");
  } else console.log(`   revealed before: tx ${S.claim.tx}`);
  const cl = S.claim;
  const oc = cl.outcome as any as { paid: boolean; frozen: boolean; freezeBlocks?: boolean; lossBps: number; amount?: bigint | string; code?: number };
  const paidAmount = oc.paid ? B(oc.amount as any) : 0n;
  const [pa1, pb1] = await bg.sacBalances([{ token: A, holder: P }, { token: Bt, holder: P }]);
  const w1 = await bg.xlmBalance(whitehat.publicKey());
  console.log(`   ${explainOutcome({ ...(oc as any), ...(oc.paid ? { amount: paidAmount } : {}) })} Pool TUSDC ${units(ar.pa0)} -> ${units(pa1)}`);

  step("4. the thief sends his signed run");
  let steal: { ok: boolean; hash?: string; ledger?: number; error?: string } = { ok: false, error: "no signed run saved" };
  let resigned = false;
  let resignError: string | undefined;
  if (S.steal) {
    let held = TransactionBuilder.fromXDR(S.steal.xdr, bg.passphrase) as Transaction;
    const maxTime = Number(held.timeBounds?.maxTime ?? 0);
    // Past its time bound (or within 5 s of it) the network refuses it unseen (txTooLate): sign the same run again.
    if (maxTime > 0 && maxTime < Date.now() / 1000 + 5) {
      console.log(`   the held run's time bound passed ${Math.round(Date.now() / 1000 - maxTime)} s ago: signing the same run again (saved footprint and resources, fresh sequence number and time bound)`);
      try {
        held = await resign(bg, thief, held);
        resigned = true;
      } catch (e: any) {
        resignError = String(e?.message ?? e);
        console.log(`   could not sign it again: ${resignError}`);
      }
    }
    steal = await bg.submit({ ok: true, tx: held, t0: Date.now() } as any);
  }
  let se = parseError(steal.error);
  if (!steal.ok && se?.kind !== "Contract") {
    // The held run did not reach the contract (it could not be signed again, or the network refused it): show the
    // refusal by simulating the same run now, and say how to record on another pair (the record needs a sent run).
    const sim = await bg.simulate(thief.publicKey(), stealOp);
    if (rpc.Api.isSimulationError(sim)) {
      se = parseError(sim.error);
      steal = { ok: false, error: `${steal.error}; the same run simulated now: ${sim.error}` };
    }
    console.log(`   the thief's run was not sent to the contract${resignError ? ` (${resignError})` : ""}; this pair cannot give a full record. Record on a fresh spare pair:\n     ${spareCommand(await freshPair(bg, d, c.id))}`);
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
    // The claim's freeze check: the same attack, run again against the frozen pool in a rolled-back frame, took
    // nothing (Comet's set_freeze_status covers swaps).
    freezeBlocks: oc.paid && oc.freezeBlocks === true && (cl.claimed as any)?.freezeBlocks === true,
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
      freezeBlocks: oc.freezeBlocks,
      text: explainOutcome({ ...(oc as any), ...(oc.paid ? { amount: paidAmount } : {}) }),
      writeBytes: cl.pad,
      fees: B(ar.fee) + B(cl.fee),
      event: cl.claimed,
    },
    steal: { tx: steal.hash, ledger: steal.ledger, error: se?.text ?? steal.error, detail: steal.error, resigned },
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
