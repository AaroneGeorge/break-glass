// Row 40 (run 9): the replay button and its narration. Every outside request blocked; at 1366x768 and 1440x900:
//   one click starts the replay; sampled every 500 ms until it ends, the narration is fully in the viewport and not
//   empty, and the headline and both cards never leave the viewport;
//   it ends in the time the button states (15 s), within 3 s either way; the last line says it was the recorded run
//   and nothing was sent; the three steps light up in order (freeze, paid, refused) and end all lit;
//   every number shown equals deployments/canonical.json (a card number counting down between its two recorded
//   values is the animation, and is checked to stay between them);
//   a double click, a click during the replay, Enter, Space and a second replay end in the same final state, and so
//   does a replay with prefers-reduced-motion;
//   no request leaves the origin between the click and the end.
// With R9_SITE_TEXT set, the page's visible text at load and after the replay is written there (rows 35 and 37 read it).
//   cd site && npx playwright test tests/r9-replay.spec.ts
import { test, expect, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { L, SIZES, canonical, fullyInView, offlinePage, recordedNumbers } from "./r9-locators";
import { failLines, r9 } from "./r9-emit";

const EVID = "site/tests/r9-replay.spec.ts";
failLines(40, EVID);

const STATED_S = 15;
type Sample = { t: number; narration: string; inView: Record<string, boolean>; lit: string[]; left: string; right: string; stamp: string; note: string; thief: string };

const sample = async (page: Page, t0: number): Promise<Sample> => {
  const [narrationIn, heroIn, leftIn, rightIn] = await Promise.all([L.narration, L.hero, L.cardLeft, L.cardRight].map((s) => fullyInView(page, s)));
  const d = await page.evaluate((L) => {
    const txt = (s: string) => (document.querySelector(s)?.textContent ?? "").trim();
    const stamp = document.querySelector<HTMLElement>("#right-stamp");
    return {
      narration: txt(L.narration),
      lit: [...document.querySelectorAll<HTMLElement>(L.steps)].filter((li) => li.dataset.s === "done").map((li) => li.dataset.step!),
      left: txt(L.leftNum),
      right: txt(L.rightNum),
      stamp: stamp && !stamp.hidden ? txt("#right-stamp") : "",
      note: txt("#right-note"),
      thief: document.querySelector<HTMLElement>("#right-thief")!.hidden ? "" : txt("#right-thief"),
    };
  }, L);
  return { t: Date.now() - t0, inView: { narration: narrationIn, hero: heroIn, cardLeft: leftIn, cardRight: rightIn }, ...d };
};

/** The state a replay ends in: every text on the cards, the steps and the narration (not the timer, which counts). */
const finalState = (page: Page) =>
  page.evaluate(() => {
    const ids = ["mode-line", "left-num", "left-sub", "left-note", "right-num", "right-sub", "right-copy", "right-note", "right-thief", "stage-line", "result-title", "r-paid", "steal-text"];
    const o: Record<string, string> = {};
    for (const id of ids) o[id] = (document.getElementById(id)?.textContent ?? "").trim();
    o.steps = [...document.querySelectorAll<HTMLElement>("#timeline li")].map((li) => `${li.dataset.step}:${li.dataset.s}:${li.querySelector(".tl-ev")?.textContent}`).join(" | ");
    o.states = `${document.getElementById("pool-left")!.dataset.state}/${document.getElementById("pool-right")!.dataset.state}`;
    o.button = String((document.getElementById("btn-replay") as HTMLButtonElement).disabled);
    return o;
  });

const done = (page: Page) => page.evaluate(() => (window as any).__bg?.replay?.phase);
const waitDone = (page: Page) => expect.poll(() => done(page), { timeout: 30_000, intervals: [250] }).toBe("done");

/** Start a replay with `how`, sample until it ends; returns the samples and the time from start to end. */
async function run(page: Page, how: () => Promise<void>) {
  const t0 = Date.now();
  await how();
  const samples: Sample[] = [];
  for (;;) {
    samples.push(await sample(page, t0));
    if ((await done(page)) === "done") break;
    if (Date.now() - t0 > 30_000) throw new Error("the replay did not end within 30 s");
    await page.waitForTimeout(500);
  }
  const ms = await page.evaluate(() => (window as any).__bg.replay.ms as number);
  return { samples, ms, wallMs: Date.now() - t0 };
}

/** Every number a sample shows, checked against canonical.json. */
function checkNumbers(samples: Sample[]) {
  const n = recordedNumbers();
  const num = (s: string) => Number(s.replace(/,/g, ""));
  const between = (v: string, a: string, b: string) => num(v) >= Math.min(num(a), num(b)) - 0.005 && num(v) <= Math.max(num(a), num(b)) + 0.005;
  const allowedLedgers = new Set([n.armLedger, n.claimLedger, n.stealLedger].map(String));
  let tween = 0;
  for (const s of samples) {
    if (s.left !== n.leftBefore && s.left !== n.leftAfter) {
      expect(between(s.left, n.leftBefore, n.leftAfter), `pool A shows ${s.left}, outside ${n.leftBefore}..${n.leftAfter}`).toBe(true);
      tween++;
    }
    expect([n.rightBefore, n.rightAfter], `pool B shows ${s.right}`).toContain(s.right);
    for (const m of s.narration.matchAll(/ledger (\d+)/g)) expect(allowedLedgers.has(m[1]), `narration ledger ${m[1]}`).toBe(true);
    for (const m of s.narration.matchAll(/([\d,.]+) XLM/g)) expect(m[1], "narration payout").toBe(n.paidXlm);
    for (const m of s.narration.matchAll(/([\d.]+)% loss/g)) expect(m[1], "narration loss").toBe(n.lossPct);
    for (const m of s.stamp.matchAll(/([\d,.]+) XLM/g)) expect(m[1], "stamp payout").toBe(n.paidXlm);
    for (const m of s.note.matchAll(/([\d,.]+) XLM/g)) expect(m[1], "card payout").toBe(n.paidXlm);
  }
  return tween;
}

for (const size of SIZES) {
  const name = `40-${size.width}x${size.height}`;
  test(`${name}: one click, narration in view, steps in order, numbers from canonical.json, same end every way`, async ({ page, baseURL }) => {
    test.setTimeout(300_000);
    expect(canonical, "deployments/canonical.json is the recorded run").toBeTruthy();
    const net = await offlinePage(page, baseURL!);
    await page.setViewportSize(size);
    await page.goto("./");
    await expect(page.locator("#mode-line")).toContainText("Recorded run");
    await page.waitForTimeout(500);
    const atLoad = await page.evaluate(() => document.body.innerText);
    const btn = page.locator(L.replayButton);
    await expect(btn).toHaveText(new RegExp(`\\b${STATED_S} s\\b`));

    // 1. One click.
    const outsideBefore = net.outside.length;
    const first = await run(page, () => btn.click());
    const s0 = first.samples[0];
    expect(s0.narration, "the click started the replay").toMatch(/^Replay/);
    for (const s of first.samples) {
      expect(s.narration, `narration empty at ${s.t} ms`).not.toBe("");
      for (const [k, v] of Object.entries(s.inView)) expect(v, `${k} fully in the viewport at ${s.t} ms ("${s.narration.slice(0, 50)}")`).toBe(true);
    }
    expect(Math.abs(first.ms - STATED_S * 1000), `the replay took ${first.ms} ms; the button says ${STATED_S} s`).toBeLessThanOrEqual(3000);
    const last = first.samples.at(-1)!.narration;
    expect(last, "the last line says it was the recorded run").toMatch(/recorded run/i);
    expect(last, "the last line says nothing was sent").toMatch(/nothing was sent/i);
    // The steps light in order: each sample's lit steps are a prefix of freeze, paid, refused; the count never drops.
    const order = ["freeze", "paid", "refused"];
    let prev = 0;
    const seenCounts = new Set<number>();
    for (const s of first.samples) {
      expect(s.lit, `lit steps at ${s.t} ms`).toEqual(order.slice(0, s.lit.length));
      expect(s.lit.length, `lit steps went down at ${s.t} ms`).toBeGreaterThanOrEqual(prev);
      prev = s.lit.length;
      seenCounts.add(s.lit.length);
    }
    expect(first.samples.at(-1)!.lit).toEqual(order);
    for (const c of [0, 1, 2]) expect(seenCounts.has(c), `a sample with ${c} steps lit (lit in turn, not all at once)`).toBe(true);
    const tween = checkNumbers(first.samples);
    expect(net.outside.length - outsideBefore, "no request leaves the origin during the replay").toBe(0);
    const end = await finalState(page);
    expect(end.button, "the button is back on").toBe("false");
    const n = recordedNumbers();
    expect(end["left-num"]).toBe(n.leftAfter);
    expect(end["right-num"]).toBe(n.rightAfter);
    if (process.env.R9_SITE_TEXT && size.width === 1366) {
      const after = await page.evaluate(() => document.body.innerText);
      writeFileSync(process.env.R9_SITE_TEXT, `=== site text at load (1366x768, offline) ===\n${atLoad}\n\n=== site text after the replay ===\n${after}\n`);
    }

    // 2. The same end every way: a double click, a click during the replay, Enter, Space, a second replay.
    const ways: [string, () => Promise<void>][] = [
      ["double click", () => btn.dblclick()],
      ["click during the replay", async () => {
        await btn.click();
        await page.waitForTimeout(3000);
        await btn.click({ force: true }); // the button is disabled while it runs: the click must change nothing
      }],
      ["Enter", async () => {
        await btn.focus();
        await page.keyboard.press("Enter");
      }],
      ["Space", async () => {
        await btn.focus();
        await page.keyboard.press("Space");
      }],
      ["second replay", () => btn.click()],
    ];
    const notes: string[] = [`click: ${(first.ms / 1000).toFixed(1)} s, ${first.samples.length} samples, ${tween} mid-count samples on pool A`];
    for (const [way, how] of ways) {
      const r = await run(page, how);
      expect(r.samples[0].narration, `${way} started a replay`).toMatch(/^Replay/);
      for (const s of r.samples) expect(s.inView.narration, `${way}: narration in view at ${s.t} ms`).toBe(true);
      expect(Math.abs(r.ms - STATED_S * 1000), `${way}: ${r.ms} ms`).toBeLessThanOrEqual(3000);
      await page.waitForTimeout(300);
      expect(await done(page), `${way}: no second replay queued`).toBe("done");
      expect(await finalState(page), `${way} ends in the same state`).toEqual(end);
      notes.push(`${way}: ${(r.ms / 1000).toFixed(1)} s, same end`);
    }

    // 3. Reduced motion: the same final text.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const rm = await run(page, () => btn.click());
    expect(Math.abs(rm.ms - STATED_S * 1000)).toBeLessThanOrEqual(3000);
    expect(await finalState(page), "reduced motion ends in the same state").toEqual(end);
    notes.push(`reduced motion: ${(rm.ms / 1000).toFixed(1)} s, same end`);
    expect(net.outside.length - outsideBefore, "no request left the origin during any replay").toBe(0);
    expect(net.problems, net.problems.join("\n")).toEqual([]);
    r9(40, name, "PASS", EVID, notes.join("; "));
  });
}
