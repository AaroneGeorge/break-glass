// film/rec.mjs: record one shot of the video in a URL-bar-free Chrome on a private virtual display.
//   DISPLAY=:117 node film/rec.mjs SHOT OUT_DIR [BASE_URL]
// SHOT: intro | live | replay | races | oz | doc:<file.html>#<anchor>[:ms],!<anchor>[:ms]...
// The page is the built site served locally (cd site && npm run build && npx vite preview). Chrome runs
// fullscreen at 125% zoom; ffmpeg grabs the display. A drawn cursor and a highlight are injected for the video only;
// the product code is not changed. Writes OUT_DIR/SHOT.mkv and OUT_DIR/SHOT.json (marks in seconds from the
// recording start, and for "live" the page's probe: transaction hashes and waits).
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(new URL("../site/package.json", import.meta.url));
const { chromium } = require("playwright");

const [shot, outDir, base = "http://127.0.0.1:4173/break-glass/demo/"] = process.argv.slice(2); // the demo, under the site's base
if (!shot || !outDir) throw new Error("usage: node film/rec.mjs SHOT OUT_DIR [BASE_URL]");
mkdirSync(outDir, { recursive: true });
const DISP = process.env.DISPLAY ?? ":117";
const name = shot.replace(/[^a-z0-9]+/gi, "-").replace(/-+$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- injected for the video: a drawn cursor (Chrome draws none for synthetic input) and a highlight ----
const INIT = `
(() => {
  const css = '#__vc{position:fixed;left:0;top:0;width:30px;height:30px;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px);transition:none}'+
    '#__vc svg{width:30px;height:30px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.55));transform-origin:4px 3px;transition:transform .09s}'+
    '#__vc.down svg{transform:scale(.82)}'+
    '.__ring{position:fixed;z-index:2147483646;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid #f5c542;animation:__r .5s ease-out forwards}'+
    '@keyframes __r{to{transform:scale(4);opacity:0}}'+
    '.__hl{outline:3px solid #f5c542 !important;outline-offset:5px;border-radius:6px;box-shadow:0 0 0 9999px rgba(0,0,0,0);background:rgba(245,197,66,.10) !important;transition:outline-color .3s}'+
    'html{scroll-behavior:auto !important}';
  function add() {
    if (document.getElementById('__vc')) return;
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    const c = document.createElement('div'); c.id = '__vc';
    c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 2 L4 19 L8.6 15 L11.6 22 L14.6 20.7 L11.6 14 L18 14 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.body.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + (e.clientX - 4) + 'px,' + (e.clientY - 3) + 'px)'; }, true);
    addEventListener('mousedown', (e) => { c.classList.add('down'); const r = document.createElement('div'); r.className = '__ring'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 600); }, true);
    addEventListener('mouseup', () => c.classList.remove('down'), true);
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', add); else add();
  window.__vid = {
    scrollTo(y, ms) {
      return new Promise((res) => {
        const y0 = scrollY, t0 = performance.now(), d = y - y0;
        const f = (t) => { const k = Math.min(1, (t - t0) / ms); const e = k < .5 ? 4*k*k*k : 1 - Math.pow(-2*k + 2, 3) / 2; scrollTo(0, y0 + d * e); k < 1 ? requestAnimationFrame(f) : res(); };
        requestAnimationFrame(f);
      });
    },
  };
})();`;

// ---- recording ----
let ff, t0;
const marks = {};
function mark(k) { marks[k] = +((Date.now() - t0) / 1000).toFixed(3); console.log(`mark ${k} ${marks[k]}`); }
async function recStart() {
  ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "x11grab", "-video_size", "1920x1080", "-framerate", "30", "-draw_mouse", "0", "-i", DISP,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", join(outDir, `${name}.mkv`)], { stdio: ["pipe", "inherit", "inherit"] });
  t0 = Date.now();
  await sleep(400);
}
async function recStop() {
  await sleep(300);
  ff.stdin.write("q");
  await new Promise((r) => ff.on("exit", r));
}

// ---- cursor helpers (CSS px; the viewport is 1536 x 864 at 125%) ----
let cur = { x: 1600, y: 700 };
async function moveTo(page, x, y, ms = 700) {
  const n = Math.max(8, Math.round(ms / 16));
  const a = { ...cur };
  for (let i = 1; i <= n; i++) {
    const k = i / n, e = 1 - Math.pow(1 - k, 3);
    await page.mouse.move(a.x + (x - a.x) * e, a.y + (y - a.y) * e);
    await sleep(ms / n);
  }
  cur = { x, y };
}
async function box(page, sel) {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return b;
}
async function pointAt(page, sel, ms = 700, fx = 0.5, fy = 0.5) {
  const b = await box(page, sel);
  await moveTo(page, b.x + b.width * fx, b.y + b.height * fy, ms);
}
async function clickAt(page, sel) {
  await pointAt(page, sel, 650);
  await sleep(350); // park before acting
  await page.mouse.down(); await sleep(90); await page.mouse.up();
}
async function scrollToSel(page, sel, offset = 90, ms = 1200) {
  const y = await page.evaluate(([s, o]) => { const e = document.querySelector(s); return e.getBoundingClientRect().top + scrollY - o; }, [sel, offset]);
  await page.evaluate(([y, ms]) => window.__vid.scrollTo(y, ms), [y, ms]);
}
async function scrollToText(page, text, offset = 90, ms = 1200, tag = "*") {
  const y = await page.evaluate(([t, o, tag]) => {
    const all = [...document.querySelectorAll(tag)].filter((e) => e.children.length < 40 && e.textContent.includes(t));
    const e = all.sort((a, b) => a.textContent.length - b.textContent.length)[0];
    return e.getBoundingClientRect().top + scrollY - o;
  }, [text, offset, tag]);
  await page.evaluate(([y, ms]) => window.__vid.scrollTo(y, ms), [y, ms]);
}
async function highlightText(page, text, tag = "*", on = true) {
  await page.evaluate(([t, tag, on]) => {
    const all = [...document.querySelectorAll(tag)].filter((e) => e.textContent.includes(t) && e.id !== "__vc");
    const e = all.sort((a, b) => a.textContent.length - b.textContent.length)[0];
    e.classList.toggle("__hl", on);
  }, [text, tag, on]);
}
async function textBox(page, text, tag = "*") {
  return page.evaluate(([t, tag]) => {
    const all = [...document.querySelectorAll(tag)].filter((e) => e.textContent.includes(t));
    const e = all.sort((a, b) => a.textContent.length - b.textContent.length)[0];
    const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, [text, tag]);
}

// ---- browser ----
const browser = await chromium.launch({
  headless: false,
  env: { ...process.env, DISPLAY: DISP },
  args: ["--window-position=0,0", "--window-size=1536,864", "--force-device-scale-factor=1.25", "--hide-scrollbars",
    "--disable-notifications", "--no-first-run", "--disable-infobars", "--disable-features=Translate,TranslateUI"],
  ignoreDefaultArgs: ["--enable-automation"],
});
// bypassCSP: the site's Content-Security-Policy would refuse the injected cursor style; it changes nothing else.
const ctx = await browser.newContext({ viewport: null, bypassCSP: true });
await ctx.addInitScript(INIT);
const page = await ctx.newPage();
{ // Fullscreen (no tab strip, no URL bar), the same as F11.
  const cdp = await ctx.newCDPSession(page);
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "fullscreen" } });
  await sleep(6000); // Chrome's "press and hold Esc to exit full screen" notice shows for about 4 s: let it go first
}
const out = { shot, marks };

async function openSite(q = "") {
  await page.goto(base + q);
  await page.waitForSelector("#health[data-state]");
  await page.waitForFunction(() => /OK|EXPIRING/.test(document.getElementById("health")?.dataset.state ?? ""), null, { timeout: 60_000 });
  await page.mouse.move(cur.x, cur.y);
  await sleep(1200);
}

try {
  if (shot === "intro") {
    await openSite();
    await recStart(); mark("start");
    await sleep(1200);
    const b = await textBox(page, "On 25 Aug 2026 an attack on Comet", "p,div,span");
    await moveTo(page, b.x + b.width * 0.30, b.y + b.height * 0.8, 1100); // inside the line, never over a link
    mark("hl"); await highlightText(page, "On 25 Aug 2026 an attack on Comet", "p,div");
    await sleep(9000);
    await moveTo(page, b.x + b.width * 0.62, b.y + b.height * 0.8, 1600);
    await sleep(3500);
    mark("end");
    await recStop();
  } else if (shot === "live") {
    await openSite();
    // Set up before recording: throwaway keys funded by Friendbot and a fresh spare pair. The panel with the
    // Settings box is never scrolled into view: the button is pressed from script.
    await page.evaluate(() => document.getElementById("btn-live").click());
    await page.waitForFunction(() => !document.getElementById("btn-attack").disabled && document.getElementById("k-pair").textContent !== "-", null, { timeout: 240_000 });
    out.pair = await page.evaluate(() => window.__bg?.pair);
    out.pairKind = await page.evaluate(() => window.__bg?.pairKind);
    await page.evaluate(() => scrollTo(0, 0));
    await sleep(1500);
    await recStart(); mark("start");
    await sleep(800);
    // 0:13 "two copies of that pool": the unprotected card, then the protected card.
    await pointAt(page, "#left-num", 1200, 0.35, 0.6); mark("left");
    await sleep(4500);
    await pointAt(page, "#right-num", 1200, 0.35, 0.6); mark("right");
    await sleep(5500);
    // 0:28 the real attack on the unprotected pool.
    await clickAt(page, "#btn-attack"); mark("attack-click");
    await page.locator("#left-note a").filter({ hasText: "The attack, for real" }).waitFor({ timeout: 150_000 });
    mark("attack-done");
    await sleep(3500);
    // 0:36 freeze and claim.
    await clickAt(page, "#btn-freeze"); mark("freeze-click");
    await page.waitForFunction(() => (document.getElementById("tl-freeze")?.textContent ?? "").trim() !== "", null, { timeout: 120_000 });
    mark("frozen");
    await page.locator("#result-title").filter({ hasText: "Result (live, just now)" }).waitFor({ timeout: 150_000 });
    mark("claim-done");
    await sleep(4500);
    // 1:00 the thief.
    const sb = await box(page, "#btn-steal");
    if (sb.y + sb.height > 840 || sb.y < 60) { await page.evaluate((d) => window.__vid.scrollTo(scrollY + d, 800), sb.y - 430); await sleep(900); }
    await clickAt(page, "#btn-steal"); mark("steal-click");
    await page.locator("#right-thief").filter({ hasText: "Thief refused" }).waitFor({ timeout: 150_000 });
    mark("steal-done");
    await sleep(1200);
    const tb = await box(page, "#right-thief");
    await moveTo(page, tb.x + tb.width * 0.6, tb.y + tb.height + 12, 900);
    await sleep(4500);
    mark("end");
    await recStop();
    out.probe = await page.evaluate(() => JSON.parse(JSON.stringify(window.__bg, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  } else if (shot === "replay") {
    await openSite();
    await recStart(); mark("start");
    await sleep(1000);
    await clickAt(page, "#btn-replay"); mark("replay-click");
    await moveTo(page, 1390, 560, 900); // park in the margin beside the protected card
    await page.waitForFunction(() => !document.getElementById("btn-replay").disabled && !document.querySelector("[aria-busy=true]"), null, { timeout: 60_000, polling: 200 });
    mark("replay-done");
    await sleep(4000);
    mark("end");
    await recStop();
  } else if (shot === "races") {
    await openSite();
    await scrollToText(page, "Why freeze first", 40, 10, "h2,h3,summary,div");
    await sleep(800);
    await recStart(); mark("start");
    await sleep(1500);
    const a = await textBox(page, "Plain sealed claim, no freeze", "b,strong,h4,p,div");
    await moveTo(page, a.x + a.width + 150, a.y + 60, 1100); mark("baseline");
    await sleep(5000);
    const f = await textBox(page, "Freeze first (Break Glass)", "b,strong,h4,p,div");
    await moveTo(page, f.x + f.width + 150, f.y + 60, 1100); mark("freezefirst");
    await sleep(7500);
    mark("end");
    await recStop();
  } else if (shot === "oz") {
    await openSite();
    await scrollToText(page, "Works with OpenZeppelin Pausable and AccessControl", 40, 10, "h2");
    await sleep(800);
    await recStart(); mark("start");
    await sleep(3500);
    await scrollToText(page, "When the pause does not stop the attack", 330, 1500, "p");
    mark("scrolled");
    await sleep(500);
    const b = await textBox(page, "When the pause does not stop the attack", "p");
    await moveTo(page, b.x + b.width * 0.30, b.y + 16, 1000); // on the bold first line, not a link
    await highlightText(page, "When the pause does not stop the attack", "p"); mark("hl");
    await sleep(8000);
    mark("end");
    await recStop();
  } else if (shot.startsWith("doc:")) {
    // doc:<file.html>#a1:ms,!a2:ms,...: open a local rendered document (film/md2html.mjs), then show each anchor in
    // turn and hold it ms (default 4000). "!" jumps there at once instead of scrolling (a hard cut, no frames between).
    const [file, anchors = ""] = shot.slice(4).split("#");
    await page.goto("file://" + file);
    await page.evaluate(() => document.getElementById("__vc")?.remove()); // no cursor on a document
    await sleep(800);
    const list = anchors.split(",").filter(Boolean).map((a) => { const [id, ms] = a.split(":"); return { jump: id.startsWith("!"), id: id.replace(/^!/, ""), ms: Number(ms ?? 4000) }; });
    if (list[0]) { await scrollToSel(page, "#" + list[0].id, 70, 10); await sleep(300); }
    await recStart(); mark("start");
    for (const a of list) {
      if (a.jump) await page.evaluate((id) => { const e = document.getElementById(id); scrollTo(0, e.getBoundingClientRect().top + scrollY - 70); }, a.id);
      else await scrollToSel(page, "#" + a.id, 70, 1100);
      mark(a.id);
      await sleep(a.ms);
    }
    mark("end");
    await recStop();
  } else {
    throw new Error(`unknown shot ${shot}`);
  }
} catch (e) {
  out.error = String(e?.stack ?? e);
  try { out.probe = await page.evaluate(() => JSON.parse(JSON.stringify(window.__bg, (_k, v) => (typeof v === "bigint" ? v.toString() : v)))); } catch {}
  try { await page.screenshot({ path: join(outDir, `${name}-error.png`) }); } catch {}
  if (ff && ff.exitCode === null) await recStop();
  console.error(out.error);
  process.exitCode = 1;
} finally {
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(out, null, 2));
  await browser.close();
}
