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

// Static build: dist/ holds plain files for any static host (Cloudflare Pages). No server code.
// ../deployments/*.json (testnet.json, canonical.json) are bundled at build time when present.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    assetsInlineLimit: 0, // fonts as files, so the CSP needs no data: fonts
    rollupOptions: { input: { main: resolve(import.meta.dirname, "index.html"), e0: resolve(import.meta.dirname, "e0.html") } },
  },
  server: { port: 5173, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] } },
  preview: { host: "127.0.0.1", headers: pagesHeaders },
});
