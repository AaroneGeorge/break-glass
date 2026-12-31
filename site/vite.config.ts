import { defineConfig } from "vite";
import { resolve } from "node:path";
import { docsInputs, docsLayout } from "./tools/docs-layout";
import { pagePolicy } from "./tools/page-policy";

// The folder whose canonical.json is the recorded run (src/recorded.ts globs "@bg-canonical/canonical.json"): the
// repo's deployments/, or BG_CANONICAL_DIR for the offline fixture test, which builds into dist-fixture/ and never
// into dist/.
const canonicalDir = process.env.BG_CANONICAL_DIR ? resolve(process.env.BG_CANONICAL_DIR) : resolve(import.meta.dirname, "../deployments");

// Static build: dist/ holds plain files for GitHub Pages (https://aaronegeorge.github.io/break-glass/, built and deployed
// by .github/workflows/pages.yml), so every path starts with the base /break-glass/. No server code.
// GitHub Pages sends no custom headers: the Content-Security-Policy is a <meta> in each page (tools/page-policy.ts),
// so `vite preview` (used by the tests) sends none either and the tests run under the same meta policy.
// The docs pages (index.html at the root, and one folder per page: tools/docs-layout.ts lists them) and the live demo
// at demo/ (its entry keeps the name "main", so its module stays assets/main-*.js).
// ../deployments/testnet.json and canonical.json are bundled at build time when present.
export default defineConfig({
  base: "/break-glass/",
  plugins: [docsLayout(), pagePolicy()],
  // The browser-safe SDK and the generated bindings it imports, from source; one copy of the Stellar SDK.
  resolve: {
    alias: { "@break-glass/sdk": resolve(import.meta.dirname, "../sdk/src/index.ts"), "@bg-canonical": canonicalDir },
    dedupe: ["@stellar/stellar-sdk", "buffer"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    assetsInlineLimit: 0, // fonts as files, so the CSP needs no data: fonts
    rollupOptions: { input: { main: resolve(import.meta.dirname, "demo/index.html"), ...docsInputs() } },
  },
  server: { port: 5173, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] } },
  preview: { host: "127.0.0.1" },
});
