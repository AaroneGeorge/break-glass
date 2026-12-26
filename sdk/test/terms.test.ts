// Terms: register checks the Registry's bond and grace rules before anything is sent. With a bond, the bond is at
// least 1% of the bounty (BadBond 19) and window + grace + 1 is at most 4,320 ledgers (BadGrace 30). With bond 0
// arming is off and the window + grace rule does not apply.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { repoRoot } from "../src/node/index.js";

const BG = join(repoRoot(), "sdk/dist/cli/src/bg.js");
const POOL = "CCA2WHHMPXB4PPQNMAOR3EUOX2PXJIQWLMCR7RY7NAU6NTW2YUVJLGH2";

/** register with a throwaway key and no --guard: terms that pass stop at "missing --guard", before any network call. */
const register = (...terms: string[]) =>
  spawnSync(process.execPath, [BG, "register", "--pool", POOL, "--source", "env:BG_TERMS_TEST_SECRET", "--bounty", "50", ...terms], {
    encoding: "utf8",
    env: { HOME: process.env.HOME ?? "/", PATH: "/nonexistent", BG_TERMS_TEST_SECRET: Keypair.random().secret() },
    timeout: 30_000,
  });

test("cli: register refuses a bond under 1% of the bounty before sending", () => {
  const r = register("--bond", "0.4");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--bond 0\.4: with a bond, it must be at least 1% of the bounty \(0\.5\).*BadBond, #19/);
  assert.match(register("--bond", "0.5").stderr, /bg: missing --guard/);
});

test("cli: register with a bond refuses window + grace + 1 over 4,320 ledgers, and allows exactly 4,320", () => {
  const over = register("--bond", "5", "--window", "12", "--grace", "4308");
  assert.equal(over.status, 1);
  assert.match(over.stderr, /--window 12 \+ --grace 4308 \+ 1 = 4321 ledgers: with a bond, window \+ grace \+ 1 must be at most 4,320.*BadGrace, #30/);
  const edge = register("--bond", "5", "--window", "12", "--grace", "4307");
  assert.doesNotMatch(edge.stderr, /BadGrace/);
  assert.match(edge.stderr, /bg: missing --guard/);
});

test("cli: register with bond 0 leaves grace to the Registry's own bounds", () => {
  const r = register("--bond", "0", "--grace", "17280");
  assert.doesNotMatch(r.stderr, /BadGrace|BadBond/);
  assert.match(r.stderr, /bg: missing --guard/);
});
