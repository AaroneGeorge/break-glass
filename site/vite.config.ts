import { defineConfig } from "vite";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

// `vite preview` (used by the tests) serves the same security headers as public/_headers does on Cloudflare
// Pages, so the tests run under the production Content-Security-Policy.
const pagesHeaders = Object.fromEntries(
  readFileSync(resolve(import.meta.dirname, "public/_headers"), "utf8")
    .split("/assets/*")[0]
    .split("\n")
    .filter((l) => /^\s+[\w-]+:/.test(l))
    .map((l) => [l.trim().split(":")[0], l.trim().slice(l.trim().indexOf(":") + 1).trim()]),
);

// The folder whose canonical.json is the recorded run (src/recorded.ts globs "@bg-canonical/canonical.json"): the
// repo's deployments/, or BG_CANONICAL_DIR for the offline fixture test, which builds into dist-fixture/ and never
// into dist/.
const canonicalDir = process.env.BG_CANONICAL_DIR ? resolve(process.env.BG_CANONICAL_DIR) : resolve(import.meta.dirname, "../deployments");

// Static build: dist/ holds plain files for any static host (Cloudflare Pages). No server code.
// ../deployments/testnet.json and canonical.json are bundled at build time when present.
export default defineConfig({
  base: "./",
  // The browser-safe SDK (track C) and the generated bindings it imports, from source; one copy of the Stellar SDK.
  resolve: {
    alias: { "@break-glass/sdk": resolve(import.meta.dirname, "../sdk/src/index.ts"), "@bg-canonical": canonicalDir },
    dedupe: ["@stellar/stellar-sdk", "buffer"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    assetsInlineLimit: 0, // fonts as files, so the CSP needs no data: fonts
    rollupOptions: { input: { main: resolve(import.meta.dirname, "index.html") } },
  },
  server: { port: 5173, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] } },
  preview: { host: "127.0.0.1", headers: pagesHeaders },
});
