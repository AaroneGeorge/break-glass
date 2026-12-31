// Row 43 (run 9), page half: the preview server sends the policy of public/_headers, and the browser enforces it.
// Run with tests/r9-web.config.ts (attack/r9/row43.sh); the file half (policy words, index.html, the bundle, the
// live host) is attack/r9/csp_check.py.
//   43a  every /* header of public/_headers is served on / and on an asset, word for word
//   43b  the page loads and replays with no CSP report, and loads no script, style, font or image from another host
//   43c  no source map is served beside any asset, and no asset names one
//   43d  enforced: a script element added at run time with inline code does not run, a script from another host is
//        not loaded, eval throws, a style= attribute is not applied, and another site cannot frame the page
//   43e  red control for 43d: the same probes, with the policy weakened in transit ('unsafe-inline' in script-src,
//        no frame-ancestors), do see the inline script run and the frame load, so 43d can fail
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { failLines, r9 } from "./r9-emit";

const EVID = "site/tests/r9-csp.spec.ts";
failLines(43, EVID);
// Its own build and ports (two builds for row 44): under the default config this file does not run.
test.skip(({ baseURL }) => !baseURL?.includes(":4185"), "run with -c tests/r9-web.config.ts");

/** The /* block of public/_headers, as vite.config.ts and Cloudflare Pages read it. */
const WANT: Record<string, string> = Object.fromEntries(
  readFileSync(new URL("../public/_headers", import.meta.url), "utf8")
    .split("/assets/*")[0]
    .split("\n")
    .filter((l) => /^\s+[\w-]+:/.test(l))
    .map((l) => [l.trim().split(":")[0].toLowerCase(), l.trim().slice(l.trim().indexOf(":") + 1).trim()]),
);

/** Every CSP report the page raises, and console lines that say the policy refused something. */
async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    (window as any).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as any).__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI, sample: e.sample, disposition: e.disposition }),
    );
  });
  const console: string[] = [];
  page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && console.push(m.text()));
  return { reports: () => page.evaluate(() => (window as any).__csp as any[]), console };
}

/** The page's own origin only; the RPC and Friendbot are refused (the recorded run needs no network). */
async function offline(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const other: { url: string; type: string }[] = [];
  await page.route("**/*", (route) => {
    const r = route.request();
    if (new URL(r.url()).origin === origin || r.url().startsWith("data:")) return route.continue();
    other.push({ url: r.url(), type: r.resourceType() });
    return route.abort("blockedbyclient");
  });
  return other;
}

test("43a: every /* header of public/_headers is served as written", async ({ request, baseURL }) => {
  const page = await request.get(baseURL!);
  const html = await page.text();
  const asset = /assets\/[\w.-]+\.js/.exec(html)![0];
  const out: string[] = [];
  for (const path of ["", asset]) {
    const r = await request.get(new URL(path, baseURL).href);
    expect(r.status(), path || "/").toBe(200);
    const h = r.headers();
    for (const [k, v] of Object.entries(WANT)) expect(h[k], `${path || "/"} ${k}`).toBe(v);
    out.push(`${path || "/"}: ${Object.keys(WANT).length} headers`);
  }
  expect(Object.keys(WANT)).toEqual(expect.arrayContaining(["content-security-policy", "x-content-type-options", "referrer-policy", "permissions-policy"]));
  r9(43, "43a-served-headers", "PASS", EVID, `preview of this build: ${out.join(", ")}, each equal to public/_headers`);
});

test("43b: load and replay with no CSP report and nothing from another host", async ({ page, baseURL }) => {
  const csp = await watchCsp(page);
  const other = await offline(page, baseURL!);
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await expect(page.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 60_000 });
  await page.locator("#btn-replay").click();
  await expect.poll(() => page.evaluate(() => (window as any).__bg?.replay?.phase), { timeout: 40_000 }).toBe("done");
  const reports = await csp.reports();
  expect(reports, JSON.stringify(reports)).toEqual([]);
  expect(csp.console).toEqual([]);
  // Only the RPC (connect) may be asked for; never a script, style, font or image from another host.
  const loads = other.filter((o) => !["fetch", "xhr"].includes(o.type));
  expect(loads, JSON.stringify(loads)).toEqual([]);
  const fonts = await page.evaluate(() => performance.getEntriesByType("resource").filter((e: any) => e.initiatorType === "css" || /\.woff2?$/.test(e.name)).map((e) => e.name));
  for (const f of fonts) expect(new URL(f).origin, f).toBe(new URL(baseURL!).origin);
  r9(43, "43b-no-report", "PASS", EVID, `load, health check and replay: 0 CSP reports, 0 refused lines; ${fonts.length} fonts, all from the page's own origin; other hosts asked: ${[...new Set(other.map((o) => new URL(o.url).host))].join(", ") || "none"} (RPC calls only, refused here)`);
});

test("43c: no source map is served", async ({ request, baseURL }) => {
  const html = await (await request.get(baseURL!)).text();
  const assets = [...new Set(html.match(/(?:\.\.\/)*assets\/[\w.-]+\.(js|css)/g) ?? [])];
  expect(assets.length).toBeGreaterThan(0);
  for (const a of assets) {
    const body = await (await request.get(new URL(a, baseURL).href)).text();
    expect(body, a).not.toMatch(/[#@]\s*sourceMappingURL=/);
    const m = await request.get(new URL(`${a}.map`, baseURL).href);
    const t = await m.text();
    expect(m.ok() && /^\s*\{/.test(t) && t.includes('"mappings"'), `${a}.map`).toBe(false);
  }
  r9(43, "43c-no-source-map", "PASS", EVID, `${assets.length} assets: no sourceMappingURL, no .map served`);
});

/**
 * The run-time probes, run by a script of the page's own origin (as page code would be; code sent from the test
 * runner itself is not held to the page's policy): returns what got through.
 */
const PROBE = `(async () => {
  const w = window;
  const s = document.createElement("script");
  s.textContent = "window.__inline = 1";
  document.body.append(s);
  let evalRan = false, fnRan = false;
  try { evalRan = (0, eval)("1 + 1") === 2; } catch (e) {}
  try { fnRan = new Function("return 2")() === 2; } catch (e) {}
  const ext = document.createElement("script");
  const extDone = new Promise((res) => { ext.onload = () => res("loaded"); ext.onerror = () => res("refused"); setTimeout(() => res("timeout"), 5000); });
  ext.src = "https://scripts.r9-probe.invalid/x.js";
  document.body.append(ext);
  const div = document.createElement("div");
  div.setAttribute("style", "width: 123px");
  document.body.append(div);
  const styled = getComputedStyle(div).width === "123px";
  await new Promise((r) => setTimeout(r, 300));
  w.__probe = { inline: w.__inline === 1, eval: evalRan, fn: fnRan, external: await extDone, styled };
})();`;

async function probes(page: Page, baseURL: string) {
  const url = new URL("r9-probe.js", baseURL).href;
  await page.route(url, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: PROBE }));
  await page.evaluate((u) => {
    const s = document.createElement("script");
    s.src = u;
    document.head.append(s);
  }, url);
  await expect.poll(() => page.evaluate(() => (window as any).__probe), { timeout: 10_000 }).toBeTruthy();
  return page.evaluate(() => (window as any).__probe as { inline: boolean; eval: boolean; fn: boolean; external: string; styled: boolean });
}

/** A page on another origin that frames the site; true when the framed page's content loaded. */
async function framed(page: Page, baseURL: string) {
  await page.route("https://framer.r9-probe.invalid/", (r) => r.fulfill({ status: 200, contentType: "text/html", body: `<iframe src="${baseURL}" width="800" height="600"></iframe>` }));
  await page.goto("https://framer.r9-probe.invalid/");
  await page.waitForTimeout(3_000);
  const f = page.frames().find((x) => x !== page.mainFrame());
  if (!f) return false;
  return f.evaluate(() => !!document.getElementById("mode-line")).catch(() => false);
}

test("43d: the policy is enforced", async ({ page, baseURL }) => {
  const csp = await watchCsp(page);
  const asked: string[] = [];
  await page.route("https://scripts.r9-probe.invalid/**", (r) => (asked.push(r.request().url()), r.fulfill({ status: 200, contentType: "text/javascript", body: "window.__ext = 1" })));
  await page.route(/soroban|friendbot/, (r) => r.abort("blockedbyclient"));
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  const p = await probes(page, baseURL!);
  expect(p.inline, "an inline script added at run time ran").toBe(false);
  expect(p.eval, "eval ran").toBe(false);
  expect(p.fn, "new Function ran").toBe(false);
  expect(p.external, "a script from another host").not.toBe("loaded");
  expect(asked, "the other host was asked for the script").toEqual([]);
  expect(p.styled, "a style= attribute was applied").toBe(false);
  const reports = (await csp.reports()).map((r) => r.directive);
  expect(reports).toEqual(expect.arrayContaining(["script-src-elem", "script-src", "style-src-attr"]));
  const ctx = await page.context().newPage();
  const loaded = await framed(ctx, baseURL!);
  expect(loaded, "another site framed the page").toBe(false);
  r9(43, "43d-enforced", "PASS", EVID, `inline script did not run, eval and new Function threw, script from another host not loaded (never asked for), style= not applied, framing refused; CSP reports: ${[...new Set(reports)].join(", ")}`);
});

test("43e: red control: the same probes see a weakened policy", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const weak = WANT["content-security-policy"].replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("frame-ancestors 'none'", "frame-ancestors *");
  expect(weak).not.toBe(WANT["content-security-policy"]);
  await page.context().route(`${origin}/**`, async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    const r = await route.fetch();
    return route.fulfill({ response: r, headers: { ...r.headers(), "content-security-policy": weak } });
  });
  await page.route(/soroban|friendbot/, (r) => r.abort("blockedbyclient"));
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  const p = await probes(page, baseURL!);
  expect(p.inline, "with 'unsafe-inline' the inline probe must run").toBe(true);
  expect(p.styled, "the style= probe is held by style-src, which stays; it must still be refused").toBe(false);
  const ctx = await page.context().newPage();
  const loaded = await framed(ctx, baseURL!);
  expect(loaded, "with frame-ancestors * the frame probe must load").toBe(true);
  r9(43, "red-control", "PASS", EVID, "policy weakened in transit ('unsafe-inline', frame-ancestors *): the inline probe ran and the frame loaded, so 43d fails on a weak policy");
});
