// Row 44 (run 9), page half: strings from the recorded run, the RPC and the visitor are shown as text, never as
// markup, and no link goes anywhere but the explorer (a validated hash or contract id), the repo, or this page.
// Run with tests/r9-web.config.ts (attack/r9/row44.sh; the static grep of site/src is in that driver).
// The hostile values: <img src=x onerror=…>, "><script>…</script>, javascript:…, right-to-left override characters
// and a 5,000-character string.
//   44a  the recorded run from tests/fixtures-hostile/canonical.json (explorer, every hash, date, time, steal.error,
//        commit, pool ids, the claimed event's fields), at load and after the replay
//   44b  the RPC's answers: a network passphrase, a JSON-RPC error text at the health check, an error text in the
//        live run (testnet answers the health check, then the RPC turns hostile), the same for a pasted key's
//        balance read
//   44d  chain data in a live run ("Make my own pair", ?pairs=none, on a stub RPC once testnet has answered the
//        health check): a transaction that fails with a hostile diagnostic event, and a simulation that fails with
//        a hostile error text and event
//   44c  the visitor's inputs: the secret field, the RPC field (not a URL; an https URL carrying the values),
//        bg.rpc in storage, and ?pairs= (plus other query and hash values)
// Each page: the hostile text appears as text where it is shown; no img, script, iframe, object or embed is made,
// no on* attribute; no tag the page does not have with ordinary data; every a[href] is allowed; no dialog, no
// navigation, no CSP report; and the browser's own sink census (Trusted Types, report-only) sees no string reach an
// HTML or script sink. Red control: the census does see a planted innerHTML and insertAdjacentHTML.
import { test, expect, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { failLines, r9 } from "./r9-emit";

/** A throwaway Stellar secret seed (StrKey: version byte 18 << 3, 32 random bytes, CRC16-XModem), never funded. */
function throwawaySeed() {
  const body = Buffer.concat([Buffer.from([18 << 3]), randomBytes(32)]);
  let crc = 0;
  for (const b of body) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  const raw = Buffer.concat([body, Buffer.from([crc & 0xff, crc >> 8])]);
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, val = 0, out = "";
  for (const b of raw) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) out += A[(val >>> (bits -= 5)) & 31];
  }
  return out;
}
const EVID = "site/tests/r9-injection.spec.ts";
failLines(44, EVID);
// Its own build and ports (two builds for row 44): under the default config this file does not run.
test.skip(({ baseURL }) => !baseURL?.includes(":4185"), "run with -c tests/r9-web.config.ts");

const HOSTILE = "http://127.0.0.1:4186/break-glass/demo/";
const DEP = JSON.parse(readFileSync(new URL("../../deployments/testnet.json", import.meta.url), "utf8"));
const RPC = new URL(DEP.rpcUrl).host;
const FRIENDBOT = new URL(DEP.friendbotUrl).host;
const PUBNET = "Public Global Stellar Network ; September 2015";

const IMG = '<img src=x onerror="window.__pwned=1">';
const SCRIPT = '"><script>window.__pwned=2</script>';
const JS = "javascript:window.__pwned=3//";
const RTL = "\u202eevil\u202c";
const LONG = "L".repeat(5000);
const ALL = IMG + SCRIPT + JS + RTL;

const REPO = "https://github.com/AaroneGeorge/break-glass";
const EXPLORER_OK = /^https:\/\/stellar\.expert\/explorer\/testnet\/(tx\/[0-9a-f]{64}|contract\/C[A-Z2-7]{55}|account\/G[A-Z2-7]{55})$/;
/** The fixed links written in index.html itself (not made from data), read from the served page. */
let staticHrefs = new Set<string>();

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, GET, OPTIONS" };
const preflight = (route: Route) => route.request().method() === "OPTIONS" && (route.fulfill({ status: 204, headers: CORS }), true);
const rpcError = (message: string) => (route: Route) => {
  if (preflight(route)) return;
  let id = 1;
  try {
    id = JSON.parse(route.request().postData() ?? "{}").id ?? 1;
  } catch {}
  return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) });
};
const rpcNetwork = (passphrase: string) => (route: Route) => {
  if (preflight(route)) return;
  const req = JSON.parse(route.request().postData() ?? "{}");
  if (req.method === "getNetwork") return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { passphrase, protocolVersion: 23 } }) });
  return rpcError(ALL)(route);
};
const friendbotOk = (route: Route) => preflight(route) || route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: "{}" });

// ---------- a stub RPC deep enough for a live run to fail on hostile chain data (row 44d) ----------
// Hand-encoded XDR (big-endian, 4-byte aligned), so the test runner needs no Stellar SDK of its own.
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const xstr = (t: string) => { const d = Buffer.from(t, "utf8"); return Buffer.concat([u32(d.length), d, Buffer.alloc((4 - (d.length % 4)) % 4)]); };
/** A diagnostic event: topics ["error", Error(..., #6)], data the given string (as a failing host or contract logs). */
const diagEvent = (msg: string) => Buffer.concat([u32(0), i32(0), u32(0), i32(2), i32(0), u32(2), i32(15), xstr("error"), i32(2), i32(1), i32(6), i32(14), xstr(msg)]).toString("base64");
/** TransactionResult: fee 100, txSUCCESS (0) or txFAILED (-1), no operation results. */
const txResult = (ok: boolean) => Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 0, 100]), i32(ok ? 0 : -1), u32(0), i32(0)]).toString("base64");
/** TransactionMeta v3 with no changes and no Soroban meta. */
const META = Buffer.concat([i32(3), i32(0), u32(0), u32(0), u32(0), u32(0)]).toString("base64");
/** LedgerEntryData for an account (the key's own public key), 1,000 XLM, sequence 2^32. */
const accountEntry = (key: Buffer) => Buffer.concat([i32(0), key.subarray(4, 40), Buffer.from("00000002540be400", "hex"), Buffer.from("0000000100000000", "hex"), u32(0), u32(0), u32(0), xstr(""), Buffer.from([1, 0, 0, 0]), u32(0), i32(0)]).toString("base64");

/**
 * Stellar RPC as far as a live run needs it, with hostile chain data at the end: accounts exist; a sent transaction
 * is PENDING, then FAILED with a hostile diagnostic event ("failed"), or SUCCESS and the next simulation fails with
 * a hostile error text and diagnostic event ("simulate").
 */
function deepRpc(kind: "failed" | "simulate", L = Number(DEP.ledger) + 200_000) {
  let envelope = "";
  return (route: Route) => {
    if (preflight(route)) return;
    const req = JSON.parse(route.request().postData() ?? "{}");
    const reply = (result: unknown) => route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ jsonrpc: "2.0", id: req.id, result }) });
    const at = { latestLedger: L, latestLedgerCloseTime: String(Math.floor(Date.now() / 1000)), oldestLedger: L - 1000, oldestLedgerCloseTime: "0" };
    switch (req.method) {
      case "getNetwork":
        return reply({ passphrase: DEP.passphrase, protocolVersion: 23 });
      case "getLedgerEntries": {
        const keys: string[] = req.params?.keys ?? [];
        const entries = keys.map((k) => Buffer.from(k, "base64")).filter((b) => b.readInt32BE(0) === 0 && b.length >= 40)
          .map((b) => ({ key: b.toString("base64"), xdr: accountEntry(b), lastModifiedLedgerSeq: L - 10, liveUntilLedgerSeq: L + 100_000 }));
        return reply({ entries, latestLedger: L });
      }
      case "sendTransaction":
        envelope = req.params?.transaction ?? "";
        return reply({ status: "PENDING", hash: "ab".repeat(32), ...at });
      case "getTransaction":
        if (!envelope) return reply({ status: "NOT_FOUND", ...at });
        return reply({ status: kind === "failed" ? "FAILED" : "SUCCESS", ...at, ledger: L, createdAt: at.latestLedgerCloseTime, applicationOrder: 1, feeBump: false,
          envelopeXdr: envelope, resultXdr: txResult(kind !== "failed"), resultMetaXdr: META, ...(kind === "failed" ? { diagnosticEventsXdr: [diagEvent(ALL + LONG)] } : {}) });
      case "simulateTransaction":
        return reply({ error: ALL + LONG, events: [diagEvent(ALL)], latestLedger: L });
      default:
        return rpcError(ALL)(route);
    }
  };
}

type Watch = { dialogs: string[]; navigations: string[]; popups: number; blocked: string[] };

/**
 * The page under watch: CSP reports and the Trusted Types census (report-only, added to the page's own policy in
 * transit, so the page runs as shipped), dialogs, navigations, popups. `rpc`, `friendbot` and `hosts` answer those
 * hosts; any other host is refused and listed.
 */
async function watch(page: Page, baseURL: string, o: { rpc?: (r: Route) => unknown; friendbot?: (r: Route) => unknown; hosts?: Record<string, (r: Route) => unknown> } = {}): Promise<Watch> {
  const origin = new URL(baseURL).origin;
  const w: Watch = { dialogs: [], navigations: [], popups: 0, blocked: [] };
  await page.addInitScript(() => {
    (window as any).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as any).__csp.push({ directive: e.effectiveDirective, disposition: e.disposition, sample: e.sample.slice(0, 80), source: e.sourceFile }),
    );
  });
  await page.route("**/*", async (route) => {
    const r = route.request();
    const u = new URL(r.url());
    if (u.origin === origin) {
      if (r.resourceType() !== "document") return route.continue();
      const res = await route.fetch();
      return route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy-report-only": "require-trusted-types-for 'script'" } });
    }
    if (u.host === RPC && o.rpc) return o.rpc(route);
    if (u.host === FRIENDBOT && o.friendbot) return o.friendbot(route);
    if (o.hosts?.[u.host]) return o.hosts[u.host](route);
    w.blocked.push(u.host);
    return route.abort("blockedbyclient");
  });
  page.on("dialog", (d) => (w.dialogs.push(d.message()), d.dismiss().catch(() => undefined)));
  page.on("framenavigated", (f) => f === page.mainFrame() && w.navigations.push(f.url()));
  page.on("popup", () => w.popups++);
  return w;
}

type Census = { tags: Record<string, number>; links: string[] };

/** The DOM as it is now: tag counts and every link. Fails on a made element, an on* attribute or a bad link. */
async function census(page: Page): Promise<Census> {
  const c = await page.evaluate(() => {
    const tags: Record<string, number> = {};
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll("*"))) {
      const t = el.tagName.toLowerCase();
      tags[t] = (tags[t] ?? 0) + 1;
      if (["iframe", "object", "embed", "frame", "frameset", "base", "form", "portal"].includes(t)) bad.push(`<${t}>`);
      if (t === "img" && !/^(data:|\.?\/?assets\/)/.test(el.getAttribute("src") ?? "")) bad.push(`<img src=${(el.getAttribute("src") ?? "").slice(0, 40)}>`);
      // the page's own scripts: its modules under assets/, and the frame guard every page loads first (tools/page-policy.ts)
      if (t === "script" && !/\/(assets\/[\w.-]+|frame-guard)\.js$/.test((el as HTMLScriptElement).src)) bad.push(`<script src=${(el as HTMLScriptElement).src.slice(0, 60)}>`);
      for (const a of Array.from(el.attributes)) {
        if (/^on/i.test(a.name)) bad.push(`<${t} ${a.name}>`);
        if (/^(srcdoc|action|formaction)$/i.test(a.name)) bad.push(`<${t} ${a.name}>`);
        if (/^\s*(javascript|vbscript|data:text\/html)/i.test(a.value) && a.name !== "value") bad.push(`<${t} ${a.name}=${a.value.slice(0, 30)}>`);
      }
    }
    const links = Array.from(document.querySelectorAll("a[href]")).map((a) => a.getAttribute("href")!);
    return { tags, bad, links, pwned: (window as any).__pwned, inline: (window as any).__inline };
  });
  expect(c.bad, `made elements or attributes: ${c.bad.slice(0, 5).join(" ")}`).toEqual([]);
  expect(c.pwned, "a hostile payload ran").toBeUndefined();
  const badLinks = c.links.filter((h) => !(staticHrefs.has(h) || /^#[\w-]+$/.test(h) || EXPLORER_OK.test(h) || h === REPO || (h.startsWith(`${REPO}/`) && /^[\w./#-]+$/.test(h.slice(REPO.length)))));
  expect(badLinks, `links not to the explorer (a valid hash or id), the repo or this page: ${badLinks.slice(0, 3).map((h) => h.slice(0, 90)).join(" | ")}`).toEqual([]);
  return { tags: c.tags, links: c.links };
}

/** No CSP report of any kind: no enforced refusal, and no string reached an HTML or script sink (the census). */
async function noReports(page: Page, w: Watch) {
  const reports = await page.evaluate(() => (window as any).__csp as any[]);
  expect(reports, JSON.stringify(reports.slice(0, 3))).toEqual([]);
  expect(w.dialogs, "a dialog opened").toEqual([]);
  expect(w.popups, "a popup opened").toBe(0);
}

/** The tag counts with the ordinary recorded run (port 4185), read once. */
let ordinary: Census | undefined;
async function ordinaryCensus(browser: import("@playwright/test").Browser, baseURL: string) {
  if (ordinary) return ordinary;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await watch(page, baseURL);
  const html = await (await page.request.get(baseURL)).text();
  staticHrefs = new Set([...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")));
  await page.goto(baseURL);
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await expect(page.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 60_000 });
  ordinary = await census(page);
  await ctx.close();
  return ordinary;
}

/**
 * No tag the ordinary page does not have, and no more of any tag than it has. A link whose address is refused is
 * made as a <span> with the same text (main.ts link()), so <a> and <span> are counted together.
 */
function noNewElements(c: Census, base: Census) {
  const merge = (t: Record<string, number>) => {
    const o = { ...t, "a+span": (t.a ?? 0) + (t.span ?? 0) };
    delete o.a;
    delete o.span;
    return o;
  };
  const b = merge(base.tags);
  const more = Object.entries(merge(c.tags)).filter(([t, n]) => n > (b[t] ?? 0)).map(([t, n]) => `${t} ${n} > ${b[t] ?? 0}`);
  expect(more, `elements beyond the ordinary page's: ${more.join(", ")}`).toEqual([]);
}

const text = (page: Page, sel: string) => page.locator(sel).evaluate((e) => e.textContent ?? "");

test("44-red: the sink census sees a planted innerHTML and insertAdjacentHTML", async ({ page, baseURL }) => {
  const w = await watch(page, baseURL!);
  const probe = new URL("r9-sink-probe.js", baseURL).href;
  await page.route(probe, (r) =>
    r.fulfill({ status: 200, contentType: "text/javascript", body: `document.getElementById("stage-line").innerHTML = ${JSON.stringify(IMG)}; document.body.insertAdjacentHTML("beforeend", "<b>x</b>"); window.__probed = 1;` }),
  );
  await page.goto("./");
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await page.evaluate((u) => {
    const s = document.createElement("script");
    s.src = u;
    document.head.append(s);
  }, probe);
  await expect.poll(() => page.evaluate(() => (window as any).__probed)).toBe(1);
  const reports = await page.evaluate(() => (window as any).__csp as any[]);
  const tt = reports.filter((r) => r.directive === "require-trusted-types-for" && /^Element (innerHTML|insertAdjacentHTML)/.test(r.sample));
  expect(tt.length, JSON.stringify(reports)).toBeGreaterThanOrEqual(2);
  // ... and the DOM census sees the element the planted innerHTML made.
  let caught = "";
  try {
    await census(page);
  } catch (e: any) {
    caught = String(e.message).split("\n")[0];
  }
  expect(caught).toMatch(/made elements/);
  expect(w.dialogs).toEqual([]);
  r9(44, "red-control", "PASS", EVID, `a planted innerHTML and insertAdjacentHTML: ${tt.length} Trusted Types reports (${tt.map((r) => r.sample.slice(0, 30)).join(" | ")}); the DOM census FAILs on the made <img>`);
});

test("44a: a hostile recorded run is shown as text", async ({ page, browser, baseURL }) => {
  const base = await ordinaryCensus(browser, baseURL!);
  const w = await watch(page, HOSTILE);
  await page.goto(HOSTILE);
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  // The values are on screen as the characters they are.
  expect(await text(page, "#mode-line")).toContain(IMG.slice(0, 10));
  expect(await text(page, "#mode-line")).toContain(LONG);
  expect(await text(page, "#mode-line")).toContain(RTL);
  expect(await text(page, "#steal-text")).toContain(IMG + SCRIPT + JS);
  expect(await text(page, "#r-raw")).toContain("<script>window.__pwned=2</script>");
  const atLoad = await census(page);
  noNewElements(atLoad, base);
  await noReports(page, w);
  await expect(page.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 60_000 });
  await page.locator("#btn-replay").click();
  await expect.poll(() => page.evaluate(() => (window as any).__bg?.replay?.phase), { timeout: 40_000 }).toBe("done");
  const afterReplay = await census(page);
  noNewElements(afterReplay, base);
  await noReports(page, w);
  expect(w.navigations.length, w.navigations.join(" ")).toBe(1);
  const width = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    view: innerWidth,
    wide: Array.from(document.querySelectorAll<HTMLElement>("[id]")).filter((e) => e.getBoundingClientRect().width > innerWidth || e.scrollWidth > innerWidth + 1).map((e) => `#${e.id}`).slice(0, 8),
  }));
  // Not an injection: a 5,000-character word widens the page. Advisory (the stylesheet decides), never fails row 44.
  r9(44, "44a-long-string-layout", width.doc > width.view ? "FAIL" : "PASS", EVID,
    `page ${width.doc} px wide in a ${width.view} px window with the 5,000-character value; wider than the window: ${width.wide.join(" ") || "none"}`, false);
  r9(44, "44a-recorded", "PASS", EVID,
    `hostile explorer, hashes, date, time (5,000 characters), steal.error, commit, pool ids and claimed-event fields: shown as text, no element made, ${atLoad.links.length} links all allowed (the hostile hashes are not linked), no CSP or Trusted Types report, no dialog or navigation, at load and after the replay; page width ${width.doc} px for a ${width.view} px window`);
});

/** The health check against testnet, as it is, settles OK or EXPIRING; else the live cases cannot run. */
async function liveReady(page: Page) {
  await expect(page.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 60_000 });
  return /OK|EXPIRING|ARCHIVED/.test((await page.locator("#health").getAttribute("data-state")) ?? "");
}

test("44b: hostile RPC answers are shown as text", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const base = await ordinaryCensus(browser, baseURL!);
  const notes: string[] = [];

  // 1. The RPC says it serves a network whose passphrase is the hostile string.
  {
    const w = await watch(page, baseURL!, { rpc: rpcNetwork(ALL + LONG) });
    await page.goto("./");
    await expect(page.locator("#health")).toHaveAttribute("data-state", "WRONG_NETWORK", { timeout: 60_000 });
    expect(await text(page, "#health-text")).toContain(IMG);
    noNewElements(await census(page), base);
    await noReports(page, w);
    notes.push("passphrase: WRONG_NETWORK, shown as text");
  }
  // 2. Every RPC call answers a JSON-RPC error whose text is the hostile string.
  {
    const p = await (await browser.newContext()).newPage();
    const w = await watch(p, baseURL!, { rpc: rpcError(ALL + LONG) });
    await p.goto(baseURL!);
    await expect(p.locator("#health")).toHaveAttribute("data-state", "RPC_DOWN", { timeout: 60_000 });
    expect(await text(p, "#health-text")).toContain(IMG.slice(0, 20));
    noNewElements(await census(p), base);
    await noReports(p, w);
    notes.push("error text at the health check: RPC_DOWN, shown as text");
    await p.context().close();
  }
  // 3 and 4. Testnet answers the health check; then every RPC call answers the hostile error, and the live run (a
  // made key; then a pasted throwaway key, never funded) reports it. No transaction can be sent: every call fails.
  for (const pasted of [false, true]) {
    const p = await (await browser.newContext()).newPage();
    const mode = { hostile: false };
    const w = await watch(p, baseURL!, { rpc: (r) => (mode.hostile ? rpcError(ALL + LONG)(r) : r.continue()), friendbot: friendbotOk });
    await p.goto(baseURL!);
    if (!(await liveReady(p))) {
      r9(44, pasted ? "44b-live-pasted" : "44b-live", "INCONCLUSIVE", EVID, `testnet's health check did not settle OK (${await p.locator("#health").getAttribute("data-state")}): the live error path was not reached`);
      await p.context().close();
      continue;
    }
    if (pasted) {
      await p.locator("details.settings summary").click();
      await p.locator("#in-secret").fill(throwawaySeed());
      await p.locator("#btn-save").click();
      await expect(p.locator("#settings-msg")).toContainText("Saved");
    }
    mode.hostile = true;
    await p.locator("#btn-live").click();
    await expect(p.locator("#stage-line")).toHaveAttribute("data-tone", "bad", { timeout: 120_000 });
    const line = await text(p, "#stage-line");
    expect(line).toContain(IMG.slice(0, 10));
    noNewElements(await census(p), base);
    await noReports(p, w);
    notes.push(`${pasted ? "pasted key's balance read" : "live run"}: "${line.slice(0, 70)}…" as text`);
    await p.context().close();
  }
  r9(44, "44b-rpc", "PASS", EVID, notes.join("; "));
});

test("44c: hostile visitor inputs are shown as text or refused", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const base = await ordinaryCensus(browser, baseURL!);
  const notes: string[] = [];
  const errors: string[] = [];

  // The secret field and the RPC field.
  {
    page.on("pageerror", (e) => errors.push(e.message));
    const otherHost = "rpc.r9-probe.invalid";
    const w = await watch(page, baseURL!, { hosts: { [otherHost]: rpcNetwork(PUBNET) } });
    await page.goto("./");
    await expect(page.locator("#mode-line")).toContainText("Recorded run");
    await page.locator("details.settings summary").click();
    await page.locator("#in-secret").fill(ALL);
    await page.locator("#btn-save").click();
    await expect(page.locator("#settings-msg")).toHaveText("That is not a valid secret key (it starts with S).");
    await page.locator("#in-secret").fill("");
    await page.locator("#in-rpc").fill(ALL + LONG);
    await page.locator("#btn-save").click();
    await expect(page.locator("#settings-msg")).not.toBeEmpty();
    const msg = await text(page, "#settings-msg");
    expect(errors, "a page error after saving a non-URL RPC").toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem("bg.rpc")), "a non-URL RPC was stored").toBeNull();
    notes.push(`secret field: refused; RPC field, not a URL: "${msg.slice(0, 60)}"`);
    // An https URL that carries the values is a valid RPC address: the page says it serves another network.
    const url = `https://${otherHost}/?${ALL}${LONG}`;
    await page.locator("#in-rpc").fill(url);
    await page.locator("#btn-save").click();
    await expect(page.locator("#health")).toHaveAttribute("data-state", "WRONG_NETWORK", { timeout: 60_000 });
    expect(await text(page, "#health-text")).toContain(IMG);
    noNewElements(await census(page), base);
    await noReports(page, w);
    notes.push("RPC field, an https URL carrying the values: WRONG_NETWORK, the URL shown as text");
  }
  // bg.rpc in storage, set before the page loads: not a URL, a javascript: URL.
  for (const stored of [ALL + LONG, JS]) {
    const p = await (await browser.newContext()).newPage();
    const errs: string[] = [];
    p.on("pageerror", (e) => errs.push(e.message));
    await p.addInitScript((u) => localStorage.setItem("bg.rpc", u), stored);
    const w = await watch(p, baseURL!);
    await p.goto(baseURL!);
    await expect(p.locator("#mode-line"), `bg.rpc = ${stored.slice(0, 30)}…: the recorded run`).toContainText("Recorded run", { timeout: 5_000 });
    await expect(p.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 60_000 });
    expect(errs, "page errors").toEqual([]);
    expect(await p.locator("#in-rpc").inputValue()).not.toContain("<img");
    noNewElements(await census(p), base);
    await noReports(p, w);
    notes.push(`bg.rpc = ${stored.slice(0, 12)}…: recorded run shown, health ${await p.locator("#health").getAttribute("data-state")}, no page error`);
    await p.context().close();
  }
  // ?pairs= and other query and hash values never reach the page as markup (nor as text: the page does not show them).
  {
    const p = await (await browser.newContext()).newPage();
    const w = await watch(p, baseURL!);
    const q = encodeURIComponent(ALL);
    await p.goto(`${baseURL}?pairs=${q}&rpc=${q}&${q}=1#${q}`);
    await expect(p.locator("#mode-line")).toContainText("Recorded run");
    await expect(p.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 60_000 });
    const body = await p.evaluate(() => document.body.textContent ?? "");
    expect(body).not.toContain("__pwned");
    noNewElements(await census(p), base);
    await noReports(p, w);
    expect(w.navigations.length).toBe(1);
    notes.push("?pairs=, ?rpc=, another query key and the hash: not shown, no element made");
    await p.context().close();
  }
  r9(44, "44c-inputs", "PASS", EVID, notes.join("; "));
});

test("44d: hostile chain data in a live run (a failed transaction's diagnostic event, a failed simulation)", async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const base = await ordinaryCensus(browser, baseURL!);
  const notes: string[] = [];
  for (const kind of ["failed", "simulate"] as const) {
    const p = await (await browser.newContext()).newPage();
    const mode = { hostile: false };
    const deep = deepRpc(kind);
    const w = await watch(p, baseURL!, { rpc: (r) => (mode.hostile ? deep(r) : r.continue()), friendbot: friendbotOk });
    await p.goto(`${baseURL}?pairs=none`);
    if (!(await liveReady(p))) {
      r9(44, `44d-${kind}`, "INCONCLUSIVE", EVID, `testnet's health check did not settle OK (${await p.locator("#health").getAttribute("data-state")}): this live error path was not reached`);
      await p.context().close();
      continue;
    }
    mode.hostile = true;
    // "Make my own pair": the made key's first transaction is sent to the stub (nothing reaches testnet).
    await p.locator("#btn-own").click();
    await expect(p.locator("#stage-line")).toHaveAttribute("data-tone", "bad", { timeout: 120_000 });
    const line = await text(p, "#stage-line");
    expect(line).toContain(kind === "failed" ? "failed on-chain" : "Could not start");
    expect(line).toContain(IMG);
    noNewElements(await census(p), base);
    await noReports(p, w);
    notes.push(`${kind === "failed" ? "a failed transaction's diagnostic event" : "a failed simulation's error text"}: "${line.slice(0, 110)}…" as text`);
    await p.context().close();
  }
  r9(44, "44d-chain-data", "PASS", EVID, notes.join("; "));
});
