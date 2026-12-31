import { defineConfig, devices } from "@playwright/test";

// Tests run against the built static files (vite preview), the same bytes a static host would serve. The page they
// test is the live demo, served at /break-glass/demo/ (the base is /break-glass/, as on GitHub Pages; its root is the docs).
export default defineConfig({
  testDir: "tests",
  timeout: 240_000,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: { baseURL: "http://127.0.0.1:4173/break-glass/demo/", ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
  webServer: [
    { command: "npx vite build && npx vite preview --port 4173 --strictPort", url: "http://127.0.0.1:4173/break-glass/", reuseExistingServer: true, timeout: 120_000 },
    // The same page built with tests/fixtures/canonical.json as the recorded run (offline.spec.ts), in dist-fixture/.
    // --bypass-lock: Vite allows one preview per project by default; this one serves another folder on another port.
    {
      command: "npx vite build --outDir dist-fixture && npx vite preview --outDir dist-fixture --port 4174 --strictPort --bypass-lock",
      env: { BG_CANONICAL_DIR: "tests/fixtures" },
      url: "http://127.0.0.1:4174/break-glass/",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
