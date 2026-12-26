// film/cards.mjs: render the video's caption overlays and the end card as 1920x1080 PNGs (headless Chrome, no network).
//   node film/cards.mjs OUT_DIR captions.json             -> OUT_DIR/cap-<id>.png (transparent) for each {id, text, dot?, pos?: "top"}
//   node film/cards.mjs OUT_DIR --endcard SITE_URL REPO_URL -> OUT_DIR/endcard.png
// The end card is its own file so it can be re-rendered alone when a URL changes (then run film/cut.py again).
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../site/package.json", import.meta.url));
const { chromium } = require("playwright");
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [outDir, a1, a2, a3] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const font = (p) => "file://" + resolve(repo, "site/node_modules/@fontsource", p);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const head = `<meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${font("inter/files/inter-latin-400-normal.woff2")})}
@font-face{font-family:Inter;font-weight:600;src:url(${font("inter/files/inter-latin-600-normal.woff2")})}
@font-face{font-family:Sora;font-weight:700;src:url(${font("sora/files/sora-latin-700-normal.woff2")})}
@font-face{font-family:JBM;src:url(${font("jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2")})}
html,body{margin:0;width:1920px;height:1080px;overflow:hidden}
</style>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
async function shot(html, file, transparent) {
  // From a file: a page set from a string (about:blank) may not load the file:// fonts.
  const tmp = resolve(outDir, ".card.html");
  writeFileSync(tmp, `<!DOCTYPE html><html><head>${head}</head><body>${html}</body></html>`);
  await page.goto("file://" + tmp, { waitUntil: "load" });
  rmSync(tmp);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file, omitBackground: transparent });
  console.log(`wrote ${file}`);
}

if (a1 === "--endcard") {
  const site = a2, gh = a3;
  if (!site || !gh) throw new Error("usage: node film/cards.mjs OUT_DIR --endcard SITE_URL REPO_URL");
  await shot(`<div style="position:absolute;inset:0;background:radial-gradient(1200px 700px at 50% 38%,#18222e 0%,#0d1117 62%,#090c10 100%);
      display:flex;flex-direction:column;align-items:center;justify-content:center;color:#e6edf3;font-family:Inter">
    <div style="font:700 104px Sora;letter-spacing:-2px">Break Glass</div>
    <div style="font:600 40px Inter;color:#5ec8e5;margin-top:10px">Freeze first, prove second.</div>
    <div style="margin-top:72px;display:grid;grid-template-columns:auto auto;gap:22px 30px;align-items:baseline;font:36px JBM,monospace">
      <span style="font:600 26px Inter;color:#8b98a7;text-align:right">Try it</span><span>${esc(site)}</span>
      <span style="font:600 26px Inter;color:#8b98a7;text-align:right">Code</span><span>${esc(gh)}</span>
    </div>
    <div style="margin-top:70px;font:26px Inter;color:#8b98a7">Stellar testnet only. Not audited.</div>
  </div>`, join(outDir, "endcard.png"), false);
} else {
  const caps = JSON.parse(readFileSync(a1, "utf8"));
  for (const c of caps) {
    await shot(`<div style="position:absolute;left:0;right:0;${c.pos === "top" ? "top:40px" : "bottom:54px"};display:flex;justify-content:center">
      <div style="background:rgba(9,12,16,.86);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:13px 30px;
        font:600 30px Inter;color:#f0f3f6;display:flex;align-items:center;gap:16px">
        <span style="width:13px;height:13px;border-radius:50%;background:${c.dot ?? "#f5c542"}"></span>${esc(c.text)}</div></div>`,
      join(outDir, `cap-${c.id}.png`), true);
  }
}
await browser.close();
