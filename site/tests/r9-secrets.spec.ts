// Row 45, the page part: a secret key pasted in Settings stays in the tab. After Save it is never in localStorage,
// sessionStorage, cookies, IndexedDB, Cache Storage, the URL, the serialized DOM, or any request URL, header or body
// (every request is recorded); after a reload it is gone. Keys the page makes itself are not written to storage
// either. The page reads testnet (the live buttons stay off while the RPC does not answer), but every Friendbot
// request and every sendTransaction is aborted, and the page is opened with ?pairs=none: nothing is written on
// chain and no spare pair is used.
// The first test is the check's own red control: a seed planted in localStorage must be found.
// Evidence: $R9_EVID/r9-secrets-browser-<test>.json (the key is shown only as S…ABCD).
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Stellar secret seeds (StrKey): base32 of version byte 18 << 3, the 32 key bytes and a CRC16-XModem, little-endian.
// Written out here because the test runner resolves @stellar/stellar-sdk to its type declarations (tsconfig paths).
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function crc16(data: Uint8Array) {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc;
}
function b32encode(buf: Uint8Array) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) out += B32[(value >>> (bits -= 5)) & 31];
  }
  return bits ? out + B32[(value << (5 - bits)) & 31] : out;
}
function b32decode(s: string) {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const c of s) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) out.push((value >>> (bits -= 8)) & 255);
  }
  return Uint8Array.from(out);
}
function seedOf(raw: Uint8Array) {
  const body = Uint8Array.from([18 << 3, ...raw]);
  const crc = crc16(body);
  return b32encode(Uint8Array.from([...body, crc & 255, crc >> 8]));
}
const randomSeed = () => seedOf(randomBytes(32));
const rawOf = (seed: string) => b32decode(seed).slice(1, 33);
function isValidSeed(s: string) {
  const raw = b32decode(s);
  return raw.length === 35 && raw[0] === 18 << 3 && crc16(raw.slice(0, 33)) === raw[33] + (raw[34] << 8);
}
const repo = fileURLToPath(new URL("../..", import.meta.url));
const evidDir = process.env.R9_EVID || join(repo, "target", "r9");
const SITE = process.env.BG_SITE_URL; // default: the local build (playwright.config.ts baseURL)
if (SITE) test.use({ baseURL: SITE });

const SECRET_FIELD = "#in-secret";
const SAVE_BUTTON = "#btn-save";

type Req = { url: string; method: string; headers: string; body: string };
type Snapshot = { local: [string, string][]; session: [string, string][]; cookie: string; href: string; html: string; text: string; idb: string[]; caches: string[]; probe: string };

const redact = (s: string) => `${s.slice(0, 1)}…${s.slice(-4)}`;

async function record(page: Page, origin: string) {
  const reqs: Req[] = [];
  page.on("request", (r) => reqs.push({ url: r.url(), method: r.method(), headers: JSON.stringify(r.headers()), body: r.postData() ?? "" }));
  await page.route("**/*", (route) => {
    const r = route.request();
    if (r.url().startsWith(origin)) return route.continue();
    if (/friendbot/i.test(r.url()) || /"method"\s*:\s*"sendTransaction"/.test(r.postData() ?? "")) return route.abort("blockedbyclient");
    return route.continue();
  });
  return reqs;
}

/** The live buttons are on only while testnet answers. */
async function waitLive(page: Page) {
  await expect(page.locator("#health"), "testnet RPC did not answer, so the live buttons stay off and the key is never used").toHaveAttribute("data-state", /OK|EXPIRING|ARCHIVED/, { timeout: 30_000 });
  await expect(page.locator("#btn-attack")).toBeEnabled({ timeout: 10_000 });
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const all = (s: Storage) => Array.from({ length: s.length }, (_, i) => [s.key(i)!, s.getItem(s.key(i)!) ?? ""] as [string, string]);
    const idb = indexedDB.databases ? (await indexedDB.databases()).map((d) => `${d.name}@${d.version}`) : [];
    const cacheKeys = "caches" in window ? await caches.keys() : [];
    let probe = "";
    try {
      probe = JSON.stringify((window as any).__bg ?? {}, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    } catch {
      probe = "(not serializable)";
    }
    return {
      local: all(localStorage),
      session: all(sessionStorage),
      cookie: document.cookie,
      href: location.href,
      html: document.documentElement.outerHTML,
      text: document.body.innerText,
      idb,
      caches: cacheKeys,
      probe,
    };
  });
}

/** The forms a leak could take: the seed, and its raw 32 bytes as hex and base64. */
function needles(secret: string) {
  const raw = Buffer.from(rawOf(secret));
  return [secret, raw.toString("hex"), raw.toString("base64"), encodeURIComponent(raw.toString("base64"))];
}

/** Every place in the snapshot and the requests that holds one of the needles, or any checksum-valid seed. */
function findLeaks(snap: Snapshot, reqs: Req[], secret?: string) {
  const places: [string, string][] = [
    ...snap.local.map(([k, v]) => [`localStorage[${k}]`, `${k}=${v}`] as [string, string]),
    ...snap.session.map(([k, v]) => [`sessionStorage[${k}]`, `${k}=${v}`] as [string, string]),
    ["cookie", snap.cookie],
    ["url", snap.href],
    ["dom", snap.html],
    ["text", snap.text],
    ["indexedDB", snap.idb.join(" ")],
    ["caches", snap.caches.join(" ")],
    ...reqs.flatMap((r, i) => [
      [`request ${i} url`, r.url],
      [`request ${i} headers`, r.headers],
      [`request ${i} body`, r.body],
    ] as [string, string][]),
  ];
  const hits: string[] = [];
  const n = secret ? needles(secret) : [];
  for (const [where, value] of places) {
    if (!value) continue;
    for (const x of n) if (value.includes(x)) hits.push(`${where}: the pasted key (${x === secret ? "seed" : "raw bytes"})`);
    for (const m of value.match(/S[A-Z2-7]{55}/g) ?? []) if (isValidSeed(m) && m !== secret) hits.push(`${where}: a secret seed ${redact(m)}`);
  }
  return hits;
}

function evidence(name: string, data: object) {
  mkdirSync(evidDir, { recursive: true });
  const file = join(evidDir, `r9-secrets-browser-${name}.json`);
  writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

async function openSettings(page: Page) {
  const field = page.locator(SECRET_FIELD);
  expect(await field.count(), `the Settings secret field ${SECRET_FIELD} is not on the page: it moved; update ${SECRET_FIELD} in tests/r9-secrets.spec.ts`).toBe(1);
  expect(await page.locator(SAVE_BUTTON).count(), `the Settings save button ${SAVE_BUTTON} is not on the page: it moved`).toBe(1);
  const details = page.locator(`details:has(${SECRET_FIELD})`);
  if ((await details.count()) && !(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await details.locator("> summary").click();
  return field;
}

test("red control: a seed the page kept in localStorage is found", async ({ page, baseURL }) => {
  const reqs = await record(page, new URL(baseURL!).origin);
  await page.goto("./");
  const planted = randomSeed();
  await page.evaluate((s) => localStorage.setItem("bg.planted", s), planted);
  const hits = findLeaks(await snapshot(page), reqs, planted);
  await page.evaluate(() => localStorage.removeItem("bg.planted"));
  evidence("red-control", { planted: redact(planted), hits });
  expect(hits.some((h) => h.startsWith("localStorage[bg.planted]")), "the planted seed was not found").toBe(true);
});

test("a pasted secret is never stored, shown or sent, and is gone after a reload", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const reqs = await record(page, new URL(baseURL!).origin);
  await page.goto("./?pairs=none");
  await waitLive(page);
  const secret = randomSeed();
  const field = await openSettings(page);
  await field.fill(secret);
  await page.locator(SAVE_BUTTON).click();
  await expect(page.locator("#settings-msg")).toContainText("Saved", { timeout: 5_000 });
  const afterSave = findLeaks(await snapshot(page), reqs, secret);
  const fieldKeeps = (await field.inputValue()) === secret;

  // Use it: the first live click reads the key's balance (a new random key holds nothing, so the page stops there).
  await page.locator("#btn-attack").click();
  await expect(page.locator("#k-finder")).toHaveText(/^G[A-Z2-7]{55}$/, { timeout: 30_000 });
  await page.waitForTimeout(5_000);
  const usedSnap = await snapshot(page);
  const afterUse = findLeaks(usedSnap, reqs, secret);
  const probeHolds = needles(secret).some((x) => usedSnap.probe.includes(x));

  await page.reload();
  await page.waitForLoadState("load");
  const afterReload = findLeaks(await snapshot(page), [], secret);
  const fieldAfterReload = await page.locator(SECRET_FIELD).inputValue();

  const file = evidence("pasted", {
    secret: redact(secret),
    requests: reqs.length,
    requestUrls: reqs.map((r) => r.url.replace(/\?.*$/, "?…")),
    afterSave,
    afterUse,
    afterReload,
    fieldKeepsValueAfterSave: fieldKeeps,
    pageProbeHoldsKey: probeHolds,
    fieldEmptyAfterReload: fieldAfterReload === "",
  });
  expect(afterSave, `leak after save (${file})`).toEqual([]);
  expect(afterUse, `leak after use (${file})`).toEqual([]);
  expect(afterReload, `leak after reload (${file})`).toEqual([]);
  expect(probeHolds, "window.__bg holds the pasted key").toBe(false);
  expect(fieldAfterReload, "the secret field is filled after a reload").toBe("");
});

test("keys the page makes are not written to storage", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const reqs = await record(page, new URL(baseURL!).origin);
  await page.goto("./?pairs=none");
  await waitLive(page);
  await page.locator("#btn-attack").click();
  // The finder's address is on screen once the page has made its keys; Friendbot's answer never comes.
  await expect(page.locator("#k-finder")).toHaveText(/^G[A-Z2-7]{55}$/, { timeout: 30_000 });
  await page.waitForTimeout(3_000);
  const snap = await snapshot(page);
  const hits = findLeaks({ ...snap, html: "", text: "", probe: "" }, [], undefined);
  const shown = findLeaks({ ...snap, local: [], session: [], cookie: "", idb: [], caches: [] }, reqs, undefined);
  const file = evidence("made-keys", {
    finder: (await page.locator("#k-finder").textContent())?.slice(0, 6) + "…",
    storageKeys: { local: snap.local.map(([k]) => k), session: snap.session.map(([k]) => k), idb: snap.idb, caches: snap.caches, cookie: snap.cookie ? "set" : "" },
    storageHits: hits,
    domOrRequestHits: shown,
  });
  expect(hits, `a seed in storage (${file})`).toEqual([]);
  expect(shown, `a seed on the page or in a request (${file})`).toEqual([]);
});
