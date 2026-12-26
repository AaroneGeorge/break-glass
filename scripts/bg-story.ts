// The run.sh story, on testnet, through the SDK. It deploys its own stack from the Wasm it is given (built here or
// fetched by hash), so it needs nothing from deployments/testnet.json except, on the prebuilt path, the hashes.
//
//   comet     The 25 Aug 2026 Comet attack runs FOR REAL on an unprotected twin: it loses TUSDC.
//   protect   On the protected pool: probe, arm (bond, frozen now), claim_armed -> paid by the loss, balances
//             unchanged, still frozen, bond back; the thief's real run, signed before the freeze, fails with
//             Comet's own error (#14).
//   oneround  The one-round attack on a second protected pool pays a different (smaller) amount.
//   race      (--race) RACES freeze-first races, the thief's run signed before the arm, then RACES baseline races
//             (a plain sealed claim, no arm, the same pre-signed thief); tables, never a failure. Writes
//             deployments/evidence/race-<date>.json.
//   drill     (--full) The DeFindex drill: an unmodified DeFindex vault behind our Guard, plain sealed claim.
//   oz        (--full) The OZ vault: a share vault on OpenZeppelin Pausable with our Guard as its pauser; its bug
//             drains the twin for real, the protected vault is armed, paid and stays paused, the thief gets OZ's
//             EnforcedPause (#1000). Then the role vault (OZ AccessControl, a has_role Guard): the steal takes a
//             position at an unchanged share price, and the claim is paid by the verifier's canary. Alone, without
//             the Comet sections: ./run.sh --oz (scripts/bg-oz.ts).
//
// Only deterministic outcomes are asserted. Output: target/runs/run-<stamp>.json and .md, and the step log on stdout;
// a passing fast run (no --race, no --full) also writes deployments/evidence/story-<date>.json.
// Usage (run.sh does this): node sdk/dist/scripts/bg-story.js [--race] [--full] [--prebuilt]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, COMET_FROZEN_ERROR, FriendbotBusyError, decodeOutcome, explainOutcome, parseError, payoutFor, units, type ClaimResult } from "../sdk/src/index.js";
import {
  Book,
  CAPITAL,
  COMET,
  DEMO_WASM,
  DRILL_WASM,
  OZ,
  OZ_WASM,
  PRODUCT_WASM,
  defindexAlive,
  demoTerms,
  deployStack,
  ensureFunded,
  fetchPrebuilt,
  gitCommit,
  keyMode,
  loadDeployment,
  ozPair,
  ozRolePair,
  ozStory,
  readWasm,
  repoRoot,
  runnerOp,
  setupDrill,
  setupOzKit,
  sha256Hex,
  sparePair,
  spawnProtected,
  fundRunnerSalt,
  strategyPaused,
  topUp,
  uploadIfMissing,
  wasmSource,
  withVictim,
  writeJson,
  XLM,
  type Stack,
} from "../sdk/src/node/index.js";
import { randomBytes, sha256 } from "../sdk/src/util.js";

const args = new Set(process.argv.slice(2));
const RACE = args.has("--race");
const FULL = args.has("--full");
const PREBUILT = args.has("--prebuilt");
const RACES = Number(process.env.RACES ?? 16);
const RACE_BOUNTY_XLM = Number(process.env.RACE_BOUNTY_XLM ?? 5);
const ROOT = repoRoot();

type Check = { section: string; what: string; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (section: string, what: string, pass: boolean, detail: string) => {
  checks.push({ section, what, pass, detail });
  console.log(`   ${pass ? "PASS" : "FAIL"} ${what}: ${detail}`);
};
const n = (v: bigint) => units(v);

async function main() {
  const t0 = Date.now();
  const bg = new BreakGlass({ rpcUrl: process.env.RPC_URL });
  const book = new Book();
  const timings: Record<string, number> = {};
  const lap = (k: string, since: number) => (timings[k] = Math.round((Date.now() - since) / 100) / 10);

  // ---------- keys ----------
  console.log(`RPC ${bg.rpcUrl}; keys from ${keyMode() === "stellar" ? "the stellar CLI (bg-* identities)" : "memory (throwaway, BG_KEYS=ephemeral)"}`);
  const tk = Date.now();
  const [owner, finder, whitehat, thief] = await Promise.all(["bg-owner", "bg-alice", "bg-whitehat", "bg-thief"].map((a) => ensureFunded(bg, a)));
  // Every run escrows fresh bounties from the owner (about 1,000 XLM for --full and --race together), so an owner
  // key used for many runs and a deploy runs dry: top it up from Friendbot first.
  await topUp(bg, owner, 1_500n, (m) => console.log(`   ${m}`));
  lap("keys", tk);
  bg.viewSource = owner.publicKey();

  // ---------- Wasm ----------
  const tw = Date.now();
  const names = [...PRODUCT_WASM, ...DEMO_WASM, ...(FULL ? [...DRILL_WASM, ...OZ_WASM] : []), COMET];
  let src = wasmSource(ROOT, "build");
  if (PREBUILT) {
    const d = loadDeployment();
    const want: Record<string, string> = {};
    for (const nm of names) {
      if (!d.wasmSha256[nm]) throw new Error(`deployments/testnet.json has no sha256 for ${nm}; the prebuilt path needs a deploy.sh deployment`);
      want[nm] = d.wasmSha256[nm];
    }
    console.log(`== prebuilt Wasm: fetching ${names.length} files by sha256 from testnet`);
    src = await fetchPrebuilt(bg, want, ROOT, (s) => console.log(`   ${s}`));
  }
  const wasm: Record<string, Uint8Array> = Object.fromEntries(names.map((nm) => [nm, readWasm(src, nm)]));
  const EXPLOIT = wasm.exploit_comet;
  const ONE = wasm.exploit_comet_one_round;
  lap("wasm", tw);

  // ---------- stack ----------
  console.log("\n== stack: tokens, code, Launcher, KitFactory, kit, CometKit, Runner");
  const ts = Date.now();
  const deployWasm = Object.fromEntries(Object.entries(wasm).filter(([k]) => !(DRILL_WASM as readonly string[]).includes(k)));
  const s: Stack = await deployStack(bg, owner, deployWasm, book);
  const docHash = sha256(new Uint8Array(readFileSync(join(ROOT, "docs/bounty-terms.md"))));
  const terms = demoTerms(docHash);
  for (const [nm, w] of [["exploit_comet", EXPLOIT], ["exploit_comet_one_round", ONE]] as const) {
    const f = await bg.fundExploit(owner, w, s.tusdc, CAPITAL);
    book.add("fund", "owner", `fund ${nm}'s in-claim address with 2,000 TUSDC`, f);
  }
  lap("stack", ts);

  // ---------- comet: the twin ----------
  console.log("\n== comet: the August attack, for real, on an unprotected twin");
  const tp = Date.now();
  const pair = await sparePair(bg, s, owner, terms, book, "pair");
  const A = s.tusdc;
  const B = s.tblnd;
  const [ta0, tb0] = await bg.sacBalances([{ token: A, holder: pair.twin }, { token: B, holder: pair.twin }]);
  const twinRun = book.add("twin", "thief", "runner.run(exploit_comet, twin) FOR REAL", await bg.send(thief, runnerOp(s.runner, EXPLOIT, pair.twin, pair.twinSalt)));
  const thiefAt = bg.runnerAddress(s.runner, pair.twinSalt);
  const [ta1, tb1, thiefA] = await bg.sacBalances([{ token: A, holder: pair.twin }, { token: B, holder: pair.twin }, { token: A, holder: thiefAt }]);
  check("comet", "twin drained for real (TUSDC falls, TBLND unchanged)", ta1 < ta0 && tb1 === tb0, `TUSDC ${n(ta0)} -> ${n(ta1)} (${n(ta1 - ta0)}), TBLND ${n(tb1)}`);
  check("comet", "the thief is ahead", thiefA > CAPITAL, `+${n(thiefA - CAPITAL)} TUSDC`);
  lap("twin", tp);

  // ---------- protect: arm, freeze, claim ----------
  console.log("\n== protect: freeze first, prove inside the freeze");
  const tr = Date.now();
  const P = pair.protected;
  const probe = await bg.probe(P, EXPLOIT);
  check("protect", "probe (simulated, nothing sent) proves the loss", probe.outcome.paid, `${probe.raw}: ${explainOutcome(probe.outcome)}`);
  // The strongest thief signs his real run against the live pool BEFORE the freeze.
  const stealPrep = await bg.prepare(thief, runnerOp(s.runner, EXPLOIT, P, pair.stealSalt));
  check("protect", "before the freeze the thief's run simulates fine (it would drain the pool)", stealPrep.ok, stealPrep.ok ? "signed, held back" : stealPrep.error);
  const [pa0, pb0] = await bg.sacBalances([{ token: A, holder: P }, { token: B, holder: P }]);
  const [f0, w0] = [await bg.xlmBalance(finder.publicKey()), await bg.xlmBalance(whitehat.publicKey())];
  const tArm = Date.now();
  const armed = await bg.arm(finder, { pool: P, payee: whitehat.publicKey(), wasm: EXPLOIT });
  book.add("arm", "finder", "registry.arm(finder, P, commitment)  [bond 5 XLM, freeze now]", armed);
  const fz = await bg.cometFrozen(P, A, B);
  check("protect", "arm froze the pool at once (Comet's own set_freeze_status)", fz.frozen, `swap simulation: ${fz.error}`);
  const fArm = await bg.xlmBalance(finder.publicKey());
  check("protect", "arm took the bond", f0 - fArm - (armed.feeCharged ?? 0n) === BigInt(5n * XLM), `${n(f0 - fArm - (armed.feeCharged ?? 0n))} XLM`);
  const claim: ClaimResult = await bg.claimArmed(finder, { pool: P, payee: whitehat.publicKey(), wasm: EXPLOIT, salt: armed.salt }, { armedAtLedger: armed.ledger });
  book.add("claim", "finder", "registry.claim_armed(payee = whitehat, padded)", claim);
  timings.freezeToResult = Math.round((Date.now() - tArm) / 100) / 10;
  const o = claim.outcome!;
  const paid1 = o.paid ? o.amount : 0n;
  const bps1 = o.paid ? o.lossBps : 0;
  check("protect", "paid by loss: Paid(bounty x loss / full_at), frozen", o.paid && o.frozen && paid1 === payoutFor(terms.bounty, bps1, terms.fullAtBps), explainOutcome(o));
  check("protect", "the claim proves the same loss the probe simulated", o.paid && probe.outcome.paid && bps1 === probe.outcome.lossBps, `${bps1} bps`);
  const ev = claim.claimed;
  check("protect", "claimed event: kind Armed, code 100000 + loss, paid, frozen", !!ev && ev.kind === "Armed" && ev.code === 100_000 + bps1 && ev.paid === paid1 && ev.frozen, ev ? `code ${ev.code}, paid ${n(ev.paid)}, frozen ${ev.frozen}` : "missing");
  check("protect", "freeze check: the same attack against the frozen pool took nothing (freeze_blocks true)", o.paid && o.freezeBlocks === true && ev?.freezeBlocks === true && probe.outcome.paid && probe.outcome.freezeBlocks === true, `outcome ${o.paid ? o.freezeBlocks : "-"}, event ${ev?.freezeBlocks}, probe ${probe.outcome.paid ? probe.outcome.freezeBlocks : "-"} (freeze check code ${probe.freezeCode})`);
  check("protect", "disarmed event: Proven, bond back to the finder", !!claim.disarmed && claim.disarmed.reason === "Proven" && claim.disarmed.bondTo === finder.publicKey(), claim.disarmed ? `${claim.disarmed.reason}, ${n(claim.disarmed.bond)} XLM to finder` : "missing");
  const w1 = await bg.xlmBalance(whitehat.publicKey());
  check("protect", "the payee received exactly the payout", w1 - w0 === paid1, `+${n(w1 - w0)} XLM`);
  const f1 = await bg.xlmBalance(finder.publicKey());
  check("protect", "the finder got the bond back (paid only fees)", f0 - f1 === (armed.feeCharged ?? 0n) + (claim.feeCharged ?? 0n), `fees ${n(f0 - f1)} XLM`);
  const [pa1, pb1] = await bg.sacBalances([{ token: A, holder: P }, { token: B, holder: P }]);
  check("protect", "protected pool's balances unchanged (the drain ran only in the erased frame)", pa1 === pa0 && pb1 === pb0, `TUSDC ${n(pa1)}, TBLND ${n(pb1)}`);
  check("protect", "still frozen after the claim", (await bg.cometFrozen(P, A, B)).frozen, "swap simulation: #14");
  check("protect", "write-byte pad applied to the claim", (claim.pad?.pad ?? 0) > 0, `simulated ${claim.pad?.simWriteBytes} B + pad ${claim.pad?.pad} B`);
  // The thief sends his pre-signed run now: refused on-chain by Comet's freeze.
  const steal = await bg.submit(stealPrep);
  book.add("steal", "thief", "runner.run(exploit_comet, P) after the freeze (pre-signed)", steal, false);
  const stealSim = await bg.send(thief, runnerOp(s.runner, EXPLOIT, P, pair.stealSalt), { simulateOnly: true });
  const se = parseError(stealSim.error);
  check("protect", "the thief is refused with Comet's error", !steal.ok && !stealSim.ok && se?.kind === "Contract" && se.code === COMET_FROZEN_ERROR, `on-chain: ${steal.error}; simulation: ${stealSim.error}`);
  const [pa2] = await bg.sacBalances([{ token: A, holder: P }]);
  check("protect", "pool still unchanged after the thief", pa2 === pa0, `TUSDC ${n(pa2)}`);
  lap("protect", tr);

  // ---------- oneround: a smaller attack, a smaller reward ----------
  console.log("\n== oneround: the one-round attack pays a different amount");
  const to = Date.now();
  const q = await spawnProtected(bg, s, owner, terms, book, "pool2");
  const probe2 = await bg.probe(q.pool, ONE);
  const armed2 = await bg.arm(finder, { pool: q.pool, payee: whitehat.publicKey(), wasm: ONE });
  book.add("arm2", "finder", "registry.arm(finder, Q, commitment of the one-round attack)", armed2);
  const claim2 = await bg.claimArmed(finder, { pool: q.pool, payee: whitehat.publicKey(), wasm: ONE, salt: armed2.salt }, { armedAtLedger: armed2.ledger });
  book.add("claim2", "finder", "registry.claim_armed(one round)", claim2);
  const o2 = claim2.outcome!;
  check("oneround", "one round pays less than two rounds, both by the formula", o2.paid && o.paid && o2.amount < paid1 && o2.lossBps < bps1 && o2.amount === payoutFor(terms.bounty, o2.lossBps, terms.fullAtBps) && probe2.outcome.paid && probe2.outcome.lossBps === o2.lossBps, `one round ${explainOutcome(o2)} Two rounds: ${n(paid1)} XLM.`);
  lap("oneround", to);

  // ---------- race ----------
  // Race pools escrow a smaller bounty (the outcome of a race does not depend on it; the escrow comes back with
  // withdraw after the notice).
  const raceTerms = { ...terms, bounty: BigInt(RACE_BOUNTY_XLM) * XLM };
  const race: any[] = [];
  const baseline: any[] = [];
  if (RACE) {
    console.log(`\n== race: ${RACES} freeze-first trials (the thief's run is signed before the arm and sent with the reveal; reported, never asserted)`);
    const tR = Date.now();
    for (let i = 1; i <= RACES; i++) {
      const p = await spawnProtected(bg, s, owner, raceTerms, book, `r${i}`);
      const salt = await fundRunnerSalt(bg, s, owner, book, `r${i}`, "fund the thief's Runner salt");
      const pt = await bg.prepare(thief, runnerOp(s.runner, EXPLOIT, p.pool, salt));
      const a = await bg.arm(finder, { pool: p.pool, payee: whitehat.publicKey(), wasm: EXPLOIT });
      book.add(`r${i}`, "finder", "arm", a);
      await bg.waitForLedger((a.ledger ?? 0) + 1);
      const [x0] = await bg.sacBalances([{ token: A, holder: p.pool }]);
      const pc = await bg.prepare(finder, bg.op(bg.registryClient(), "claim_armed", { payee: whitehat.publicKey(), pool: p.pool, wasm: EXPLOIT, salt: a.salt }), { pad: true, decode: (v) => bg.registryClient().spec.funcResToNative("claim_armed", v) });
      const claimFirst = i % 2 === 1;
      const [rc, rt] = claimFirst
        ? await (async () => {
            const c = bg.submit(pc);
            const t = bg.submit(pt);
            return [await c, await t];
          })()
        : await (async () => {
            const t = bg.submit(pt);
            const c = bg.submit(pc);
            return [await c, await t];
          })();
      const [x1] = await bg.sacBalances([{ token: A, holder: p.pool }]);
      const paid = rc.ok && Array.isArray(rc.value) ? rc.value[0] === "Paid" : rc.ok && (rc.value as any)?.tag === "Paid";
      const winner = paid && !rt.ok ? "finder" : rt.ok ? "THIEF" : "neither";
      race.push({ trial: i, sentFirst: claimFirst ? "claim" : "thief", claim: { hash: rc.hash, ledger: rc.ledger, ok: rc.ok }, thief: { hash: rt.hash, ledger: rt.ledger, ok: rt.ok, error: rt.error }, poolUnchanged: x0 === x1, winner });
      console.log(`   race ${String(i).padStart(2)}: sent first ${claimFirst ? "claim" : "thief"}; claim L${rc.ledger} ${rc.ok ? "ok" : rc.error}; thief L${rt.ledger} ${rt.ok ? "DRAINED" : rt.error}; pool ${x0 === x1 ? "unchanged" : "CHANGED"} -> ${winner}`);
    }
    lap("race", tR);
    const wins = race.filter((r) => r.winner === "finder").length;
    console.log(`   the thief's run failed on the frozen pool ${wins} of ${RACES} times; thief won ${race.filter((r) => r.winner === "THIEF").length} (by design: the arm landed first)`);

    // The baseline: the same pre-signed thief against a plain sealed claim with no arm. The commitment is recorded
    // a ledger before (only its hash is public); the reveal and the thief's run are sent together, in alternating
    // order, and the network decides which applies first.
    console.log(`\n== race baseline: ${RACES} plain sealed claims, no arm (the same pre-signed thief, sent with the reveal; reported, never asserted)`);
    const tB = Date.now();
    for (let i = 1; i <= RACES; i++) {
      const p = await spawnProtected(bg, s, owner, raceTerms, book, `b${i}`);
      const salt = await fundRunnerSalt(bg, s, owner, book, `b${i}`, "fund the thief's Runner salt");
      const pt = await bg.prepare(thief, runnerOp(s.runner, EXPLOIT, p.pool, salt));
      const cs = randomBytes(32);
      const c = book.add(`b${i}`, "finder", "commit", await bg.commit(finder, p.pool, bg.commitment(whitehat.publicKey(), p.pool, EXPLOIT, cs)));
      await bg.waitForLedger((c.ledger ?? 0) + 1);
      const [x0] = await bg.sacBalances([{ token: A, holder: p.pool }]);
      const pc = await bg.prepare(finder, bg.op(bg.registryClient(), "claim_sealed", { payee: whitehat.publicKey(), pool: p.pool, wasm: EXPLOIT, salt: cs }), { pad: true, decode: (v) => bg.registryClient().spec.funcResToNative("claim_sealed", v) });
      const claimFirst = i % 2 === 1;
      const [rc, rt] = claimFirst
        ? await (async () => {
            const c = bg.submit(pc);
            const t = bg.submit(pt);
            return [await c, await t];
          })()
        : await (async () => {
            const t = bg.submit(pt);
            const c = bg.submit(pc);
            return [await c, await t];
          })();
      const [x1] = await bg.sacBalances([{ token: A, holder: p.pool }]);
      // claim_sealed returns the Outcome enum (Paid carries bigints): decode it rather than print it raw.
      const oc = rc.ok ? decodeOutcome(rc.value) : undefined;
      const paid = oc?.paid === true;
      const outcome = oc ? `${explainOutcome(oc)} (code ${oc.code})` : rc.error;
      const winner = paid && !rt.ok ? "finder" : rt.ok ? "THIEF" : "neither";
      baseline.push({ trial: i, sentFirst: claimFirst ? "claim" : "thief", claim: { hash: rc.hash, ledger: rc.ledger, ok: rc.ok, outcome }, thief: { hash: rt.hash, ledger: rt.ledger, ok: rt.ok, error: rt.error }, poolUnchanged: x0 === x1, winner });
      console.log(`   baseline ${String(i).padStart(2)}: sent first ${claimFirst ? "claim" : "thief"}; claim L${rc.ledger} ${outcome}; thief L${rt.ledger} ${rt.ok ? "DRAINED" : rt.error}; pool ${x0 === x1 ? "unchanged" : "CHANGED"} -> ${winner}`);
    }
    lap("baseline", tB);
    const bw = baseline.filter((r) => r.winner === "finder").length;
    console.log(`   without an arm the finder won ${bw} of ${RACES}; the thief drained the pool ${baseline.filter((r) => r.winner === "THIEF").length} times`);
  }

  // ---------- drill ----------
  let drill: any;
  if (FULL) {
    console.log("\n== drill: an unmodified DeFindex vault behind our Guard (DeFindex has no bug; the verifier is a tripwire)");
    const tD = Date.now();
    if (!(await defindexAlive(bg))) console.log("   SKIPPED: DeFindex's testnet factory or XLM strategy is gone");
    else {
      const hashes = { floor: sha256Hex(wasm.drill_floor_verifier), exploit: sha256Hex(wasm.drill_exploit_vault) };
      for (const nm of DRILL_WASM) await uploadIfMissing(bg, owner, nm, wasm[nm], book);
      drill = await setupDrill(bg, s, owner, whitehat, hashes, book, docHash);
      const d = new BreakGlass({ rpcUrl: bg.rpcUrl, registry: drill.registry, viewSource: owner.publicKey() });
      const v0 = await bg.balance(s.xlm, drill.vault);
      const sh0 = await bg.balance(drill.vault, drill.exploit);
      const w2 = await bg.xlmBalance(whitehat.publicKey());
      const r = await d.sealedClaimAt(whitehat, { pool: drill.vault, payee: whitehat.publicKey(), exploit: drill.exploit });
      book.add("dfx.8", "finder", "registry.commit(commitment_at)", r.commit);
      book.add("dfx.9", "finder", "registry.claim_sealed_at(vault, drill exploit)", r.claim!);
      const od = r.claim!.outcome!;
      const fees = (r.commit.feeCharged ?? 0n) + (r.claim!.feeCharged ?? 0n);
      check("drill", "claim paid and frozen through the vault's own EmergencyManager role", od.paid && od.frozen, explainOutcome(od));
      check("drill", "the payee received the payout", od.paid && (await bg.xlmBalance(whitehat.publicKey())) - w2 + fees === od.amount, `+${od.paid ? n(od.amount) : 0} XLM before fees`);
      check("drill", "DeFindex's rescue() paused the strategy", (await strategyPaused(bg, drill.vault)) === true, "get_assets()[0].strategies[0].paused = true");
      check("drill", "vault balance and the exploit's shares unchanged (rolled back)", (await bg.balance(s.xlm, drill.vault)) === v0 && (await bg.balance(drill.vault, drill.exploit)) === sh0, `vault ${n(v0)} XLM`);
      const own = await bg.balance(drill.vault, owner.publicKey());
      const wd = await bg.send(owner, new Contract(drill.vault).call("withdraw", ...withdrawArgs(own / 10n, owner.publicKey())));
      book.add("dfx.10", "owner", "vault.withdraw(10% of the depositor's shares) after the freeze", wd);
      check("drill", "depositors can still withdraw after the freeze", wd.ok, wd.ok ? "withdraw ok" : wd.error ?? "");
    }
    lap("drill", tD);
  }

  // ---------- oz ----------
  let oz: any;
  if (FULL) {
    console.log("\n== oz: a share vault on OpenZeppelin Pausable, our Guard as its pauser (the vault has a planted bug)");
    const tZ = Date.now();
    const kit = await setupOzKit(bg, s, owner, { exploit: wasm.exploit_oz_vault, normal: wasm.exploit_oz_normal }, book);
    const ozTerms = { ...terms, bounty: BigInt(OZ.bountyXlm) * XLM };
    const zp = await ozPair(bg, s, kit, owner, ozTerms, { vault: s.hashes.oz_vault, verifier: s.hashes.verifier_vault }, book, "oz");
    oz = { kit: { registry: kit.registry, sandbox: kit.sandbox }, pair: zp, ...(await ozStory(bg, s, kit, zp, { finder, whitehat, thief }, { exploit: wasm.exploit_oz_vault, normal: wasm.exploit_oz_normal }, ozTerms, book, check)) };
    lap("oz", tZ);
    console.log("\n== role: OZ AccessControl, a has_role Guard holding role pauser; the steal takes a position at an unchanged share price");
    const tQ = Date.now();
    const rp = await ozRolePair(bg, s, kit, owner, ozTerms, { roleVault: s.hashes.oz_role_vault, verifier: s.hashes.verifier_vault }, book, "role");
    oz.role = { pair: rp, ...(await ozStory(bg, s, kit, rp, { finder, whitehat, thief }, { exploit: withVictim(wasm.exploit_oz_steal, rp.verifier), normal: wasm.exploit_oz_normal, twinExploit: withVictim(wasm.exploit_oz_steal, owner.publicKey()) }, ozTerms, book, check, true)) };
    lap("role", tQ);
  }

  // ---------- results ----------
  timings.total = Math.round((Date.now() - t0) / 100) / 10;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const failed = checks.filter((c) => !c.pass);
  const result = {
    date: new Date().toISOString(),
    commit: gitCommit(ROOT),
    mode: { prebuilt: PREBUILT, race: RACE, full: FULL, keys: keyMode() },
    rpcUrl: bg.rpcUrl,
    stack: s,
    pair,
    twin: { before: n(ta0), after: n(ta1), thiefProfit: n(thiefA - CAPITAL), tx: twinRun.hash },
    protected: { pool: P, before: n(pa0), after: n(pa1), frozen: true },
    claim: { armTx: armed.hash, tx: claim.hash, lossBps: bps1, paid: n(paid1), code: claim.claimed?.code, frozen: o.frozen, freezeBlocks: o.paid ? o.freezeBlocks : undefined, pad: claim.pad },
    oneRound: { pool: q.pool, armTx: armed2.hash, tx: claim2.hash, lossBps: o2.paid ? o2.lossBps : 0, paid: o2.paid ? n(o2.amount) : "0" },
    steal: { tx: steal.hash, error: stealSim.error },
    race,
    baseline,
    drill,
    oz,
    timings,
    checks,
    rows: book.rows,
    feesXlm: n(book.fees()),
  };
  writeJson(join(ROOT, `target/runs/run-${stamp}.json`), result);
  const link = (h?: string) => (h ? `[${h.slice(0, 10)}...](${bg.explorerTx(h)})` : "-");
  const md = [
    `# Break Glass run ${result.date}`,
    "",
    `Commit ${result.commit ?? "?"}; Wasm ${PREBUILT ? "prebuilt (fetched by hash from testnet)" : "built locally"}; total ${timings.total} s; fees ${result.feesXlm} XLM.`,
    "",
    "| section | check | result | detail |",
    "|---|---|---|---|",
    ...checks.map((c) => `| ${c.section} | ${c.what} | ${c.pass ? "PASS" : "FAIL"} | ${c.detail.replace(/\|/g, "/")} |`),
    ...(race.length ? ["", "## Freeze-first races", "", "| trial | sent first | claim | thief | pool unchanged | winner |", "|---|---|---|---|---|---|", ...race.map((r) => `| ${r.trial} | ${r.sentFirst} | ${link(r.claim.hash)} L${r.claim.ledger} | ${link(r.thief.hash)} L${r.thief.ledger} ${r.thief.ok ? "drained" : "failed"} | ${r.poolUnchanged} | ${r.winner} |`)] : []),
    ...(baseline.length ? ["", "## Baseline races: plain sealed claim, no arm", "", "| trial | sent first | claim | thief | pool unchanged | winner |", "|---|---|---|---|---|---|", ...baseline.map((r) => `| ${r.trial} | ${r.sentFirst} | ${link(r.claim.hash)} L${r.claim.ledger} ${r.claim.outcome} | ${link(r.thief.hash)} L${r.thief.ledger} ${r.thief.ok ? "drained" : "failed"} | ${r.poolUnchanged} | ${r.winner} |`)] : []),
    "",
    "## Steps",
    "",
    "| step | actor | call | result | tx | s |",
    "|---|---|---|---|---|---|",
    ...book.rows.map((r) => `| ${r.step} | ${r.actor} | ${r.what} | ${r.ok ? "ok" : r.error?.replace(/\|/g, "/")} | ${link(r.hash)} | ${(r.ms / 1000).toFixed(1)} |`),
  ].join("\n");
  writeFileSync(join(ROOT, `target/runs/run-${stamp}.md`), md + "\n");
  // Evidence committed with the repository: the fast run's checks and hashes, and the race tallies of both modes.
  const day = result.date.slice(0, 10);
  const txs = book.rows.filter((x) => x.hash).map((x) => ({ step: x.step, actor: x.actor, what: x.what, ok: x.ok, hash: x.hash, ledger: x.ledger, url: bg.explorerTx(x.hash!) }));
  if (!RACE && !FULL && !failed.length) {
    const out = join(ROOT, `deployments/evidence/story-${day}.json`);
    writeJson(out, {
      about: "./run.sh (the fast Comet story) on Stellar testnet: a fresh stack; the August attack drains the unprotected twin for real; the protected pool is armed (frozen at once), paid by the size of its loss and keeps its balance; the thief's run, signed before the arm, is refused with Comet's #14; a one-round exploit is paid a smaller amount. Every hash links to stellar.expert.",
      date: result.date,
      commit: result.commit,
      mode: result.mode,
      timings,
      twin: result.twin,
      protected: result.protected,
      claim: result.claim,
      oneRound: result.oneRound,
      steal: result.steal,
      checks,
      transactions: txs,
      feesXlm: result.feesXlm,
    });
    console.log(`wrote ${out}`);
  }
  if (RACE && !failed.length) {
    const tally = (l: any[]) => ({ trials: l.length, finder: l.filter((r) => r.winner === "finder").length, thief: l.filter((r) => r.winner === "THIEF").length, neither: l.filter((r) => r.winner === "neither").length });
    const out = join(ROOT, `deployments/evidence/race-${day}.json`);
    writeJson(out, {
      about: "The same pre-signed thief (the attack Wasm run for real through the Runner, signed before anything else) sent in the same moment as the finder's reveal, alternating which is sent first. freezeFirst: the finder armed (bond posted, pool frozen) a ledger before the reveal. baseline: a plain sealed claim with no arm (only the commitment hash recorded a ledger before). Each trial is a fresh protected Comet pool.",
      date: result.date,
      commit: result.commit,
      bountyXlm: RACE_BOUNTY_XLM,
      freezeFirst: { tally: tally(race), trials: race },
      baseline: { tally: tally(baseline), trials: baseline },
      timings,
    });
    console.log(`wrote ${out}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed; target/runs/run-${stamp}.md; ${timings.total} s (${Object.entries(timings).map(([k, v]) => `${k} ${v}`).join(", ")})`);
  if (failed.length) process.exit(1);
}

function withdrawArgs(shares: bigint, from: string) {
  return [nativeToScVal(shares, { type: "i128" }), xdr.ScVal.scvVec([nativeToScVal(0n, { type: "i128" })]), nativeToScVal(Address.fromString(from))];
}

main().catch((e) => {
  if (e instanceof FriendbotBusyError) {
    console.error(`\nrun.sh: ${e.message}`);
    process.exit(3);
  }
  console.error(e);
  process.exit(1);
});
