// Row 52 (run 9, nice-to-have): small screens and the keyboard. Every outside request blocked.
//   At 390x844 the headline and the replay button are fully visible with no horizontal scroll and no clipped text;
//   Tab from the top of the page reaches the replay button first among the buttons, and Enter on it starts the replay;
//   the narration is an aria-live region; the button's text has a contrast of at least 4.5 to 1 (and so do the
//   first screen's small grey labels, on their own backgrounds).
//   cd site && npx playwright test tests/r9-small.spec.ts
import { test, expect } from "@playwright/test";
import { L, contrast, offlinePage } from "./r9-locators";
import { failLines, r9 } from "./r9-emit";

const EVID = "site/tests/r9-small.spec.ts";
failLines(52, EVID);

/** The colour actually behind an element: the first ancestor (or itself) with a background that is not transparent. */
const colours = (el: Element) => {
  const cs = getComputedStyle(el);
  let n: Element | null = el;
  let bg = "rgba(0, 0, 0, 0)";
  while (n) {
    const b = getComputedStyle(n).backgroundColor;
    if (!/rgba\(.*, 0\)$/.test(b) && b !== "transparent") {
      bg = b;
      break;
    }
    n = n.parentElement;
  }
  return { fg: cs.color, bg: n ? bg : "rgb(255, 255, 255)" };
};

test("52-390x844: headline and button visible, no horizontal scroll", async ({ page, baseURL }) => {
  const net = await offlinePage(page, baseURL!);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await page.waitForTimeout(400);
  const s = await page.evaluate((L) => {
    const inView = (sel: string) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
    };
    const clipped = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel)!;
      return el.scrollWidth > el.clientWidth + 1;
    };
    // Any element poking out of the viewport on the right would make a horizontal scroll, unless a box of its own
    // that scrolls sideways (a wide table) holds it; a box that clips (overflow hidden) does not excuse it. body's overflow-x is ignored: the page must fit without it.
    const inScroller = (e: HTMLElement) => {
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true;
      return false;
    };
    const wide = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.right > innerWidth + 1 && getComputedStyle(e).position !== "fixed" && !e.closest("[aria-hidden='true']") && !inScroller(e);
      })
      .map((e) => e.id || e.className || e.tagName)
      .slice(0, 5);
    return {
      hero: inView(L.hero),
      button: inView(L.replayButton),
      heroClipped: clipped(L.hero),
      buttonClipped: clipped(L.replayButton),
      hScroll: document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth,
      wide,
    };
  }, L);
  expect(s.hero, "headline fully visible").toBe(true);
  expect(s.button, "replay button fully visible").toBe(true);
  expect(s.heroClipped, "headline not clipped").toBe(false);
  expect(s.buttonClipped, "button text not clipped").toBe(false);
  expect(s.hScroll, "no horizontal scroll").toBe(false);
  expect(s.wide, "no element past the right edge").toEqual([]);
  expect(net.problems, net.problems.join("\n")).toEqual([]);
  await page.screenshot({ path: "test-results/r9-52-390x844.png", fullPage: false });
  r9(52, "52-390x844", "PASS", EVID, "headline and replay button fully in view; no horizontal scroll; nothing past the right edge", false);
});

test("52-keyboard: Tab reaches the replay button first among the buttons; Enter starts it", async ({ page, baseURL }) => {
  await offlinePage(page, baseURL!);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  const path: string[] = [];
  let firstButton = "";
  for (let i = 0; i < 40 && !firstButton; i++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return a ? { tag: a.tagName, id: a.id, text: (a.textContent ?? "").trim().slice(0, 30), visible: !!(a.offsetWidth || a.offsetHeight) } : null;
    });
    if (!f) continue;
    path.push(`${f.tag.toLowerCase()}${f.id ? "#" + f.id : ""}`);
    expect(f.visible, `focused ${f.tag} ${f.text} is visible`).toBe(true);
    if (f.tag === "BUTTON") firstButton = f.id;
  }
  expect(firstButton, `first button reached by Tab (path: ${path.join(" > ")})`).toBe("btn-replay");
  // The focus ring shows on the button.
  const outline = await page.locator(L.replayButton).evaluate((b) => getComputedStyle(b).outlineStyle);
  expect(outline, "a visible focus outline").not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(page.locator(L.narration)).toContainText("Replay", { timeout: 3_000 });
  await expect(page.locator(L.replayButton)).toBeDisabled();
  await expect.poll(() => page.evaluate(() => (window as any).__bg?.replay?.phase), { timeout: 30_000 }).toBe("done");
  r9(52, "52-keyboard", "PASS", EVID, `Tab path to the first button: ${path.join(" > ")}; Enter started the replay`, false);
});

test("52-a11y: the narration is an aria-live region; the button's text contrast is at least 4.5:1", async ({ page, baseURL }) => {
  await offlinePage(page, baseURL!);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await expect(page.locator(L.narration)).toHaveAttribute("aria-live", /polite|assertive/);
  await expect(page.locator("#health")).toHaveAttribute("aria-live", /polite|assertive/);
  await expect(page.locator("#right-thief")).toHaveAttribute("aria-live", /polite|assertive/);
  const btn = await page.locator(L.replayButton).evaluate(colours);
  const ratio = contrast(btn.fg, btn.bg);
  expect(ratio, `replay button ${btn.fg} on ${btn.bg}`).toBeGreaterThanOrEqual(4.5);
  // The first screen's small text, each on what is behind it.
  const small = [".eyebrow", ".pc .lab", ".pool-tag", ".pool-sub", ".cap", ".tl-ev", ".s-desc", ".hero-foot", ".run-live", ".nav-links a"];
  const notes: string[] = [`button ${ratio.toFixed(1)}:1`];
  for (const sel of small) {
    const c = await page.locator(sel).first().evaluate(colours);
    const r = contrast(c.fg, c.bg);
    expect(r, `${sel}: ${c.fg} on ${c.bg}`).toBeGreaterThanOrEqual(4.5);
    notes.push(`${sel} ${r.toFixed(1)}`);
  }
  r9(52, "52-a11y", "PASS", EVID, `narration, health and thief lines are aria-live; contrast ${notes.join(", ")}`, false);
});
