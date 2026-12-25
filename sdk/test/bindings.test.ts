// The SDK's copy of the generated bindings (src/bindings/, so the package is self-contained) is the repo's bindings/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../../..");

test("src/bindings/ is a copy of bindings/*/src/index.ts (scripts/gen-bindings.sh)", () => {
  const sdkCopy = join(root, "sdk/src/bindings");
  const names = readdirSync(sdkCopy).filter((f) => f.endsWith(".ts")).map((f) => f.slice(0, -3));
  assert.deepEqual(names.sort(), ["cometkit", "guard", "kit-factory", "launcher", "registry", "sandbox", "verifier-comet"]);
  for (const n of names) {
    const repo = join(root, "bindings", n, "src/index.ts");
    if (!existsSync(repo)) continue;
    assert.equal(readFileSync(join(sdkCopy, `${n}.ts`), "utf8"), readFileSync(repo, "utf8"), `${n}: run scripts/gen-bindings.sh`);
  }
});
