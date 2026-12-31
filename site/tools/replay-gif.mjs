// Record the offline replay ("Watch the recorded run") as a GIF for the README: docs/img/replay.gif.
// Every request to another host is blocked, as in the offline test, so this is the page with no network.
//
//   cd site && npx vite build && npx vite preview --port 4173 --strictPort &
//   node tools/replay-gif.mjs [work-dir]        (default work dir: ./test-results/replay-gif)
//
// Steps: Playwright records a 1366x768 video of the page (load, click the replay button, wait until it is done),
// then ffmpeg cuts it from the click to the end, scales it to 800 px wide at 7 frames a second, and makes the GIF
// with a 64-colour palette pass (no dither: the page is flat colours, and dither noise makes the GIF larger). The script fails if the GIF is over 3 MB.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BASE = process.env.BG_SITE_URL ?? "http://127.0.0.1:4173/break-glass/demo/"; // the live demo (base /break-glass/); the docs are at the base
const work = resolve(process.argv[2] ?? "test-results/replay-gif");
const out = resolve(import.meta.dirname, "../../docs/img/replay.gif");
mkdirSync(work, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, recordVideo: { dir: work, size: { width: 1366, height: 768 } } });
const page = await ctx.newPage();
const origin = new URL(BASE).origin;
await page.route("**/*", (r) => (r.request().url().startsWith(origin) ? r.continue() : r.abort("internetdisconnected")));
const t0 = Date.now();
await page.goto(BASE);
await page.locator("#health").waitFor();
await page.waitForFunction(() => document.querySelector("#health")?.getAttribute("data-state") !== "checking", null, { timeout: 20_000 });
await page.waitForTimeout(1200);
const clickAt = (Date.now() - t0) / 1000;
await page.locator("#btn-replay").click();
await page.locator("#stage-line", { hasText: "Replay done" }).waitFor({ timeout: 30_000 });
await page.waitForTimeout(2500);
const endAt = (Date.now() - t0) / 1000;
const video = page.video();
await ctx.close();
await browser.close();
const webm = await video.path();

// Start a little before the click so the GIF opens on the finished first screen, then plays the replay.
const ss = Math.max(0, clickAt - 1.0).toFixed(2);
const dur = (endAt - clickAt + 1.0).toFixed(2);
const vf = "fps=7,scale=800:-1:flags=lanczos";
const palette = join(work, "palette.png");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", ss, "-t", dur, "-i", webm, "-vf", `${vf},palettegen=max_colors=64:stats_mode=diff`, palette]);
const gif = join(work, "replay.gif");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", ss, "-t", dur, "-i", webm, "-i", palette, "-lavfi", `${vf}[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle`, "-loop", "0", gif]);
const size = statSync(gif).size;
console.log(`video ${webm}; cut ${ss} s + ${dur} s; GIF ${(size / 1e6).toFixed(2)} MB`);
if (size > 3_000_000) throw new Error(`the GIF is ${(size / 1e6).toFixed(2)} MB, over 3 MB: lower fps or width`);
copyFileSync(gif, out);
console.log(`wrote ${out}`);
