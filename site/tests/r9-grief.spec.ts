// Row 41b/41c (run 9): the live page on a private 4-pair stack (attack/r9/grief_stack.ts) whose pairs were griefed:
//   A armed, reveal withheld · B slashed by a junk reveal, held frozen for the grace · C arm budget spent (five arms,
//   junk reveals, owner releases; the pool reads untouched) · D fresh
// BG_R9_STACK_URL is that stack's site (built against its deployments/testnet.json); BG_R9_STACK is its stack.json.
// BG_R9_RUN=1: A to D as above (the page picks C or D). BG_R9_RUN=2: D (and maybe C) used by run 1: the page says
// every spare pair is in use (now or after C's refusal), makes an own pair, and finishes. 41b is the own pair alone.
// Pass, each: the page never picks A or B; a refused arm on C says why in plain words and moves on; three clicks
// finish; at most 90 s from the first click to a usable pair (and from a refusal to the next usable pair); no page
// error; no button left on that cannot work; the recorded cards are correct before the run.
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { threeClicks, watchPage } from "./helpers";
import { failLines, r9 } from "./r9-emit";

const URL_ = process.env.BG_R9_STACK_URL;
const STACK = process.env.BG_R9_STACK ? JSON.parse(readFileSync(process.env.BG_R9_STACK, "utf8")) : undefined;
const RUN = process.env.BG_R9_RUN ?? "1";
const EVID_DIR = process.env.R9_EVID ?? "test-results/r9-evidence";
const EVID = "site/tests/r9-grief.spec.ts";

failLines(41, EVID);
test.skip(!URL_ || !STACK, "needs BG_R9_STACK_URL and BG_R9_STACK (attack/r9/grief_stack.ts)");
test.use({ baseURL: URL_ });

/** Record every pair the page holds and every status line it shows, as they happen. */
async function recorder(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__r9 = { pairs: [] as { t: number; pair: string; kind: string }[], lines: [] as { t: number; text: string; tone: string }[] };
    const t0 = performance.now();
    setInterval(() => {
      const b = w.__bg;
      const last = w.__r9.pairs[w.__r9.pairs.length - 1];
      if (b?.pair && (!last || last.pair !== b.pair)) w.__r9.pairs.push({ t: Math.round(performance.now() - t0), pair: b.pair, kind: b.pairKind });
    }, 50);
    addEventListener("DOMContentLoaded", () => {
      const el = document.getElementById("stage-line")!;
      new MutationObserver(() => w.__r9.lines.push({ t: Math.round(performance.now() - t0), text: el.textContent, tone: el.dataset.tone })).observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
    });
  });
}

const r9state = (page: Page) => page.evaluate(() => (window as any).__r9);

async function recordedCards(page: Page) {
  await expect(page.locator("#mode-line")).toContainText("Recorded run", { timeout: 1_000 });
  await expect(page.locator("#left-num")).toHaveText("885.44");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  await expect(page.locator("#result-title")).toContainText("recorded run");
}

test(`41c run ${RUN}: griefed pairs A, B, C are never a dead end`, async ({ page }) => {
  test.setTimeout(420_000);
  const problems = watchPage(page);
  await recorder(page);
  const { A, B, C, D } = STACK.pairs as Record<string, string>;
  await page.goto("./");
  await recordedCards(page);
  await expect(page.locator("#health")).toHaveAttribute("data-state", /OK|EXPIRING/, { timeout: 45_000 });
  const tClick = Date.now();
  const clicks: string[] = [];
  const firstReady = page.waitForFunction(() => (window as any).__bg?.phase === "ready", null, { timeout: 90_000 }).then(() => Date.now() - tClick);
  firstReady.catch(() => undefined);
  let probe: any;
  let clickError: unknown;
  try {
    probe = await threeClicks(page, clicks);
  } catch (e) {
    clickError = e;
  }
  const rec = await r9state(page);
  const held = rec.pairs.map((p: any) => p.pair);
  const lines: string[] = rec.lines.map((l: any) => l.text);
  mkdirSync(EVID_DIR, { recursive: true });
  const file = join(EVID_DIR, `r9-grief-run${RUN}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ run: RUN, stack: STACK, url: URL_, held: rec.pairs, lines: rec.lines, clicks, probe: probe ?? (await page.evaluate(() => JSON.parse(JSON.stringify((window as any).__bg ?? {}, (_k, v) => (typeof v === "bigint" ? String(v) : v))))), clickError: clickError ? String(clickError).slice(0, 400) : undefined }, null, 2));
  console.log(`evidence ${file}; held ${held.join(" > ")}`);

  // Never A (armed) or B (slashed, in its grace).
  expect(held, `pairs held: ${held.join(", ")}`).not.toContain(A);
  expect(held, `pairs held: ${held.join(", ")}`).not.toContain(B);
  if (clickError) throw clickError;
  const readyMs = await firstReady;
  // C: if the page took it, the freeze was refused with the budget named, and the page moved on within 90 s.
  let cNote = "C not picked";
  if (held.includes(C)) {
    const at = rec.pairs.findIndex((p: any) => p.pair === C);
    const next = rec.pairs[at + 1];
    expect(next, "the page moved on from C").toBeTruthy();
    const refusal = rec.lines.find((l: any) => /arm budget .*used up/i.test(l.text));
    expect(refusal, `a plain refusal line; lines: ${lines.join(" | ")}`).toBeTruthy();
    expect(lines.some((l) => /Someone else just froze/.test(l)), "no false 'someone else froze' for a spent budget").toBe(false);
    // The next pair is usable once the page holds it (probe.pair is set when the switch or the own pair is done).
    const gap = next.t - refusal.t;
    expect(gap, "refusal to the next usable pair").toBeLessThanOrEqual(90_000);
    cNote = `C picked, refused (${refusal.text.slice(0, 70)}), next pair ${next.pair} ${(Math.max(0, gap) / 1000).toFixed(1)} s after it`;
  }
  expect(readyMs, "first click to a usable pair").toBeLessThanOrEqual(90_000);
  if (RUN === "2") {
    expect(probe.pairKind).toBe("own");
    expect(lines.some((l) => /every spare pair is in use/i.test(l)), `lines: ${lines.join(" | ")}`).toBe(true);
  } else expect([C, D, ...held.filter((p: string) => p.startsWith("own-"))]).toContain(held[held.length - 1]);
  // Finished: the result is real (claim and thief), and no button that cannot work is left on.
  expect(clicks.length).toBe(3);
  expect(probe.claim.frozen).toBe(true);
  expect(probe.claim.outcome.lossBps).toBe(241);
  expect(probe.steal.ok).toBe(false);
  // (After a switch at the freeze, the new pair's unprotected pool is still untouched, so its attack button may stay on: it works.)
  const done = held.length > 1 ? ["#btn-freeze", "#btn-steal", "#btn-live", "#btn-replay"] : ["#btn-attack", "#btn-freeze", "#btn-steal", "#btn-live", "#btn-replay"];
  for (const b of done) await expect(page.locator(b), `${b} after the run`).toBeDisabled();
  await expect(page.locator('#progress li[data-s="active"]')).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(problems, problems.join("\n")).toEqual([]);

  r9(41, `41c-run${RUN}`, "PASS", file, `held ${held.join(" > ")}; ${cNote}; first click to usable pair ${(readyMs / 1000).toFixed(1)} s; claim ${probe.claim.hash}; thief ${probe.steal.hash}`);
});
