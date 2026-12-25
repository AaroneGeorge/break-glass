// E3 (b): the recorded run works with every network call blocked. Only the page's own static files load; every
// request to another host (RPC, Friendbot, explorer, fonts CDN if any) is aborted and counted.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { watchPage } from "./helpers";

const oz = JSON.parse(readFileSync(new URL("../../deployments/evidence/oz-vault-2026-12-25.json", import.meta.url), "utf8"));

test("recorded run renders at 0 s with all network calls blocked", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const problems = watchPage(page);
  const blocked: string[] = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin)) return route.continue();
    blocked.push(url);
    return route.abort("internetdisconnected");
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("./");
  // Recorded numbers are on screen without any network answer.
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await expect(page.locator("#left-num")).toHaveText("885.44");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  // First screen on a 1366x768 laptop: name, line, the one sentence, and both cards with their numbers.
  await expect(page.locator(".brand")).toHaveText("Break Glass");
  await expect(page.locator("h1")).toHaveText("Freeze-first bug bounties for Soroban pools");
  await expect(page.locator(".hero .lede")).toHaveText(
    "A whitehat posts a small deposit and the pool freezes at once; then they prove the exploit in one transaction and are paid; a thief who copies it finds the pool frozen.",
  );
  // The stakes: what the real attack took, whose attack the button replays, and what the protected card guards.
  await expect(page.locator("#stakes")).toContainText("25 Aug 2026");
  await expect(page.locator("#stakes")).toContainText("Comet, a Stellar pool, took $717,518.92 USDC");
  await expect(page.locator("#btn-attack")).toHaveText("Replay the Comet attack (Aug 2026)");
  await expect(page.locator("#pool-right .pool-tag")).toHaveText("Protected · 1,000 TUSDC at stake");
  // The thief's refusal is on the protected card, with the failed transaction.
  await expect(page.locator("#right-thief")).toContainText("Recorded: thief refused: pool frozen (Comet #14)");
  await expect(page.locator("#right-thief a")).toHaveAttribute("href", /\/tx\/[0-9a-f]{64}$/);
  for (const sel of [".brand", "h1", ".hero .lede", "#stakes", "#pool-right .pool-tag", "#left-num", "#left-sub", "#right-num", "#right-sub", "#btn-attack", "#btn-freeze", "#btn-steal", "#right-thief"])
    await expect(page.locator(sel), `${sel} above the fold`).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#loss-line")).toContainText("11.5% of one token's balance (TUSDC)");
  await expect(page.locator("#loss-line")).toContainText("2.41% loss");
  await expect(page.locator("#result")).toBeVisible();
  await expect(page.locator("#r-why")).toContainText("2.4%");
  await expect(page.locator("#r-paid")).toContainText("12.05 of 50 XLM");
  // The E0 recording has no `disarmed` event, so no bond amount is claimed for it.
  await expect(page.locator("#r-paid")).toContainText("The deposit went back to the finder.");
  await expect(page.locator("#steal")).toBeVisible();
  await expect(page.locator("#steal-text")).toContainText("Error(Contract, #14)");
  // The health banner says the network is unreachable and points at the recorded run.
  await expect(page.locator("#health")).toHaveAttribute("data-state", "RPC_DOWN", { timeout: 20_000 });
  await expect(page.locator("#health-text")).toContainText("recorded run below needs no network");
  // The label on the claim screen.
  await expect(page.locator("#ours-label")).toContainText("Comet's real code, the exploited version");
  await expect(page.locator("#ours-label")).toContainText("ours, written to break it on purpose");
  // OpenZeppelin: the four recorded transactions of the evidence file, the guide, and the withdrawal block.
  for (const [key, hash] of [["twin", oz.twin.tx], ["arm", oz.claim.armTx], ["claim", oz.claim.tx], ["thief", oz.steal.tx]])
    await expect(page.locator(`#oz-${key}`)).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/tx/${hash}`);
  await expect(page.locator(".oz h2")).toHaveText("Works with OpenZeppelin Pausable");
  await expect(page.locator(".oz")).toContainText("withdrawals are blocked");
  await expect(page.locator("#oz-guide")).toHaveAttribute("href", /docs\/integration-guide\.md#openzeppelin-pausable$/);
  // The race panel under "How it works": recorded tables, dated, linked to the report.
  await expect(page.locator("#race .race-lede")).toHaveText("Without freeze first, a thief won 8 of 16 races.");
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-score')).toHaveText("thief won 8 of 16");
  await expect(page.locator('#race .race-row[data-kind="freeze"] .race-score')).toHaveText("the thief's run failed on the frozen pool 16 of 16");
  await expect(page.locator('#race .race-row[data-kind="freeze"]')).toContainText("25 Dec 2026, commit a9cbe7e");
  await expect(page.locator('#race .race-row[data-kind="sealed"]')).toContainText("18 Dec 2026, spike code");
  await expect(page.locator('#race a[href$="docs/attack-report.md#row-4-freeze-first-against-a-pre-signed-thief"]')).toHaveCount(1);
  await expect(page.locator("#race .race-cell")).toHaveCount(32);
  // No jargon before "How it works" (card's walkthrough rule).
  const above = await page.evaluate(() => {
    const how = document.querySelector(".how")!;
    let text = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      if (how.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) break;
      if (n.parentElement?.closest("details, script, style, #health, footer")) continue;
      text += n.textContent + " ";
    }
    return text;
  });
  for (const w of ["sandbox", "verdict", "rollback", "sealed", "guard", "verifier", "registry", "bps", " LP "]) expect(above.toLowerCase(), `jargon "${w}" above How it works`).not.toContain(w.toLowerCase());
  // The same first screen holds at 1440x900.
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const sel of ["#stakes", "#right-num", "#btn-attack", "#btn-steal", "#right-thief"]) await expect(page.locator(sel), `${sel} above the fold at 1440x900`).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/offline-recorded.png", fullPage: true });
  console.log(`blocked ${blocked.length} external requests: ${[...new Set(blocked.map((u) => new URL(u).host))].join(", ")}`);
  expect(problems, problems.join("\n")).toEqual([]);
  expect(blocked.length).toBeGreaterThan(0); // the health check tried, and was blocked
});

// The final code's canonical record, in the shape scripts/bg-canonical.ts writes (stroops strings, `simulated`,
// `waits`, `time`). tests/fixtures/canonical.json is a rehearsal of that script on testnet (25 Dec 2026, pair-30);
// the second web server (playwright.config.ts) builds the page with it as the recorded run, into dist-fixture/.
test("a canonical record renders on the first screen: payout, timing and the 1,000 → 885.44 explanation", async ({ page }) => {
  const base = "http://127.0.0.1:4174/";
  const problems = watchPage(page);
  await page.route("**/*", (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort("internetdisconnected")));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(base);
  await expect(page.locator("#mode-line")).toHaveText("Recorded run, 2026-12-25 16:08 UTC, final code, commit 385ed054");
  await expect(page.locator("#left-num")).toHaveText("885.44");
  await expect(page.locator("#left-sub")).toContainText("was 1,000.00 before the attack · thief +114.56 TUSDC");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  // Stroops strings read as XLM: "12.05 XLM paid", not "0.00" (the payout bug) or "120,500,000".
  await expect(page.locator("#right-note")).toHaveText("Recorded: 12.05 XLM paid to the finder.");
  await expect(page.locator("#timer")).toHaveText('Recorded: "Freeze and claim" to result in 15.0 s.');
  await expect(page.locator("#right-thief")).toContainText("Recorded: thief refused: pool frozen (Comet #14)");
  for (const sel of ["#mode-line", "#left-num", "#right-num", "#right-note", "#right-thief"]) await expect(page.locator(sel), `${sel} above the fold`).toBeInViewport({ ratio: 1 });
  // The explanation from `simulated`: what the attack would have done to the protected pool.
  await expect(page.locator("#result-title")).toHaveText("Result (recorded run, 2026-12-25, final code)");
  await expect(page.locator("#r-copy")).toHaveText("In the throwaway copy: 1,000.00 → 885.44 TUSDC. On the real pool: 1,000.00 TUSDC, unchanged.");
  await expect(page.locator("#r-why")).toContainText("The attack took 11.5% of one token's balance");
  await expect(page.locator("#r-why")).toContainText("fell 2.4%");
  await expect(page.locator("#r-formula")).toContainText("(885.44 ÷ 1,000)^0.2 = 0.976");
  await expect(page.locator("#r-paid")).toContainText("12.05 of 50 XLM");
  // The bond from the record's `disarmed` event (50000000 stroops).
  await expect(page.locator("#r-paid")).toContainText("The 5 XLM deposit went back to the finder.");
  await expect(page.locator('#r-links a[href$="/tx/507eecc37ff8e3432bc2001aa48ecc95586df753653d59e868471b4789904225"]')).toHaveText("Claim transaction");
  await expect(page.locator("#steal-text")).toContainText("Error(Contract, #14)");
  await page.screenshot({ path: "test-results/offline-canonical.png" });
  expect(problems, problems.join("\n")).toEqual([]);
});
