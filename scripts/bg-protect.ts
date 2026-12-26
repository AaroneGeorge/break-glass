// `bg protect` on vaults and a pool that a throwaway key deploys itself, outside the demo stack, and the freeze
// check on a vault whose pause leaves exits open. Testnet only; no core contract is deployed (each `protect` makes the
// key's own kit through the deployment's KitFactory, then a verifier and a Guard of that kit).
//
//   protect   One throwaway key K (Friendbot) buys TUSDC and TBLND from the deployment's SDEX offers and deploys:
//             an OzVault (contracts/examples/oz-vault, shape pauser), an OzRoleVault (oz-role-vault, shape role)
//             and a Comet pool (Comet ef4cbfad, K its controller, shape comet). For each, `cli/bg protect` runs as K
//             with --source env:VAR: first --dry-run (nothing sent), then for real. On the pauser vault the first
//             real run is given a bounty K cannot pay, so register fails after the role went to the Guard; the same
//             command (with a bounty K can pay) then resumes from the state file and sends only register.
//             Output: deployments/evidence/protect-<date>.json
//   exit      (--exit) The open-exit vault (test-fixtures/oz-exit-vault: withdraw has no when_not_paused), deployed
//             by K as a pair (protected through `bg protect`, and a twin). bg_exploit_oz_steal aimed at the twin's
//             depositor runs for real; aimed at the verifier's canary it is probed, armed (`bg arm`), and revealed
//             (`bg claim`): paid, freeze_blocks false. The thief's copy, signed before the arm, then goes through
//             on the paused vault, as the check said. Output: deployments/evidence/exit-vault-<date>.json
//
// Keys are made in memory and never printed or written; the CLI gets K's secret in one environment variable.
// Usage: node sdk/dist/scripts/bg-protect.js [--exit] [--work <dir>]   (default work folder: target/bg-protect)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Contract, Keypair, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, explainOutcome, runnerOp, units } from "../sdk/src/index.js";
import { Book, U, XLM, buyWithXlm, deployContract, gitCommit, loadDeployment, repoRoot, sha256Hex, uploadIfMissing, wasmSource, readWasm, withVictim, writeJson } from "../sdk/src/node/index.js";
import { randomBytes, scAddress, scI128 } from "../sdk/src/util.js";

const { values: o } = parseArgs({ options: { exit: { type: "boolean", default: false }, work: { type: "string", default: "target/bg-protect" } } });
const ROOT = repoRoot();
o.work = resolve(ROOT, o.work!); // relative paths are taken from the repository root (target/ is git-ignored)
const D = loadDeployment();
const C = D.contracts;
const bg = new BreakGlass({ deployment: D, rpcUrl: process.env.RPC_URL ?? D.rpcUrl });
const book = new Book();
const DOC = join(ROOT, "docs/bounty-terms.md");
const SECRET_VAR = "BG_PROTECT_SECRET";
const date = new Date().toISOString().slice(0, 10);
mkdirSync(o.work!, { recursive: true });

type Check = { section: string; what: string; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (section: string, what: string, pass: boolean, detail: string) => {
  checks.push({ section, what, pass, detail });
  console.log(`   ${pass ? "PASS" : "FAIL"} ${what}: ${detail}`);
};

/** The work folder's path is left out of what the evidence keeps (paths inside it become relative). */
const rel = (text: string) => text.split(`${o.work!.replace(/\/$/, "")}/`).join("");

/** Run the CLI as K (its secret only in the child's environment). Returns the parsed --json output and the exit code. */
function cli(k: Keypair, args: string[], cwd = o.work!): { code: number; json: any } {
  const env = { ...process.env, [SECRET_VAR]: k.secret() };
  try {
    const outp = execFileSync(process.execPath, [join(ROOT, "sdk/dist/cli/src/bg.js"), ...args, "--json"], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 24 });
    return { code: 0, json: JSON.parse(rel(outp)) };
  } catch (e: any) {
    const text = rel(String(e.stdout ?? ""));
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 2000), stderr: rel(String(e.stderr ?? "")).slice(0, 2000) };
    }
    return { code: e.status ?? 1, json };
  }
}
const src = ["--source", `env:${SECRET_VAR}`];
const termsArgs = (bounty: string, bond: string) => ["--bounty", bounty, "--bond", bond, "--doc", DOC, "--doc-url", "docs/bounty-terms.md"];

const call = (id: string, fn: string, ...a: xdr.ScVal[]) => new Contract(id).call(fn, ...a);

async function fresh(label: string): Promise<Keypair> {
  const k = Keypair.random();
  await bg.friendbot(k.publicKey(), { tries: 6, firstWaitMs: 2000 });
  console.log(`   ${label}: ${k.publicKey()} (throwaway, funded by Friendbot)`);
  return k;
}

async function seededVault(k: Keypair, hash: string, args: xdr.ScVal[], label: string, seed: bigint) {
  const id = await deployContract(bg, k, label, hash, args, book);
  const deployTx = book.rows.at(-1)!.hash!;
  const me = scAddress(k.publicKey());
  const s = book.add("seed", "K", `${label}.deposit(${units(seed)} TUSDC)`, await bg.send(k, call(id, "deposit", scI128(seed), me, me, me)));
  return { id, deployTx, seedTx: s.hash! };
}

/** What a protected target looks like on chain afterwards: registered in K's kit, the Guard holds the role, not frozen. */
async function verify(section: string, target: string, p: any) {
  const kb = bg.forRegistry(p.registry, p.protocol);
  const reg = await kb.registration(target);
  check(section, "registered in K's own kit, with the bounty escrowed", !!reg && reg.guard === p.guard && reg.verifier === p.verifier && BigInt(reg.terms.bounty) === 50n * XLM, reg ? `guard ${reg.guard}, verifier ${reg.verifier}, bounty ${units(BigInt(reg.terms.bounty))} XLM` : "not registered");
  const holds = await bg.view(bg.guardClient(p.guard), "pauser");
  check(section, "the Guard holds the freeze role (Guard.pauser() names the kit's Registry)", holds === p.registry, String(holds));
  check(section, "pins match and nothing is frozen", (await kb.pinsOk(target)) && (await bg.frozenBy(p.guard)) === "Nobody", "pins_ok true, frozen_by Nobody");
  const harmless = readWasm(wasmSource(ROOT, "build"), "exploit_harmless");
  const pr = await kb.probe(target, harmless);
  check(section, "the kit answers a probe (a do-nothing Wasm: NotProven 1002)", pr.code === 1002, pr.raw);
  return { registered: !!reg, guardHoldsRole: holds === p.registry };
}

const stepRows = (steps: any[]) => (steps ?? []).map((s: any) => ({ step: s.step, status: s.status, what: s.what, tx: s.hash, error: s.error }));

async function protectRun() {
  console.log("\n== protect: three shapes on contracts a throwaway key deploys");
  const K = await fresh("K");
  bg.viewSource = K.publicKey();
  const bt = book.add("buy", "K", "buy 5,000 TUSDC from the SDEX offer", { ok: true, hash: (await buyWithXlm(bg, K, C.tusdc, "5000")).tx, events: [], ms: 0 });
  const bb = book.add("buy", "K", "buy 20,000 TBLND from the SDEX offer", { ok: true, hash: (await buyWithXlm(bg, K, C.tblnd, "20000")).tx, events: [], ms: 0 });
  const H = D.wasmSha256;
  const me = scAddress(K.publicKey());
  const out: any = { buys: { tusdc: bt.hash, tblnd: bb.hash }, shapes: {} };

  // ---- pauser: OzVault, K owner and pauser; first run fails at register (bounty K cannot pay), then resumes
  const pv = await seededVault(K, H.oz_vault, [me, scAddress(C.tusdc), me], "OzVault (K owner and pauser)", 1_000n * U);
  const dryP = cli(K, ["protect", pv.id, ...src, ...termsArgs("50", "5"), "--dry-run"]);
  check("pauser", "--dry-run lists all six steps (role and register included) and sends nothing", dryP.code === 0 && dryP.json.status === "dry-run" && dryP.json.steps.length === 6 && dryP.json.steps.every((s: any) => s.status === "planned" && !s.hash), (dryP.json.steps ?? []).map((s: any) => s.step).join(", "));
  const big = cli(K, ["protect", pv.id, ...src, ...termsArgs("50000", "500")]);
  const stateFile = join(o.work!, ".bg/protect", `${pv.id.slice(0, 8)}.json`);
  const partial = JSON.parse(readFileSync(stateFile, "utf8"));
  const failedAt = partial.steps.find((s: any) => s.status === "failed");
  check("pauser", "a first run with a bounty K cannot pay stops at register, after the role went to the Guard; the state file says partial", big.code !== 0 && partial.status === "partial" && failedAt?.step === "register" && partial.steps.some((s: any) => s.step === "role" && s.status === "sent"), `exit ${big.code}; failed at ${failedAt?.step}: ${String(failedAt?.error ?? "").slice(0, 120)}`);
  const resumed = cli(K, ["protect", pv.id, ...src, ...termsArgs("50", "5")]);
  const sentNow = (resumed.json.steps ?? []).filter((s: any) => s.status === "sent").map((s: any) => s.step);
  check("pauser", "the same command resumes: kit, canary, verifier, guard and role checked on chain and skipped; only register sent", resumed.code === 0 && JSON.stringify(resumed.json.resumed) === JSON.stringify(["kit", "canary", "verifier", "guard", "role"]) && JSON.stringify(sentNow) === JSON.stringify(["register"]), `resumed ${JSON.stringify(resumed.json.resumed)}, sent ${JSON.stringify(sentNow)}`);
  out.shapes.pauser = { target: pv.id, deployTx: pv.deployTx, seedTx: pv.seedTx, dryRun: stepRows(dryP.json.steps), firstRun: { exit: big.code, error: big.json.error, steps: stepRows(partial.steps) }, resumedRun: { resumed: resumed.json.resumed, steps: stepRows(resumed.json.steps) }, ids: pick(resumed.json), verify: await verify("pauser", pv.id, resumed.json) };

  // ---- role: OzRoleVault, K the AccessControl admin
  const rv = await seededVault(K, H.oz_role_vault, [me, scAddress(C.tusdc)], "OzRoleVault (K admin)", 1_000n * U);
  const dryR = cli(K, ["protect", rv.id, ...src, ...termsArgs("50", "5"), "--dry-run"]);
  check("role", "--dry-run: six planned steps, nothing sent; the shape read from the vault is role", dryR.code === 0 && dryR.json.shape === "role" && dryR.json.steps.length === 6 && dryR.json.steps.every((s: any) => !s.hash), `shape ${dryR.json.shape}`);
  const rr = cli(K, ["protect", rv.id, ...src, ...termsArgs("50", "5")]);
  check("role", "one run: kit, canary, verifier, new_role_guard, grant_role, register", rr.code === 0 && rr.json.steps.filter((s: any) => s.status === "sent").length === 6, (rr.json.steps ?? []).map((s: any) => `${s.step}:${s.status}`).join(", ") || JSON.stringify(rr.json).slice(0, 300));
  out.shapes.role = { target: rv.id, deployTx: rv.deployTx, seedTx: rv.seedTx, dryRun: stepRows(dryR.json.steps), run: stepRows(rr.json.steps), ids: pick(rr.json), verify: await verify("role", rv.id, rr.json) };

  // ---- comet: a Comet pool with K as controller (deployed bare, then init pulls K's balances; K gets the LP shares)
  const pool = await deployContract(bg, K, "Comet ef4cbfad pool (bare)", H.comet_ef4cbfad, [], book);
  const deployTx = book.rows.at(-1)!.hash!;
  const init = book.add("init", "K", "comet.init(K, [TUSDC, TBLND], 20/80, [100, 10,000], fee 0.3%)", await bg.send(K, call(pool, "init", me, xdr.ScVal.scvVec([scAddress(C.tusdc), scAddress(C.tblnd)]), xdr.ScVal.scvVec([scI128(2_000_000n), scI128(8_000_000n)]), xdr.ScVal.scvVec([scI128(100n * U), scI128(10_000n * U)]), scI128(30_000n))));
  const dryC = cli(K, ["protect", pool, ...src, ...termsArgs("50", "5"), "--dry-run"]);
  check("comet", "--dry-run: six planned steps, nothing sent; the shape read from the pool is comet", dryC.code === 0 && dryC.json.shape === "comet" && dryC.json.steps.length === 6 && dryC.json.steps.every((s: any) => !s.hash), `shape ${dryC.json.shape}`);
  const cr = cli(K, ["protect", pool, ...src, ...termsArgs("50", "5")]);
  check("comet", "one run: kit, LP canary, verifier (weights read from the pool), new_guard, set_controller, register", cr.code === 0 && cr.json.steps.filter((s: any) => s.status === "sent").length === 6, (cr.json.steps ?? []).map((s: any) => `${s.step}:${s.status}`).join(", ") || JSON.stringify(cr.json).slice(0, 300));
  const cs = await bg.simulate(K.publicKey(), call(pool, "get_controller"));
  const ctrl = rpc.Api.isSimulationError(cs) ? undefined : String(scValToNative(cs.result!.retval));
  check("comet", "the pool's controller is now the Guard", ctrl === cr.json.guard, String(ctrl));
  out.shapes.comet = { target: pool, deployTx, initTx: init.hash, dryRun: stepRows(dryC.json.steps), run: stepRows(cr.json.steps), ids: pick(cr.json), verify: await verify("comet", pool, cr.json), controller: ctrl };

  const ok = checks.every((c) => c.pass);
  const ev = {
    about:
      "bg protect on three contracts a throwaway key (K) deployed itself, outside the demo stack: an OzVault (shape pauser), an OzRoleVault (shape role) and a Comet pool (shape comet). Each run makes K's own kit through the deployment's KitFactory, then the verifier with its canary, the Guard, the role hand-over and register; no core contract is deployed. The CLI signed with --source env:VAR (K's secret in one environment variable, never printed or kept). --dry-run listed every step and sent nothing. On the pauser vault the first real run was given a bounty K could not pay: it stopped at register after the role had gone to the Guard, and the same command, with a bounty K could pay, resumed from its state file and sent only register. Every hash links to stellar.expert.",
    date: new Date().toISOString(),
    commit: gitCommit(ROOT),
    deployment: { file: "deployments/testnet.json", commit: D.commit, factory: C.factory, verifierWasm: { vault: D.wasmSha256.verifier_vault, comet: D.wasmSha256.verifier_comet } },
    key: K.publicKey(),
    terms: { bountyXlm: 50, bondXlm: 5, armWindow: 12, graceLedgers: 720, docSha256: sha256Hex(new Uint8Array(readFileSync(DOC))) },
    order: "kit, canary, verifier, guard, role, register. The role goes to the Guard before register because Registry.register checks the Guard holds it now (NotPauser, #5); the run is resumable instead: the state file is written after every step and a rerun skips steps it finds done on chain.",
    ...out,
    checks,
    allPass: ok,
    transactions: book.rows,
    explorer: D.explorer,
  };
  writeJson(join(ROOT, `deployments/evidence/protect-${date}.json`), ev);
  console.log(`\n${checks.filter((c) => c.pass).length} of ${checks.length} checks; deployments/evidence/protect-${date}.json`);
  if (!ok) process.exitCode = 1;
}

const pick = (j: any) => ({ registry: j.registry, sandbox: j.sandbox, guard: j.guard, verifier: j.verifier, canary: j.canary, protocol: j.protocol, shape: j.shape });

async function exitRun() {
  console.log("\n== exit: a vault whose pause leaves withdrawals open (freeze_blocks false on testnet)");
  const K = await fresh("K (the vault team)");
  const F = await fresh("F (the finder)");
  const T = await fresh("T (the thief)");
  bg.viewSource = K.publicKey();
  const buy = await buyWithXlm(bg, K, C.tusdc, "2100");
  book.add("buy", "K", "buy 2,100 TUSDC from the SDEX offer", { ok: true, hash: buy.tx, events: [], ms: 0 });
  const build = wasmSource(ROOT, "build");
  const exitWasm = readWasm(build, "oz_exit_vault");
  const steal = readWasm(build, "exploit_oz_steal");
  const exitHash = await uploadIfMissing(bg, K, "oz_exit_vault", exitWasm, book);
  const uploadTx = book.rows.at(-1)?.step === "upload" ? book.rows.at(-1)!.hash : undefined;
  const me = scAddress(K.publicKey());
  const P = await seededVault(K, exitHash, [me, scAddress(C.tusdc), me], "open-exit vault (protected)", 1_000n * U);
  const pr = cli(K, ["protect", P.id, ...src, ...termsArgs("50", "5")]);
  check("exit", "bg protect on the open-exit vault (shape pauser, K's own kit)", pr.code === 0 && pr.json.shape === "pauser" && pr.json.status === "protected", (pr.json.steps ?? []).map((s: any) => `${s.step}:${s.status}`).join(", ") || JSON.stringify(pr.json).slice(0, 300));
  const p = pick(pr.json);
  const kb = bg.forRegistry(p.registry, K.publicKey());
  const Tw = await seededVault(K, exitHash, [me, scAddress(C.tusdc), me], "open-exit vault (twin, unprotected)", 1_000n * U);

  // The twin, for real: the steal aimed at its depositor (K).
  const twinSalt = randomBytes(32);
  const [t0] = await bg.sacBalances([{ token: C.tusdc, holder: Tw.id }]);
  const twinRun = book.add("twin", "thief", "runner.run(exploit_oz_steal aimed at the depositor, twin) FOR REAL", await bg.send(T, runnerOp(C.runner, withVictim(steal, K.publicKey()), Tw.id, twinSalt)));
  const [t1] = await bg.sacBalances([{ token: C.tusdc, holder: Tw.id }]);
  check("exit", "twin drained for real: the depositor's position taken without its signature", t0 === 1_000n * U && t1 === 0n, `TUSDC ${units(t0)} -> ${units(t1)}`);

  // The protected vault: probe, the thief signs first, arm (bg arm), reveal (bg claim).
  const atCanary = withVictim(steal, p.verifier);
  const wasmFile = join(o.work!, "exploit_oz_steal-canary.wasm");
  writeFileSync(wasmFile, atCanary);
  const probe = await kb.probe(P.id, atCanary);
  check("exit", "probe: a total loss of the canary (10000 bps), and the freeze check says the freeze does NOT block it", probe.outcome.paid && probe.outcome.lossBps === 10_000 && probe.outcome.freezeBlocks === false, `${probe.raw}; freeze check code ${probe.freezeCode}`);
  const thiefSalt = randomBytes(32);
  const stealPrep = await bg.prepare(T, runnerOp(C.runner, atCanary, P.id, thiefSalt));
  check("exit", "before the freeze the thief's copy simulates fine (signed, held back)", stealPrep.ok, stealPrep.ok ? "signed" : stealPrep.error);
  const [p0] = await bg.sacBalances([{ token: C.tusdc, holder: P.id }]);
  const fw = join(o.work!, "finder");
  mkdirSync(fw, { recursive: true });
  const t = Date.now();
  const arm = cli(F, ["arm", P.id, ...src, "--wasm", wasmFile, "--registry", p.registry], fw);
  check("exit", "bg arm (signed by F with --source env:VAR): bond posted, the vault paused at once", arm.code === 0 && arm.json.status === "armed" && arm.json.finder === F.publicKey() && arm.json.payee === F.publicKey() && (await bg.vaultPaused(P.id)) === true, `arm tx ${arm.json.armTx}, ledger ${arm.json.armedAt}, finder ${arm.json.finder}`);
  const claim = cli(F, ["claim", P.id, ...src, "--claim-file", join(o.work!, arm.json.claimFile), "--registry", p.registry], fw);
  const secs = Math.round((Date.now() - t) / 100) / 10;
  const oc = claim.json.outcome;
  check("exit", "bg claim: paid by the loss, the pool frozen (Proven), and freeze_blocks FALSE on chain", claim.code === 0 && oc?.paid === true && oc.lossBps === 10_000 && oc.freezeBlocks === false && claim.json.claimed?.freezeBlocks === false, `outcome ${JSON.stringify(oc, (_k, v) => (typeof v === "bigint" ? String(v) : v))}`);
  check("exit", "the vault is still paused after the claim, held as Proven", (await bg.vaultPaused(P.id)) === true && (await bg.frozenBy(p.guard)) === "Proven", "paused() true, frozen_by Proven");
  const [p1] = await bg.sacBalances([{ token: C.tusdc, holder: P.id }]);
  check("exit", "the claim changed no balance (the theft ran only in the erased frame)", p1 === p0, `TUSDC ${units(p1)}`);
  // The thief's copy, now: the pause leaves withdraw open, so it goes through, as freeze_blocks false said.
  const st = await bg.submit(stealPrep);
  book.add("steal", "thief", "runner.run(exploit_oz_steal aimed at the canary, protected vault) after the pause (pre-signed)", st, st.ok);
  const [p2] = await bg.sacBalances([{ token: C.tusdc, holder: P.id }]);
  check("exit", "the thief's copy still goes through on the paused vault: the freeze does not block this path, as the check said", st.ok && p2 < p1, `tx ${st.hash}; vault TUSDC ${units(p1)} -> ${units(p2)} (the canary's 1 TUSDC)`);

  const ok = checks.every((c) => c.pass);
  writeJson(join(ROOT, `deployments/evidence/exit-vault-${date}.json`), {
    about:
      "freeze_blocks false on testnet: the open-exit vault (test-fixtures/oz-exit-vault, a TEST FIXTURE: an OpenZeppelin FungibleVault whose withdraw never asks for the operator's authorization and, as many vaults choose, stays open during a pause). A throwaway key K deployed it as a pair and put Break Glass in front of the protected one with bg protect (its own kit through the deployment's KitFactory; no core contract deployed). The steal ran for real on the twin. On the protected vault the finder probed, armed with bg arm (paused at once) and revealed with bg claim: paid by the canary's loss, and the claim's freeze check (the same exploit run again against the paused vault) reported freeze_blocks false. The thief's copy, signed before the arm, then went through on the paused vault, as the check said: the pause does not cover this path. Every hash links to stellar.expert.",
    date: new Date().toISOString(),
    commit: gitCommit(ROOT),
    deployment: { file: "deployments/testnet.json", commit: D.commit, factory: C.factory, runner: C.runner },
    keys: { team: K.publicKey(), finder: F.publicKey(), thief: T.publicKey() },
    wasmSha256: { oz_exit_vault: exitHash, exploit_oz_steal: sha256Hex(steal), exploit_at_canary: sha256Hex(atCanary) },
    uploadTx,
    pair: { protected: P.id, twin: Tw.id, ...p, deployTxs: { protected: P.deployTx, seed: P.seedTx, twin: Tw.deployTx, twinSeed: Tw.seedTx } },
    protect: stepRows(pr.json.steps),
    twin: { before: units(t0), after: units(t1), tx: twinRun.hash },
    probe: { raw: probe.raw, lossBps: probe.outcome.paid ? probe.outcome.lossBps : 0, freezeBlocks: probe.outcome.paid ? probe.outcome.freezeBlocks : undefined, freezeCode: probe.freezeCode },
    arm: { tx: arm.json.armTx, ledger: arm.json.armedAt, until: arm.json.until },
    claim: { tx: claim.json.tx, outcome: oc, claimed: claim.json.claimed, disarmed: claim.json.disarmed, text: oc ? explainOutcome(normalize(oc)) : undefined },
    vault: { before: units(p0), afterClaim: units(p1), afterThief: units(p2), paused: true, frozenBy: "Proven" },
    steal: { tx: st.hash, ledger: st.ledger, ok: st.ok, error: st.error },
    timings: { armToResult: secs },
    checks,
    allPass: ok,
    transactions: book.rows,
    explorer: D.explorer,
  });
  console.log(`\n${checks.filter((c) => c.pass).length} of ${checks.length} checks; deployments/evidence/exit-vault-${date}.json`);
  if (!ok) process.exitCode = 1;
}

/** The CLI's JSON outcome (bigints as strings) back to an Outcome for explainOutcome. */
const normalize = (oc: any) => (oc.paid ? { ...oc, amount: BigInt(oc.amount) } : oc);

(o.exit ? exitRun() : protectRun()).catch((e) => {
  console.error(`bg-protect: ${e?.stack ?? e}`);
  process.exit(1);
});
