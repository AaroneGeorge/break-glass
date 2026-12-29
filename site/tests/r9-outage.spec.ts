// Row 42 (run 9), site half: the page when the RPC or Friendbot fails, and when the RPC is another network.
// Requests to the RPC and Friendbot are intercepted; any other host is blocked and counted.
//   at load: RPC unreachable, 503, 429, hanging 60 s, a reset testnet (ledger below the deployment's), a visitor
//            RPC of another network stored in bg.rpc, Friendbot down
//   mid-run: the RPC answers 503 from click 2 on; the RPC drops every connection once the arm has landed, and comes
//            back: "Freeze and claim" again claims that same arm (own pair, ?pairs=none: no public spare pair is used)
// Pass, each: the recorded run on screen within 1 s of load and unchanged; the health line final within 45 s and
// naming the recorded run; the replay works; live buttons disabled, or failing with one plain line within 60 s; no
// pulsing step or busy button left; no page error; no host but the page, the RPC and Friendbot; after a mid-run
// outage no live result the page did not get.
import { test, expect, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { watchPage } from "./helpers";
import { failLines, r9 } from "./r9-emit";

const DEP = JSON.parse(readFileSync(new URL("../../deployments/testnet.json", import.meta.url), "utf8"));
const RPC = new URL(DEP.rpcUrl).host;
const FRIENDBOT = new URL(DEP.friendbotUrl).host;
const OTHER_RPC = "https://rpc.another-network.invalid/";
const PUBNET = "Public Global Stellar Network ; September 2015";
const LIVE = ["#btn-attack", "#btn-freeze", "#btn-live", "#btn-own"];
const RECORDED = ["#mode-line", "#left-num", "#left-sub", "#right-num", "#right-sub", "#result-title", "#r-paid", "#right-thief", "#timeline"];
const EVID = "site/tests/r9-outage.spec.ts";

failLines(42, EVID);

type Net = { hosts: Set<string>; blocked: string[] };

/** Block every host but the page's own, the RPC and Friendbot; `rpc` and `friendbot` decide what those answer. */
async function network(page: Page, baseURL: string, o: { rpc?: (r: Route) => unknown; friendbot?: (r: Route) => unknown; other?: (r: Route) => unknown } = {}): Promise<Net> {
  const origin = new URL(baseURL).origin;
  const net: Net = { hosts: new Set(), blocked: [] };
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin) return route.continue();
    net.hosts.add(u.host);
    if (u.host === RPC) return o.rpc ? o.rpc(route) : route.continue();
    if (u.host === FRIENDBOT) return o.friendbot ? o.friendbot(route) : route.continue();
    if (o.other && u.origin + "/" === OTHER_RPC) return o.other(route);
    net.blocked.push(u.href);
    return route.abort("blockedbyclient");
  });
  return net;
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, GET, OPTIONS" };
/** A live server passes the browser's CORS preflight; only its answer to the call itself is the case under test. */
const preflight = (route: Route) => route.request().method() === "OPTIONS" && (route.fulfill({ status: 204, headers: CORS }), true);

/**
 * A real getLatestLedger answer (its header and close-meta XDR, which the SDK parses), fetched once by the test
 * runner itself; the stubs below answer with it and their own ledger number.
 */
let latest: any;
test.beforeAll(async () => {
  const r = await fetch(DEP.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) });
  latest = (await r.json()).result;
});

/** A JSON-RPC server that answers like Stellar RPC: getNetwork, getLatestLedger, getLedgerEntries (always empty). */
function stubRpc(passphrase: string, ledger: number) {
  return (route: Route) => {
    if (preflight(route)) return;
    let req: any = {};
    try {
      req = JSON.parse(route.request().postData() ?? "{}");
    } catch {}
    const result: Record<string, any> = {
      getNetwork: { passphrase, protocolVersion: 23 },
      getLatestLedger: { ...latest, sequence: ledger },
      getLedgerEntries: { entries: [], latestLedger: ledger },
    };
    const body = req.method in result ? { jsonrpc: "2.0", id: req.id, result: result[req.method] } : { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "method not found" } };
    return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(body) });
  };
}

const status = (code: number) => (route: Route) => preflight(route) || route.fulfill({ status: code, contentType: "application/json", headers: { ...CORS, "retry-after": "1" }, body: JSON.stringify({ error: `HTTP ${code}` }) });
const hang = (ms: number) => (route: Route) => new Promise((r) => setTimeout(r, ms)).then(() => route.abort("timedout").catch(() => undefined));
const friendbotOk = (route: Route) => preflight(route) || route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: "{}" });

async function recordedSnapshot(page: Page) {
  return Object.fromEntries(await Promise.all(RECORDED.map(async (s) => [s, (await page.locator(s).textContent())?.trim() ?? ""] as const)));
}

/** The recorded run is on screen within 1 s of the page's first paint. */
async function recordedWithin1s(page: Page) {
  await page.goto("./", { waitUntil: "commit" });
  const t0 = Date.now();
  await expect(page.locator("#mode-line")).toContainText("Recorded run", { timeout: 1_000 });
  await expect(page.locator("#left-num")).toHaveText("885.44", { timeout: 1_000 });
  await expect(page.locator("#right-num")).toHaveText("1,000.00", { timeout: 1_000 });
  await expect(page.locator("#result-title")).toContainText("recorded run", { timeout: 1_000 });
  return Date.now() - t0;
}

/** The health line settles (not "checking") within 45 s and, unless testnet is up, names the recorded run. */
async function healthFinal(page: Page) {
  const t0 = Date.now();
  await expect(page.locator("#health")).not.toHaveAttribute("data-state", "checking", { timeout: 45_000 });
  if (!/OK|EXPIRING/.test((await page.locator("#health").getAttribute("data-state")) ?? "")) await expect(page.locator("#health-text")).toContainText("recorded run");
  return { ms: Date.now() - t0, state: await page.locator("#health").getAttribute("data-state"), text: (await page.locator("#health-text").textContent()) ?? "" };
}

/** No step left pulsing, no button left busy, the health line not "checking". */
async function nothingSpinning(page: Page) {
  await expect(page.locator('#progress li[data-s="active"]')).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator("#health")).not.toHaveAttribute("data-state", "checking");
}

/** A status line is plain: one line, short, no stack trace, no "undefined" or "[object". */
function plain(text: string) {
  expect(text.length, text).toBeLessThan(320);
  expect(text, text).not.toMatch(/\n|\bat \w+ \(|undefined|\[object|Uncaught/);
}

/** Each live button is disabled, or a click on it ends in one plain "bad" line within 60 s. */
async function liveButtonsDisabledOrFail(page: Page) {
  const out: string[] = [];
  for (const b of LIVE) {
    if (await page.locator(b).isDisabled()) {
      out.push(`${b} disabled`);
      continue;
    }
    const t0 = Date.now();
    await page.locator(b).click();
    await expect(page.locator("#stage-line")).toHaveAttribute("data-tone", "bad", { timeout: 60_000 });
    const line = (await page.locator("#stage-line").textContent()) ?? "";
    plain(line);
    out.push(`${b} failed in ${Math.round((Date.now() - t0) / 1000)} s: ${line.slice(0, 80)}`);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 5_000 });
  }
  return out;
}

async function replayWorks(page: Page) {
  await page.locator("#btn-replay").click();
  await expect.poll(() => page.evaluate(() => (window as any).__bg?.replay?.phase), { timeout: 30_000 }).toBe("done");
}

type AtLoad = { sub: string; why: string; rpc?: (r: Route) => unknown; friendbot?: (r: Route) => unknown; other?: (r: Route) => unknown; storedRpc?: string; health: RegExp; text?: RegExp; notText?: RegExp };

const AT_LOAD: AtLoad[] = [
  { sub: "42-rpc-unreachable", why: "RPC refuses the connection", rpc: (r) => r.abort("connectionrefused"), health: /RPC_DOWN/ },
  { sub: "42-rpc-503", why: "RPC answers 503", rpc: status(503), health: /RPC_DOWN/ },
  { sub: "42-rpc-429", why: "RPC answers 429", rpc: status(429), health: /RPC_DOWN/ },
  { sub: "42-rpc-hang", why: "RPC hangs 60 s", rpc: hang(60_000), health: /RPC_DOWN/ },
  { sub: "42-rpc-reset", why: "RPC ledger below the deployment's", rpc: stubRpc(DEP.passphrase, 1_000), health: /RESET/, text: /reset/i },
  {
    sub: "42-wrong-network",
    why: "visitor RPC (bg.rpc) is another network",
    storedRpc: OTHER_RPC,
    other: stubRpc(PUBNET, 60_000_000),
    rpc: (r) => r.abort("blockedbyclient"),
    health: /WRONG_NETWORK/,
    text: /another network/,
    notText: /reset|archived/i,
  },
];

for (const c of AT_LOAD) {
  test(`${c.sub}: ${c.why}`, async ({ page, baseURL }) => {
    test.setTimeout(240_000);
    const problems = watchPage(page);
    if (c.storedRpc) await page.addInitScript((u) => localStorage.setItem("bg.rpc", u), c.storedRpc);
    const net = await network(page, baseURL!, { rpc: c.rpc, friendbot: c.friendbot ?? friendbotOk, other: c.other });
    const firstMs = await recordedWithin1s(page);
    const before = await recordedSnapshot(page);
    const h = await healthFinal(page);
    expect(h.state).toMatch(c.health);
    if (c.text) expect(h.text).toMatch(c.text);
    if (c.notText) expect(h.text).not.toMatch(c.notText);
    // Nothing changed the recorded run while the health check ran.
    expect(await recordedSnapshot(page)).toEqual(before);
    const buttons = await liveButtonsDisabledOrFail(page);
    await nothingSpinning(page);
    await replayWorks(page);
    // The replay ends on the screen the page had at 0 s (the recorded run), whatever the RPC did.
    expect(await recordedSnapshot(page)).toMatchObject({ "#mode-line": before["#mode-line"], "#left-num": before["#left-num"], "#right-num": before["#right-num"], "#result-title": before["#result-title"] });
    await nothingSpinning(page);
    expect(problems, problems.join("\n")).toEqual([]);
    const allowed = new Set([RPC, FRIENDBOT, ...(c.storedRpc ? [new URL(c.storedRpc).host] : [])]);
    expect([...net.hosts].filter((x) => !allowed.has(x)), "hosts other than the RPC and Friendbot").toEqual([]);
    expect(net.blocked).toEqual([]);
    r9(42, c.sub, "PASS", EVID, `recorded at ${firstMs} ms; health ${h.state} in ${(h.ms / 1000).toFixed(1)} s; ${buttons.join(", ")}; replay ok; hosts ${[...net.hosts].join(" ")}`);
  });
}

test("42-friendbot-down: Friendbot refuses, the RPC is up", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const problems = watchPage(page);
  // The RPC is the real one (read-only calls only: the run stops at Friendbot, before any key exists on chain).
  const net = await network(page, baseURL!, { friendbot: (r) => r.abort("connectionrefused") });
  const firstMs = await recordedWithin1s(page);
  const before = await recordedSnapshot(page);
  const h = await healthFinal(page);
  expect(h.state).toMatch(/OK|EXPIRING/);
  const t0 = Date.now();
  await page.locator("#btn-attack").click();
  await expect(page.locator("#stage-line")).toHaveAttribute("data-tone", "bad", { timeout: 60_000 });
  const line = (await page.locator("#stage-line").textContent()) ?? "";
  const ms = Date.now() - t0;
  plain(line);
  expect(line).toMatch(/Friendbot/);
  // The RPC is up, so the health line says so; the line for the failed click is the one that names the recorded run.
  expect(line).toMatch(/recorded run/);
  await nothingSpinning(page);
  expect(await recordedSnapshot(page)).toEqual(before);
  await replayWorks(page);
  expect(problems, problems.join("\n")).toEqual([]);
  expect([...net.hosts].filter((x) => x !== RPC && x !== FRIENDBOT)).toEqual([]);
  r9(42, "42-friendbot-down", "PASS", EVID, `recorded at ${firstMs} ms; health ${h.state}; click 1 ended in ${(ms / 1000).toFixed(1)} s: ${line.slice(0, 100)}`);
});

/** Mid-run: a real own pair (?pairs=none), then the RPC is cut at `when`; the next click must end plainly. */
async function midRun(page: Page, baseURL: string, when: "after-click-1" | "after-arm") {
  const problems = watchPage(page);
  let cut: ((r: Route) => unknown) | undefined;
  const net = await network(page, baseURL, { rpc: (r) => (cut ? cut(r) : r.continue()) });
  await page.goto("./?pairs=none");
  const before = await recordedSnapshot(page);
  await expect(page.locator("#health")).toHaveAttribute("data-state", /OK|EXPIRING/, { timeout: 45_000 });
  await page.locator("#btn-attack").click();
  await expect(page.locator("#left-note a")).toHaveText("The attack, for real", { timeout: 180_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  let t0 = Date.now();
  if (when === "after-click-1") {
    cut = status(503);
    t0 = Date.now();
    await page.locator("#btn-freeze").click();
  } else {
    await page.locator("#btn-freeze").click();
    // The arm landed (the page froze the card from the arm's own result): cut the RPC now, mid-claim.
    await expect(page.locator("#right-sub")).toContainText("frozen: trading stopped", { timeout: 60_000 });
    cut = (r) => r.abort("connectionreset");
    t0 = Date.now();
  }
  await expect(page.locator("#stage-line")).toHaveAttribute("data-tone", "bad", { timeout: 60_000 });
  const ms = Date.now() - t0;
  const line = (await page.locator("#stage-line").textContent()) ?? "";
  plain(line);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 5_000 });
  await nothingSpinning(page);
  // No live result the page did not get: no result panel, no payout stamp or timeline step, no thief outcome.
  await expect(page.locator("#result")).toBeHidden();
  await expect(page.locator("#steal")).toBeHidden();
  await expect(page.locator('#timeline li[data-step="paid"]')).not.toHaveAttribute("data-s", "done");
  const probe = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).__bg ?? {}, (_k, v) => (typeof v === "bigint" ? String(v) : v))));
  expect(probe.claim?.hash).toBeUndefined();
  expect(probe.pairKind).toBe("own");
  if (when === "after-click-1") await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "idle");
  // The recorded run's facts did not leak into the live view, and the page still answers: the replay is off while a
  // live run is on screen (it would overwrite the live cards), so it stays disabled, not stuck busy.
  expect(before["#mode-line"]).toContain("Recorded run");
  await expect(page.locator("#mode-line")).toContainText("Live on testnet");
  expect(problems, problems.join("\n")).toEqual([]);
  expect([...net.hosts].filter((x) => x !== RPC && x !== FRIENDBOT)).toEqual([]);
  let retry = "";
  if (when === "after-arm") {
    // The RPC is back. The arm of this run is still open (its window is 12 ledgers): the same button claims it, and
    // does not arm again (a second arm would be refused, and the first arm's deposit lost at its expiry).
    const armTx = (await page.locator("#tl-freeze a").getAttribute("href"))?.split("/tx/")[1];
    expect(armTx).toMatch(/^[0-9a-f]{64}$/);
    cut = undefined;
    const t1 = Date.now();
    await page.locator("#btn-freeze").click();
    await expect(page.locator("#result-title")).toHaveText("Result (live, just now)", { timeout: 90_000 });
    const after = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).__bg ?? {}, (_k, v) => (typeof v === "bigint" ? String(v) : v))));
    expect(after.claim.armHash).toBe(armTx);
    expect(after.claim.outcome.paid).toBe(true);
    await nothingSpinning(page);
    retry = `; RPC back: the same arm ${armTx!.slice(0, 10)} claimed in ${((Date.now() - t1) / 1000).toFixed(1)} s (claim ${after.claim.hash})`;
  }
  return { ms, line, probe, retry };
}

test("42-mid-run-after-click-1: the RPC answers 503 from the freeze on", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const r = await midRun(page, baseURL!, "after-click-1");
  r9(42, "42-mid-run-after-click-1", "PASS", EVID, `own pair ${r.probe.pair}; freeze ended in ${(r.ms / 1000).toFixed(1)} s: ${r.line.slice(0, 110)}`);
});

test("42-mid-run-after-arm: the RPC drops every connection once the arm has landed, then comes back", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const r = await midRun(page, baseURL!, "after-arm");
  r9(42, "42-mid-run-after-arm", "PASS", EVID, `own pair ${r.probe.pair}; claim step ended ${(r.ms / 1000).toFixed(1)} s after the cut: ${r.line.slice(0, 110)}${r.retry}`);
});
