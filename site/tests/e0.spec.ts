// E0: the whole browser path in real headless Chromium against the public testnet RPC and Friendbot.
// Writes e0/runs/e0-<time>.json with every step's wait time. Run: npx playwright test tests/e0.spec.ts
import { test, expect } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

test("E0 browser path: friendbot, simulate, pad, arm, wait, claim, decode", async ({ page }) => {
  page.on("console", (m) => console.log(`[page] ${m.text()}`));
  await page.goto("e0.html?auto");
  await page.waitForFunction(() => (window as any).__e0?.done, null, { timeout: 230_000 });
  const r = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).__e0, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  mkdirSync("e0/runs", { recursive: true });
  writeFileSync(`e0/runs/e0-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify(r, null, 2));
  console.log(await page.locator("#log").textContent());
  expect(r.error, r.error).toBeUndefined();
  expect(r.ok).toBe(true);
});
