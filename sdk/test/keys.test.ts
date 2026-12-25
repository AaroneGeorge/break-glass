// Keys: identity() never invents a key unless asked, and the CLI's value-moving commands never sign with a random
// key when the stellar CLI is missing (they say to install it or to pass --source env:VAR).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { NoStellarCliError, identity, repoRoot } from "../src/node/index.js";

const BG = join(repoRoot(), "sdk/dist/cli/src/bg.js");
const POOL = "CCA2WHHMPXB4PPQNMAOR3EUOX2PXJIQWLMCR7RY7NAU6NTW2YUVJLGH2";

/** Run `f` with no stellar CLI on PATH and BG_KEYS as given. */
function withoutStellar<T>(bgKeys: string | undefined, f: () => T): T {
  const saved = { PATH: process.env.PATH, BG_KEYS: process.env.BG_KEYS };
  process.env.PATH = "/nonexistent";
  if (bgKeys === undefined) delete process.env.BG_KEYS;
  else process.env.BG_KEYS = bgKeys;
  try {
    return f();
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.BG_KEYS === undefined) delete process.env.BG_KEYS;
    else process.env.BG_KEYS = saved.BG_KEYS;
  }
}

test("identity: no stellar CLI and no ephemeral request -> NoStellarCliError, never a random key", () => {
  withoutStellar(undefined, () => {
    assert.throws(() => identity("bg-keys-test"), (e: any) => e instanceof NoStellarCliError && /install it .*BG_KEYS=ephemeral/.test(e.message));
    assert.throws(() => identity("bg-keys-test", "stellar"), NoStellarCliError);
  });
});

test("identity: throwaway keys only when asked (mode 'ephemeral', or BG_KEYS=ephemeral), stable per alias", () => {
  withoutStellar(undefined, () => {
    const k = identity("bg-keys-test", "ephemeral");
    assert.ok(k instanceof Keypair);
    assert.equal(identity("bg-keys-test", "ephemeral").publicKey(), k.publicKey());
  });
  withoutStellar("ephemeral", () => assert.ok(identity("bg-keys-test-2") instanceof Keypair));
});

const cli = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [BG, ...args], { encoding: "utf8", env: { HOME: process.env.HOME ?? "/", PATH: "/nonexistent", ...env }, timeout: 30_000 });

test("cli: arm, claim, expire, hold, release, report, register without the stellar CLI stop with what to do", () => {
  const cases: [string, string[]][] = [
    ["arm", ["arm", POOL, "--wasm", "exploit_comet"]],
    ["claim", ["claim", POOL, "--wasm", "exploit_comet", "--salt", "00".repeat(32)]],
    ["expire", ["expire", POOL]],
    ["hold", ["hold", POOL, "--guard", "CASBYAOTHCGL2MSGLQD6W7BAHX25KA73VQD7ZYWGQFA5M3Z47D7R23VG"]],
    ["report", ["report", POOL]],
    ["register", ["register", "--pool", POOL]],
  ];
  for (const [name, args] of cases) {
    // BG_KEYS=ephemeral (the scripts' throwaway mode) must not leak into the CLI either.
    for (const env of [{}, { BG_KEYS: "ephemeral" }] as Record<string, string>[]) {
      const r = cli(args, env);
      assert.equal(r.status, 1, `${name}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`bg: ${name} signs with your key, and there is no Stellar CLI here`), name);
      assert.match(r.stderr, /Install the Stellar CLI .* or pass --source env:VAR/, name);
      assert.doesNotMatch(r.stderr, /Account not found/, name);
    }
  }
});

test("cli: --source env:VAR works without the stellar CLI (it gets past the key to the next check)", () => {
  const r = cli(["arm", POOL, "--wasm", "/nonexistent/x.wasm", "--source", "env:BG_KEYS_TEST_SECRET"], { BG_KEYS_TEST_SECRET: Keypair.random().secret() });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no Wasm at \/nonexistent\/x\.wasm/);
  const unset = cli(["arm", POOL, "--wasm", "x", "--source", "env:BG_KEYS_TEST_UNSET"]);
  assert.match(unset.stderr, /the variable BG_KEYS_TEST_UNSET is not set/);
});

test("cli: end-grace checks its argument before any network call", () => {
  const none = cli(["end-grace"]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /bg: missing <pool>/);
  const bad = cli(["end-grace", "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /end-grace: GA.* is not a contract id \(C\.\.\.\)/);
  assert.match(cli(["--help"]).stdout, /end-grace <pool> .*grace hold/);
});
