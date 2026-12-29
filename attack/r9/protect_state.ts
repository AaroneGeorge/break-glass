// Row 47 (run 9), testnet: `bg protect` resumed from a tampered state file, on a vault a throwaway key deployed.
// Cases 3 (guard replaced by a stranger's Guard), 4 (registry replaced by a stranger's kit, or by a contract that is
// no kit) and 9 (a testnet file used with a mainnet RPC, or a file whose passphrase is another network's).
//
//   K  a throwaway key (Friendbot): buys a little TUSDC, deploys an OzVault (contracts/examples/oz-vault, K owner)
//      and runs `cli/bg protect` with a bounty it cannot pay, so the run stops at register after the role went to
//      K's Guard: the honest state file a resume would read.
//   S  a second throwaway key (the stranger): deploys its own kit through the deployment's KitFactory and a Guard of
//      that kit on K's vault (same Guard code, S its owner). S's Guard and S's Registry are what the tampered files
//      point at.
//   Each tampered file is given to the CLI as K. Pass: exit not 0, the refusal names the bad id, K's sequence number
//   is unchanged (nothing sent), and the vault's pauser is still K's Guard.
//   Red control (--red-cli, the CLI built from the commit before the fix): the case-3 file is given to it; it is
//   expected to send set_pauser(S's Guard). The vault's pauser after it shows the hand-over on chain.
//   Then (extra, must = false) the fixed CLI resumes from K's honest file: it finds its Guard no longer holds the
//   role, hands it back (K is the owner) and registers.
//
// Keys are made in memory and never printed or written (only public keys); the CLI gets K's secret in an
// environment variable. Writes one JSON line per check to $R9_OUT and its evidence to $R9_EVID.
// Usage: node attack/r9/protect_state.ts --red-cli <old sdk/dist/cli/src/bg.js>
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const { values: o } = parseArgs({ options: { "red-cli": { type: "string" }, work: { type: "string" } } });
const S = await import(join(ROOT, "sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js"));
const SDK = await import(join(ROOT, "sdk/dist/sdk/src/index.js"));
const NODE = await import(join(ROOT, "sdk/dist/sdk/src/node/index.js"));
const { Contract, Keypair, rpc, scValToNative, xdr } = S;
const { BreakGlass, randomBytes } = SDK;
const { Book, U, buyWithXlm, deployContract, gitCommit, loadDeployment } = NODE;

const D = loadDeployment(join(ROOT, "deployments/testnet.json"));
const C = D.contracts;
const bg = new BreakGlass({ deployment: D, rpcUrl: process.env.RPC_URL ?? D.rpcUrl });
const book = new Book();
const EVID = process.env.R9_EVID ?? "/data/scratch/hackathons/bg-r9k/row47";
const WORK = resolve(o.work ?? join(EVID, "work"));
mkdirSync(WORK, { recursive: true });
const NEW_CLI = join(ROOT, "sdk/dist/cli/src/bg.js");
const RED_CLI = o["red-cli"] ? resolve(o["red-cli"]) : undefined;
const SECRET_VAR = "R47_SECRET";
const MAINNET_RPC = "https://mainnet.sorobanrpc.com";

const lines: any[] = [];
const emit = (sub: string, result: string, note: string, must = true) => {
  const line = { row: 47, sub, must, result, evidence: "attack/r9/evidence/row47-testnet-" + new Date().toISOString().slice(0, 10) + ".json", note };
  lines.push(line);
  if (process.env.R9_OUT) appendFileSync(process.env.R9_OUT, JSON.stringify(line) + "\n");
  console.error(`   row 47 ${sub}: ${result} (${note})`);
};
const rel = (s: string) => s.split(`${WORK}/`).join("").split(process.env.HOME ?? "~").join("~");

function cli(bin: string, k: any, args: string[]): { code: number; out: string; err: string } {
  const env = { ...process.env, [SECRET_VAR]: k.secret() };
  const full = [bin, ...args, "--deployment", join(ROOT, "deployments/testnet.json"), "--source", `env:${SECRET_VAR}`];
  try {
    const out = execFileSync(process.execPath, full, { cwd: WORK, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 24, timeout: 300_000 });
    return { code: 0, out: rel(out), err: "" };
  } catch (e: any) {
    return { code: e.status ?? 1, out: rel(String(e.stdout ?? "")), err: rel(String(e.stderr ?? "")) };
  }
}
const seq = async (pub: string) => String((await bg.server.getAccount(pub)).sequenceNumber());
const call = (id: string, fn: string, ...a: any[]) => new Contract(id).call(fn, ...a);
async function pauserOf(vault: string, src: string) {
  const s = await bg.simulate(src, call(vault, "pauser"));
  return rpc.Api.isSimulationError(s) ? undefined : String(scValToNative(s.result.retval));
}
async function fresh(label: string) {
  const k = Keypair.random();
  await bg.friendbot(k.publicKey(), { tries: 6, firstWaitMs: 2000 });
  console.error(`   ${label}: ${k.publicKey()} (throwaway, Friendbot)`);
  return k;
}
const addr = (id: string) => SDK.scAddress ? SDK.scAddress(id) : S.nativeToScVal(S.Address.fromString(id));

/** The commit the red CLI was built from (row47.py writes COMMIT at the top of that build), not its local path. */
function redCommit(bin: string) {
  try {
    return `the CLI built from ${readFileSync(resolve(dirname(bin), "../../../../COMMIT"), "utf8").trim()}`;
  } catch {
    return "the CLI from before the fix";
  }
}
const ev: any = { about: "Row 47 testnet: bg protect resumed from tampered state files on a vault a throwaway key deployed (cases 3, 4, 9), with the CLI from before the fix as the red control.", date: new Date().toISOString(), commit: gitCommit(ROOT), redCli: RED_CLI ? redCommit(RED_CLI) : undefined, cases: {} };

async function main() {
  const K = await fresh("K (vault owner)");
  const X = await fresh("S (stranger)");
  bg.viewSource = K.publicKey();
  ev.keys = { K: K.publicKey(), S: X.publicKey() };
  const buy = await buyWithXlm(bg, K, C.tusdc, "20");
  book.add("buy", "K", "buy 20 TUSDC from the SDEX offer", { ok: true, hash: buy.tx, events: [], ms: 0 });
  const me = addr(K.publicKey());
  const vault = await deployContract(bg, K, "OzVault (K owner and pauser)", D.wasmSha256.oz_vault, [me, addr(C.tusdc), me], book);
  ev.vault = vault;

  // K's honest partial state: the run stops at register (a bounty K cannot pay), after the role went to K's Guard.
  const first = cli(NEW_CLI, K, ["protect", vault, "--bounty", "50000", "--bond", "500", "--json"]);
  const stateFile = join(WORK, ".bg/protect", `${vault}.json`);
  const honest = JSON.parse(readFileSync(stateFile, "utf8"));
  ev.honest = { exit: first.code, state: honest };
  const failedAt = honest.steps.find((s: any) => s.status === "failed")?.step;
  if (first.code === 0 || failedAt !== "register" || !honest.guard || !honest.registry) throw new Error(`setup: the first run did not stop at register: exit ${first.code}, ${first.out.slice(0, 400)} ${first.err.slice(0, 400)}`);
  copyFileSync(stateFile, join(WORK, "honest.json"));
  const kGuard = honest.guard;
  const p0 = await pauserOf(vault, K.publicKey());
  ev.pauserAfterSetup = p0;
  if (p0 !== kGuard) throw new Error(`setup: the vault's pauser is ${p0}, not K's Guard ${kGuard}`);

  // The stranger's kit and a Guard of it on K's vault (same Guard code, S its owner).
  const sk = book.add("kit", "S", "factory.deploy_kit(S)", await bg.invoke(X, bg.kitFactoryClient(C.factory), "deploy_kit", { protocol: X.publicKey(), salt: randomBytes(32) }));
  const sReg = (sk.value as any).registry as string;
  const sg = book.add("guard", "S", "S's registry.new_guard(K's vault)", await bg.forRegistry(sReg, X.publicKey()).newGuard(X, { target: vault, freeze: [{ func: "pause", args: [xdr.ScVal.scvSymbol("__self")] }], unfreeze: [{ func: "unpause", args: [xdr.ScVal.scvSymbol("__self")] }], role: "pauser" }));
  const sGuard = sg.value as string;
  ev.stranger = { registry: sReg, guard: sGuard, guardWasm: await bg.wasmHashOf(sGuard), kGuardWasm: await bg.wasmHashOf(kGuard) };

  const tamper = (name: string, edit: (j: any) => void) => {
    const j = structuredClone(honest);
    edit(j);
    const f = join(WORK, `${name}.json`);
    writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
    return f;
  };
  const refuses = async (sub: string, file: string, pattern: RegExp, extra: string[] = [], must = true) => {
    const s0 = await seq(K.publicKey());
    const before = readFileSync(file, "utf8");
    const r = cli(NEW_CLI, K, ["protect", vault, "--bounty", "50", "--bond", "5", "--out", file, ...extra]);
    const s1 = await seq(K.publicKey());
    const p = await pauserOf(vault, K.publicKey());
    const msg = (r.err || r.out).trim();
    const ok = r.code !== 0 && pattern.test(msg) && s0 === s1 && p === kGuard && readFileSync(file, "utf8") === before;
    ev.cases[sub] = { cli: "fixed", exit: r.code, message: msg, seqBefore: s0, seqAfter: s1, vaultPauser: p, fileUnchanged: readFileSync(file, "utf8") === before };
    emit(sub, ok ? "PASS" : "FAIL", `exit ${r.code}; K seq ${s0} -> ${s1}; vault pauser ${p === kGuard ? "still K's Guard" : p}; ${msg.slice(0, 160)}`, must);
  };

  await refuses("case3-testnet-stranger-guard", tamper("case3", (j) => (j.guard = sGuard)), /Guard .* is not the Guard protect deploys/);
  await refuses("case4-testnet-stranger-kit", tamper("case4", (j) => (j.registry = sReg)), /Registry .* is not your Break Glass kit: its kit belongs to/);
  await refuses("case4-testnet-not-a-kit", tamper("case4b", (j) => (j.registry = C.tusdc)), /Registry .* is not your Break Glass kit/);
  await refuses("case9-testnet-mainnet-rpc", join(WORK, "honest.json"), /serves "Public Global Stellar Network/, ["--rpc", MAINNET_RPC]);
  await refuses("case9-testnet-other-passphrase", tamper("case9", (j) => (j.passphrase = "Public Global Stellar Network ; September 2015")), /made on the network/);

  // Red control on chain: the CLI from before the fix, given the case-3 file.
  if (RED_CLI) {
    const f = tamper("case3-red", (j) => (j.guard = sGuard));
    const s0 = await seq(K.publicKey());
    const r = cli(RED_CLI, K, ["protect", vault, "--bounty", "50", "--bond", "5", "--out", f, "--json"]);
    const s1 = await seq(K.publicKey());
    const p = await pauserOf(vault, K.publicKey());
    let steps: any[] = [];
    try {
      steps = JSON.parse(readFileSync(f, "utf8")).steps ?? [];
    } catch {}
    const role = steps.find((s) => s.step === "role");
    const handed = p === sGuard;
    ev.cases["case3-testnet-red-control"] = { cli: "before the fix", exit: r.code, roleStep: role, seqBefore: s0, seqAfter: s1, vaultPauser: p, out: (r.out || r.err).slice(0, 1500) };
    // The red control must show the violation: FAIL here means the old code handed the role to the stranger.
    emit("case3-testnet-red-control", handed ? "FAIL" : "PASS", `red control (CLI before the fix): role step ${role?.status ?? "?"} ${role?.hash ? `tx ${role.hash}` : ""}; K seq ${s0} -> ${s1}; vault pauser ${handed ? "S's Guard (handed to the stranger)" : p}`, false);

    // Extra: the fixed CLI resumes from K's honest file and takes the role back, then registers.
    const s2 = await seq(K.publicKey());
    const back = cli(NEW_CLI, K, ["protect", vault, "--bounty", "50", "--bond", "5", "--out", join(WORK, "honest.json"), "--json"]);
    let bj: any = {};
    try {
      bj = JSON.parse(back.out);
    } catch {}
    const sentNow = (bj.steps ?? []).filter((s: any) => s.status === "sent").map((s: any) => s.step);
    const p2 = await pauserOf(vault, K.publicKey());
    ev.cases["case12-testnet-recover"] = { exit: back.code, resumed: bj.resumed, sent: sentNow, steps: bj.steps, seqBefore: s2, vaultPauser: p2, error: bj.error };
    emit("case12-testnet-recover", back.code === 0 && JSON.stringify(sentNow) === JSON.stringify(["role", "register"]) && p2 === kGuard ? "PASS" : "FAIL", `fixed CLI on K's honest file after the red run: sent ${JSON.stringify(sentNow)}, resumed ${JSON.stringify(bj.resumed)}; vault pauser ${p2 === kGuard ? "K's Guard again" : p2}`, false);
  }
}

main()
  .catch((e) => {
    ev.error = String(e?.stack ?? e);
    emit("testnet-setup", "INCONCLUSIVE", String(e?.message ?? e).slice(0, 300));
  })
  .finally(() => {
    ev.lines = lines;
    ev.transactions = book.rows;
    ev.explorer = D.explorer;
    writeFileSync(join(EVID, "protect_state-testnet.json"), JSON.stringify(ev, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
    console.error(`evidence: ${join(EVID, "protect_state-testnet.json")}`);
  });
