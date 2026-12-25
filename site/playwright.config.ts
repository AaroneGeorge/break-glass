import { defineConfig, devices } from "@playwright/test";

// Tests run against the built static files (vite preview), the same bytes a static host would serve.
export default defineConfig({
  testDir: "tests",
  timeout: 240_000,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: { baseURL: "http://127.0.0.1:4173/", ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
  webServer: { command: "npx vite build && npx vite preview --port 4173 --strictPort", url: "http://127.0.0.1:4173/", reuseExistingServer: true, timeout: 120_000 },
});
