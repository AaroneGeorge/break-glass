// Row 39 (run 9): the first screen. On the built files under the production policy (the <meta> of each page, as
// on GitHub Pages), with every outside request blocked, at load and without scrolling, at 1366x768 and 1440x900,
// with the fonts loaded and once more with the font files blocked (fallback font):
//   the headline, the replay button, both cards with their numbers and all three steps are fully in the viewport;
//   no horizontal scroll bar; no text clipped (scrollWidth <= clientWidth on the headline, button, card numbers); the button overlaps no card;
//   the button names the recorded run and its length; the page says "testnet"; no console error, CSP report or page error.
// Advisory (reported, not failing): 1366x650 and 1280x720, headline, button and both numbers visible.
//   cd site && npx playwright test tests/r9-first-screen.spec.ts
import { test, expect, type Page } from "@playwright/test";
import { L, SIZES, canonical, offlinePage, recordedNumbers } from "./r9-locators";
import { failLines, r9 } from "./r9-emit";

const EVID = "site/tests/r9-first-screen.spec.ts";
failLines(39, EVID);

async function firstScreen(page: Page) {
  return page.evaluate((L) => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const inView = (r: DOMRect) => r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
    const clipped = (s: string) => {
      const el = document.querySelector<HTMLElement>(s)!;
      return el.scrollWidth > el.clientWidth + 1;
    };
    const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const steps = [...document.querySelectorAll(L.steps)].map((li) => inView(li.getBoundingClientRect()));
    const btn = box(L.replayButton);
    return {
      scrollY: scrollY,
      inView: {
        hero: inView(box(L.hero)),
        replayButton: inView(btn),
        cardLeft: inView(box(L.cardLeft)),
        cardRight: inView(box(L.cardRight)),
        leftNum: inView(box(L.leftNum)),
        rightNum: inView(box(L.rightNum)),
      },
      steps,
      hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      clipped: { hero: clipped(L.hero), replayButton: clipped(L.replayButton), leftNum: clipped(L.leftNum), rightNum: clipped(L.rightNum) },
      overlap: { cardLeft: overlap(btn, box(L.cardLeft)), cardRight: overlap(btn, box(L.cardRight)) },
      button: document.querySelector(L.replayButton)!.textContent!.trim(),
      left: document.querySelector(L.leftNum)!.textContent,
      right: document.querySelector(L.rightNum)!.textContent,
      testnet: /testnet/i.test(document.body.innerText),
    };
  }, L);
}

/** Which faces of the page's fonts loaded (after asking for them, so a lazy face is not counted as missing). */
const loadedFaces = (page: Page) =>
  page.evaluate(async () => {
    await Promise.allSettled(['400 16px "Space Grotesk"', '500 16px "Space Grotesk"', '400 16px "JetBrains Mono"'].map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family.replace(/"/g, "")} ${f.weight}`);
  });

for (const size of SIZES)
  for (const fonts of [true, false]) {
    const name = `39-${size.width}x${size.height}-${fonts ? "fonts" : "fallback-font"}`;
    test(`${name}: hero, replay button, both cards and three steps on the first screen`, async ({ page, baseURL }) => {
      const net = await offlinePage(page, baseURL!, { fonts });
      await page.setViewportSize(size);
      await page.goto("./");
      await expect(page.locator("#mode-line")).toContainText("Recorded run");
      const faces = await loadedFaces(page);
      if (fonts) {
        expect(faces.some((f) => f.startsWith("Space Grotesk")), `Space Grotesk loaded: ${faces}`).toBe(true);
        expect(faces.some((f) => f.startsWith("JetBrains Mono")), `JetBrains Mono loaded: ${faces}`).toBe(true);
      } else {
        expect(faces, "no web font loads when the font files are blocked").toEqual([]);
        expect(net.blockedFonts.length, "font requests were made and blocked").toBeGreaterThan(0);
      }
      // A little time for the health check to fail (blocked) and the layout to settle; no scrolling.
      await page.waitForTimeout(600);
      const s = await firstScreen(page);
      expect(s.scrollY, "no scrolling").toBe(0);
      for (const [k, v] of Object.entries(s.inView)) expect(v, `${k} fully in the viewport`).toBe(true);
      expect(s.steps, "three steps, each fully in the viewport").toEqual([true, true, true]);
      expect(s.hScroll, "no horizontal scroll bar").toBe(false);
      for (const [k, v] of Object.entries(s.clipped)) expect(v, `${k} text not clipped`).toBe(false);
      for (const [k, v] of Object.entries(s.overlap)) expect(v, `replay button overlaps ${k}`).toBe(false);
      const n = canonical ? recordedNumbers() : { leftAfter: "885.44", rightAfter: "1,000.00" };
      expect(s.left).toBe(n.leftAfter);
      expect(s.right).toBe(n.rightAfter);
      expect(s.button, "the button names the recorded run").toMatch(/recorded/i);
      expect(s.button, "the button names its length").toMatch(/\b15 s\b/);
      expect(s.testnet, 'the page says "testnet"').toBe(true);
      expect(net.problems, net.problems.join("\n")).toEqual([]);
      await page.screenshot({ path: `test-results/r9-${name}.png` });
      r9(39, name, "PASS", EVID, `in view: hero, button, both cards (${s.left} / ${s.right}), 3 steps; no h-scroll, no clipping, no overlap; button "${s.button}"; fonts ${fonts ? faces.length + " faces loaded" : "blocked, fallback"}; ${net.outside.length} outside requests blocked`);
    });
  }

// Advisory: a 768-pixel laptop leaves about 650 for the page; and 1280x720. Reported, never failing.
for (const size of [{ width: 1366, height: 650 }, { width: 1280, height: 720 }]) {
  const name = `39-advisory-${size.width}x${size.height}`;
  test(`${name}: headline, button and both numbers (advisory)`, async ({ page, baseURL }) => {
    await offlinePage(page, baseURL!);
    await page.setViewportSize(size);
    await page.goto("./");
    await expect(page.locator("#mode-line")).toContainText("Recorded run");
    await page.waitForTimeout(400);
    const s = await firstScreen(page);
    const seen = { hero: s.inView.hero, replayButton: s.inView.replayButton, leftNum: s.inView.leftNum, rightNum: s.inView.rightNum };
    const missing = Object.entries(seen).filter(([, v]) => !v).map(([k]) => k);
    const steps = s.steps.filter(Boolean).length;
    r9(39, name, missing.length ? "INCONCLUSIVE" : "PASS", EVID, missing.length ? `not fully in view: ${missing.join(", ")}` : `headline, button and both numbers in view; ${steps} of 3 steps fully in view`, false);
  });
}
