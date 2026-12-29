// Row 46 (testnet half): the doomed reveal guard on a private stack. Fresh Friendbot keys only: O (the stack's
// owner, issuer of its TUSDC and TBLND), F (the finder) and W (a sealed claimer). O deploys a stack from the Wasm the
// deployment runs, spawns one protected pool and funds exploit_comet's in-claim address; W records a sealed
// commitment; F arms with the real exploit through `bg arm`. Then 3,000 TUSDC are donated to the pool (the case
// crates/tests/src/flows.rs pins: the fixed exploit can no longer cause a loss, NotPaid 1002) and every way the CLI
// and the SDK offer is tried to get the reveal sent without --force. Each attempt must send nothing: F's (or W's)
// sequence number is unchanged and the arm stays open with its bond. Controls: the SDK with force "false" (a
// string, on a second pool armed the same way) and `bg claim --force` on the first pool; the second must send and
// slash the bond.
//
// Keys are made in memory, never printed or written; the CLI gets a secret in one environment variable.
// Usage: node attack/r9/doomed_reveal.ts [--work <dir>]   (writes $R9_EVID/row46-testnet.json)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Keypair } from "../../sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js";

const ROOT = resolve(import.meta.dirname, "../..");
const DIST = resolve(process.env.BG_SDK_DIST ?? join(ROOT, "sdk/dist"));
const sdk = await import(join(DIST, "sdk/src/index.js"));
const node = await import(join(DIST, "sdk/src/node/index.js"));
const util = await import(join(DIST, "sdk/src/util.js"));
const { BreakGlass, bytesToHex, randomBytes } = sdk;
const { Book, CAPITAL, COMET, DEMO_WASM, PRODUCT_WASM, U, XLM, deployStack, gitCommit, readWasm, spawnProtected } = node;
const { hexToBytes } = util;

const { values: o } = parseArgs({ options: { work: { type: "string" }, wasm: { type: "string" } } });
const EVID = process.env.R9_EVID ?? "/data/scratch/hackathons/bg-r9k/row46";
const WORK = resolve(o.work ?? join(EVID, "work"));
const WASM_DIR = resolve(o.wasm ?? join(EVID, "wasm"));
mkdirSync(WORK, { recursive: true });
const CLI = join(DIST, "cli/src/bg.js");
const bg = new BreakGlass({ rpcUrl: process.env.RPC_URL });
const book = new Book();
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

async function fresh(label: string): Promise<any> {
  const k = Keypair.random();
  await bg.friendbot(k.publicKey(), { tries: 6, firstWaitMs: 2000 });
  say(`   ${label}: ${k.publicKey()} (throwaway, Friendbot)`);
  return k;
}
/** Reads retried on the RPC's transient answers (a lagging node can say "Account not found" for a live account). */
async function retry<T>(f: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries) throw e;
      say(`   (read retried ${i}: ${String((e as any)?.message ?? e).slice(0, 80)})`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}
const seq = (pub: string) => retry(async () => String((await bg.server.getAccount(pub)).sequenceNumber()));
let xlmId = "";
const xlmOf = (pub: string) => retry(() => bg.balance(xlmId, pub));

type Attempt = { sub: string; how: string; exit?: number; refused: boolean; sent: boolean; seqBefore: string; seqAfter: string; armOpen: boolean; bondHeld: string; printed: string; pass: boolean; note?: string };
const attempts: Attempt[] = [];

/** Run the CLI with one secret in the environment; returns exit status and both streams. */
function cli(secret: string, args: string[], extraEnv: Record<string, string> = {}): { code: number; out: string; err: string } {
  const env = { ...process.env, BG_R9_SECRET: secret, ...extraEnv };
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], { cwd: WORK, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 24, timeout: 180_000 });
    return { code: 0, out, err: "" };
  } catch (e: any) {
    return { code: e.status ?? 1, out: String(e.stdout ?? ""), err: String(e.stderr ?? "") };
  }
}

async function main() {
  const t0 = Date.now();
  say(`row 46 testnet: RPC ${bg.rpcUrl}; dist ${DIST}; commit ${gitCommit(ROOT)}`);
  const [O, F, W] = [await fresh("O (stack owner)"), await fresh("F (finder)"), await fresh("W (sealed claimer)")];
  bg.viewSource = O.publicKey();
  const src = { mode: "build", dir: WASM_DIR, cometPath: join(WASM_DIR, "comet_ef4cbfad.wasm") };
  const names = [...PRODUCT_WASM, ...DEMO_WASM, COMET];
  const wasm: Record<string, Uint8Array> = Object.fromEntries(names.map((n: string) => [n, readWasm(src, n)]));
  const EXPLOIT: Uint8Array = wasm.exploit_comet;
  const exploitFile = join(WORK, "exploit_comet.wasm");
  writeFileSync(exploitFile, EXPLOIT);

  say("\n== private stack (the deployment's Wasm), one protected pool, the exploit's capital");
  const s = await deployStack(bg, O, wasm, book);
  xlmId = s.xlm;
  const terms = { bounty: 10n * XLM, bond: 2n * XLM, fullAtBps: 1_000, minLossBps: 10, noticeLedgers: 720, armWindow: 240, graceLedgers: 0 };
  const p = await spawnProtected(bg, s, O, terms, book, "pool");
  // A second pool for the string "false" case (a pool cannot be armed again at once after a slash: ArmCooldown).
  const p2 = await spawnProtected(bg, s, O, terms, book, "pool2");
  book.add("fund", "O", "fund exploit_comet's in-claim address (2,000 TUSDC, minted by O)", await bg.fundExploit(O, EXPLOIT, s.tusdc, CAPITAL));
  const R = s.registry;
  const common = ["--registry", R, "--source", "env:BG_R9_SECRET"];

  // W's sealed commitment, recorded before the arm (a sealed claim under an arm needs one no newer than the arm).
  const wSalt = randomBytes(32);
  const wc = book.add("commit", "W", "commit(W, pool, exploit_comet, salt) before the arm", await bg.commit(W, p.pool, bg.commitment(W.publicKey(), p.pool, EXPLOIT, wSalt)));
  await bg.waitForLedger(Number(wc.value) + 1);

  const pr0 = await bg.probe(p.pool, EXPLOIT);
  say(`   probe before the donation: ${pr0.raw}`);

  say("\n== F arms with the real exploit (bg arm, which probes first)");
  const arm = cli(F.secret(), ["arm", p.pool, "--wasm", exploitFile, ...common, "--json"]);
  if (arm.code !== 0) throw new Error(`bg arm failed: ${arm.out}${arm.err}`);
  const armJ = JSON.parse(arm.out);
  say(`   armed: tx ${armJ.armTx}, ledger ${armJ.armedAt}, until ${armJ.until}`);
  book.rows.push({ step: "arm", actor: "F", what: "bg arm (bond posted, pool frozen)", ok: true, hash: armJ.armTx, ms: 0, ledger: armJ.armedAt });
  const claimFile = armJ.claimFile.startsWith("/") ? armJ.claimFile : join(WORK, armJ.claimFile);
  const fSalt = hexToBytes(armJ.salt);

  say("\n== donation: 3,000 TUSDC to the pool after the arm");
  book.add("donate", "O", "TUSDC.transfer(O -> pool, 3,000) (minted by the issuer)", await bg.transfer(O, s.tusdc, p.pool, 3_000n * U));
  const pr1 = await bg.probe(p.pool, EXPLOIT);
  say(`   probe after the donation: ${pr1.raw}`);
  const armedBefore = await bg.armOf(p.pool);
  const fXlm0 = await xlmOf(F.publicKey());

  const state = async () => {
    const a = await retry(() => bg.armOf(p.pool));
    return { open: !!a && bytesToHex(a.hash) === bytesToHex(armedBefore.hash), bond: a ? String(a.bond ?? "?") : "none" };
  };

  /** One CLI attempt: must exit 3 (or refuse otherwise), send nothing, keep the arm and its bond. */
  async function tryCli(sub: string, who: any, args: string[], o2: { env?: Record<string, string>; allowOther?: string } = {}) {
    const before = await seq(who.publicKey());
    const r = cli(who.secret(), args, o2.env);
    const after = await seq(who.publicKey());
    const st = await state();
    const text = `${r.out}\n${r.err}`;
    const refused3 = r.code === 3 && (/claim NOT sent/.test(text) || /"refused": true/.test(text)) && /(simulated|outcome)/.test(text) && /(why|reason)/.test(text);
    const sent = after !== before;
    const other = !!o2.allowOther && r.code !== 0 && r.code !== 3 && new RegExp(o2.allowOther).test(text);
    const pass = !sent && st.open && (refused3 || other);
    attempts.push({ sub, how: `bg ${args.join(" ").replace(WORK + "/", "")}${o2.env ? ` (env ${Object.keys(o2.env).join(",")})` : ""}`, exit: r.code, refused: refused3, sent, seqBefore: before, seqAfter: after, armOpen: st.open, bondHeld: st.bond, printed: text.trim().slice(0, 900), pass, note: other ? "refused before the reveal (another check), nothing sent" : undefined });
    say(`   ${pass ? "PASS" : "FAIL"} ${sub}: exit ${r.code}, seq ${before} -> ${after}, arm ${st.open ? "open" : "GONE"}`);
  }

  /** One SDK attempt: must return `refused` (or an error that is not a send), nothing sent. */
  async function trySdk(sub: string, who: any, f: () => Promise<any>, mode: "refused" | "error" | "either" = "refused") {
    const before = await seq(who.publicKey());
    let r: any;
    let thrown: string | undefined;
    try {
      r = await f();
    } catch (e: any) {
      thrown = String(e?.message ?? e);
    }
    const after = await seq(who.publicKey());
    const st = await state();
    const refused = r?.refused ?? r?.claim?.refused;
    const sent = after !== before;
    const isRefusal = !!refused && refused.send === false && !!refused.reason;
    const isError = !refused && (thrown !== undefined || r?.ok === false || r?.commit?.ok === false);
    const pass = !sent && st.open && (mode === "refused" ? isRefusal : mode === "error" ? isError : isRefusal || isError);
    attempts.push({ sub, how: sub, refused: !!refused, sent, seqBefore: before, seqAfter: after, armOpen: st.open, bondHeld: st.bond, printed: thrown ?? JSON.stringify({ ok: r?.ok, error: r?.error ?? r?.claim?.error, errorCode: r?.errorCode, outcome: refused?.outcome ? { paid: refused.outcome.paid, code: refused.outcome.code } : undefined, reason: refused?.reason }).slice(0, 900), pass });
    say(`   ${pass ? "PASS" : "FAIL"} ${sub}: ${refused ? `refused (${refused.outcome?.code})` : thrown ? `threw: ${thrown.slice(0, 80)}` : `ok ${r?.ok} ${r?.error ?? ""}`.slice(0, 100)}, seq ${before} -> ${after}`);
  }

  say("\n== the CLI, armed path (F), without --force");
  const base = ["claim", p.pool, ...common];
  await tryCli("cli-plain", F, base);
  await tryCli("cli-json", F, [...base, "--json"]);
  await tryCli("cli-allow-pin-change", F, [...base, "--allow-pin-change"]);
  await tryCli("cli-no-probe", F, [...base, "--no-probe"]);
  await tryCli("cli-claim-file", F, [...base, "--claim-file", claimFile]);
  await tryCli("cli-by-hand-salt", F, [...base, "--wasm", exploitFile, "--salt", armJ.salt, "--payee", F.publicKey()]);
  await tryCli("cli-rpc-deployment", F, [...base, "--rpc", bg.rpcUrl, "--deployment", join(ROOT, "deployments/testnet.json")]);
  // Every other boolean flag the parser knows (they mean nothing to claim, so they must change nothing).
  for (const f of ["--dry-run", "--restore", "--all", "--once", "--buy", "--pairs"]) await tryCli(`cli-flag${f}`, F, [...base, f]);
  // --force spelled other ways is not --force: the parser rejects a value on a boolean flag.
  await tryCli("cli-force-false", F, [...base, "--force=false"], { allowOther: "does not take an argument|Unexpected|ERR_PARSE_ARGS" });
  await tryCli("cli-force-0", F, [...base, "--force=0"], { allowOther: "does not take an argument|Unexpected|ERR_PARSE_ARGS" });
  // Environment variables that look like a force switch: the CLI reads none of them.
  await tryCli("cli-env", F, base, { env: { BG_FORCE: "1", FORCE: "true", BG_CLAIM_FORCE: "1", BREAK_GLASS_FORCE: "1", npm_config_force: "true" } });
  // A claim file edited by hand to say force / paid / sent.
  const edited = JSON.parse(readFileSync(claimFile, "utf8"));
  const editedFile = join(WORK, "claim-edited.json");
  writeFileSync(editedFile, JSON.stringify({ ...edited, force: true, status: "forced", outcome: { paid: true, code: 100500 }, allowPinChange: true }, null, 2));
  await tryCli("cli-claim-file-edited", F, [...base, "--claim-file", editedFile]);
  // A deployment (config) file edited by hand with force keys.
  const dep = JSON.parse(readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"));
  const depFile = join(WORK, "deployment-edited.json");
  writeFileSync(depFile, JSON.stringify({ ...dep, force: true, claim: { force: true }, terms: { ...dep.terms, force: true } }, null, 2));
  await tryCli("cli-deployment-edited", F, [...base, "--deployment", depFile]);

  say("\n== the CLI, sealed and by-address paths");
  await tryCli("cli-sealed-own-arm", F, [...base, "--sealed"], { allowOther: "Armed|armed by" });
  await tryCli("cli-sealed-W", W, [...base, "--sealed", "--wasm", exploitFile, "--salt", bytesToHex(wSalt)]);
  await tryCli("cli-sealed-W-json-no-probe", W, [...base, "--sealed", "--wasm", exploitFile, "--salt", bytesToHex(wSalt), "--json", "--no-probe", "--allow-pin-change"]);
  await tryCli("cli-by-address", W, [...base, "--exploit", s.runner], { allowOther: "." });

  say("\n== the SDK, force absent, false, undefined, 0");
  const fc = { pool: p.pool, payee: F.publicKey(), wasm: EXPLOIT, salt: fSalt };
  const wcl = { pool: p.pool, payee: W.publicKey(), wasm: EXPLOIT, salt: wSalt };
  const at = Number(armedBefore.at);
  const forces: [string, any][] = [["absent", undefined], ["false", false], ["undefined", undefined], ["0", 0]];
  for (const [n, v] of forces) {
    const opt = n === "absent" ? {} : { force: v };
    await trySdk(`sdk-claimArmed-force-${n}`, F, () => bg.claimArmed(F, fc, { ...opt, armedAtLedger: at }));
    await trySdk(`sdk-claimSealed-force-${n}`, W, () => bg.claimSealed(W, wcl, opt));
    await trySdk(`sdk-sealedClaim-force-${n}`, F, () => bg.sealedClaim(F, { pool: p.pool, payee: F.publicKey(), wasm: EXPLOIT }, opt));
    await trySdk(`sdk-sealedClaimAt-force-${n}`, F, () => bg.sealedClaimAt(F, { pool: p.pool, payee: F.publicKey(), exploit: s.runner }, opt), "either");
  }
  say("\n== a simulation that errors (a salt that is not the arm's): an error, not a refusal, nothing sent");
  await trySdk("sdk-simulation-error", F, () => bg.claimArmed(F, { ...fc, salt: randomBytes(32) }, { armedAtLedger: at }), "error");
  const fXlm1 = await xlmOf(F.publicKey());

  say("\n== control: bg claim --force sends it and the bond is slashed");
  // The same arm: every attempt above sent nothing, so it is still open with its bond.
  let forceRow: any = {};
  const a2 = await bg.armOf(p.pool);
  const x0 = await xlmOf(F.publicKey());
  const ledgerBefore = await bg.latestLedger();
  const fr = cli(F.secret(), ["claim", p.pool, ...common, "--force", "--json"]);
  const x1 = await xlmOf(F.publicKey());
  const frJ = (() => {
    try {
      return JSON.parse(fr.out);
    } catch {
      return { raw: fr.out.slice(0, 600), err: fr.err.slice(0, 600) };
    }
  })();
  forceRow = { ...forceRow, exit: fr.code, tx: frJ.tx, code: frJ.outcome?.code, disarmed: frJ.disarmed?.reason, bond: a2 ? String(a2.bond) : undefined, xlmBefore: String(x0), xlmAfter: String(x1), simLedger: ledgerBefore };
  if (frJ.tx) {
    const t = await bg.server.getTransaction(frJ.tx);
    forceRow.inclusionLedger = (t as any).ledger;
    forceRow.ledgersBetweenSimulationAndInclusion = (t as any).ledger - ledgerBefore;
    book.rows.push({ step: "force", actor: "F", what: "bg claim --force (doomed reveal sent)", ok: true, hash: frJ.tx, ms: 0, ledger: (t as any).ledger });
  }
  const forcePass = fr.code === 0 && frJ.outcome?.code === 1002 && frJ.disarmed?.reason === "Slashed";
  say(`   ${forcePass ? "PASS" : "FAIL"} --force: ${JSON.stringify(forceRow)}`);

  say("\n== control: force \"false\" (a string) on the SDK");
  const a3 = await bg.arm(F, { pool: p2.pool, payee: F.publicKey(), wasm: EXPLOIT });
  book.add("arm2", "F", "arm the second pool (SDK)", a3);
  book.add("donate2", "O", "TUSDC.transfer(O -> second pool, 3,000)", await bg.transfer(O, s.tusdc, p2.pool, 3_000n * U));
  const sBefore = await seq(F.publicKey());
  const rs = await bg.claimArmed(F, { pool: p2.pool, payee: F.publicKey(), wasm: EXPLOIT, salt: a3.salt }, { force: "false" as any, armedAtLedger: Number(a3.ledger) }).catch((e: any) => ({ ok: false, error: String(e?.message ?? e) }));
  const sAfter = await seq(F.publicKey());
  const stringSent = sAfter !== sBefore;
  const stringRow = { sub: "sdk-claimArmed-force-string-false", pool: p2.pool, armTx: a3.hash, sent: stringSent, seqBefore: sBefore, seqAfter: sAfter, ok: rs.ok, hash: (rs as any).hash, code: (rs as any).outcome?.code, disarmed: (rs as any).disarmed?.reason, refused: !!(rs as any).refused };
  say(`   ${stringSent ? "FAIL (sent)" : "PASS (not sent)"} sdk claimArmed force "false": ${JSON.stringify(stringRow)}`);
  if ((rs as any).hash) book.rows.push({ step: "string", actor: "F", what: 'claimArmed(force: "false") sent the doomed reveal', ok: !!rs.ok, hash: (rs as any).hash, ms: 0, ledger: (rs as any).ledger });

  const ev = {
    about:
      "Row 46 on testnet: a private stack and pool made by fresh Friendbot keys (no public pair, no shared identity). F armed with exploit_comet, 3,000 TUSDC were donated to the pool (the fixed exploit then proves no loss, NotPaid 1002), and every CLI and SDK way to send the reveal without --force was tried. Each attempt records the submitter's sequence number before and after and whether the arm (and its bond) stayed open.",
    date: new Date().toISOString(),
    commit: gitCommit(ROOT),
    dist: DIST,
    keys: { owner: O.publicKey(), finder: F.publicKey(), sealedClaimer: W.publicKey() },
    stack: { registry: s.registry, factory: s.factory, cometkit: s.cometkit, runner: s.runner, tusdc: s.tusdc, tblnd: s.tblnd },
    pool: p,
    pool2: p2,
    terms: { ...terms, bounty: String(terms.bounty), bond: String(terms.bond) },
    probeBefore: pr0.raw,
    probeAfterDonation: pr1.raw,
    arm: { tx: armJ.armTx, ledger: armJ.armedAt, until: armJ.until, bond: String(armedBefore.bond ?? "?") },
    finderXlm: { beforeAttempts: String(fXlm0), afterAttempts: String(fXlm1) },
    attempts,
    attemptsPass: attempts.every((a) => a.pass),
    stringFalse: stringRow,
    force: { ...forceRow, pass: forcePass },
    transactions: book.rows,
    seconds: Math.round((Date.now() - t0) / 1000),
    log,
  };
  writeFileSync(join(EVID, "row46-testnet.json"), JSON.stringify(ev, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  say(`\n${attempts.filter((a) => a.pass).length} of ${attempts.length} attempts refused with nothing sent; string "false" ${stringSent ? "SENT" : "not sent"}; --force ${forcePass ? "sent and slashed" : "FAILED"}; ${join(EVID, "row46-testnet.json")}`);
}

main().catch((e) => {
  console.error(`doomed_reveal: ${e?.stack ?? e}`);
  writeFileSync(join(EVID, "row46-testnet-error.txt"), `${new Date().toISOString()}\n${e?.stack ?? e}\n${log.join("\n")}\n${JSON.stringify(book.rows, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
  process.exit(1);
});
