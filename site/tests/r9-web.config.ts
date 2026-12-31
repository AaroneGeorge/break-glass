// Run 9, rows 43 (CSP and headers) and 44 (injection through shown strings): the page built twice and served on
// ports of its own, so these rows never reuse a preview another run left on 4173 (with older bytes).
//   4185  the page as shipped (deployments/canonical.json), test-results/dist-r9w
//   4186  the page with tests/fixtures-hostile/canonical.json as the recorded run, test-results/dist-r9h
//   npx playwright test -c tests/r9-web.config.ts            (attack/r9/row43.sh and row44.sh run it)
// Both previews serve the build under the base /break-glass/ and send no security headers, as GitHub Pages does: the
// policy is the <meta> in each page (tools/page-policy.ts).
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /r9-(csp|injection)\.spec\.ts$/,
  timeout: 180_000,
  retries: 0,
  workers: 1,
  outputDir: "../test-results/r9-web",
  reporter: [["list"], ["json", { outputFile: "../test-results/r9-web-results.json" }]],
  use: { baseURL: "http://127.0.0.1:4185/break-glass/demo/", ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
  webServer: [
    {
      command: "npx vite build --outDir test-results/dist-r9w --emptyOutDir && npx vite preview --outDir test-results/dist-r9w --port 4185 --strictPort --bypass-lock",
      cwd: "..",
      url: "http://127.0.0.1:4185/break-glass/",
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "npx vite build --outDir test-results/dist-r9h --emptyOutDir && npx vite preview --outDir test-results/dist-r9h --port 4186 --strictPort --bypass-lock",
      cwd: "..",
      env: { BG_CANONICAL_DIR: "tests/fixtures-hostile" },
      url: "http://127.0.0.1:4186/break-glass/",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
