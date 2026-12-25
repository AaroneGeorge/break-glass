// E0 check: does stellar.expert show the decoded fields of our Claimed event? Opens the claim's tx page in
// headless Chromium, saves a screenshot and the page text. Run: node tools/explorer-check.ts <tx hash>
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
const h = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1400, height: 2200 } });
await p.goto(`https://stellar.expert/explorer/testnet/tx/${h}`, { waitUntil: "networkidle", timeout: 60_000 });
await p.waitForTimeout(3000);
// The operation row folds its details (effects, events); open it.
await p.mouse.click(1336, 474).catch(() => {});
await p.waitForTimeout(3000);
mkdirSync("e0", { recursive: true });
await p.screenshot({ path: `e0/explorer-${h.slice(0, 8)}.png`, fullPage: true });
const text = await p.locator("body").innerText();
writeFileSync(`e0/explorer-${h.slice(0, 8)}.txt`, text);
for (const w of ["claimed", "loss_bps", "241", "100241", "frozen", "disarmed", "armed_ev"]) console.log(w.padEnd(10), text.includes(w));
await b.close();
