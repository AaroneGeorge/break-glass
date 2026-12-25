// E3 (a): smoke test of the minimum live path on the public testnet, in a clean browser profile. Three clicks:
// the attack on the unprotected pool, "Freeze and claim", the thief. Asserts the wait budget (≤ 30 s from
// "Freeze and claim" to the result). Writes smoke-runs/live-<time>.json with the page's measured waits.
import { test, expect } from "@playwright/test";
import { watchPage } from "./helpers";
import { mkdirSync, writeFileSync } from "node:fs";

test("live path: 3 clicks, freeze-and-claim within 30 s", async ({ page }) => {
  test.setTimeout(240_000);
  const problems = watchPage(page);
  const clicks: string[] = [];
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run"); // 0 s: recorded result first
  await expect(page.locator("#health")).toHaveAttribute("data-state", /OK|EXPIRING/, { timeout: 30_000 });

  // Click 1: the August attack on the unprotected pool (the page makes and funds keys first).
  await page.locator("#btn-attack").click();
  clicks.push("attack");
  await expect(page.locator("#mode-line")).toContainText("Live on testnet", { timeout: 120_000 });
  await expect(page.locator("#left-note a")).toHaveText("The attack, for real", { timeout: 90_000 });
  await expect(page.locator("#pool-left")).toHaveAttribute("data-state", "drained");
  await expect(page.locator("#left-num")).toHaveText("885.44", { timeout: 5_000 });

  // Click 2: freeze and claim.
  await page.locator("#btn-freeze").click();
  clicks.push("freeze");
  await expect(page.locator("#result-title")).toHaveText("Result (live, just now)", { timeout: 60_000 });
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#r-paid")).toContainText("12.05 of 50 XLM");
  await expect(page.locator("#r-copy")).toContainText("1,000.00 → 885.44");

  // Click 3: the thief.
  await page.locator("#btn-steal").click();
  clicks.push("steal");
  await expect(page.locator("#steal")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("#steal-text")).toContainText("Error(Contract, #14)");
  await expect(page.locator("#steal-text a")).toHaveText("Failed transaction");

  const probe = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).__bg, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  mkdirSync("smoke-runs", { recursive: true });
  writeFileSync(`smoke-runs/live-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ clicks, ...probe }, null, 2));
  await page.screenshot({ path: "test-results/live-result.png", fullPage: true });
  console.log(JSON.stringify({ clicks: clicks.length, timings: probe.timings, pair: probe.pair, claim: probe.claim?.hash, steal: probe.steal?.hash }, null, 1));
  expect(problems, problems.join("\n")).toEqual([]);
  expect(clicks.length).toBe(3);
  expect(probe.timings.freezeToResultMs).toBeLessThanOrEqual(30_000);
  expect(probe.claim.frozen).toBe(true);
  expect(probe.steal.ok).toBe(false);
});
