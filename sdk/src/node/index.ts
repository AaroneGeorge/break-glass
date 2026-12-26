// Node-only helpers for the CLI and the scripts: stellar CLI identities, Wasm files, the deployment file and the
// prebuilt-Wasm fetch. Never imported by the browser-safe core (src/*.ts).
//
// Keys: the bg-* identities live in the stellar CLI's local config (~/.config/stellar). They are read with
// `stellar keys secret <alias>` and never printed or written anywhere. Without the stellar CLI (the prebuilt path
// on a machine that has only Node), throwaway keys are made in memory and funded by Friendbot.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { BreakGlass } from "../client.js";
import { FriendbotBusyError } from "../friendbot.js";
import { bytesToHex, sha256, toJson } from "../util.js";
import type { Deployment } from "../deployment.js";

export * from "./stack.js";
export * from "./drill.js";
export * from "./oz.js";
export * from "./canonical.js";
export * from "./faucet.js";
export * from "./protect.js";

/** The repository root (this file is at sdk/src/node/ in source and sdk/dist/sdk/src/node/ when built). */
export function repoRoot(): string {
  let d = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(d, "Cargo.toml")) && existsSync(join(d, "contracts"))) return d;
    d = dirname(d);
  }
  return resolve(process.cwd());
}

export function hasTool(cmd: string, args = ["--version"]): boolean {
  return spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
}

export type KeyMode = "stellar" | "ephemeral";

/** Where keys come from: the stellar CLI (default when installed) or throwaway in-memory keys (BG_KEYS=ephemeral). */
export function keyMode(): KeyMode {
  if (process.env.BG_KEYS === "ephemeral") return "ephemeral";
  if (process.env.BG_KEYS === "stellar") return "stellar";
  return hasTool("stellar") ? "stellar" : "ephemeral";
}

const ephemeral = new Map<string, Keypair>();

/** No stellar CLI to read an identity from, and throwaway keys were not asked for. */
export class NoStellarCliError extends Error {}

/**
 * The key of a stellar CLI identity (e.g. "bg-alice"). Never printed. A throwaway in-memory key is made only when
 * asked for: `mode` "ephemeral" (ensureFunded passes keyMode(), so the scripts keep their throwaway keys without the
 * CLI) or BG_KEYS=ephemeral. Otherwise, without the stellar CLI it throws NoStellarCliError: it never invents a key
 * that would sign as someone nobody funded.
 */
export function identity(alias: string, mode?: KeyMode): Keypair {
  const m = mode ?? (process.env.BG_KEYS === "ephemeral" ? "ephemeral" : "stellar");
  if (m === "ephemeral") {
    let k = ephemeral.get(alias);
    if (!k) ephemeral.set(alias, (k = Keypair.random()));
    return k;
  }
  if (!hasTool("stellar"))
    throw new NoStellarCliError(
      `no Stellar CLI here to read the identity "${alias}" from: install it (https://developers.stellar.org/docs/tools/cli/install-cli), or use throwaway keys with BG_KEYS=ephemeral`,
    );
  const secret = execFileSync("stellar", ["keys", "secret", alias], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  return Keypair.fromSecret(secret);
}

/**
 * Make sure an identity exists and is funded on testnet. Creates it in the stellar CLI config if missing (no
 * secret is printed) and funds it with Friendbot (retry and backoff) only if the account does not exist yet.
 * Throws FriendbotBusyError with a clear message on a Friendbot 429.
 */
export async function ensureFunded(bg: BreakGlass, alias: string, opts: { tries?: number; minXlm?: bigint } = {}): Promise<Keypair> {
  const mode = keyMode();
  if (mode === "stellar") {
    const has = spawnSync("stellar", ["keys", "address", alias], { stdio: "ignore" }).status === 0;
    if (!has) execFileSync("stellar", ["keys", "generate", alias, "--network", "testnet"], { stdio: "ignore" });
  }
  const kp = identity(alias, mode);
  if (!(await bg.accountExists(kp.publicKey()))) {
    try {
      await bg.friendbot(kp.publicKey(), { tries: opts.tries ?? 4, firstWaitMs: 2000 });
    } catch (e) {
      if (e instanceof FriendbotBusyError)
        throw new FriendbotBusyError(
          `Friendbot could not fund ${alias} (${kp.publicKey()}): ${e.message}. Testnet's Friendbot is rate-limiting; wait a few minutes and run again, or fund the account from another testnet account.`,
          e.status,
        );
      throw e;
    }
  }
  if (opts.minXlm && (await bg.xlmBalance(kp.publicKey())) < opts.minXlm) {
    throw new Error(`${alias} (${kp.publicKey()}) has less than ${opts.minXlm / 10_000_000n} XLM; top it up (bg-* accounts are funded once by Friendbot)`);
  }
  return kp;
}

/**
 * Top an account up to at least `minXlm` by funding throwaway accounts with Friendbot (10,000 XLM each) and
 * merging them into it. Testnet only.
 */
export async function topUp(bg: BreakGlass, to: Keypair, minXlm: bigint, log: (s: string) => void = () => {}) {
  const { Operation } = await import("@stellar/stellar-sdk");
  for (let i = 0; i < 20 && (await bg.xlmBalance(to.publicKey())) < minXlm * 10_000_000n; i++) {
    const tmp = Keypair.random();
    await bg.friendbot(tmp.publicKey(), { tries: 4 });
    const r = await bg.sendClassic(tmp, [Operation.accountMerge({ destination: to.publicKey() })]);
    if (!r.ok) throw new Error(`top-up merge failed: ${r.error}`);
    log(`topped up ${to.publicKey().slice(0, 8)}... with a Friendbot account (+~10,000 XLM)`);
  }
}

// ---------- Wasm files ----------

/** sha256 hex of a file's bytes. */
export const sha256Hex = (b: Uint8Array) => bytesToHex(sha256(b));

/**
 * Where the Wasm comes from. "build": target/ after `stellar contract build` and scripts/fetch-comet.sh.
 * "prebuilt": target/prebuilt/, filled by fetchPrebuilt (by hash from testnet or from a release).
 */
export type WasmSource = { mode: "build" | "prebuilt"; dir: string; cometPath: string };

export function wasmSource(root = repoRoot(), mode: "build" | "prebuilt" = "build"): WasmSource {
  return mode === "build"
    ? { mode, dir: join(root, "target/wasm32v1-none/release"), cometPath: join(root, "target/comet/comet_ef4cbfad.wasm") }
    : { mode, dir: join(root, "target/prebuilt"), cometPath: join(root, "target/prebuilt/comet_ef4cbfad.wasm") };
}

/** Read `bg_<name>.wasm` (or the Comet Wasm for name "comet_ef4cbfad"). */
export function readWasm(src: WasmSource, name: string): Uint8Array {
  const p = name === "comet_ef4cbfad" ? src.cometPath : join(src.dir, `bg_${name}.wasm`);
  if (!existsSync(p)) throw new Error(`missing ${p}: ${src.mode === "build" ? "run `stellar contract build` (and scripts/fetch-comet.sh for Comet)" : "run ./run.sh --prebuilt to fetch it"}`);
  return new Uint8Array(readFileSync(p));
}

/**
 * The prebuilt path: download every Wasm by its recorded sha256, from testnet's code entries (deploy.sh keeps them
 * alive for the network's maximum TTL) or, for our own contracts, from a release URL (`BG_RELEASE_URL`, files
 * named bg_<name>.wasm). Comet's Wasm only ever comes from testnet: it is never part of this repository or a
 * release of ours. Each file is checked against its hash.
 */
export async function fetchPrebuilt(bg: BreakGlass, hashes: Record<string, string>, root = repoRoot(), log: (s: string) => void = () => {}) {
  const src = wasmSource(root, "prebuilt");
  mkdirSync(src.dir, { recursive: true });
  const release = process.env.BG_RELEASE_URL?.replace(/\/$/, "");
  for (const [name, h] of Object.entries(hashes)) {
    const p = name === "comet_ef4cbfad" ? src.cometPath : join(src.dir, `bg_${name}.wasm`);
    if (existsSync(p) && sha256Hex(new Uint8Array(readFileSync(p))) === h) continue;
    let bytes: Uint8Array | undefined;
    try {
      bytes = await bg.fetchWasm(h);
    } catch (e: any) {
      if (!release || name === "comet_ef4cbfad") throw new Error(`prebuilt ${name}: ${e.message}`);
      const r = await fetch(`${release}/bg_${name}.wasm`);
      if (!r.ok) throw new Error(`prebuilt ${name}: not on testnet and the release returned HTTP ${r.status}`);
      bytes = new Uint8Array(await r.arrayBuffer());
      if (sha256Hex(bytes) !== h) throw new Error(`prebuilt ${name}: release file has sha256 ${sha256Hex(bytes)}, expected ${h}`);
    }
    writeFileSync(p, bytes);
    log(`fetched ${name} (${bytes.length} B, sha256 ${h.slice(0, 12)}...)`);
  }
  return src;
}

// ---------- the deployment file ----------

export const deploymentPath = (root = repoRoot()) => join(root, "deployments/testnet.json");

export function loadDeployment(path = deploymentPath()): Deployment {
  if (!existsSync(path)) throw new Error(`no ${path}: run ./deploy.sh first`);
  const d = JSON.parse(readFileSync(path, "utf8"));
  // Files written before deploy.sh have no `instances`: derive them from the flat ids and hashes.
  if (!d.instances) {
    const wasmOf: Record<string, string> = { factory: "kit_factory" };
    d.instances = Object.fromEntries(
      Object.entries(d.contracts as Record<string, string>)
        .filter(([k]) => !["xlm", "tusdc", "tblnd"].includes(k))
        .map(([k, id]) => [k, { id, wasm: d.wasmSha256?.[wasmOf[k] ?? k] ?? "" }]),
    );
  }
  return d as Deployment;
}

export function writeJson(path: string, v: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, toJson(v, 2) + "\n");
}

export function gitCommit(root = repoRoot()): string | undefined {
  try {
    return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

/** Seconds since t0 (ms), one decimal. */
export const secs = (t0: number) => ((Date.now() - t0) / 1000).toFixed(1);
