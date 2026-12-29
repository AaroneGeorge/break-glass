import type { Page } from "@playwright/test";

/** Collect Content-Security-Policy violations and page errors, so a test fails if the production CSP breaks the page. */
export function watchPage(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to (load|execute|apply|connect)/i.test(m.text())) problems.push(`csp: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

/**
 * The three clicks of the live path on whatever pair the page is using: the attack on the unprotected pool
 * ("Run live on testnet"), "Freeze and claim, live", the thief ("Now try to steal it"). Returns the page's probe (measured waits, hashes) after the last click.
 */
export async function threeClicks(page: Page, clicks: string[]) {
  const { expect } = await import("@playwright/test");
  // Click 1: the August attack on the unprotected pool (the page makes and funds keys first if needed).
  await page.locator("#btn-attack").click();
  clicks.push("attack");
  await expect(page.locator("#mode-line")).toContainText("Live on testnet", { timeout: 120_000 });
  await expect(page.locator("#left-note a")).toHaveText("The attack, for real", { timeout: 90_000 });
  await expect(page.locator("#pool-left")).toHaveAttribute("data-state", "drained");
  await expect(page.locator("#left-num")).toHaveText("885.44", { timeout: 5_000 });
  await expect(page.locator("#stage-line")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#try-attack")).toHaveAttribute("data-done", "true");

  // Click 2: freeze and claim.
  await page.locator("#btn-freeze").click();
  clicks.push("freeze");
  await expect(page.locator("#result-title")).toHaveText("Result (live, just now)", { timeout: 60_000 });
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#r-paid")).toContainText("12.05 of 50 XLM");
  // The bond the arm actually took and the claim gave back (the `disarmed` event), not the registered terms.
  await expect(page.locator("#r-paid")).toContainText("The 5 XLM deposit went back to the finder.");
  await expect(page.locator("#r-copy")).toContainText("1,000.00 → 885.44");
  // On the card itself: what the claim erased, and why that paid.
  await expect(page.locator("#right-sub")).toContainText("throwaway copy: 1,000 → 885.44 TUSDC, then erased");
  await expect(page.locator("#right-copy")).toHaveText("11.5% of the USDC = a 2.41% loss in pool value.");
  // The freeze check of the claim: the same attack, run again on the frozen pool, took nothing.
  await expect(page.locator("#r-blocks")).toContainText("The freeze blocks this attack: yes");
  await expect(page.locator("#stage-line")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#try-freeze")).toHaveAttribute("data-done", "true");

  // Click 3: the thief.
  await page.locator("#btn-steal").click();
  clicks.push("steal");
  await expect(page.locator("#steal")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("#steal-text")).toContainText("Error(Contract, #14)");
  await expect(page.locator("#steal-text a")).toHaveText("Failed transaction");
  await expect(page.locator("#right-thief")).toContainText("Thief refused: pool frozen (Comet #14)");
  await expect(page.locator("#right-thief a")).toHaveText("Failed transaction");
  await expect(page.locator("#right-thief")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#try-steal")).toHaveAttribute("data-done", "true");

  return page.evaluate(() => JSON.parse(JSON.stringify((window as any).__bg, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
}
