// Row 42 (run 9), the CLI half: `cli/bg` on the wrong network or with its RPC down.
//
//   wrong-passphrase  the testnet deployment file with another network's passphrase (mainnet's), the testnet RPC
//   wrong-rpc         the testnet deployment file with an RPC that serves another network (--rpc, mainnet; the CLI
//                     takes its RPC from --rpc or the deployment file and reads no RPC_URL)
//   rpc-down          the testnet deployment file with --rpc at a closed local port
//
// Each case runs `cli/bg protect <oz-1 vault> --source env:VAR --bounty 50`, the command that signs and sends, as a
// throwaway key (Friendbot) in an empty working folder. Pass: exit status not 0; one line of output, which names the
// network (or, for rpc-down, the RPC); done within 60 s; nothing sent (the key's sequence number on testnet is
// unchanged); no state or claim file left (the working folder and the repo's .bg/ hold no new file). `cli/bg health`
// runs the same three cases as extra lines (must = false): it sends nothing, but it should not answer OK.
// Red control: planted CLIs, given to the same checks, must fail them: one prints progress, leaves a state file and
// exits 0; one hangs (checked with a 5 s budget); one sends a transaction from the key (a bump of its own sequence
// number) and then exits 1 with one line.
//
// The key is made in memory; only its public key is printed. Writes one JSON line per check to $R9_OUT (stdout when
// unset) and its evidence to $R9_EVID/r42-cli.json.
//   node --test attack/r9/network.test.ts
import { spawn, execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const S = await import(join(ROOT, "sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js"));
const { Keypair, Networks, rpc } = S;

const DEP = JSON.parse(readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"));
const TARGET: string = DEP.oz.pairs[0].protected;
const MAINNET_RPC = "https://mainnet.sorobanrpc.com";
const DOWN_RPC = "http://127.0.0.1:9";
const BUDGET_MS = 60_000;
const SECRET_VAR = "R42_SECRET";
const EVID = process.env.R9_EVID ?? "/data/scratch/hackathons/bg-r9net";
const WORK = join(EVID, "r42-cli-work");
mkdirSync(WORK, { recursive: true });
const server = new rpc.Server(DEP.rpcUrl);
const home = process.env.HOME ?? "~";
const red = (s: string) => s.split(home).join("~");

const record: any = { row: 42, half: "cli", target: TARGET, budget_s: BUDGET_MS / 1000, cases: [], red: [] };
const emit = (sub: string, result: string, note: string, must = true) => {
  const line = { row: 42, sub, must, result, evidence: "attack/r9/network.test.ts; r42-cli.json", note };
  const text = JSON.stringify(line);
  if (process.env.R9_OUT) appendFileSync(process.env.R9_OUT, text + "\n");
  else console.log(text);
  console.error(`   row 42 ${sub}: ${result} (${note})`);
};

type Run = { code: number | null; signal: string | null; ms: number; hung: boolean; lines: string[] };
function run(cmd: string, args: string[], cwd: string, env: Record<string, string>, budget = BUDGET_MS): Promise<Run> {
  return new Promise((ok) => {
    const t0 = Date.now();
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (b) => (out += b));
    p.stderr.on("data", (b) => (out += b));
    let hung = false;
    const timer = setTimeout(() => {
      hung = true;
      p.kill("SIGKILL");
    }, budget);
    p.on("close", (code, signal) => {
      clearTimeout(timer);
      ok({ code, signal, ms: Date.now() - t0, hung, lines: red(out).split("\n").map((l) => l.trim()).filter(Boolean) });
    });
  });
}

/** Every file under a folder (relative names), for the "no state file left" check. */
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}
const seq = async (pub: string) => {
  try {
    return String((await server.getAccount(pub)).sequenceNumber());
  } catch {
    return "absent";
  }
};

let K: any;
let funded = false;
let caseNo = 0;

/** One case through the checks; returns the failed criteria (empty: pass). */
async function check(name: string, cmd: string, args: string[], clear: RegExp, budget = BUDGET_MS, seedFiles: Record<string, string> = {}) {
  const cwd = join(WORK, `${++caseNo}-${name}`);
  mkdirSync(cwd, { recursive: true });
  for (const [f, text] of Object.entries(seedFiles)) writeFileSync(join(cwd, f), text);
  const seeded = new Set(Object.keys(seedFiles));
  const repoBg = files(join(ROOT, ".bg"));
  const seq0 = await seq(K.publicKey());
  const r = await run(cmd, args, cwd, { [SECRET_VAR]: K.secret() }, budget);
  const seq1 = await seq(K.publicKey());
  const left = files(cwd).filter((f) => !seeded.has(f));
  const repoNew = files(join(ROOT, ".bg")).filter((f) => !repoBg.includes(f));
  const bad: string[] = [];
  if (r.hung) bad.push(`still running after ${budget / 1000} s (killed)`);
  else if (r.code === 0) bad.push("exit status 0");
  if (r.lines.length !== 1) bad.push(`${r.lines.length} lines of output, not one`);
  else if (!clear.test(r.lines[0])) bad.push(`the line does not say what is wrong: "${r.lines[0].slice(0, 160)}"`);
  if (seq0 !== seq1) bad.push(`sent: the key's sequence number moved ${seq0} -> ${seq1}`);
  if (left.length) bad.push(`left ${left.join(", ")} in the working folder`);
  if (repoNew.length) bad.push(`left ${repoNew.map((f) => ".bg/" + f).join(", ")} in the repo`);
  const c = { name, args: args.map((a) => (a.startsWith(WORK) ? relative(WORK, a) : red(a))), exit: r.code, signal: r.signal, seconds: +(r.ms / 1000).toFixed(1), lines: r.lines.slice(0, 20), seq: [seq0, seq1], left, failed: bad };
  return c;
}

const BG = join(ROOT, "cli/bg");
const wrongPass = () => JSON.stringify({ ...DEP, passphrase: Networks.PUBLIC }, null, 2);
const NETWORK = /network|passphrase/i;
const RPC_NAMED = /\bRPC\b|127\.0\.0\.1:9/;
const CASES: { sub: string; extra: string[]; files?: Record<string, string>; clear: RegExp; why: string }[] = [
  { sub: "wrong-passphrase", extra: ["--deployment", "dep.json"], files: { "dep.json": wrongPass() }, clear: NETWORK, why: "a deployment file with mainnet's passphrase, the testnet RPC" },
  { sub: "wrong-rpc", extra: ["--rpc", MAINNET_RPC], clear: NETWORK, why: `--rpc ${MAINNET_RPC} (mainnet) with the testnet deployment` },
  { sub: "rpc-down", extra: ["--rpc", DOWN_RPC], clear: RPC_NAMED, why: `--rpc ${DOWN_RPC} (nothing listens there)` },
];

before(async () => {
  K = Keypair.random();
  try {
    const r = await fetch(`${DEP.friendbotUrl ?? "https://friendbot.stellar.org"}/?addr=${K.publicKey()}`);
    funded = r.ok || (await seq(K.publicKey())) !== "absent";
  } catch {
    funded = false;
  }
  record.key = K.publicKey();
  record.funded = funded;
  console.error(`   key ${K.publicKey()} (throwaway, ${funded ? "funded by Friendbot" : "Friendbot did not fund it: the sequence check reads an absent account"})`);
  // First use builds the SDK (cli/bg runs tsc when the sources are newer): not part of any case's 60 s.
  const t0 = Date.now();
  execFileSync(BG, ["--help"], { stdio: "ignore", timeout: 300_000 });
  record.warmup_s = +((Date.now() - t0) / 1000).toFixed(1);
});

after(() => {
  writeFileSync(join(EVID, "r42-cli.json"), JSON.stringify(record, null, 2) + "\n");
});

for (const c of CASES) {
  test(`42 cli ${c.sub}: protect refuses, ${c.why}`, async () => {
    const r = await check(c.sub, BG, ["protect", TARGET, "--source", `env:${SECRET_VAR}`, "--bounty", "50", ...c.extra], c.clear, BUDGET_MS, c.files);
    record.cases.push({ ...r, must: true });
    const note = `${c.why}: exit ${r.exit ?? r.signal} in ${r.seconds} s, ${r.lines.length} line(s)${r.lines[0] ? `: "${r.lines[0].slice(0, 200)}"` : ""}` + (r.failed.length ? `; ${r.failed.join("; ")}` : `; nothing sent, no file left`);
    emit(`cli-${c.sub}`, r.failed.length ? "FAIL" : "PASS", note);
    assert.deepEqual(r.failed, []);
  });
  test(`42 cli ${c.sub}: health does not answer OK (extra)`, async () => {
    const r = await check(`health-${c.sub}`, BG, ["health", ...c.extra], /.*/, BUDGET_MS, c.files);
    record.cases.push({ ...r, must: false });
    emit(`cli-health-${c.sub}`, r.failed.length ? "FAIL" : "PASS", `${c.why}: exit ${r.exit ?? r.signal} in ${r.seconds} s: "${(r.lines[0] ?? "").slice(0, 200)}"` + (r.failed.length ? `; ${r.failed.join("; ")}` : ""), false);
  });
}

test("42 cli red control: planted CLIs fail the same checks", async () => {
  const dir = mkdtempSync(join(WORK, "plant-"));
  const progress = join(dir, "progress.mjs");
  writeFileSync(progress, `import { mkdirSync, writeFileSync } from "node:fs";
console.log("protect ${TARGET}");
console.log("  kit ok");
mkdirSync(".bg/protect", { recursive: true });
writeFileSync(".bg/protect/${TARGET}.json", JSON.stringify({ target: "${TARGET}", status: "partial" }));
console.log("  canary ok");
`);
  const hang = join(dir, "hang.mjs");
  writeFileSync(hang, `console.error("bg: the network does not match"); setInterval(() => {}, 1000);\n`);
  const send = join(dir, "send.mjs");
  writeFileSync(send, `const S = await import(${JSON.stringify(join(ROOT, "sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js"))});
const k = S.Keypair.fromSecret(process.env.${SECRET_VAR});
const server = new S.rpc.Server(${JSON.stringify(DEP.rpcUrl)});
const a = await server.getAccount(k.publicKey());
const tx = new S.TransactionBuilder(a, { fee: "1000", networkPassphrase: ${JSON.stringify(DEP.passphrase)} }).addOperation(S.Operation.bumpSequence({ bumpTo: "0" })).setTimeout(60).build();
tx.sign(k);
const s = await server.sendTransaction(tx);
for (let i = 0; i < 30 && s.status === "PENDING"; i++) { const g = await server.getTransaction(s.hash); if (g.status !== "NOT_FOUND") break; await new Promise((r) => setTimeout(r, 1000)); }
console.error("bg: protect: the RPC serves another network; nothing was sent");
process.exit(1);
`);
  const plants: { name: string; file: string; budget: number; expect: RegExp }[] = [
    { name: "progress", file: progress, budget: BUDGET_MS, expect: /exit status 0[\s\S]*lines of output[\s\S]*left \.bg\/protect/ },
    { name: "hang", file: hang, budget: 5_000, expect: /still running after 5 s/ },
  ];
  if (funded) plants.push({ name: "send", file: send, budget: BUDGET_MS, expect: /sent: the key's sequence number moved/ });
  const seen: string[] = [];
  let ok = true;
  for (const p of plants) {
    const r = await check(`plant-${p.name}`, process.execPath, [p.file], NETWORK, p.budget);
    const caught = p.expect.test(r.failed.join("; "));
    ok &&= caught;
    record.red.push({ plant: p.name, failed: r.failed, caught });
    seen.push(`${p.name}: ${caught ? "FAIL as it should" : "NOT caught"} (${r.failed.join("; ") || "passed"})`);
  }
  if (!funded) seen.push("send: not planted (Friendbot did not fund the key)");
  emit("red-control", ok ? "PASS" : "FAIL", `CLI half, planted CLIs through the same checks: ${seen.join(" | ")}`);
  assert.ok(ok);
});
