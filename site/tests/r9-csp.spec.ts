// Row 43 (run 9), page half: every page carries the policy of csp.txt in a <meta> (GitHub Pages sends no custom
// headers), and the browser enforces it. Run with tests/r9-web.config.ts (attack/r9/row43.sh); the file half (policy
// words, the pages, the bundle, the live host) is attack/r9/csp_check.py.
//   43a  the demo and the docs' home each carry the policy of csp.txt in a <meta http-equiv>, word for word, before any
//        script or stylesheet, with the no-referrer meta and the frame guard; the preview sends no CSP header
//   43b  the page loads and replays with no CSP report, and loads no script, style, font or image from another host
//   43c  no source map is served beside any asset, and no asset names one
//   43d  enforced: a script element added at run time with inline code does not run, a script from another host is
//        not loaded, eval throws, a style= attribute is not applied, and a page framed by another site is blanked
//        (public/frame-guard.js: a meta policy cannot carry frame-ancestors)
//   43e  red control for 43d: the same probes, with the page weakened in transit ('unsafe-inline' in the meta's
//        script-src, the frame guard emptied), do see the inline script run and the frame load, so 43d can fail
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { failLines, r9 } from "./r9-emit";

const EVID = "site/tests/r9-csp.spec.ts";
failLines(43, EVID);
// Its own build and ports (two builds for row 44): under the default config this file does not run.
test.skip(({ baseURL }) => !baseURL?.includes(":4185"), "run with -c tests/r9-web.config.ts");

/** The policy of csp.txt, as tools/page-policy.ts reads it into each page's <meta>. */
const CSP = readFileSync(new URL("../csp.txt", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim() && !l.startsWith("#"))
  .join(" ")
  .trim();
const META = /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/;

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

test("43a: every page carries the policy of csp.txt in a <meta>", async ({ request, baseURL }) => {
  const out: string[] = [];
  for (const path of ["./", "../"]) {
    const url = new URL(path, baseURL).href;
    const r = await request.get(url);
    expect(r.status(), url).toBe(200);
    expect(r.headers()["content-security-policy"], `${url}: the preview sends no CSP header, as GitHub Pages`).toBeUndefined();
    const html = await r.text();
    const m = META.exec(html);
    expect(m?.[1].replace(/&quot;/g, '"'), `${url} meta policy`).toBe(CSP);
    const head = html.slice(0, html.indexOf("</head>"));
    expect(m!.index, `${url}: the meta comes before any script or stylesheet`).toBeLessThan(head.search(/<script|<link rel="stylesheet"/));
    expect(head, `${url} referrer`).toContain('<meta name="referrer" content="no-referrer" />');
    expect(head, `${url} frame guard`).toMatch(/<script src="[^"]*frame-guard\.js"><\/script>/);
    out.push(new URL(url).pathname);
  }
  r9(43, "43a-meta-policy", "PASS", EVID, `preview of this build (no CSP header sent, as GitHub Pages): ${out.join(", ")} each carry the policy of csp.txt in a <meta> before any script or stylesheet, the no-referrer meta and the frame guard`);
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
  const assets = [...new Set(html.match(/[\w/.-]*assets\/[\w.-]+\.(js|css)/g) ?? [])];
  expect(assets.length).toBeGreaterThan(0);
  for (const a of assets) {
    const res = await request.get(new URL(a, baseURL).href);
    expect(res.status(), a).toBe(200);
    expect(res.headers()["content-type"], `${a} is the asset, not a fallback page`).toMatch(/javascript|css/);
    const body = await res.text();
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
  r9(43, "43d-enforced", "PASS", EVID, `inline script did not run, eval and new Function threw, script from another host not loaded (never asked for), style= not applied, a framed page blanked; CSP reports: ${[...new Set(reports)].join(", ")}`);
});

test("43e: red control: the same probes see a weakened policy", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const weak = CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
  expect(weak).not.toBe(CSP);
  await page.context().route(`${origin}/**`, async (route) => {
    if (/frame-guard\.js$/.test(route.request().url())) return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    if (route.request().resourceType() !== "document") return route.continue();
    const r = await route.fetch();
    const body = (await r.text()).replace(META, `<meta http-equiv="Content-Security-Policy" content="${weak}" />`);
    return route.fulfill({ response: r, body });
  });
  await page.route(/soroban|friendbot/, (r) => r.abort("blockedbyclient"));
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  const p = await probes(page, baseURL!);
  expect(p.inline, "with 'unsafe-inline' the inline probe must run").toBe(true);
  expect(p.styled, "the style= probe is held by style-src, which stays; it must still be refused").toBe(false);
  const ctx = await page.context().newPage();
  const loaded = await framed(ctx, baseURL!);
  expect(loaded, "with the frame guard emptied the frame probe must load").toBe(true);
  r9(43, "red-control", "PASS", EVID, "page weakened in transit ('unsafe-inline' in the meta policy, the frame guard emptied): the inline probe ran and the frame loaded, so 43d fails on a weak page");
});
