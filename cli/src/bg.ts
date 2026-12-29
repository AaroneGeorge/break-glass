#!/usr/bin/env node
// bg: the Break Glass command line, on the SDK. Testnet only. Run it as cli/bg <command> in the repo (it builds the
// SDK first), or as `break-glass` / `npx break-glass` from the SDK package (its `bin`; `bg` itself is a shell builtin).
//
// Keys: `--source <name>` (a stellar CLI identity, read with `stellar keys secret`) or `--source env:VAR` (a secret
// key in that environment variable); `--as` is the same as `--source <name>`. Secrets are never printed. keepalive,
// fund-exploit and end-grace need no key of yours: without one they use a fresh throwaway key funded by Friendbot,
// and say so. Every other signing command needs your key and stops without the stellar CLI or `--source env:VAR`.
// Contract ids come from deployments/testnet.json in the repo, else the copy bundled in the package when it was
// packed (`--deployment <file | https URL>` to use another). Demo Wasm by name comes from target/ in the repo, else
// it is fetched from testnet by the sha256 the deployment file records and cached (target/prebuilt in the repo,
// ~/.cache/break-glass outside it). `--json` prints one JSON document per command instead of text.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Address, Contract, Keypair, rpc, scValToNative } from "@stellar/stellar-sdk";
import {
  BreakGlass,
  OUTCOME_TABLE,
  PinCheckError,
  REGISTRY_ERRORS,
  parseError,
  bytesToHex,
  describeCode,
  errorText,
  explainOutcome,
  isContractId,
  hexToBytes,
  parseUnits,
  randomBytes,
  sha256,
  toJson,
  units,
  formatEvent,
  postWebhook,
  watchEvents,
  webhookBody,
  type ClaimResult,
  type WatchScope,
  type Deployment,
  type TxResult,
} from "../../sdk/src/index.js";
import { buyWithXlm, deploymentKeys, deploymentPath, detectShape, fetchPrebuilt, hasTool, identity, loadDeployment, loadProtectState, protect, ProtectStateError, repoRoot, sacAsset, sha256Hex, unsupportedReason, wasmSource, type ProtectState, type Shape, type Step } from "../../sdk/src/node/index.js";

const ROOT = repoRoot();
/** In the repo (cli/bg), or installed from the package (repoRoot falls back to the working directory). */
const IN_REPO = existsSync(join(ROOT, "Cargo.toml")) && existsSync(join(ROOT, "contracts"));
/** Where fetched Wasm (and a deployment fetched by URL) is kept: the repo itself, else a cache directory. */
const CACHE = IN_REPO ? ROOT : join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "break-glass");
/** The deployment file `npm pack` bundled into the package (dist/deployments/testnet.json; this file is dist/cli/src/bg.js). */
const BUNDLED = join(dirname(fileURLToPath(import.meta.url)), "../../deployments/testnet.json");
/** How to run this CLI, for the hints it prints: `bg` is a shell builtin, so the package's command is `break-glass`. */
const BIN = IN_REPO ? "cli/bg" : "break-glass";

const HELP = `bg: Break Glass on Stellar testnet

Usage: ${BIN} <command> [options]

Finder:
  list [--pairs]                         registered pools of every kit (or the spare pairs, Comet and OZ vault) and their state
  status <pool>                          registration, arm, pins, freeze, balances
  probe <pool> --wasm <file>             simulate the claim's Sandbox run: would it pay, and how much (nothing sent)
  faucet [--token tusdc|tblnd] [--amount 2000] [--max-xlm n]
                                         buy test tokens with XLM from the deployment's standing SDEX offer
                                         (trustline + one path payment; without --source a throwaway key, whose
                                         tokens are then stranded: use your key, or fund-exploit)
  fund-exploit --wasm <file> [--token tusdc] [--amount 2000] [--pool C...] [--buy]
                                         fund the exploit's in-claim address with its capital (locked there for
                                         good; reused by later claims with the same Wasm). Without --source it buys
                                         the capital first from a throwaway Friendbot key; with yours, --buy does
  arm <pool> --wasm <file> [--payee G...]
                                         freeze first: bond + freeze now; writes a claim file with the salt.
                                         Refused (Frozen) if the pool is frozen already, and (ArmBudget) when the
                                         pool's arm budget for the period is spent (status shows it and when it
                                         resets); the bond doubles after each slashed or expired arm (status shows
                                         the bond now). Probes first and refuses an exploit whose reveal would be
                                         slashed (--no-probe to skip)
  claim <pool> --wasm <file> [--claim-file f | --salt hex] [--payee G...] [--sealed] [--exploit C...]
                                         armed reveal if the pool is armed with your commitment, else a plain
                                         sealed claim (commit, wait one ledger, claim; with --salt of a commitment
                                         already made, no new one). Under someone else's arm a sealed claim goes
                                         ahead only with a commitment no newer than the arm (if paid, that arm
                                         ends Superseded, bond back); --exploit claims by address. The claim is
                                         simulated first and NOT sent when it would neither pay nor return the
                                         bond (1002, 1004, 1005, ...; sealed: when it would pay nothing): the
                                         simulated outcome and the reason are printed (exit 3). --force sends it
  probe/claim say whether the freeze blocks the attack: a paid claim runs the exploit once more with the pool
  frozen, and a "no" means the pool's freeze does not stop it. A bond whose recipient cannot receive it (no
  trustline, say) is kept in the pool's escrow
  expire <pool>                          after the arm window (the freeze never ends on its own): bond to the
                                         protocol; the arm's freeze becomes a grace hold for terms.grace_ledgers
                                         (lifted at once when the terms have no grace; an owner's hold stays), or
                                         bond back to the finder if the role was lost
  report <pool> [--wasm <file>]          report a broken pool (sealed claim with a do-nothing Wasm)
  end-grace <pool>                       end the grace hold a slashed or expired arm left, once its grace period is
                                         over (Registry end_grace; open to anyone: without --source it pays from a
                                         throwaway Friendbot key). Simulated first: nothing is sent if it would fail
Protocol:
  register --pool C --guard C --verifier C [--token xlm] --bounty 50 [--full-at 1000] [--min-loss 10]
           [--notice 720] [--bond 5] [--window 12] [--grace 720] [--doc file] [--doc-url url]
                                         a bond, when set, is at least 1% of the bounty, and window + grace + 1 is
                                         at most 4,320 ledgers (checked before anything is sent)
  protect <vault|pool> --source <owner identity | env:VAR> --bounty 50 [--bond 5] [terms as for register]
          [--shape pauser|role|comet] [--role pauser] [--setter set_pauser] [--weights 1,4] [--registry C...]
          [--out file] [--dry-run]
                                         put Break Glass in front of a vault or pool you deployed and control, in
                                         one run: your own kit (factory.deploy_kit), the verifier with its canary,
                                         the Guard (new_guard for an OZ pauser() or Comet get_controller getter,
                                         new_role_guard for OZ AccessControl has_role), the role handed to the Guard
                                         (set_pauser, grant_role, set_controller) and register. The shape is read
                                         from the target unless --shape (a stock OZ Pausable gated by its Owner
                                         is refused, with why); prints each tx and writes the ids to --out
                                         (default .bg/protect/<target>.json) after every step. The role goes to
                                         the Guard before register (register checks it): if a step fails, the
                                         same command resumes from --out, skipping steps done on chain. The
                                         file is not trusted: one for another target, key or network is refused
                                         and left as it is, and its Registry, Guard and verifier are checked on
                                         chain as yours (your kit from the factory; the Guard's code, owner,
                                         target and calls) before anything is signed.
                                         --dry-run lists every step and sends nothing
  hold <pool>                            freeze through the Guard and hold it: no arm starts, no arm's end lifts it
  release <pool>                         lift any freeze through the Guard (the owner's only way after a payout)
  watch <pool> | --all [--webhook URL] [--from <ledger>] [--interval <s>] [--once] [--json]
                                         print every Break Glass event as it lands: the Registries' armed,
                                         claimed, disarmed, grace_held, pins_changed, withdraw_requested,
                                         withdrawn, registered, and the pool's Guard's freeze_held. --webhook POSTs
                                         each event as JSON; --from defaults to the latest ledger minus 60 (about
                                         5 minutes); --interval defaults to 5; --once reads up to now and exits
Operations:
  health [--expiring-below <ledgers>]    deployment health: OK, EXPIRING, ARCHIVED, RESET, RPC_DOWN, WRONG_NETWORK
                                         (the RPC serves another network) (exit 0 only for OK)
  keepalive [--restore] [--ttl <ledgers>]
                                         extend every entry of the deployment (default: the network maximum);
                                         permissionless: without --source it pays from a throwaway Friendbot key
  outcomes                               the plain-language outcome table: what a sealed and an armed claim do

Options: --source <identity | env:VAR> (default bg-alice; register, hold, release: bg-owner; keepalive, faucet and
  fund-exploit: a throwaway Friendbot key), --as <identity> (same as --source), --deployment <file>, --rpc <url>, --json,
  --horizon <url> (faucet, fund-exploit --buy; default horizon-testnet.stellar.org),
  --registry <C...> (default: the kit the pool belongs to in the deployment, e.g. the OZ vault kit for an oz pair)
Wasm: a path, or a demo name (exploit_comet, exploit_comet_one_round, exploit_harmless, exploit_oz_vault,
  exploit_oz_normal) from target/, else fetched from testnet by the sha256 the deployment file records (cached).
Deployment: deployments/testnet.json in the repo, else the copy bundled in the package; --deployment takes a file
  or an https URL.
Pools: a Comet pool, or an OZ vault (contracts/examples/oz-vault, OpenZeppelin FungibleVault and Pausable with the Guard as pauser)
  from deployments/testnet.json oz.pairs; each kind has its own kit, found from the pool id.`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    as: { type: "string" },
    source: { type: "string" },
    deployment: { type: "string" },
    registry: { type: "string" },
    rpc: { type: "string" },
    json: { type: "boolean", default: false },
    wasm: { type: "string" },
    payee: { type: "string" },
    salt: { type: "string" },
    "claim-file": { type: "string" },
    sealed: { type: "boolean", default: false },
    exploit: { type: "string" },
    token: { type: "string" },
    amount: { type: "string" },
    pairs: { type: "boolean", default: false },
    pool: { type: "string" },
    guard: { type: "string" },
    verifier: { type: "string" },
    bounty: { type: "string" },
    "full-at": { type: "string" },
    "min-loss": { type: "string" },
    notice: { type: "string" },
    grace: { type: "string" },
    bond: { type: "string" },
    window: { type: "string" },
    doc: { type: "string" },
    "doc-url": { type: "string" },
    "allow-pin-change": { type: "boolean", default: false },
    "no-probe": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    "expiring-below": { type: "string" },
    restore: { type: "boolean", default: false },
    ttl: { type: "string" },
    all: { type: "boolean", default: false },
    webhook: { type: "string" },
    from: { type: "string" },
    interval: { type: "string" },
    once: { type: "boolean", default: false },
    buy: { type: "boolean", default: false },
    horizon: { type: "string" },
    "max-xlm": { type: "string" },
    shape: { type: "string" },
    role: { type: "string" },
    setter: { type: "string" },
    weights: { type: "string" },
    out: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

const [cmd, arg] = positionals;
const out = (human: string, data: unknown) => console.log(o.json ? toJson(data, 2) : human);
const fail = (msg: string, code = 1): never => {
  if (o.json) console.log(toJson({ ok: false, error: msg }, 2));
  else console.error(`bg: ${msg}`);
  process.exit(code);
};

let D: Deployment | undefined;
function dep(): Deployment {
  if (!D) D = loadDeployment(o.deployment ? resolve(o.deployment) : existsSync(deploymentPath(ROOT)) || !existsSync(BUNDLED) ? deploymentPath(ROOT) : BUNDLED);
  return D;
}
/** `--deployment https://...`: fetch the file once, keep it in the cache, and read it from there. */
async function fetchDeployment(url: string) {
  const r = await fetch(url).catch((e) => fail(`--deployment ${url}: ${e?.message ?? e}`));
  if (!r.ok) fail(`--deployment ${url}: HTTP ${r.status}`);
  const text = await r.text();
  try {
    JSON.parse(text);
  } catch {
    fail(`--deployment ${url}: not a JSON file`);
  }
  const file = join(CACHE, ".bg/deployments", `${sha256Hex(new TextEncoder().encode(url)).slice(0, 16)}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  o.deployment = file;
}
function client(registry?: string): BreakGlass {
  const d = dep();
  return new BreakGlass({ deployment: d, rpcUrl: o.rpc ?? d.rpcUrl, registry: o.registry ?? registry ?? d.contracts.registry });
}

/** The pool's shape and its kit's Registry, from the deployment file (Comet pairs, OZ vault pairs, the DeFindex drill). */
type PoolKind = "comet" | "vault" | "defindex";
function kindOf(pool: string | undefined): { kind: PoolKind; registry: string } {
  const d = dep();
  if (pool && d.oz?.pairs.some((p) => p.protected === pool || p.twin === pool)) return { kind: "vault", registry: d.oz.registry };
  if (pool && d.defindex?.vault === pool) return { kind: "defindex", registry: d.defindex.registry };
  return { kind: "comet", registry: d.contracts.registry };
}
/** Whether `pool` is one of the deployment file's pools (a pair, the canonical pair, an OZ pair, the DeFindex vault). */
function inDeployment(pool: string): boolean {
  const d = dep();
  const ps = [...d.pairs, ...(d.canonical ? [d.canonical] : []), ...(d.oz?.pairs ?? []), ...(d.oz?.rolePairs ?? [])];
  return ps.some((p) => p.protected === pool || p.twin === pool) || d.defindex?.vault === pool;
}
/** A client on the Registry of the kit `pool` belongs to. */
const clientFor = (pool: string | undefined) => client(kindOf(pool).registry);
/**
 * The signing key: `--source` (an identity name, or `env:VAR` with a secret key in that variable), else `--as`, else
 * the `fallback` identity. A secret is never printed. Never a random key: every command that signs with it moves
 * funds or posts a bond (arm, claim, report, expire, register, hold, release), so without the stellar CLI and without
 * `--source env:VAR` it stops with what to do (BG_KEYS=ephemeral is for the scripts, not for this).
 */
function key(fallback = "bg-alice"): Keypair {
  const src = o.source ?? o.as;
  if (src?.startsWith("env:")) {
    const v = process.env[src.slice(4)];
    if (!v) return fail(`--source ${src}: the variable ${src.slice(4)} is not set`);
    try {
      return Keypair.fromSecret(v.trim());
    } catch {
      return fail(`--source ${src}: the variable does not hold a valid secret key (S...)`);
    }
  }
  if (src && /^S[A-Z2-7]{55}$/.test(src)) return fail("--source: give a secret as env:VAR, not on the command line (it would show in the process list)");
  const name = src ?? fallback;
  if (!hasTool("stellar"))
    return fail(
      `${cmd} signs with your key, and there is no Stellar CLI here to read the identity "${name}" from. Install the Stellar CLI (https://developers.stellar.org/docs/tools/cli/install-cli) and create the identity (stellar keys generate ${name} --network testnet --fund), or pass --source env:VAR with a secret key (S...) in that variable. A random key is never used for a command that moves funds or posts a bond.`,
    );
  try {
    return identity(name, "stellar");
  } catch {
    return fail(`no stellar CLI identity "${name}" here: pass --source <identity> or --source env:VAR (a secret key in that variable)`);
  }
}

/** `--source`/`--as` if given, else a fresh key funded by Friendbot (testnet): for calls anyone may make. */
async function keyOrThrowaway(bg: BreakGlass, what: string): Promise<Keypair> {
  if (o.source ?? o.as) return key();
  const k = Keypair.random();
  const note = `${what}: no --source given, using a throwaway key ${k.publicKey()} funded by Friendbot`;
  if (o.json) console.error(note);
  else console.log(note);
  await bg.friendbot(k.publicKey(), { tries: 4, firstWaitMs: 2000 });
  return k;
}
const need = (v: string | undefined, what: string) => v ?? fail(`missing ${what}`);

/**
 * The RPC's network passphrase, asked once, with an answer due within `ms` (default 15 s). The SDK retries a busy or
 * unreachable RPC for about 50 s; this deadline makes a dead RPC a quick, plain stop instead of a long hang.
 */
async function rpcNetwork(bg: BreakGlass, ms = 15_000): Promise<{ passphrase: string } | { error: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error(`no answer within ${ms / 1000} s`)), ms);
  });
  try {
    return { passphrase: (await Promise.race([bg.server.getNetwork(), deadline])).passphrase };
  } catch (e: any) {
    return { error: String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}
/** Before a command signs: the RPC answers and serves the deployment's network. Otherwise one line, exit 1, nothing sent. */
async function sameNetwork(bg: BreakGlass, what = cmd): Promise<void> {
  const n = await rpcNetwork(bg);
  if ("error" in n) fail(`${what}: the RPC ${bg.rpcUrl} did not answer (${n.error}); nothing was sent. Check that it is up, or pass --rpc <a testnet RPC URL>`);
  else if (n.passphrase !== bg.passphrase) fail(`${what}: the RPC ${bg.rpcUrl} serves "${n.passphrase}", not this deployment's network "${bg.passphrase}"; nothing was sent. Pass --rpc <an RPC on the deployment's network>, or --deployment <the file for the RPC's network>`);
}
/** The commands that sign and send. Each asks the RPC's network first (protect does so after reading its state file). */
const SIGNS = new Set(["fund-exploit", "faucet", "arm", "claim", "expire", "hold", "release", "report", "end-grace", "register", "keepalive"]);

/**
 * A Wasm path, or a demo name (exploit_comet, ...) resolved from the build or prebuilt output. A demo name with no
 * local file is fetched from testnet by the sha256 the deployment file records for it, checked, and cached
 * (fetchPrebuilt: target/prebuilt in the repo, ~/.cache/break-glass/target/prebuilt outside it), so probe, arm,
 * claim, fund-exploit and keepalive work on a machine with only Node.
 */
async function wasmArg(bg: BreakGlass, v = o.wasm): Promise<{ bytes: Uint8Array; path: string }> {
  const name = need(v, "--wasm <file>");
  const short = name.replace(/^bg_|\.wasm$/g, "");
  const demo = !/[\\/]/.test(name);
  const dirs = [...new Set([ROOT, CACHE])].flatMap((r) => ["build", "prebuilt"].map((m) => wasmSource(r, m as any).dir));
  const candidates = [name, ...(demo ? dirs.map((d) => join(d, `bg_${short}.wasm`)) : [])];
  const recorded = demo ? dep().wasmSha256?.[short] : undefined;
  const local = candidates.find((c) => existsSync(c) && statSync(c).isFile());
  if (local) {
    const bytes = new Uint8Array(readFileSync(local));
    if (recorded && sha256Hex(bytes) !== recorded)
      console.error(`bg: note: ${local} is not the deployment's ${short} (sha256 ${sha256Hex(bytes).slice(0, 12)}..., recorded ${recorded.slice(0, 12)}...): its in-claim address is not the one the deployment funded`);
    return { bytes, path: resolve(local) };
  }
  if (!recorded) return fail(`no Wasm at ${name} (build with \`stellar contract build\`, or give a path${demo && !name.endsWith(".wasm") ? `; the deployment records no demo Wasm called ${short}` : ""})`);
  const src = await fetchPrebuilt(bg, { [short]: recorded }, CACHE, (m) => console.error(`bg: ${m} from testnet by the deployment's sha256`)).catch((e) => fail(`no Wasm at ${name} here, and fetching it from testnet failed: ${e?.message ?? e}`));
  const p = join(src.dir, `bg_${short}.wasm`);
  return { bytes: new Uint8Array(readFileSync(p)), path: p };
}
const token = (bg: BreakGlass, v = o.token ?? "tusdc") => {
  const c = dep().contracts as Record<string, string>;
  return c[v.toLowerCase()] ?? v;
};
const tx = (bg: BreakGlass, r: TxResult) => (r.hash ? `${r.hash} ${bg.explorerTx(r.hash)}` : "-");
/** Fail on an unsuccessful transaction; Registry calls name their error ("Error(Contract, #25) ArmNotExpired"). */
function check(r: TxResult, what: string, registry = what !== "fund-exploit") {
  if (r.ok) return r;
  const code = parseError(r.error)?.code;
  const name = registry && code !== undefined && REGISTRY_ERRORS[code] ? ` ${REGISTRY_ERRORS[code]}` : "";
  return fail(`${what}: ${r.error}${name}${r.hash ? ` (tx ${r.hash})` : ""}`);
}

/** What Sandbox.run_frozen returned: 1002 or 1006 blocked, 1010 could not freeze, a loss not blocked. */
function freezeLine(code: number): string {
  if (code === 1002 || code === 1006) return `the frozen run proved nothing (${code})`;
  if (code === 1010) return "the pool could not be frozen in the frame (1010)";
  if (code > 100_000 && code <= 110_000) return `the frozen run still proved a ${((code - 100_000) / 100).toFixed(2)}% loss (${code})`;
  return `the frozen run gave ${code}`;
}

/** Where a disarmed arm's bond went: bond_to is the Registry itself when the recipient could not receive it. */
function bondDest(bondTo: string, registry: string | undefined): string {
  return bondTo === registry ? "kept in the pool's escrow (the recipient could not receive it)" : `to ${bondTo}`;
}

/** formatEvent, with a claimed event's freeze check as "freeze blocks it: yes/no" and the Superseded disarm named. */
function formatWatched(e: Parameters<typeof formatEvent>[0]): string {
  const f = e.fields as Record<string, unknown>;
  if (e.event === "claimed" && "freeze_blocks" in f) {
    const { freeze_blocks, ...rest } = f;
    const line = formatEvent({ ...e, fields: rest });
    return Number(f.loss_bps ?? 0) > 0 ? line.replace(/ \(tx /, `, freeze blocks it: ${freeze_blocks === true || freeze_blocks === "true" ? "yes" : "no"} (tx `) : line;
  }
  if (e.event === "disarmed") {
    const kept = f.bond_to !== undefined && f.bond_to === e.contract;
    let line = kept ? formatEvent(e).replace(`bond_to ${f.bond_to}`, "bond kept in the pool's escrow (the recipient could not receive it)") : formatEvent(e);
    if (f.reason === "Superseded") line = line.replace(/ \(tx /, ` (a sealed claim committed no later than the arm was paid; ${kept ? "" : "bond back, "}no strike) (tx `);
    return line;
  }
  return formatEvent(e);
}

/** Terms from the register/protect flags (amounts in display units of the bounty token). */
function termsFromFlags() {
  const doc = o.doc ? new Uint8Array(readFileSync(o.doc)) : undefined;
  return {
    bounty: parseUnits(need(o.bounty, "--bounty")),
    fullAtBps: Number(o["full-at"] ?? 1000),
    minLossBps: Number(o["min-loss"] ?? 10),
    noticeLedgers: Number(o.notice ?? 720),
    bond: parseUnits(o.bond ?? "0"),
    armWindow: Number(o.window ?? (o.bond && o.bond !== "0" ? 12 : 0)),
    graceLedgers: Number(o.grace ?? (o.bond && o.bond !== "0" ? 720 : 0)),
    docHash: doc ? sha256(doc) : undefined,
    docUrl: o["doc-url"] ?? "",
  };
}

/** The Registry's register rules on bond and grace, checked before anything is sent (BadBond 19, BadGrace 30).
 *  With a bond: bond >= 1% of the bounty, and arm_window + grace_ledgers + 1 <= 4,320. */
function checkTerms(t: ReturnType<typeof termsFromFlags>) {
  if (t.bond > 0n && t.bond * 100n < t.bounty) fail(`--bond ${units(t.bond)}: with a bond, it must be at least 1% of the bounty (${units((t.bounty + 99n) / 100n)}); the Registry refuses it (BadBond, #19)`);
  // Only with a bond: bond 0 turns arming off, and the Registry's own bounds on grace still apply.
  if (t.bond > 0n && t.armWindow + t.graceLedgers + 1 > 4_320) fail(`--window ${t.armWindow} + --grace ${t.graceLedgers} + 1 = ${t.armWindow + t.graceLedgers + 1} ledgers: with a bond, window + grace + 1 must be at most 4,320 (an arm's whole hold must fit the arm budget); the Registry refuses it (BadGrace, #30)`);
  return t;
}

const CLAIMS = () => join(process.cwd(), ".bg/claims");

async function main() {
  if (o.help || !cmd) return console.log(HELP);
  if (o.deployment && /^https?:\/\//.test(o.deployment)) await fetchDeployment(o.deployment);
  if (SIGNS.has(cmd)) await sameNetwork(client());
  switch (cmd) {
    case "outcomes":
      // Sealed and armed claims settle differently (registry `settle`, `claim_armed`, `disarm`): one line each.
      return out(
        OUTCOME_TABLE.map((r) => `${r.code.padEnd(16)} ${r.name.padEnd(15)} ${r.text}\n  sealed: ${r.sealed}\n  armed:  ${r.armed}`).join("\n") +
          `\n\nFreeze check (every paid claim): the same exploit runs again against the pool frozen. "freeze blocks it: yes" when it took nothing; "no" when it still took value, or the pool could not be frozen (1010): then the freeze does not stop this attack.` +
          `\nSuperseded (an arm's end): a sealed claim committed no later than the open arm was paid; the bond goes back to the arm's finder and no strike is added.` +
          `\nA bond whose recipient cannot receive it (a missing or deauthorized trustline) is kept in the pool's escrow; the disarmed event's bond_to is then the Registry itself.`,
        OUTCOME_TABLE,
      );

    case "health": {
      const bg = client();
      // The RPC's network first: an RPC of another network would answer about other entries (or none) under the
      // same ids, so its answer says nothing about this deployment.
      const n = await rpcNetwork(bg);
      if ("error" in n) {
        const message = `The testnet RPC (${bg.rpcUrl}) did not answer: ${n.error}. Try again in a minute, or use another testnet RPC (--rpc <url>).`;
        out(`RPC_DOWN: ${message}`, { state: "RPC_DOWN", message });
        process.exit(13);
      }
      if (n.passphrase !== bg.passphrase) {
        const message = `The RPC (${bg.rpcUrl}) serves "${n.passphrase}", not this deployment's network "${bg.passphrase}". Pass --rpc <an RPC on the deployment's network>, or --deployment <the file for the RPC's network>.`;
        out(`WRONG_NETWORK: ${message}`, { state: "WRONG_NETWORK", message, rpcPassphrase: n.passphrase, passphrase: bg.passphrase });
        process.exit(14);
      }
      const h = await bg.health(dep(), { expiringBelow: o["expiring-below"] ? Number(o["expiring-below"]) : undefined });
      out(`${h.state}: ${h.message}`, h);
      process.exit({ OK: 0, EXPIRING: 10, ARCHIVED: 11, RESET: 12, RPC_DOWN: 13 }[h.state]);
    }

    case "list": {
      const bg = client();
      const d = dep();
      if (o.pairs) {
        const oz = d.oz ? await Promise.all(
          d.oz.pairs.map(async (p) => {
            const kb = client(d.oz!.registry);
            const [twinA, protA, salt] = await bg.sacBalances([{ token: d.contracts.tusdc, holder: p.twin }, { token: d.contracts.tusdc, holder: p.protected }, { token: d.contracts.tusdc, holder: bg.runnerAddress(d.contracts.runner, p.twinSalt) }]);
            const reg = await kb.registration(p.protected);
            const arm = await kb.armOf(p.protected);
            // The protected vault also holds the verifier's canary position (canaryTusdc); the twin has none.
            const canary = BigInt(Math.round((d.oz!.canaryTusdc ?? 0) * 1e7));
            const fresh = !!reg && !reg.paid && !arm && protA === twinA + canary && salt > 0n && !(await bg.wasmHashOf(bg.runnerAddress(d.contracts.runner, p.twinSalt)));
            return { id: p.id, kind: "vault", protected: p.protected, twin: p.twin, twinTusdc: units(twinA), protectedTusdc: units(protA), paid: !!reg?.paid, armed: !!arm, fresh };
          }),
        ) : [];
        const rows = await Promise.all(
          d.pairs.map(async (p) => {
            const [twinA, protA, salt] = await bg.sacBalances([{ token: d.contracts.tusdc, holder: p.twin }, { token: d.contracts.tusdc, holder: p.protected }, { token: d.contracts.tusdc, holder: bg.runnerAddress(d.contracts.runner, p.twinSalt) }]);
            const reg = await bg.registration(p.protected);
            const arm = await bg.armOf(p.protected);
            const fresh = !!reg && !reg.paid && !arm && twinA === protA && salt > 0n && !(await bg.wasmHashOf(bg.runnerAddress(d.contracts.runner, p.twinSalt)));
            return { id: p.id, protected: p.protected, twin: p.twin, twinTusdc: units(twinA), protectedTusdc: units(protA), paid: !!reg?.paid, armed: !!arm, fresh };
          }),
        );
        const both = [...rows, ...oz];
        return out(both.map((r) => `${r.id.padEnd(8)} ${r.fresh ? "fresh" : "used "} protected ${r.protected} ${r.protectedTusdc} TUSDC${r.paid ? " PAID" : ""}${r.armed ? " ARMED" : ""}; twin ${r.twinTusdc} TUSDC`).join("\n") + `\n${rows.filter((r) => r.fresh).length} of ${rows.length} Comet pairs fresh` + (oz.length ? `; ${oz.filter((r) => r.fresh).length} of ${oz.length} OZ vault pairs fresh` : ""), both);
      }
      const kits: Record<string, { registry: string }> = o.registry ? { given: { registry: o.registry } } : (d.kits ?? { comet: { registry: d.contracts.registry } });
      const all: any[] = [];
      for (const [kit, k] of Object.entries(kits)) {
        const kb = client(k.registry);
        const pools = await kb.pools();
        const rows = await Promise.all(
          pools.map(async (pool) => {
            const reg = await kb.registration(pool);
            const arm = reg ? await kb.armOf(pool) : undefined;
            return { kit, registry: k.registry, pool, registered: !!reg, paid: !!reg?.paid, escrow: reg ? units(reg.escrow) : "0", bounty: reg ? units(reg.terms.bounty) : "0", bond: reg ? units(reg.terms.bond) : "0", armed: !!arm, armUntil: arm?.until };
          }),
        );
        all.push(...rows);
      }
      return out(all.map((r) => `${r.kit.padEnd(8)} ${r.pool} ${!r.registered ? "withdrawn" : r.paid ? "PAID" : r.armed ? `ARMED until ${r.armUntil}` : "open"}; escrow ${r.escrow}, bounty ${r.bounty}, bond ${r.bond}`).join("\n") + `\n${all.length} pools in ${Object.keys(kits).length} kits`, { pools: all });
    }

    case "status": {
      const pool = need(arg, "<pool>");
      let { kind } = kindOf(pool);
      const bg = clientFor(pool);
      const reg = await bg.registration(pool);
      if (!reg) return out(`${pool} is not registered in ${bg.registryId}`, { pool, kind, registered: false });
      const d = dep();
      // A pool from outside the deployment file (one of `protect`): its shape and tokens are read from it.
      let toks = [d.contracts.tusdc, d.contracts.tblnd];
      let names = ["TUSDC", "TBLND"];
      if (!inDeployment(pool)) {
        const shape = await detectShape(bg, pool, bg.viewSource).catch(() => undefined);
        kind = shape === "comet" ? "comet" : "vault";
        const ask = async (fn: string) => {
          const sim = await bg.simulate(bg.viewSource, new Contract(pool).call(fn));
          return rpc.Api.isSimulationError(sim) ? undefined : scValToNative(sim.result!.retval);
        };
        const own: string[] | undefined = kind === "comet" ? await ask("get_tokens") : [await ask("query_asset")].filter(Boolean);
        if (own?.length) {
          toks = [...own, d.contracts.tblnd].slice(0, 2);
          names = await Promise.all(toks.map((t) => sacAsset(bg, t).then((x) => x.getCode()).catch(() => t.slice(0, 6))));
        }
      }
      const frozenOf = async () => (kind === "vault" ? { frozen: (await bg.vaultPaused(pool)) === true } : bg.cometFrozen(pool, toks[0], toks[1]));
      const budget = await bg.armBudget(pool).catch(() => undefined);
      const [arm, pins, frozen, bals, book, bondNow, by] = await Promise.all([bg.armOf(pool), bg.pinsOk(pool), frozenOf(), bg.sacBalances([{ token: toks[0], holder: pool }, { token: toks[1], holder: pool }]), kind === "vault" ? bg.vaultBook(pool) : Promise.resolve(undefined), bg.armBond(pool).catch(() => undefined), bg.frozenBy(reg.guard).catch(() => undefined)]);
      const latest = await bg.latestLedger();
      const s = { pool, kind, registry: bg.registryId, registered: true, paid: reg.paid, escrow: units(reg.escrow), terms: reg.terms, guard: reg.guard, verifier: reg.verifier, token: reg.token, pinsOk: pins, changedAt: reg.changed_at, withdrawAt: reg.withdraw_at, nextArmAt: reg.next_arm_at, armBond: bondNow === undefined ? undefined : units(bondNow), armBudget: budget, strikes: reg.strikes, armed: arm ?? null, frozen: frozen.frozen, frozenBy: by, balances: { tusdc: units(bals[0]), tblnd: units(bals[1]) }, ...(book ? { vault: { totalAssets: units(book.totalAssets), totalSupply: units(book.totalSupply) } } : {}), latestLedger: latest };
      const state = kind === "vault" ? (frozen.frozen ? "PAUSED (OZ Pausable)" : "open for deposits") : frozen.frozen ? "FROZEN" : "trading";
      return out(
        [
          `pool ${pool} (${kind === "vault" ? "OZ vault" : kind}; registry ${bg.registryId})`,
          `  ${reg.paid ? "PAID" : "open"}; escrow ${units(reg.escrow)} of bounty ${units(reg.terms.bounty)}; full at ${reg.terms.full_at_bps} bps, floor ${reg.terms.min_loss_bps} bps; bond ${units(reg.terms.bond)}${bondNow !== undefined && bondNow !== reg.terms.bond ? ` (the next arm costs ${units(bondNow)}: ${reg.strikes} strike${Number(reg.strikes) === 1 ? "" : "s"})` : ""}, window ${reg.terms.arm_window}`,
          `  pins ${pins ? "intact" : "CHANGED (claims pay nothing)"}; ${state}${by && by !== "Nobody" ? ` (held by ${by}${by === "Arm" ? "" : by === "Grace" ? `: a grace hold after a slashed or expired arm; the owner can release it, anyone can end it after the grace period (${BIN} end-grace ${pool})` : ": no arm starts, only the owner lifts it"})` : ""}; ${book ? `${names[0]} ${units(bals[0])} (total_assets ${units(book.totalAssets)}, ${units(book.totalSupply)} shares)` : `${names[0]} ${units(bals[0])}, ${names[1]} ${units(bals[1])}`}`,
          `  ${arm ? `ARMED by ${arm.finder} at ${arm.at}, until ${arm.until} (now ${latest})` : "not armed"}${budget ? `; arm budget ${budget.left >= 4_320 ? "full, 4320 ledgers" : `${budget.left} ledgers left this period`} (an arm takes ${Number(reg.terms.arm_window) + Number(reg.terms.grace_ledgers ?? 0) + 1})${budget.left >= 4_320 ? "" : `, resets at ledger ${budget.resetsAt}`}` : ""}`,
          `  guard ${reg.guard}, verifier ${reg.verifier}`,
        ].join("\n"),
        s,
      );
    }

    case "probe": {
      const pool = need(arg, "<pool>");
      const bg = clientFor(pool);
      const w = await wasmArg(bg);
      const p = await bg.probe(pool, w.bytes);
      const cap = await bg.balance(token(bg), p.exploitAddress).catch(() => 0n);
      return out(
        `${basename(w.path)} on ${pool}: ${p.raw}\n  ${explainOutcome(p.outcome)}${p.freezeCode !== undefined ? `\n  freeze check: ${freezeLine(p.freezeCode)}` : ""}${p.paid ? "\n  (this registration already paid out: a claim would be refused, AlreadyPaid)" : ""}\n  exploit runs at ${p.exploitAddress} (capital there: ${units(cap)})`,
        { ...p, wasm: w.path, wasmSha256: bytesToHex(sha256(w.bytes)), capital: units(cap) },
      );
    }

    case "fund-exploit": {
      const bg = clientFor(o.pool);
      const w = await wasmArg(bg);
      const amount = parseUnits(o.amount ?? "2000");
      const tok = token(bg);
      const at = await bg.exploitAddress(w.bytes);
      const has = await bg.balance(tok, at).catch(() => 0n);
      if (has >= amount) return out(`${at} already holds ${units(has)} (at least ${units(amount)}): nothing to send`, { ok: true, address: at, amount: units(amount), already: units(has) });
      const throwaway = !(o.source ?? o.as);
      const signer = await keyOrThrowaway(bg, "fund-exploit");
      let own = await bg.balance(tok, signer.publicKey()).catch(() => 0n);
      let bought: Awaited<ReturnType<typeof buyWithXlm>> | undefined;
      const xlm = tok === dep().contracts.xlm;
      if (own < amount - has && !xlm && (throwaway || o.buy)) {
        // The throwaway key holds only Friendbot's XLM: buy the capital from the SDEX offer first (as `faucet`).
        bought = await buyWithXlm(bg, signer, tok, units(amount - has - own), { horizonUrl: o.horizon, maxXlm: o["max-xlm"] }).catch((e) => fail(`fund-exploit: ${e?.message ?? e}`));
        if (!o.json) console.log(`bought ${bought.amount} ${bought.asset.split(":")[0]} for at most ${bought.maxXlm} XLM (quote ${bought.costXlm}); tx ${bought.tx ? tx(bg, { hash: bought.tx } as TxResult) : "-"}`);
        own = bought.balance;
      }
      if (own < amount - has) {
        const code = xlm ? "XLM" : await sacAsset(bg, tok).then((a) => a.getCode()).catch(() => tok);
        return fail(
          `${signer.publicKey()} holds ${units(own)} ${code}, needs ${units(amount - has)}.` +
            (xlm ? "" : ` Buy it with XLM: ${BIN} faucet --token ${o.token ?? "tusdc"} --amount ${units(amount - has - own)}${o.source ? ` --source ${o.source}` : ""} (or pass --buy here).`),
        );
      }
      const r = await bg.fundExploit(signer, w.bytes, tok, amount - has);
      check(r, "fund-exploit");
      return out(`funded ${r.address} with ${units(amount - has)} (now ${units(amount)}); tx ${tx(bg, r)}\n  locked there for good: later claims with this Wasm on this kit reuse it`, { ok: true, address: r.address, amount: units(amount), sent: units(amount - has), tx: r.hash, bought: bought ? { ...bought, balance: units(bought.balance) } : undefined });
    }

    case "faucet": {
      const bg = client();
      const tok = token(bg);
      if (tok === dep().contracts.xlm) fail("faucet: that is XLM; Friendbot gives XLM (https://friendbot.stellar.org?addr=G...)");
      const signer = await keyOrThrowaway(bg, "faucet");
      if (!(o.source ?? o.as) && !o.json) console.log("faucet: the tokens stay at that throwaway account, whose key is not kept: pass --source to keep them, or use fund-exploit, which buys and funds in one go");
      const r = await buyWithXlm(bg, signer, tok, o.amount ?? "2000", { horizonUrl: o.horizon, maxXlm: o["max-xlm"] }).catch((e) => fail(`faucet: ${e?.message ?? e}`));
      const code = r.asset.split(":")[0];
      return out(
        `bought ${r.amount} ${code} for at most ${r.maxXlm} XLM (quote ${r.costXlm} XLM); trustline ${r.trustline}\n  tx ${r.tx ? tx(bg, { hash: r.tx } as TxResult) : "-"}\n  ${signer.publicKey()} now holds ${units(r.balance)} ${code} (SAC ${tok})`,
        { ok: true, account: signer.publicKey(), ...r, balance: units(r.balance) },
      );
    }

    case "arm": {
      const pool = need(arg, "<pool>");
      const bg = clientFor(pool);
      const finder = key();
      const w = await wasmArg(bg);
      const payee = o.payee ?? finder.publicKey();
      const salt = o.salt ? hexToBytes(o.salt) : randomBytes(32);
      // A reveal that proves nothing (1002, 1004, 1005, ...) loses the bond, and the Wasm is public by then. The
      // probe runs the same measurement for free, so arm only an exploit it shows would pay or return the bond.
      if (!o["no-probe"]) {
        const p = await bg.probe(pool, w.bytes);
        const bondBack = [1003, 1006, 1007, 1009].includes(p.outcome.code);
        if (!p.outcome.paid && !bondBack)
          fail(`arm: the probe says a reveal would not pay on ${pool} (${p.outcome.code}: ${explainOutcome(p.outcome)}), and under an arm that loses the bond. Check the exploit and its capital (${BIN} probe, ${BIN} fund-exploit), or pass --no-probe to arm anyway.`);
      }
      // An arm reserves window + grace + 1 ledgers of the pool's arm budget (Registry error 33 ArmBudget when it does
      // not fit): check first, so nothing is sent and no claim file is written for an arm the Registry would refuse.
      const reg = await bg.registration(pool).catch(() => undefined);
      const budget = await bg.armBudget(pool).catch(() => undefined);
      const needs = reg ? Number(reg.terms.arm_window) + Number(reg.terms.grace_ledgers ?? 0) + 1 : 0;
      if (budget && reg && budget.left < needs) fail(`arm: ${pool}'s arm budget is spent for this period (${budget.left} ledgers left, an arm takes ${needs}; ArmBudget, Registry #33). It resets at ledger ${budget.resetsAt} (now ${await bg.latestLedger()}). A sealed claim needs no budget: ${BIN} claim ${pool} --sealed`);
      const commitment = bytesToHex(bg.commitment(payee, pool, w.bytes, salt));
      const file = join(CLAIMS(), `${pool.slice(0, 8)}-${commitment.slice(0, 8)}.json`);
      // The claim file (with the salt) is written BEFORE the arm is sent. A crash or an RPC timeout after the
      // submission would otherwise leave an armed, frozen pool and no salt to reveal with: the bond is lost at
      // expiry. `status` says how far it got; `claim` finds the file by the arm's commitment either way.
      const base = { pool, payee, finder: finder.publicKey(), wasm: w.path, wasmSha256: bytesToHex(sha256(w.bytes)), salt: bytesToHex(salt), commitment, registry: bg.registryId, createdAt: new Date().toISOString() };
      writeClaimFile(file, { ...base, status: "sending" });
      const r = await guarded(() =>
        bg.arm(finder, { pool, payee, wasm: w.bytes, salt }, { allowPinChange: o["allow-pin-change"] }).catch((e) => {
          if (e instanceof PinCheckError) writeClaimFile(file, { ...base, status: "not sent", error: e.message });
          else writeClaimFile(file, { ...base, status: "unconfirmed", error: String(e?.message ?? e), note: `the arm may still have landed: check ${BIN} status ${pool}; this file keeps the salt` });
          throw e;
        }),
      );
      if (!r.ok) writeClaimFile(file, { ...base, status: r.hash ? "unconfirmed" : "not sent", error: r.error, armTx: r.hash, note: `the arm may still have landed: check ${BIN} status ${pool}; this file keeps the salt` });
      if (!r.ok && parseError(r.error)?.code === 33) {
        const b = await bg.armBudget(pool).catch(() => undefined);
        fail(`arm: ${r.error} ArmBudget: the pool's arm budget for this period is spent${b ? `; it resets at ledger ${b.resetsAt}` : ""}`);
      }
      check(r, "arm");
      if (bytesToHex(r.commitment) !== commitment) fail(`arm: the SDK committed ${bytesToHex(r.commitment)}, expected ${commitment}`);
      const claim = { ...base, status: "armed", armTx: r.hash, armedAt: r.ledger, until: r.until };
      writeClaimFile(file, claim);
      return out(`armed ${pool} until ledger ${r.until}: frozen now, bond posted\n  tx ${tx(bg, r)}\n  claim file ${file} (keep it: the reveal needs the salt)\n  reveal: ${BIN} claim ${pool} --claim-file ${file}`, { ok: true, ...claim, claimFile: file });
    }

    case "claim": {
      const pool = need(arg, "<pool>");
      const bg = clientFor(pool);
      const submitter = key();
      const openArm = o["claim-file"] ? undefined : await bg.armOf(pool);
      const found = o["claim-file"] ?? claimFileFor(pool, openArm ? bytesToHex(openArm.hash) : undefined);
      const file = found ? JSON.parse(readFileSync(found, "utf8")) : undefined;
      // A claim file found on its own (no --claim-file) is used only when it is the submitter's: another key's arm
      // file in the same folder would otherwise lend its payee and salt to this claim (a sealed claim under that
      // arm then computes the wrong commitment).
      const cf = o["claim-file"] || !file || file.finder === submitter.publicKey() ? found : undefined;
      const saved = cf ? file : undefined;
      const payee = o.payee ?? saved?.payee ?? submitter.publicKey();
      const allow = { allowPinChange: o["allow-pin-change"], force: o.force };
      let r: ClaimResult | undefined;
      let commitTx: string | undefined;
      if (o.exploit) {
        const s = await guarded(() => bg.sealedClaimAt(submitter, { pool, payee, exploit: o.exploit!, salt: o.salt ? hexToBytes(o.salt) : undefined }, allow));
        refusedStop(s.refused, s.commit.ok ? s.commit.hash : undefined);
        check(s.commit, "commit");
        commitTx = s.commit.hash;
        r = s.claim;
      } else {
        const w = await wasmArg(bg, o.wasm ?? saved?.wasm);
        const salt = o.salt ? hexToBytes(o.salt) : saved?.salt ? hexToBytes(saved.salt) : undefined;
        const arm = await bg.armOf(pool);
        const armedHere = !!arm && !!salt && bytesToHex(arm.hash) === bytesToHex(bg.commitment(payee, pool, w.bytes, salt));
        if (armedHere && !o.sealed) r = await guarded(() => bg.claimArmed(submitter, { pool, payee, wasm: w.bytes, salt: salt! }, { ...allow, armedAtLedger: Number(arm.at) }));
        else {
          // Under an open arm a sealed claim settles only with a commitment no newer than the arm (commit.at <=
          // arm.at; a paid one ends the arm Superseded, bond back to its finder). A commitment made now would be
          // newer, and the Registry refuses it (Armed, #21).
          const mine = salt ? await bg.view<any>(bg.registryClient(), "commit_of", { pool, hash: bg.commitment(payee, pool, w.bytes, salt) }).catch(() => undefined) : undefined;
          if (arm && !mine) fail(`${pool} is armed by ${arm.finder} (at ledger ${arm.at}) with another commitment. A sealed claim settles under an open arm only with a commitment made no later than the arm, and you have none for this payee, Wasm and salt; a new one would be refused (Armed, Registry #21)`);
          if (arm && Number(mine.at) > Number(arm.at)) fail(`${pool} is armed by ${arm.finder} at ledger ${arm.at}; your commitment is from ledger ${mine.at}, after the arm, so a sealed claim is refused (Armed, Registry #21)`);
          if (mine) r = await guarded(() => bg.claimSealed(submitter, { pool, payee, wasm: w.bytes, salt: salt! }, allow));
          else {
            const s = await guarded(() => bg.sealedClaim(submitter, { pool, payee, wasm: w.bytes, salt }, allow));
            refusedStop(s.refused, s.commit.ok ? s.commit.hash : undefined);
            check(s.commit, "commit");
            commitTx = s.commit.hash;
            r = s.claim;
          }
        }
      }
      refusedStop(r!.refused, commitTx);
      check(r!, "claim");
      const oc = r!.outcome!;
      return out(
        `${explainOutcome(oc)}\n  ${r!.claimed ? `claimed event: kind ${r!.claimed.kind}, code ${r!.claimed.code} (${describeCode(r!.claimed.code).name}), paid ${units(r!.claimed.paid)}, frozen ${r!.claimed.frozen}${r!.claimed.lossBps > 0 && r!.claimed.freezeBlocks !== undefined ? `, freeze blocks it: ${r!.claimed.freezeBlocks ? "yes" : "no"}` : ""}` : "no claimed event"}${r!.disarmed ? `\n  disarmed: ${r!.disarmed.reason}${r!.disarmed.reason === "Superseded" ? ` (this sealed claim was committed no later than the open arm and was paid; the arm ends${r!.disarmed.bondTo === bg.registryId ? "" : ", its bond goes back to its finder"}, no strike)` : ""}, bond ${units(r!.disarmed.bond)} ${bondDest(r!.disarmed.bondTo, bg.registryId)}${r!.disarmed.reason === "Slashed" && !r!.disarmed.unfrozen ? `; the pool stays frozen: a grace hold if the freeze was the arm's (the owner can release it; anyone can end it after the grace period: ${BIN} end-grace ${pool})` : ""}` : ""}\n  tx ${tx(bg, r!)}${r!.pad ? `\n  write bytes: simulated ${r!.pad.simWriteBytes} + pad ${r!.pad.pad}` : ""}`,
        { ok: true, outcome: oc, claimed: r!.claimed, disarmed: r!.disarmed, tx: r!.hash, commitTx, pad: r!.pad, feeCharged: r!.feeCharged },
      );
    }

    case "expire": {
      const bg = clientFor(arg);
      const r = await bg.expire(key(), need(arg, "<pool>"));
      check(r, "expire");
      const dz = r.disarmed;
      const where = dz && dz.bondTo === bg.registryId ? bondDest(dz.bondTo, bg.registryId) : dz?.reason === "Expired" ? "to the protocol" : `back to the finder (${dz?.reason ?? "?"})`;
      const by = dz?.unfrozen ? undefined : await bg.frozenBy((await bg.registration(arg!))?.guard ?? "").catch(() => undefined);
      const reg = by === "Grace" ? await bg.registration(arg!).catch(() => undefined) : undefined;
      const until = reg ? await bg.graceUntil(reg.guard).catch(() => undefined) : undefined;
      // The grace period counts from the end of the arm window, so an expiry sent after window + grace lifts the
      // freeze at once.
      const freeze = dz?.unfrozen ? "the arm's freeze lifted (no grace left: it counts from the end of the arm window)" : by === "Grace" ? `the arm's freeze is a grace hold now${until ? ` until ledger ${until}` : ""} (counted from the end of the arm window; the owner can release it; anyone can end it after that: ${BIN} end-grace ${arg})` : "the pool stays frozen (a hold, or the owner's role)";
      return out(`expired: bond ${units(r.value as bigint)} ${where}; ${freeze}; tx ${tx(bg, r)}`, { ok: true, bond: units(r.value as bigint), disarmed: dz, tx: r.hash });
    }

    case "hold":
    case "release": {
      const pool = need(arg, "<pool>");
      const bg = clientFor(pool);
      const owner = key("bg-owner");
      const reg = await bg.registration(pool);
      const guard = o.guard ?? reg?.guard ?? fail(`${pool} is not registered here: give --guard C...`);
      const r = cmd === "hold" ? await bg.hold(owner, guard) : await bg.release(owner, guard);
      check(r, cmd, false);
      const by = await bg.frozenBy(guard).catch(() => "?");
      return out(`${cmd === "hold" ? "held" : "released"} ${pool} through Guard ${guard}: frozen by ${by}; tx ${tx(bg, r)}`, { ok: true, pool, guard, frozenBy: by, tx: r.hash });
    }

    case "report": {
      const pool = need(arg, "<pool>");
      const bg = clientFor(pool);
      const reporter = key();
      const w = await wasmArg(bg, o.wasm ?? "exploit_harmless");
      const s = await bg.report(reporter, pool, w.bytes, o.payee);
      check(s.commit, "commit");
      check(s.claim!, "report");
      const oc = s.claim!.outcome!;
      return out(`${explainOutcome(oc)}\n  frozen: ${s.claim!.claimed?.frozen}; tx ${tx(bg, s.claim!)}`, { ok: true, outcome: oc, claimed: s.claim!.claimed, tx: s.claim!.hash, commitTx: s.commit.hash });
    }

    case "end-grace": {
      // Registry `end_grace(pool) -> bool`, open to anyone: after a slashed or expired arm the arm's freeze is a
      // grace hold (FrozenBy::Grace) for terms.grace_ledgers; after that anyone may end it. Built raw (no binding yet).
      const pool = need(arg, "<pool>");
      if (!isContractId(pool)) fail(`end-grace: ${pool} is not a contract id (C...)`);
      const bg = clientFor(pool);
      const op = new Contract(bg.registryId!).call("end_grace", Address.fromString(pool).toScVal());
      // Simulate first, so no throwaway key is funded for a call the Registry would refuse.
      const sim = await bg.simulate(bg.viewSource, op);
      if (rpc.Api.isSimulationError(sim)) {
        const code = parseError(sim.error)?.code;
        const missing = /MissingValue|non-?existent (contract )?function/i.test(sim.error) ? `: the Registry ${bg.registryId} has no end_grace (deployed before grace holds)` : "";
        return fail(`end-grace: ${errorText(sim.error)}${code !== undefined && REGISTRY_ERRORS[code] ? ` ${REGISTRY_ERRORS[code]}` : ""}${missing} (nothing sent)`);
      }
      const would = sim.result?.retval ? scValToNative(sim.result.retval) : undefined;
      if (would === false) return out(`end-grace: nothing to end on ${pool} (no grace hold, or the Guard no longer holds the role); nothing sent`, { ok: true, pool, ended: false, sent: false });
      const signer = await keyOrThrowaway(bg, "end-grace");
      const r = check(await bg.send(signer, op), "end-grace");
      const guard = (await bg.registration(pool))?.guard;
      const by = guard ? await bg.frozenBy(guard).catch(() => "?") : "?";
      return out(`end-grace ${pool}: ${r.value === false ? "nothing ended" : "grace hold ended"}; frozen by ${by}; tx ${tx(bg, r)}`, { ok: true, pool, ended: r.value !== false, frozenBy: by, tx: r.hash });
    }

    case "watch": {
      const d = dep();
      if (!o.all && !arg) fail("watch: give a pool (C...) or --all");
      if (arg && !isContractId(arg)) fail(`watch: ${arg} is not a contract id (C...)`);
      const from = o.from === undefined ? undefined : Number(o.from);
      if (from !== undefined && !(Number.isInteger(from) && from > 0)) fail(`watch: --from ${o.from} is not a ledger number`);
      const interval = Number(o.interval ?? 5);
      if (!(interval > 0)) fail(`watch: --interval ${o.interval} is not a number of seconds`);
      if (o.webhook && !/^https?:\/\//.test(o.webhook)) fail(`watch: --webhook ${o.webhook} is not an http(s) URL`);
      const registries = o.registry ? [o.registry] : [...new Set([d.contracts.registry, d.oz?.registry, d.defindex?.registry].filter((x): x is string => !!x))];
      // Guards known from the deployment file (guard -> pool); any other is checked against the registration.
      const guards: Record<string, string> = {};
      for (const p of [...d.pairs, ...(d.canonical ? [d.canonical] : []), ...(d.oz?.pairs ?? [])]) if (p.guard) guards[p.guard] = p.protected;
      if (d.defindex) guards[d.defindex.guard] = d.defindex.vault;
      const guardOf = async (pool: string) => {
        for (const r of registries) {
          const reg = await client(r).registration(pool);
          if (reg) return reg.guard as string;
        }
        return undefined;
      };
      const bg = client();
      if (arg && !Object.values(guards).includes(arg)) {
        const g = await guardOf(arg).catch(() => undefined);
        if (g) guards[g] = arg;
        else console.error(`watch: ${arg} is not registered in ${registries.join(", ")} now; watching its Registry events (its Guard is checked when one appears)`);
      }
      const scope: WatchScope = { registries, pools: arg ? [arg] : undefined, guards, guardOf };
      const ctl = new AbortController();
      process.on("SIGINT", () => ctl.abort());
      process.on("SIGTERM", () => ctl.abort());
      const sleep = (ms: number) =>
        new Promise<void>((r) => {
          const t = setTimeout(r, ms);
          ctl.signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
        });
      const start = from ?? (await bg.latestLedger()) - 60;
      console.error(`watch: ${arg ?? "every pool"} on ${registries.length} Registries (${registries.join(", ")}) from ledger ${start}${o.once ? ", once" : `, every ${interval} s (Ctrl-C to stop)`}${o.webhook ? `; POST to ${o.webhook}` : ""}`);
      const r = await watchEvents({
        server: bg.server,
        scope,
        from: start,
        intervalMs: interval * 1000,
        once: o.once,
        explorer: bg.explorer,
        signal: ctl.signal,
        sleep,
        onNote: (m) => console.error(`watch: ${m}`),
        onEvent: async (e) => {
          console.log(o.json ? JSON.stringify(webhookBody(e)) : formatWatched(e));
          if (o.webhook) {
            const err = await postWebhook(o.webhook, e);
            if (err) console.error(`watch: webhook ${o.webhook}: ${err} (event ${e.id} not delivered)`);
          }
        },
      });
      console.error(`watch: ${r.events} events${r.lastLedger ? ` up to ledger ${r.lastLedger}` : ""}`);
      return;
    }

    case "register": {
      const bg = clientFor(o.pool);
      const protocol = key("bg-owner");
      const terms = checkTerms(termsFromFlags());
      const r = await bg.register(protocol, { pool: need(o.pool, "--pool"), guard: need(o.guard, "--guard"), verifier: need(o.verifier, "--verifier"), token: token(bg, o.token ?? "xlm"), terms });
      check(r, "register");
      return out(`registered ${o.pool}; tx ${tx(bg, r)}`, { ok: true, pool: o.pool, tx: r.hash });
    }

    case "protect": {
      const target = need(arg, "<vault|pool>");
      if (!isContractId(target)) fail(`protect: ${target} is not a contract id (C...)`);
      // Never a default identity here: protect signs as the target's owner, and every step moves a role or funds.
      if (!(o.source ?? o.as)) fail("protect signs as the owner (or admin, or controller) of the target: pass --source <identity> or --source env:VAR (a secret key in that variable)");
      const terms = checkTerms(termsFromFlags());
      const owner = key();
      const bg = client();
      const d = dep();
      const dry = o["dry-run"];
      // The state file: written after every step (status "partial"), so a run that stops (a failed register after
      // the role went to the Guard, an RPC timeout) is finished by the same command, which reads it and skips the
      // steps that are done on chain. It is read strictly before anything else (another target's, key's or
      // network's file, or a broken one, is refused and left as it is), and protect checks every id in it on chain
      // before it signs anything. The default name is the whole target id; a file from before (the first 8
      // characters) is used only if it is this target's.
      const dir = join(process.cwd(), ".bg/protect");
      const short = join(dir, `${target.slice(0, 8)}.json`);
      const shortOk = () => {
        try {
          return JSON.parse(readFileSync(short, "utf8"))?.target === target;
        } catch {
          return false;
        }
      };
      const full = join(dir, `${target}.json`);
      const file = resolve(o.out ?? (!existsSync(full) && existsSync(short) && shortOk() ? short : full));
      let resume: ProtectState | undefined;
      try {
        resume = loadProtectState(file, target, { protocol: owner.publicKey(), network: d.network, passphrase: bg.passphrase });
      } catch (e: any) {
        return fail(`protect: ${e?.message ?? e}`);
      }
      await sameNetwork(bg, "protect");
      const shapes = ["pauser", "role", "comet"];
      if (o.shape && !shapes.includes(o.shape)) fail(`protect: --shape is one of ${shapes.join(", ")}`);
      const shape = (o.shape as Shape | undefined) ?? (await detectShape(bg, target, owner.publicKey(), o.role ?? "pauser"));
      if (!shape) return fail(`protect: ${await unsupportedReason(bg, target, owner.publicKey())}`);
      const vw = d.wasmSha256.verifier_vault, cw = d.wasmSha256.verifier_comet;
      if (!vw || !cw) fail("protect: the deployment file records no verifier_vault / verifier_comet Wasm hash");
      const weights = o.weights ? o.weights.split(",").map(Number) : undefined;
      if (weights?.some((w) => !(Number.isInteger(w) && w > 0))) fail(`protect: --weights ${o.weights} is not a list of positive integers`);
      if (!o.json) {
        console.log(`protect ${target} (${shape === "comet" ? "Comet, getter get_controller" : shape === "role" ? `OZ AccessControl, role ${o.role ?? "pauser"}` : "OZ pauser() getter"}) as ${owner.publicKey()}${o.registry ? `, on your kit ${o.registry}` : ""}${dry ? ": DRY RUN, nothing is sent" : ""}`);
        if (resume) console.log(`  resuming from ${file} (status ${resume.status}): finished steps are checked on chain and skipped`);
        console.log("  order: kit, canary, verifier, guard, role (the freeze role goes to the Guard), register. The role comes before register because register checks the Guard holds it; if a step fails, run the same command again to finish");
      }
      const mark = (st: Step) => (st.status === "skipped" ? "done" : st.status === "planned" ? "plan" : st.ok ? "ok" : "FAILED");
      const write = (x: object) => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, toJson({ ...x, network: d.network, passphrase: bg.passphrase, updatedAt: new Date().toISOString() }, 2) + "\n");
      };
      const p = await protect(bg, {
        target,
        shape,
        owner,
        factory: d.contracts.factory,
        verifierWasm: { vault: vw, comet: cw },
        registry: o.registry ?? resume?.registry,
        bountyToken: token(bg, o.token ?? "xlm"),
        terms,
        role: o.role,
        setter: o.setter,
        weights,
        dryRun: dry,
        resume,
        save: write,
        log: (st) => !o.json && console.log(`  ${mark(st).padEnd(6)} ${st.step.padEnd(8)} ${st.what}${st.hash ? `\n           ${tx(bg, { hash: st.hash } as TxResult)}` : ""}${st.error ? `\n           ${st.error}` : ""}`),
      }).catch((e) => fail(`protect: ${e?.message ?? e}${dry || e instanceof ProtectStateError ? "" : `\n  state saved in ${file}: run the same command again to resume`}`));
      if (dry) return out([`dry run: ${p.steps.length} steps listed, nothing sent`, `  run it without --dry-run to send them`].join("\n"), { ok: true, ...p });
      write(p);
      return out(
        [
          `protected ${target}: registered with a bounty of ${p.terms.bounty}, bond ${p.terms.bond}, window ${p.terms.armWindow}${p.resumed.length ? ` (resumed: ${p.resumed.join(", ")} done before)` : ""}`,
          `  registry ${p.registry} (your kit; sandbox ${p.sandbox ?? "?"})`,
          `  guard    ${p.guard}`,
          `  verifier ${p.verifier} (canary ${p.canary})`,
          `  ids in ${file}`,
          `  check it: ${BIN} status ${target} --registry ${p.registry}`,
        ].join("\n"),
        { ok: true, ...p, file },
      );
    }

    case "keepalive": {
      const bg = client();
      const d = dep();
      const signer = await keyOrThrowaway(bg, "keepalive");
      const exploit = (await wasmArg(bg, "exploit_comet")).bytes;
      const keys = await deploymentKeys(bg, d, exploit, (s) => !o.json && console.log(s), d.oz ? (await wasmArg(bg, "exploit_oz_vault")).bytes : undefined);
      let restored: TxResult | undefined;
      if (o.restore) {
        const h = await bg.health(d);
        if (h.state === "ARCHIVED") restored = check(await bg.restore(signer, keys), "restore");
      }
      const r = await bg.extendTtl(signer, keys, o.ttl ? Number(o.ttl) : undefined, 60, (n, x) => !o.json && console.log(`   extended ${n}/${keys.length} (${x.hash?.slice(0, 10)})`));
      return out(`extended ${r.entries} entries to ${r.extendTo} ledgers (about ${Math.round((r.extendTo * 5) / 86_400)} days); fee ${units(r.fee)} XLM`, { ok: true, entries: r.entries, extendTo: r.extendTo, feeXlm: units(r.fee), txs: r.results.map((x) => x.hash), restoreTx: restored?.hash });
    }

    default:
      fail(`unknown command ${cmd}\n\n${HELP}`, 2);
  }
}

/**
 * A claim the SDK did not send because its simulation would neither pay nor return the bond (`claimVerdict`): print
 * the simulated outcome and why, and exit 3. `commitTx`: a commitment that was already recorded (kept; reusable with
 * --salt).
 */
function refusedStop(v: ClaimResult["refused"], commitTx?: string): void {
  if (!v) return;
  const what = v.kind === "armed" ? "the armed reveal" : "the sealed claim";
  const msg = [
    `claim NOT sent: ${what} was simulated and ${v.outcome.paid ? "pays" : `would settle NotPaid(${v.outcome.code}) ${v.outcome.info.name}`}`,
    `  simulated: ${explainOutcome(v.outcome)}`,
    v.kind === "armed" ? `  an armed claim with this code: ${v.outcome.paid ? "-" : v.outcome.info.armed}` : `  a sealed claim with this code: ${v.outcome.paid ? "-" : v.outcome.info.sealed}`,
    `  why: ${v.reason}`,
    ...(commitTx ? [`  the commitment was recorded (tx ${commitTx}); it stays usable with the same --salt`] : []),
    `  check: ${BIN} probe ${arg} --wasm <file>, ${BIN} status ${arg}; to send anyway: the same command with --force`,
  ].join("\n");
  if (o.json) console.log(toJson({ ok: false, refused: true, kind: v.kind, outcome: v.outcome, reason: v.reason, commitTx }, 2));
  else console.error(msg);
  process.exit(3);
}

async function guarded<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof PinCheckError) return fail(`${e.message}. Pass --allow-pin-change to send anyway.`);
    throw e;
  }
}

/** Write a claim file whole or not at all (a temporary file, then a rename), so a crash never leaves half a salt. */
function writeClaimFile(file: string, claim: object) {
  mkdirSync(CLAIMS(), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, toJson(claim, 2) + "\n");
  renameSync(tmp, file);
}

/** The pool's claim file whose commitment is the open arm's (if any), else the newest one. */
function claimFileFor(pool: string, armHash?: string): string | undefined {
  if (!existsSync(CLAIMS())) return undefined;
  const files = readdirSync(CLAIMS())
    .filter((x) => x.startsWith(pool.slice(0, 8)) && x.endsWith(".json"))
    .map((x) => join(CLAIMS(), x))
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
  if (armHash) {
    const hit = files.find((f) => {
      try {
        return JSON.parse(readFileSync(f, "utf8")).commitment === armHash;
      } catch {
        return false;
      }
    });
    if (hit) return hit;
  }
  return files.at(-1);
}

main().catch((e) => fail(String(e?.message ?? e)));
