// Row 41c: a private 4-pair stack on testnet, made from throwaway keys, and griefed into the states a visitor's
// page can meet. Never touches the public deployment, its spare pairs or the bg-owner identity of this machine.
//
//   node attack/r9/grief_stack.ts build [--rev HEAD] [--dir D]   export <rev> into D/src, deploy PAIRS=4 there
//        (no OZ, no drill, --prebuilt Wasm) with stellar identities kept in D/keys (a fresh bg-owner made there),
//        then build the site in D/src/site against that deployments/testnet.json
//   node attack/r9/grief_stack.ts grief [--dir D] [--only bc|a]  put the pairs in their states:
//        A armed, reveal withheld (run `--only a` right before the page run: the window is 12 ledgers)
//        B armed, junk reveal (exploit_harmless, sent with force): slashed, the grace keeps it frozen
//        C five times arm, junk reveal, owner release: a sixth arm meets ArmBudget (33); the pool reads untouched
//        D fresh
//   node attack/r9/grief_stack.ts state [--dir D]                print each pair's state as JSON
//   node attack/r9/grief_stack.ts serve [--dir D] [--port 4181] [--out dist]   vite preview of D/src/site/<out>
//
// D defaults to /data/scratch/hackathons/bg-r9g. Every transaction hash is appended to D/txs.jsonl.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const REPO = resolve(import.meta.dirname, "../..");
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { rev: { type: "string", default: "HEAD" }, dir: { type: "string", default: "/data/scratch/hackathons/bg-r9g" }, only: { type: "string" }, port: { type: "string", default: "4181" }, out: { type: "string", default: "dist" } },
});
const D = resolve(o.dir!);
const SRC = join(D, "src");
// The stellar CLI reads identities from $XDG_CONFIG_HOME/stellar: this keeps every key of the stack in D/keys.
const env = { ...process.env, HOME: join(D, "home"), XDG_CONFIG_HOME: join(D, "keys"), npm_config_cache: join(process.env.HOME ?? "/tmp", ".npm"), PAIRS: "4", CHANNELS: "2", OZ_PAIRS: "0" };
const log = (s: string) => console.log(`[grief ${new Date().toISOString().slice(11, 19)}] ${s}`);
const run = (cmd: string, args: string[], cwd: string) => execFileSync(cmd, args, { cwd, env, stdio: "inherit" });

function realOwner(): string | undefined {
  try {
    return execFileSync("stellar", ["keys", "address", "bg-owner"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

async function build() {
  mkdirSync(join(D, "home"), { recursive: true });
  mkdirSync(join(D, "keys"), { recursive: true });
  if (existsSync(SRC)) throw new Error(`${SRC} exists: use a new --dir`);
  mkdirSync(SRC, { recursive: true });
  const rev = execFileSync("git", ["-C", REPO, "rev-parse", o.rev!], { encoding: "utf8" }).trim();
  log(`export ${rev} to ${SRC}`);
  execFileSync("bash", ["-c", `git -C "${REPO}" archive "${rev}" | tar -x -C "${SRC}"`], { stdio: "inherit" });
  writeFileSync(join(D, "rev"), rev + "\n");
  // A fresh deployer for this stack only, in D/keys; refuse to go on if it is somehow this machine's bg-owner.
  execFileSync("stellar", ["keys", "generate", "bg-owner", "--network", "testnet"], { env, stdio: "ignore" });
  execFileSync("stellar", ["keys", "generate", "bg-whitehat", "--network", "testnet"], { env, stdio: "ignore" });
  const mine = execFileSync("stellar", ["keys", "address", "bg-owner"], { env, encoding: "utf8" }).trim();
  const real = realOwner();
  if (real && real === mine) throw new Error("the stack's deployer is this machine's bg-owner: stop");
  log(`stack deployer ${mine} (throwaway; this machine's bg-owner is ${real ? real.slice(0, 6) + "…" : "absent"}, untouched)`);
  const t0 = Date.now();
  run("./deploy.sh", ["--prebuilt", "--no-drill"], SRC);
  log(`deploy done in ${Math.round((Date.now() - t0) / 1000)} s`);
  const dep = JSON.parse(readFileSync(join(SRC, "deployments/testnet.json"), "utf8"));
  if (dep.pairs.length !== 4) throw new Error(`expected 4 pairs, got ${dep.pairs.length}`);
  if (dep.owner && dep.owner === real) throw new Error("deployment owner is this machine's bg-owner");
  run("npm", ["ci", "--no-audit", "--no-fund", "--silent"], join(SRC, "site"));
  run("npx", ["vite", "build"], join(SRC, "site"));
  writeFileSync(join(D, "stack.json"), JSON.stringify({ rev, owner: mine, pairs: { A: dep.pairs[0].id, B: dep.pairs[1].id, C: dep.pairs[2].id, D: dep.pairs[3].id }, registry: dep.contracts.registry, ledger: dep.ledger }, null, 2));
  log(`stack ready: ${join(D, "stack.json")}`);
}

async function sdk() {
  process.env.HOME = env.HOME;
  process.env.XDG_CONFIG_HOME = env.XDG_CONFIG_HOME;
  process.env.BG_KEYS = "stellar";
  const m = await import(join(SRC, "sdk/dist/sdk/src/index.js"));
  const n = await import(join(SRC, "sdk/dist/sdk/src/node/index.js"));
  const dep = JSON.parse(readFileSync(join(SRC, "deployments/testnet.json"), "utf8"));
  const bg = new m.BreakGlass({ deployment: dep });
  const stack = JSON.parse(readFileSync(join(D, "stack.json"), "utf8"));
  const pair = (k: string) => dep.pairs.find((p: any) => p.id === stack.pairs[k]);
  const wasm = (name: string) => n.readWasm(n.wasmSource(SRC, "prebuilt"), name) as Uint8Array;
  return { m, n, dep, bg, stack, pair, wasm };
}

const tx = (what: string, r: any) => {
  appendFileSync(join(D, "txs.jsonl"), JSON.stringify({ at: new Date().toISOString(), what, ok: r.ok, hash: r.hash, ledger: r.ledger, error: r.error, errorCode: r.errorCode }) + "\n");
  log(`${what}: ${r.ok ? "ok" : `FAILED ${r.error}`}${r.hash ? ` ${r.hash}` : ""}`);
  return r;
};

async function grief() {
  const { n, bg, pair, wasm, dep } = await sdk();
  const DEMO = dep.terms as { armWindow: number; graceLedgers: number };
  const owner = n.identity("bg-owner", "stellar");
  const finder = await n.ensureFunded(bg, "r9-griefer");
  const harmless = wasm("exploit_harmless");
  const comet = wasm("exploit_comet");
  const only = o.only ?? "bc";
  const junk = async (label: string, p: any) => {
    let a = await bg.arm(finder, { pool: p.protected, payee: finder.publicKey(), wasm: harmless });
    // ArmCooldown (23): the Registry allows the next arm a couple of ledgers after the last one ended.
    for (let i = 0; !a.ok && a.errorCode === 23 && i < 5; i++) {
      await bg.waitForLedger((await bg.latestLedger()) + 2);
      a = await bg.arm(finder, { pool: p.protected, payee: finder.publicKey(), wasm: harmless });
    }
    tx(`${label} arm (harmless commitment)`, a);
    if (!a.ok) throw new Error(`${label}: arm failed`);
    const c = await bg.claimArmed(finder, { pool: p.protected, payee: finder.publicKey(), wasm: harmless, salt: a.salt }, { armedAtLedger: a.ledger, force: true });
    tx(`${label} junk reveal (force)`, c);
    return c;
  };
  if (only.includes("b")) {
    const B = pair("B");
    await junk("B", B);
    log(`B frozen by ${await bg.frozenBy(B.guard)}, grace until ${await bg.graceUntil(B.guard)}`);
  }
  if (only.includes("c")) {
    const C = pair("C");
    // Arm, junk reveal, owner release until the budget has no room for one more arm (window + grace + 1 ledgers):
    // five rounds on the demo terms. Safe to run again: it stops where the budget already is.
    const need = DEMO.armWindow + DEMO.graceLedgers + 1;
    for (let i = 1; (await bg.armBudget(C.protected)).left >= need && i <= 8; i++) {
      await junk(`C#${i}`, C);
      tx(`C#${i} owner release`, await bg.release(owner, C.guard));
    }
    log(`C arm budget left ${JSON.stringify(await bg.armBudget(C.protected))}, next bond ${(await bg.armBond(C.protected)) / 10_000_000n} XLM`);
  }
  if (only.includes("a")) {
    const A = pair("A");
    // A real commitment (the Comet exploit), never revealed.
    tx("A arm (reveal withheld)", await bg.arm(finder, { pool: A.protected, payee: finder.publicKey(), wasm: comet }));
  }
}

async function state() {
  const { bg, dep, stack, pair } = await sdk();
  const out: Record<string, any> = {};
  for (const k of ["A", "B", "C", "D"]) {
    const p = pair(k);
    const [arm, frozen, budget, by] = await Promise.all([bg.armOf(p.protected), bg.cometFrozen(p.protected, dep.contracts.tusdc, dep.contracts.tblnd), bg.armBudget(p.protected), bg.frozenBy(p.guard)]);
    out[k] = { id: p.id, armed: !!arm, frozen: frozen.frozen, frozenBy: by, budgetLeft: budget.left };
  }
  console.log(JSON.stringify({ rev: stack.rev, ledger: await bg.latestLedger(), pairs: out }, null, 2));
}

function serve() {
  const p = spawn("npx", ["vite", "preview", "--outDir", o.out!, "--port", o.port!, "--strictPort", "--bypass-lock"], { cwd: join(SRC, "site"), env, stdio: "inherit" });
  p.on("exit", (c) => process.exit(c ?? 0));
}

const cmds: Record<string, () => unknown> = { build, grief, state, serve };
const f = cmds[positionals[0] ?? ""];
if (!f) {
  console.error("usage: grief_stack.ts build|grief|state|serve [--dir D]");
  process.exit(2);
}
Promise.resolve(f()).catch((e) => {
  console.error(`grief_stack: ${e?.message ?? e}`);
  process.exit(1);
});
