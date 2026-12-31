// Run 9, rows 41 and 42: the same page as playwright.config.ts, built into test-results/dist-r9 and served on its
// own port, so these rows never reuse a preview another run left on 4173 (with older bytes).
//   npx playwright test -c tests/r9.config.ts tests/r9-pairs.spec.ts tests/r9-outage.spec.ts
//   BG_R9_STACK_URL=http://127.0.0.1:4181/break-glass/demo/ npx playwright test -c tests/r9.config.ts tests/r9-grief.spec.ts
// (r9-grief needs the private stack of attack/r9/grief_stack.ts served on BG_R9_STACK_URL.)
// BG_R9_URL runs r9-pairs and r9-outage against another build instead (e.g. an older commit's, for a red control).
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /r9-(pairs|outage|grief)\.spec\.ts$/,
  timeout: 240_000,
  retries: 0,
  workers: 1,
  outputDir: "../test-results/r9",
  reporter: [["list"], ["json", { outputFile: "../test-results/r9-results.json" }]],
  use: { baseURL: process.env.BG_R9_URL ?? "http://127.0.0.1:4183/break-glass/demo/", ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
  webServer: process.env.BG_R9_URL ? [] : [
    {
      command: "npx vite build --outDir test-results/dist-r9 && npx vite preview --outDir test-results/dist-r9 --port 4183 --strictPort --bypass-lock",
      cwd: "..",
      url: "http://127.0.0.1:4183/break-glass/",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
