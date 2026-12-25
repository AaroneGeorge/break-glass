// E1-O2: the visitor makes a fresh pair from their own throwaway keys ("Make my own pair"), then the same three
// clicks. Asserts the same result and wait budget as live.spec.ts, and records the pair's setup time and cost in
// smoke-runs/own-<time>.json. Spends only Friendbot XLM on keys made in the browser.
import { test, expect } from "@playwright/test";
import { threeClicks, watchPage } from "./helpers";
import { mkdirSync, writeFileSync } from "node:fs";

test("own pair: made from the visitor's keys, then 3 clicks within 30 s", async ({ page }) => {
  test.setTimeout(300_000);
  const problems = watchPage(page);
  const clicks: string[] = [];
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await expect(page.locator("#health")).toHaveAttribute("data-state", /OK|EXPIRING/, { timeout: 30_000 });

  await page.locator("#btn-own").click();
  await expect(page.locator("#mode-line")).toContainText("your own pair", { timeout: 180_000 });
  await expect(page.locator("#kv-protocol")).toBeVisible();
  await expect(page.locator("#left-num")).toHaveText("1,000.00");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");

  const probe = await threeClicks(page, clicks);
  mkdirSync("smoke-runs", { recursive: true });
  writeFileSync(`smoke-runs/own-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ clicks, ...probe }, null, 2));
  await page.screenshot({ path: "test-results/own-result.png", fullPage: true });
  console.log(JSON.stringify({ timings: probe.timings, own: { ms: probe.own.ms, rounds: probe.own.rounds, feeXlm: probe.own.feeXlm, kit: probe.own.kit }, claim: probe.claim?.hash, steal: probe.steal?.hash }, null, 1));
  expect(problems, problems.join("\n")).toEqual([]);
  expect(probe.pairKind).toBe("own");
  expect(probe.timings.freezeToResultMs).toBeLessThanOrEqual(30_000);
  expect(probe.claim.frozen).toBe(true);
  expect(probe.claim.outcome.lossBps).toBe(241);
  expect(probe.steal.ok).toBe(false);
});

test("no fresh spare pair: the first click makes the visitor's own pair, still 3 clicks", async ({ page }) => {
  test.setTimeout(300_000);
  const problems = watchPage(page);
  const clicks: string[] = [];
  await page.goto("./?pairs=none"); // behave as if all 30 spare pairs were used
  await expect(page.locator("#health")).toHaveAttribute("data-state", /OK|EXPIRING/, { timeout: 30_000 });
  const probe = await threeClicks(page, clicks);
  await expect(page.locator("#mode-line")).toContainText("your own pair");
  mkdirSync("smoke-runs", { recursive: true });
  writeFileSync(`smoke-runs/own-fallback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ clicks, ...probe }, null, 2));
  console.log(JSON.stringify({ timings: probe.timings, ownMs: probe.own?.ms, rounds: probe.own?.rounds, feeXlm: probe.own?.feeXlm }, null, 1));
  expect(problems, problems.join("\n")).toEqual([]);
  expect(clicks.length).toBe(3);
  expect(probe.pairKind).toBe("own");
  expect(probe.timings.freezeToResultMs).toBeLessThanOrEqual(30_000);
  expect(probe.claim.frozen).toBe(true);
  expect(probe.steal.ok).toBe(false);
});
