// E3 (b): the recorded run works with every network call blocked. Only the page's own static files load; every
// request to another host (RPC, Friendbot, explorer, fonts CDN if any) is aborted and counted.
import { test, expect } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { watchPage } from "./helpers";
import { PAIR_TAKEN_CODES, pairTaken } from "../src/pairs";

const oz = JSON.parse(readFileSync(new URL("../../deployments/evidence/oz-vault-2026-12-26.json", import.meta.url), "utf8"));
const role = JSON.parse(readFileSync(new URL("../../deployments/evidence/oz-role-2026-12-26.json", import.meta.url), "utf8"));
// The main build bundles deployments/canonical.json (the final code's canonical run) when it exists, else the E0
// recording labelled "spike code".
const canonicalUrl = new URL("../../deployments/canonical.json", import.meta.url);
const canonical = existsSync(canonicalUrl) ? JSON.parse(readFileSync(canonicalUrl, "utf8")) : undefined;
const race = JSON.parse(readFileSync(new URL("../../deployments/evidence/race-2026-12-26.json", import.meta.url), "utf8"));

/** "The deposit went back to the finder." for a record without a `disarmed` event (the E0 recording), or "The 5 XLM
 * deposit ..." when the build bundles a record that has one (deployments/canonical.json). */
const BOND_BACK = /^.* The (\d+(\.\d+)? XLM )?deposit went back to the finder\.$/;

test("recorded run renders at 0 s with all network calls blocked", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const problems = watchPage(page);
  const blocked: string[] = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin)) return route.continue();
    blocked.push(url);
    return route.abort("internetdisconnected");
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("./");
  // Recorded numbers are on screen without any network answer.
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  // The first screen names the code it recorded: the canonical run's date and commit, or the spike recording.
  if (canonical)
    await expect(page.locator("#mode-line")).toHaveText(`Recorded run, ${canonical.date.slice(0, 10)} ${canonical.time}, final code, commit ${canonical.commit.slice(0, 8)}`);
  else await expect(page.locator("#mode-line")).toContainText("spike code");
  await expect(page.locator("#left-num")).toHaveText("885.44");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  // First screen on a 1366x768 laptop: name, line, the one sentence, and both cards with their numbers.
  await expect(page.locator(".logo .brand")).toHaveText("break glass");
  await expect(page.locator(".eyebrow")).toHaveText("[FREEZE FIRST, PROVE SECOND]");
  await expect(page.locator("h1")).toHaveText("In case of exploit, break glass.");
  await expect(page.locator(".hero .lede")).toHaveText(
    "Found a bug that can drain a pool? Freeze the pool first. Prove it second. Get paid. The thief finds a locked door.",
  );
  // The honesty lines of the first screen: our copy with test tokens, a recorded run, testnet only, a person acts.
  await expect(page.locator(".cap")).toContainText("Our copy · test tokens · Recorded run");
  await expect(page.locator(".hero-foot")).toContainText("testnet only, not audited");
  await expect(page.locator(".hero-foot")).toContainText("A person pulls the alarm.");
  // The stakes: what the real attack took, whose attack the button replays, and what the protected card guards.
  await expect(page.locator("#stakes")).toHaveText("25 Aug 2026: an attack on a Stellar pool took $717,518.92 USDC.");
  await expect(page.locator("#pool-left .pool-foot")).toHaveText("Comet's August attack, replayed on our own test pool.");
  // "Things to try": five items, none ticked at load.
  await expect(page.locator("#tries li")).toHaveCount(5);
  for (const id of ["replay", "attack", "freeze", "steal", "explorer"]) await expect(page.locator(`#try-${id}`)).toHaveAttribute("data-done", "false");
  await expect(page.locator("#btn-attack")).toHaveText("Run live on testnet");
  await expect(page.locator("#btn-freeze")).toHaveText("Freeze and claim, live");
  await expect(page.locator("#btn-steal")).toHaveText("Now try to steal it");
  // The offline replay is the main call to action: the black pill under the headline, beside the cards, on no card.
  await expect(page.locator("#btn-replay")).toHaveText("Watch the 15 s recorded replay");
  await expect(page.locator("#btn-replay")).toHaveClass(/btn-pill/);
  const cta = (await page.locator("#btn-replay").boundingBox())!;
  for (const card of ["#pool-left", "#pool-right"]) {
    const b = (await page.locator(card).boundingBox())!;
    const overlap = cta.x < b.x + b.width && b.x < cta.x + cta.width && cta.y < b.y + b.height && b.y < cta.y + cta.height;
    expect(overlap, `replay button overlaps ${card}`).toBe(false);
  }
  // The nav and the page dots point only at real things: anchors on this page, the evidence, the docs, the repo.
  const nav = page.locator("nav.nav");
  await expect(nav.locator('a[href="#how"]')).toHaveText("How it works");
  await expect(page.locator("#nav-replay")).toHaveText("Replay");
  const REPO = "https://github.com/AaroneGeorge/break-glass";
  await expect(nav.getByRole("link", { name: "Proof", exact: true })).toHaveAttribute("href", `${REPO}/blob/main/docs/testnet-evidence.md`);
  await expect(nav.getByRole("link", { name: "Docs", exact: true })).toHaveAttribute("href", `${REPO}/tree/main/docs`);
  await expect(nav.getByRole("link", { name: "GitHub", exact: true })).toHaveAttribute("href", REPO);
  await expect(page.locator("#nav-cli")).toHaveAttribute("href", `${REPO}#run-it`);
  await expect(page.locator(".dots a")).toHaveCount(5);
  for (const href of await page.locator(".dots a").evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))
    expect(await page.locator(href).count(), `dot target ${href}`).toBe(1);
  // "Run it live on testnet" goes to the live panel; the focus lands in it (on its first button when that is on, else
  // on the panel: offline, the live buttons are off).
  await expect(page.locator("#run-live")).toHaveAttribute("href", "#live");
  await page.locator("#run-live").click();
  await expect(page.locator("#live")).toBeInViewport();
  expect(await page.evaluate(() => !!document.activeElement?.closest("#live")), "focus in the live panel").toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator("#btn-replay")).toBeInViewport({ ratio: 1 });
  // The card labels follow the pool state: pool A drained, pool B with the alarm pulled and frozen.
  await expect(page.locator("#pool-left .st-drained")).toBeVisible();
  await expect(page.locator("#pool-left .st-drained")).toHaveText("drained");
  await expect(page.locator("#pool-right .tag-frozen")).toBeVisible();
  await expect(page.locator("#pool-right .tag-frozen")).toHaveText("Pool B · alarm pulled");
  await expect(page.locator("#pool-right .tag-idle")).toBeHidden();
  await expect(page.locator("#pool-right .st-frozen")).toBeVisible();
  // The bars under the numbers: 885.44 of 1,000 left on pool A, all of it on pool B.
  await expect(page.locator("#left-bar")).toHaveAttribute("style", /width: 88\.54\d*%/);
  await expect(page.locator("#right-bar")).toHaveAttribute("style", /width: 100%/);
  // The thief's refusal is on the protected card, with the failed transaction.
  await expect(page.locator("#right-thief")).toContainText("Recorded: thief refused: pool frozen (Comet #14)");
  await expect(page.locator("#right-thief a")).toHaveAttribute("href", /\/tx\/[0-9a-f]{64}$/);
  // The protected card says what the claim erased, and why that paid.
  await expect(page.locator("#right-sub")).toHaveText("throwaway copy: 1,000 → 885.44 TUSDC, then erased");
  // The two percentages side by side, so they do not read as a contradiction.
  await expect(page.locator("#right-copy")).toHaveText("11.5% of the USDC = a 2.41% loss in pool value.");
  // The event order with the canonical run's ledgers, each linked to its transaction.
  if (canonical) {
    await expect(page.locator('#timeline li[data-step="freeze"] .tl-ev')).toHaveText(`Ledger ${canonical.claim.armLedger}: pool frozen, attack still secret`);
    await expect(page.locator('#timeline li[data-step="paid"] .tl-ev')).toHaveText(`Ledger ${canonical.claim.ledger}: proven and paid`);
    await expect(page.locator('#timeline li[data-step="refused"] .tl-ev')).toHaveText(`Ledger ${canonical.steal.ledger}: thief refused`);
    for (const [step, hash] of [["freeze", canonical.claim.armTx], ["paid", canonical.claim.tx], ["refused", canonical.steal.tx]])
      await expect(page.locator(`#tl-${step} a`)).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/tx/${hash}`);
    expect(canonical.claim.armLedger).toBe(6446013);
    expect(canonical.claim.ledger).toBe(6446015);
  }
  await expect(page.locator('#timeline li[data-s="done"]')).toHaveCount(3);
  // The three steps, in order, each named for the event its ledger shows.
  await expect(page.locator("#timeline .s-title")).toHaveText(["Freeze", "Prove, get paid", "Thief refused"]);
  // The race comparison on the first screen, with one baseline run where the thief drained the pool: the first
  // baseline trial the thief won in race-2026-12-26.json.
  await expect(page.locator("#race-line")).toContainText("Freeze first: finder 16, thief 0. Without it: finder 8, thief 8.");
  const drained = race.baseline.trials.find((t: any) => t.winner === "THIEF");
  expect(drained.thief.ok).toBe(true);
  await expect(page.locator("#race-line a").first()).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/tx/${drained.thief.hash}`);
  for (const sel of [".logo .brand", "h1", ".hero .lede", "#btn-replay", "#run-live", "#stakes", "#timeline", '#timeline li[data-step="freeze"]', '#timeline li[data-step="paid"]', '#timeline li[data-step="refused"]', "#race-line", "#pool-right .pool-tag", "#pool-left", "#pool-right", "#left-num", "#left-sub", "#right-num", "#right-sub", "#right-copy", "#btn-attack", "#btn-freeze", "#btn-steal", "#right-thief", "#mode-line"])
    await expect(page.locator(sel), `${sel} above the fold`).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#loss-line")).toContainText("11.5% of one token's balance (TUSDC)");
  await expect(page.locator("#loss-line")).toContainText("2.41% loss");
  await expect(page.locator("#result")).toBeVisible();
  await expect(page.locator("#r-why")).toContainText("2.4%");
  await expect(page.locator("#r-paid")).toContainText("12.05 of 50 XLM");
  // The E0 recording has no `disarmed` event, so no bond amount is claimed for it; a bundled canonical record has one.
  await expect(page.locator("#r-paid")).toHaveText(BOND_BACK);
  // The canonical record carries the freeze check (claim.freezeBlocks); the E0 recording predates it, so the card
  // shows no freeze check line for it.
  if (canonical) await expect(page.locator("#r-blocks")).toHaveText("The freeze blocks this attack: yes. The same attack, run again against the frozen pool in the same claim, took nothing.");
  else await expect(page.locator("#r-blocks-row")).toBeHidden();
  await expect(page.locator("#steal")).toBeVisible();
  await expect(page.locator("#steal-text")).toContainText("Error(Contract, #14)");
  // Directly under the result and the live panel: three SDF rows, each "Partly", sourced to SDF's July 2026 post.
  await expect(page.locator("#detail + section")).toHaveId("live");
  await expect(page.locator("#live + section")).toHaveId("sdf");
  await expect(page.locator("#sdf-title")).toHaveText("SDF asks, Break Glass does, partly");
  await expect(page.locator("#sdf tbody tr")).toHaveCount(3);
  for (const td of await page.locator("#sdf tbody td:nth-child(2)").all()) await expect(td).toHaveText(/^Partly: /);
  await expect(page.locator('#sdf a[href="https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices"]')).toHaveCount(1);
  await expect(page.locator("#sdf")).not.toContainText(/meets|endors/i);
  // The health banner says the network is unreachable and points at the recorded run.
  await expect(page.locator("#health")).toHaveAttribute("data-state", "RPC_DOWN", { timeout: 20_000 });
  await expect(page.locator("#health-text")).toContainText("recorded run below needs no network");
  // The label on the claim screen.
  await expect(page.locator("#ours-label")).toContainText("Comet's real code, the exploited version");
  await expect(page.locator("#ours-label")).toContainText("ours, written to break it on purpose");
  // OpenZeppelin: the four recorded transactions of each evidence file (oz-1, role-1), the guide, the withdrawal
  // block and the vault rules (grace, canary, supported vaults).
  for (const [ev, prefix] of [[oz, "oz"], [role, "role"]] as const)
    for (const [key, hash] of [["twin", ev.twin.tx], ["arm", ev.claim.armTx], ["claim", ev.claim.tx], ["thief", ev.steal.tx]])
      await expect(page.locator(`#${prefix}-${key}`)).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/tx/${hash}`);
  await expect(page.locator(".oz h2")).toHaveText("Works with OpenZeppelin Pausable and AccessControl");
  await expect(page.locator(".oz")).toContainText("withdrawals are blocked");
  await expect(page.locator("#oz-rules")).toContainText("count exactly their own balance");
  await expect(page.locator("#oz-rules")).toContainText("1 TUSDC canary");
  await expect(page.locator("#oz-rules")).toContainText("grace (720 ledgers, about an hour)");
  await expect(page.locator("#adopt")).toContainText("Who can use it today:");
  await expect(page.locator("#adopt")).toContainText("Comet-style pools whose controller can still sign");
  await expect(page.locator("#oz-guide")).toHaveAttribute("href", /docs\/integration-guide\.md#openzeppelin-pausable$/);
  // The race panel under "How it works": recorded tables, dated, linked to the report.
  await expect(page.locator("#race .race-lede")).toHaveText("Freeze first: finder 16, thief 0. Without it: finder 8, thief 8.");
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-score')).toHaveText("thief drained the pool 8 of 16; finder paid 8");
  await expect(page.locator('#race .race-row[data-kind="freeze"] .race-score')).toHaveText("the thief's run failed on the frozen pool 16 of 16");
  for (const kind of ["freeze", "sealed"])
    await expect(page.locator(`#race .race-row[data-kind="${kind}"]`)).toContainText("26 Dec 2026, final contracts (deployed from commit 882d526)");
  // The baseline is labelled as what it is: an upper bound for a one-transaction copier, no public mempool, ordered by hash.
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-note')).toContainText("upper bound for a copier who reacts with one transaction");
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-note')).toContainText("no public mempool");
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-note')).toContainText("ordered by hash");
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-note')).toContainText("11 of 16");
  await expect(page.locator('#race a[href$="docs/attack-report.md#race-baseline-two-ready-transactions-in-the-same-ledger"]')).toHaveCount(2);
  await expect(page.locator('#race .race-row[data-kind="sealed"] .race-cell[data-w="thief"]')).toHaveCount(8);
  await expect(page.locator("#race .race-cell")).toHaveCount(32);
  // No jargon before "How it works" (card's walkthrough rule).
  const above = await page.evaluate(() => {
    const how = document.querySelector(".how")!;
    let text = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      if (how.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) break;
      if (n.parentElement?.closest("details, script, style, #health, footer")) continue;
      text += n.textContent + " ";
    }
    return text;
  });
  for (const w of ["sandbox", "verdict", "rollback", "sealed", "guard", "verifier", "registry", "bps", " LP "]) expect(above.toLowerCase(), `jargon "${w}" above How it works`).not.toContain(w.toLowerCase());
  // The same first screen holds at 1440x900.
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const sel of ["h1", "#btn-replay", "#stakes", "#pool-left", "#pool-right", "#left-num", "#right-num", "#timeline", "#btn-attack", "#btn-steal", "#right-thief"]) await expect(page.locator(sel), `${sel} above the fold at 1440x900`).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/offline-recorded.png", fullPage: true });
  // Replay: the recorded run animated again (about 15 s) with every external request still blocked, ending on the
  // same first screen.
  const before = blocked.length;
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator("#btn-replay").click();
  await expect(page.locator("#mode-line")).toContainText("Replaying the recorded run");
  await expect(page.locator("#left-num")).toHaveText("1,000.00");
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "idle");
  await expect(page.locator("#btn-replay")).toBeDisabled();
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen", { timeout: 10_000 });
  // The big moments and the narration: the freeze stamp over the card, the narration in view at 1366x768.
  await expect(page.locator("#right-stamp")).toBeVisible();
  await expect(page.locator("#right-stamp")).toHaveText("FROZEN");
  await expect(page.locator("#stage-line")).toContainText("attack is still secret");
  await expect(page.locator("#stage-line"), "narration in view during the replay").toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/offline-replay-frozen.png" });
  await expect(page.locator("#right-stamp")).toHaveText(/^PAID 12\.05 XLM$/, { timeout: 10_000 });
  await expect(page.locator("#stage-line")).toContainText("proven and paid");
  await expect(page.locator("#stage-line")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#pool-right")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#right-thief")).toContainText("The thief is sending", { timeout: 15_000 });
  await expect(page.locator("#stage-line")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#right-stamp")).toHaveText("THIEF REFUSED", { timeout: 10_000 });
  await expect(page.locator("#stage-line")).toContainText("Replay done", { timeout: 10_000 });
  const replay = await page.evaluate(() => (window as any).__bg.replay);
  expect(replay.phase).toBe("done");
  expect(replay.ms).toBeGreaterThan(12_000);
  expect(replay.ms).toBeLessThan(18_000);
  await expect(page.locator("#mode-line")).toContainText("Recorded run");
  await expect(page.locator("#left-num")).toHaveText("885.44");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#right-sub")).toContainText("1,000 → 885.44");
  await expect(page.locator("#right-copy")).toContainText("2.41% loss in pool value");
  await expect(page.locator("#right-thief")).toContainText("Recorded: thief refused: pool frozen (Comet #14)");
  await expect(page.locator("#btn-replay")).toBeEnabled();
  // The replay ticks its own item off, and only that one; nothing is stored.
  await expect(page.locator("#try-replay")).toHaveAttribute("data-done", "true");
  await expect(page.locator("#try-replay")).toContainText("(done)");
  for (const id of ["attack", "freeze", "steal", "explorer"]) await expect(page.locator(`#try-${id}`)).toHaveAttribute("data-done", "false");
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length]), "nothing stored").toEqual([0, 0]);
  expect(blocked.length - before, "the replay makes no external request").toBe(0);
  console.log(`blocked ${blocked.length} external requests: ${[...new Set(blocked.map((u) => new URL(u).host))].join(", ")}`);
  expect(problems, problems.join("\n")).toEqual([]);
  expect(blocked.length).toBeGreaterThan(0); // the health check tried, and was blocked
});

// "Open a transaction on the explorer" ticks itself off when a transaction link is opened (the new tab's request is
// blocked, as is every request to another host in this browser context).
test("things to try: opening an explorer transaction ticks its item off", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort("internetdisconnected")));
  await page.goto("./");
  await expect(page.locator("#try-explorer")).toHaveAttribute("data-done", "false");
  // A link that is not a transaction (the repo) does not count.
  await page.locator("#foot-repo a").click();
  await expect(page.locator("#try-explorer")).toHaveAttribute("data-done", "false");
  const popup = page.waitForEvent("popup");
  await page.locator("#tl-freeze a").click();
  await (await popup).close();
  await expect(page.locator("#try-explorer")).toHaveAttribute("data-done", "true");
  await expect(page.locator("#try-replay")).toHaveAttribute("data-done", "false");
});

// The final code's canonical record, in the shape scripts/bg-canonical.ts writes (stroops strings, `simulated`,
// `waits`, `time`). tests/fixtures/canonical.json is a rehearsal of that script on testnet (25 Dec 2026, pair-30);
// the second web server (playwright.config.ts) builds the page with it as the recorded run, into dist-fixture/.
test("a canonical record renders on the first screen: payout, timing and the 1,000 → 885.44 explanation", async ({ page }) => {
  const origin = "http://127.0.0.1:4174/";
  const base = `${origin}break-glass/demo/`;
  const problems = watchPage(page);
  await page.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort("internetdisconnected")));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(base);
  await expect(page.locator("#mode-line")).toHaveText("Recorded run, 2026-12-25 16:08 UTC, final code, commit 385ed054");
  await expect(page.locator("#left-num")).toHaveText("885.44");
  await expect(page.locator("#left-sub")).toContainText("was 1,000.00 before the attack · thief +114.56 TUSDC");
  await expect(page.locator("#right-num")).toHaveText("1,000.00");
  await expect(page.locator("#pool-right")).toHaveAttribute("data-state", "frozen");
  // Stroops strings read as XLM: "12.05 XLM paid", not "0.00" (the payout bug) or "120,500,000".
  await expect(page.locator("#right-note")).toHaveText("Recorded: 12.05 XLM paid to the finder.");
  await expect(page.locator("#timer")).toHaveText('Recorded: "Freeze and claim" to result in 15.0 s.');
  await expect(page.locator("#right-thief")).toContainText("Recorded: thief refused: pool frozen (Comet #14)");
  await expect(page.locator("#right-sub")).toHaveText("throwaway copy: 1,000 → 885.44 TUSDC, then erased");
  await expect(page.locator("#right-copy")).toHaveText("11.5% of the USDC = a 2.41% loss in pool value.");
  // The fixture's own ledgers in the event order.
  await expect(page.locator("#timeline")).toContainText("Ledger 6438252: pool frozen, attack still secret");
  await expect(page.locator("#timeline")).toContainText("6438254: proven and paid");
  for (const sel of ["#mode-line", "#left-num", "#right-num", "#right-note", "#right-copy", "#right-thief"]) await expect(page.locator(sel), `${sel} above the fold`).toBeInViewport({ ratio: 1 });
  // The explanation from `simulated`: what the attack would have done to the protected pool.
  await expect(page.locator("#result-title")).toHaveText("Result (recorded run, 2026-12-25, final code)");
  await expect(page.locator("#r-copy")).toHaveText("In the throwaway copy: 1,000.00 → 885.44 TUSDC. On the real pool: 1,000.00 TUSDC, unchanged.");
  await expect(page.locator("#r-why")).toContainText("The attack took 11.5% of one token's balance");
  await expect(page.locator("#r-why")).toContainText("fell 2.4%");
  await expect(page.locator("#r-formula")).toContainText("(885.44 ÷ 1,000)^0.2 = 0.976");
  await expect(page.locator("#r-paid")).toContainText("12.05 of 50 XLM");
  // The bond from the record's `disarmed` event (50000000 stroops).
  await expect(page.locator("#r-paid")).toContainText("The 5 XLM deposit went back to the finder.");
  await expect(page.locator('#r-links a[href$="/tx/507eecc37ff8e3432bc2001aa48ecc95586df753653d59e868471b4789904225"]')).toHaveText("Claim transaction");
  // The freeze check from the record (claim.freezeBlocks).
  await expect(page.locator("#r-blocks")).toHaveText("The freeze blocks this attack: yes. The same attack, run again against the frozen pool in the same claim, took nothing.");
  await expect(page.locator("#steal-text")).toContainText("Error(Contract, #14)");
  await page.screenshot({ path: "test-results/offline-canonical.png" });
  expect(problems, problems.join("\n")).toEqual([]);
});

// A spare pair someone else used first is left for a fresh one, never armed: an open arm (#21), a pool frozen by
// anyone (#29 Frozen: an owner hold, or a grace hold after another arm) and a spent arm budget (#33) among them.
test("a used spare pair is recognised, a frozen one (#29) included", () => {
  expect(PAIR_TAKEN_CODES).toContain(29);
  expect(pairTaken({ errorCode: 29 })).toBe(true);
  expect(pairTaken({ error: "simulation failed: HostError: Error(Contract, #29)" })).toBe(true);
  for (const code of [3, 21, 22, 23, 24, 33]) expect(pairTaken({ errorCode: code }), `code ${code}`).toBe(true);
  expect(pairTaken({ error: "Error(Contract, #21)" })).toBe(true);
  // Not a used pair: Comet's frozen-pool refusal, a budget error, nothing at all.
  expect(pairTaken({ errorCode: 14, error: "Error(Contract, #14)" })).toBe(false);
  expect(pairTaken({ error: "Error(Budget, ExceededLimit)" })).toBe(false);
  expect(pairTaken({})).toBe(false);
});
