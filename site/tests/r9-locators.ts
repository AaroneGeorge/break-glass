// Run 9, rows 39, 40 and 52: the page parts the judge-path rows look at, in one map, so a redesign changes only
// this file. Also the recorded numbers those rows compare with (deployments/canonical.json) and the page setup they
// share: every request to another host aborted, and console errors, CSP reports and page errors collected.
import type { Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

export const L = {
  hero: ".hero h1",
  replayButton: "#btn-replay",
  cardLeft: "#pool-left",
  cardRight: "#pool-right",
  steps: "#timeline li",
  narration: "#stage-line",
  leftNum: "#left-num",
  rightNum: "#right-num",
};

/** The two first-screen sizes every must check runs at. */
export const SIZES = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
];

const canonicalUrl = new URL("../../deployments/canonical.json", import.meta.url);
export const canonical: any = existsSync(canonicalUrl) ? JSON.parse(readFileSync(canonicalUrl, "utf8")) : undefined;

const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** The numbers the page shows for the recorded run, from canonical.json (stroops strings, 7 decimals). */
export const recordedNumbers = () => {
  const u = (s: string) => Number(s) / 1e7;
  const c = canonical;
  return {
    leftBefore: fmt(u(c.twin.before)),
    leftAfter: fmt(u(c.twin.after)),
    rightBefore: fmt(u(c.protected.before)),
    rightAfter: fmt(u(c.protected.after)),
    paidXlm: fmt(u(c.claim.paid)),
    lossPct: (c.claim.lossBps / 100).toFixed(2),
    armLedger: c.claim.armLedger as number,
    claimLedger: c.claim.ledger as number,
    stealLedger: c.steal.ledger as number,
  };
};

/**
 * Block every request that leaves the page's origin (and, with `fonts: false`, the font files too) and collect
 * console errors, CSP reports and page errors. A console "Failed to load resource" for a request this blocked is
 * expected (the health check tries the RPC) and is not counted.
 */
export async function offlinePage(page: Page, baseURL: string, o: { fonts?: boolean } = {}) {
  const origin = new URL(baseURL).origin;
  const outside: string[] = [];
  const blockedFonts: string[] = [];
  const problems: string[] = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin)) {
      outside.push(url);
      return route.abort("internetdisconnected");
    }
    if (o.fonts === false && /\.(woff2?|ttf|otf)(\?|$)/.test(url)) {
      blockedFonts.push(url);
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
  page.on("console", (m) => {
    const t = m.text();
    if (/Content Security Policy|Refused to (load|execute|apply|connect)/i.test(t)) problems.push(`csp: ${t}`);
    else if (m.type() === "error") {
      const where = m.location()?.url ?? "";
      const expected = /Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_BLOCKED_BY_CLIENT|Failed to fetch/i.test(t) && (!where.startsWith(origin) || /\.(woff2?|ttf|otf)/.test(where) || where === "");
      if (!expected) problems.push(`console error: ${t} (${where})`);
    }
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return { outside, blockedFonts, problems };
}

/** True when the element's whole box is inside the viewport (Playwright's toBeInViewport({ ratio: 1 }), sampled fast). */
export const fullyInView = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  }, sel);

/** WCAG contrast ratio of two CSS colours ("rgb(...)" / "rgba(...)"; alpha ignored). */
export function contrast(fg: string, bg: string) {
  const lum = (c: string) => {
    const [r, g, b] = (c.match(/[\d.]+/g) ?? ["0", "0", "0"]).slice(0, 3).map((v) => {
      const x = Number(v) / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
