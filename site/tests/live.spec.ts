// E3 (a): smoke test of the minimum live path on the public testnet, in a clean browser profile. Three clicks:
// the attack on the unprotected pool, "Freeze and claim", the thief. Asserts the wait budget (≤ 30 s from
// "Freeze and claim" to the result). Writes smoke-runs/live-<time>.json with the page's measured waits.
import { test, expect } from "@playwright/test";
import { threeClicks, watchPage } from "./helpers";
import { mkdirSync, writeFileSync } from "node:fs";

test("live path: 3 clicks, freeze-and-claim within 30 s", async ({ page }) => {
  test.setTimeout(240_000);
  const problems = watchPage(page);
  const clicks: string[] = [];
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run"); // 0 s: recorded result first
  await expect(page.locator("#health")).toHaveAttribute("data-state", /OK|EXPIRING/, { timeout: 30_000 });

  const probe = await threeClicks(page, clicks);
  mkdirSync("smoke-runs", { recursive: true });
  writeFileSync(`smoke-runs/live-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ clicks, ...probe }, null, 2));
  await page.screenshot({ path: "test-results/live-result.png", fullPage: true });
  console.log(JSON.stringify({ clicks: clicks.length, timings: probe.timings, pair: probe.pair, claim: probe.claim?.hash, steal: probe.steal?.hash }, null, 1));
  expect(problems, problems.join("\n")).toEqual([]);
  expect(clicks.length).toBe(3);
  expect(probe.timings.freezeToResultMs).toBeLessThanOrEqual(30_000);
  expect(probe.claim.frozen).toBe(true);
  expect(probe.steal.ok).toBe(false);
  expect(probe.pairKind).toBe("spare"); // the default while a spare pair is fresh
});
