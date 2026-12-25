// Test helpers: fixtures are read from the source tree (sdk/test/fixtures), wherever the compiled test runs.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "../src/node/index.js";

export const fixture = (name: string) => JSON.parse(readFileSync(join(repoRoot(), "sdk/test/fixtures", name), "utf8"));
