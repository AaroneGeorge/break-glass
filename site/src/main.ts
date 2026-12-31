// Break Glass site: the page. The recorded run is on screen at 0 s with no network call; "Try it live" runs the
// same three steps on testnet with throwaway keys made in this tab. All chain access goes through ./chain.ts.
import "@fontsource/space-grotesk/400.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./style.css";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { Chain, OUTCOME_TABLE, explainOutcome, toJson, units, type OwnPair, type Pair, type PairState, type StealPrep } from "./chain";
import { DEFAULT_RPC, loadDeployment } from "./config";
import { pairTaken, takenReason } from "./pairs";
import { RACES, baselineDrain, raceSummary } from "./races";
import { recordedRun, type RecordedRun } from "./recorded";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const xlm = (stroops: string | bigint | number) => Number(stroops) / 1e7;
/** A bond from an event (bigint stroops) as a stroops string, or undefined. */
const bondOf = (b?: bigint) => (b === undefined ? undefined : b.toString());
const WAIT_BUDGET_MS = 30_000;

/** For the smoke tests: what the page is doing, and the measured waits. */
const probe: any = { phase: "recorded", timings: {}, errors: [] };
(window as any).__bg = probe;

const REPO_URL = "https://github.com/AaroneGeorge/break-glass";
const EXPLORER = "https://stellar.expert/explorer/testnet";
/** An RPC address the page can connect to: https, or http on this machine. Anything else (stored or typed) is refused. */
function rpcAddress(u: string | null): u is string {
  try {
    const p = new URL(u ?? "");
    return p.protocol === "https:" || (p.protocol === "http:" && ["localhost", "127.0.0.1"].includes(p.hostname));
  } catch {
    return false;
  }
}
const storedRpc = localStorage.getItem("bg.rpc");
let rpcUrl = rpcAddress(storedRpc) ? storedRpc : DEFAULT_RPC;
const deployment = loadDeployment();
let chain = deployment ? new Chain(deployment, rpcUrl) : undefined;
const rec = recordedRun();

// ---------- rendering helpers ----------
function animateNumber(el: HTMLElement, from: number, to: number, ms = 900) {
  const t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function setProgress(active: "freeze" | "wait" | "copy" | "result" | "none" | "all") {
  const order = ["freeze", "wait", "copy", "result"];
  const at = active === "all" ? order.length : active === "none" ? -1 : order.indexOf(active);
  document.querySelectorAll<HTMLElement>("#progress li").forEach((li, i) => {
    li.dataset.s = at === -1 ? "" : i < at ? "done" : i === at ? (active === "result" ? "done" : "active") : "";
  });
}

/** After a run that stopped early: no step is left pulsing as if it were still running. */
function stopProgress() {
  document.querySelectorAll<HTMLElement>('#progress li[data-s="active"]').forEach((li) => (li.dataset.s = ""));
}

/** A link the page may make: a transaction or contract on the explorer, the repo, or a section of this page. */
function safeHref(href: string): string | undefined {
  if (/^#[\w-]+$/.test(href)) return href;
  if (/^https:\/\/stellar\.expert\/explorer\/testnet\/(tx\/[0-9a-f]{64}|contract\/C[A-Z2-7]{55}|account\/G[A-Z2-7]{55})$/.test(href)) return href;
  if (href === REPO_URL || (href.startsWith(`${REPO_URL}/`) && /^[\w./#-]+$/.test(href.slice(REPO_URL.length)))) return href;
  return undefined;
}

/** A link, or the text alone when the address is not one safeHref allows (e.g. a malformed hash in a record). */
function link(href: string, text: string): HTMLElement {
  const ok = safeHref(href);
  if (!ok) {
    const span = document.createElement("span");
    span.textContent = text;
    return span;
  }
  const a = document.createElement("a");
  a.href = ok;
  a.textContent = text;
  // A section of this page opens in place; everything else in a new tab.
  if (!ok.startsWith("#")) {
    a.target = "_blank";
    a.rel = "noopener";
  }
  return a;
}

function setLinks(items: [string, string | undefined][]) {
  const p = $("r-links");
  p.replaceChildren();
  for (const [text, href] of items) if (href) p.append(link(href, text));
  const hint = document.createElement("span");
  hint.textContent = "On the claim page, open the operation row to see every call of the throwaway run and the decoded \"claimed\" event.";
  hint.style.display = "block";
  p.append(hint);
}

type ResultView = {
  title: string;
  simBefore?: number;
  simAfter?: number;
  realAfter: number;
  lossBps: number;
  paidStroops: string;
  bountyXlm: number;
  fullAtBps: number;
  /** The bond the arm actually took and the claim returned (stroops), from the chain's events; never the terms. */
  bondStroops?: string;
  frozen: boolean;
  /** The freeze check of a paid claim; undefined for a record from before it. */
  freezeBlocks?: boolean;
  explorer: string;
  claimTx?: string;
  armTx?: string;
  pool: string;
  raw: any;
};

/** "The 5 XLM deposit went back to the finder.", with the amount the arm took (it rises after failed arms). */
function bondBack(stroops?: string) {
  if (!stroops || !/^\d+$/.test(stroops)) return "The deposit went back to the finder.";
  const b = xlm(stroops);
  return `The ${fmt(b, Number.isInteger(b) ? 0 : 2)} XLM deposit went back to the finder.`;
}

function renderResult(v: ResultView) {
  $("result").hidden = false;
  $("result-title").textContent = v.title;
  $("r-frozen").textContent = v.frozen ? "FROZEN. Trading is stopped; owners of the pool can still withdraw." : "Not frozen.";
  const before = v.simBefore ?? 1000;
  const after = v.simAfter;
  $("r-copy").textContent =
    after !== undefined
      ? `In the throwaway copy: ${fmt(before)} → ${fmt(after)} TUSDC. On the real pool: ${fmt(v.realAfter)} TUSDC, unchanged.`
      : `Measured inside the throwaway copy and then erased. On the real pool: ${fmt(v.realAfter)} TUSDC, unchanged.`;
  const pct = (v.lossBps / 100).toFixed(1);
  if (after !== undefined) {
    const took = ((1 - after / before) * 100).toFixed(1);
    const share = Math.pow(after / before, 0.2);
    $("r-why").textContent = `The attack took ${took}% of one token's balance (TUSDC, and none of the TBLND). What one pool share is worth, across both tokens, fell ${pct}%, and the reward is sized on that ${pct}%.`;
    $("r-formula").textContent = `TUSDC is 20% of this pool by weight: (${fmt(after)} ÷ ${fmt(before, 0)})^0.2 = ${share.toFixed(3)}. Measured on-chain: ${v.lossBps} basis points.`;
  } else {
    $("r-formula").textContent = "";
    $("r-why").textContent = `One pool share lost ${pct}% of its value (${v.lossBps} basis points, measured on-chain). The reward is sized on that number.`;
  }
  $("r-blocks-row").hidden = v.freezeBlocks === undefined;
  $("r-blocks").textContent =
    v.freezeBlocks === undefined
      ? ""
      : v.freezeBlocks
        ? "The freeze blocks this attack: yes. The same attack, run again against the frozen pool in the same claim, took nothing."
        : "The freeze blocks this attack: no. Run again against the frozen pool, the same attack still took value (or that run failed): this pool's freeze does not stop it.";
  const paid = xlm(v.paidStroops);
  $("r-paid").textContent = `${fmt(paid)} of ${fmt(v.bountyXlm, 0)} XLM: ${fmt(v.bountyXlm, 0)} × ${(v.lossBps / 100).toFixed(2)}% ÷ ${v.fullAtBps / 100}% (this pool pays the full reward at a ${v.fullAtBps / 100}% loss). ${bondBack(v.bondStroops)}`;
  setLinks([
    ["Claim transaction", v.claimTx && `${v.explorer}/tx/${v.claimTx}`],
    ["Freeze (arm) transaction", v.armTx && `${v.explorer}/tx/${v.armTx}`],
    ["Protected pool", `${v.explorer}/contract/${v.pool}`],
  ]);
  $("r-raw").textContent = toJson(v.raw).replace(/,"/g, ', "');
  try {
    $("r-raw").textContent = JSON.stringify(JSON.parse(toJson(v.raw)), null, 2);
  } catch {
    /* keep the flat form */
  }
}

/**
 * The protected card after a claim: the throwaway copy's fall, which the claim erased, and why the finder was paid.
 * Without a simulated copy (an older record) the sub-line keeps "was ... · still ..." and only the loss is said.
 */
function cardCopy(lossBps: number, before?: number, after?: number) {
  if (after !== undefined) $("right-sub").textContent = `throwaway copy: ${fmt(before ?? 1000, 0)} → ${fmt(after)} TUSDC, then erased`;
  const el = $("right-copy");
  el.hidden = false;
  // The two percentages side by side: the share of one token taken, and the fall in what a pool share is worth
  // (the number the reward is sized on), so 1,000 → 885.44 and 2.41% do not read as a contradiction.
  const took = after !== undefined ? ((1 - after / (before ?? 1000)) * 100).toFixed(1) : undefined;
  el.textContent = took
    ? `${took}% of the USDC = a ${(lossBps / 100).toFixed(2)}% loss in pool value.`
    : `The erased copy lost ${(lossBps / 100).toFixed(2)}%, so the finder was paid.`;
}

// ---------- the event order, the race line and the big moments ----------
type Ledgers = { freeze?: number; paid?: number; refused?: number };
type TxLinks = { freeze?: string; paid?: string; refused?: string };

/**
 * The strip above the cards: frozen (attack still secret) → proven and paid → thief refused, with the ledger of
 * each where known (each linked to its transaction). `lit`: how many steps are done (3 for a finished run).
 */
function setTimeline(ledgers: Ledgers, lit: number, txs: TxLinks = {}, explorer = EXPLORER) {
  const steps = ["freeze", "paid", "refused"] as const;
  steps.forEach((k, i) => {
    const li = document.querySelector<HTMLElement>(`#timeline li[data-step="${k}"]`)!;
    li.dataset.s = i < lit ? "done" : "";
    const el = $(`tl-${k}`);
    const n = ledgers[k];
    // Each step's evidence line: "Ledger N: ...", linked to its transaction.
    const label = n === undefined ? "" : `Ledger ${n}`;
    el.replaceChildren();
    if (!label) return;
    const tx = txs[k];
    el.append(tx ? link(`${explorer}/tx/${tx}`, label) : label, ": ");
  });
}

const recordedLedgers = (r: RecordedRun): Ledgers => ({ freeze: r.claim.armLedger, paid: r.claim.ledger, refused: r.steal?.ledger });
const recordedTxs = (r: RecordedRun): TxLinks => ({ freeze: r.claim.armTx, paid: r.claim.tx, refused: r.steal?.tx });

/** "Who moves first", on the first screen: the recorded races, with one baseline run where the thief drained the pool. */
function initRaceLine() {
  const s = raceSummary();
  const el = $("race-line");
  const lead = document.createElement("b");
  lead.textContent = `Freeze first: finder ${s.freezeTotal - s.freezeThief}, thief ${s.freezeThief}.`;
  const rest = document.createElement("span");
  rest.className = "sm";
  rest.append(`Without it: finder ${s.baselineTotal - s.baselineThief}, thief ${s.baselineThief}. `);
  const drain = baselineDrain();
  if (drain) rest.append(link(`${EXPLORER}/tx/${drain}`, "A run the thief drained"), " · ");
  rest.append(link("#race", "the races"), " (recorded on testnet, 26 Dec 2026)");
  el.replaceChildren(lead, " ", rest);
}

/** The bar under each card's number: how much of the 1,000 TUSDC the pool still holds. */
function syncBar(numId: string, barId: string) {
  const num = $(numId);
  const bar = $(barId);
  const set = () => {
    const n = Number((num.textContent ?? "").replace(/,/g, ""));
    bar.style.width = `${Number.isFinite(n) ? Math.max(0, Math.min(100, n / 10)) : 100}%`;
  };
  new MutationObserver(set).observe(num, { childList: true, characterData: true, subtree: true });
  set();
}

let stampTimer: ReturnType<typeof setTimeout> | undefined;
/** A large stamp over the protected card for a moment: the freeze, the payout, the thief's refusal. */
function stamp(kind: "freeze" | "paid" | "refused", text: string, ms = 1600) {
  const el = $("right-stamp");
  clearTimeout(stampTimer);
  el.dataset.kind = kind;
  el.classList.remove("out");
  el.firstElementChild!.textContent = text;
  el.hidden = false;
  // Restart the entry animation when one stamp follows another.
  void el.offsetWidth;
  el.classList.add("in");
  stampTimer = setTimeout(() => {
    el.classList.remove("in");
    el.classList.add("out");
    stampTimer = setTimeout(() => (el.hidden = true), 400);
  }, ms);
}
function clearStamp() {
  clearTimeout(stampTimer);
  $("right-stamp").hidden = true;
}

function renderSteal(explorer: string, tx: string | undefined, error: string | undefined) {
  $("steal").hidden = false;
  const p = $("steal-text");
  p.replaceChildren();
  const err = error || "Error(Contract, #14)";
  const isFreeze = /#14\b/.test(err);
  p.append(
    `The thief sent the same attack, for real, to the frozen pool. Comet refused it: ${err}${isFreeze ? ", ErrFreezeOnlyWithdrawals (a frozen pool allows only withdrawals)" : ""}. The pool still holds every token. `,
  );
  if (tx) p.append(link(`${explorer}/tx/${tx}`, "Failed transaction"));
}

function showRecorded(r: RecordedRun) {
  const m = $("mode-line");
  m.dataset.mode = "recorded";
  m.textContent = `Recorded run, ${r.date}${r.time ? ` ${r.time}` : ""}, ${r.codeNote}`;
  $("pool-left").dataset.state = "drained";
  $("left-num").textContent = fmt(r.twin.after);
  $("left-sub").textContent = `was ${fmt(r.twin.before)} before the attack · thief +${fmt(r.twin.thiefProfit)} TUSDC`;
  $("left-note").replaceChildren(...(r.twin.tx ? [link(`${r.explorer}/tx/${r.twin.tx}`, "The attack, for real (recorded)")] : []));
  $("pool-right").dataset.state = r.protected.frozen ? "frozen" : "idle";
  $("right-num").textContent = fmt(r.protected.after);
  $("right-sub").textContent = `was ${fmt(r.protected.before)} before the attack · still ${fmt(r.protected.after)}`;
  $("right-note").textContent = `Recorded: ${fmt(xlm(r.claim.paid))} XLM paid to the finder.`;
  const simAfter = r.simulated?.after ?? (r.code !== "final" ? r.twin.after : undefined);
  cardCopy(r.claim.lossBps, r.simulated?.before ?? r.twin.before, simAfter);
  setProgress("all");
  setTimeline(recordedLedgers(r), 3, recordedTxs(r), r.explorer);
  $("timer").textContent = r.waits?.freezeToResultMs ? `Recorded: "Freeze and claim" to result in ${(r.waits.freezeToResultMs / 1000).toFixed(1)} s.` : "";
  renderResult({
    title: `Result (recorded run, ${r.date}, ${r.code === "final" ? "final code" : "spike code"})`,
    simBefore: r.simulated?.before,
    simAfter,
    realAfter: r.protected.after,
    lossBps: r.claim.lossBps,
    paidStroops: r.claim.paid,
    bountyXlm: r.terms.bountyXlm,
    fullAtBps: r.terms.fullAtBps,
    bondStroops: r.claim.bond,
    frozen: r.protected.frozen,
    freezeBlocks: r.claim.freezeBlocks,
    explorer: r.explorer,
    claimTx: r.claim.tx,
    armTx: r.claim.armTx,
    pool: r.pair.protected,
    raw: r.claim.event ?? r.claim,
  });
  if (r.steal) {
    renderSteal(r.explorer, r.steal.tx, r.steal.error);
    cardThief(`Recorded: ${refusal(r.steal.error || "Error(Contract, #14)").replace(/^Thief/, "thief")}`, "refused", r.steal.tx && `${r.explorer}/tx/${r.steal.tx}`);
  }
}

// ---------- "Things to try" ----------
/** Tick one item of the "Things to try" strip off. Kept in the page only: nothing is stored. */
function tryDone(id: "replay" | "attack" | "freeze" | "steal" | "explorer") {
  const li = document.getElementById(`try-${id}`);
  if (!li || li.dataset.done === "true") return;
  li.dataset.done = "true";
  li.querySelector(".done-sr")!.textContent = " (done)";
}

// ---------- health ----------
/** The health check's last state; the live buttons stay off until it is known, and while testnet cannot work. */
let healthState = "checking";
const HEALTH_BUDGET_MS = 40_000;
const LIVE_OFF = ["checking", "RPC_DOWN", "RESET", "WRONG_NETWORK"];

function setHealth(state: string, text: string) {
  healthState = state;
  $("health").dataset.state = state;
  $("health-text").textContent = text;
  setButtons();
}

/** The whole health check settles within HEALTH_BUDGET_MS, whatever the RPC does. */
function withinBudget<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`no answer within ${HEALTH_BUDGET_MS / 1000} s`)), HEALTH_BUDGET_MS))]);
}

async function checkHealth() {
  if (!deployment || !chain) {
    setHealth("RESET", "This build has no testnet deployment file, so only the recorded run is shown.");
    return;
  }
  const c = chain;
  setHealth("checking", "Checking Stellar testnet…");
  $("foot-deploy").textContent = `Contracts deployed ${deployment.date.slice(0, 10)}${deployment.commit ? ` from commit ${deployment.commit.slice(0, 7)}` : ""} · ${deployment.pairs.length} pool pairs made in advance`;
  try {
    const h = await withinBudget(
      (async () => {
        // An RPC of another network (a visitor's own RPC in Settings) is caught here, before anything is sent.
        const passphrase = await c.network();
        if (passphrase !== deployment.passphrase) return { wrongNetwork: passphrase };
        return c.health();
      })(),
    );
    if (c !== chain) return; // the RPC was changed in Settings while this check ran
    if ("wrongNetwork" in h) {
      setHealth(
        "WRONG_NETWORK",
        `The RPC in Settings (${rpcUrl}) serves another network ("${h.wrongNetwork.slice(0, 60)}"), not Stellar testnet, so the live run is off. Clear it in Settings; the recorded run below needs no network.`,
      );
      probe.health = { state: "WRONG_NETWORK" };
      return;
    }
    const el = $("health");
    healthState = h.state;
    el.dataset.state = h.state;
    const lead: Record<string, string> = {
      OK: "Testnet is up and the demo contracts are live.",
      EXPIRING: "Testnet is up, but some demo contracts expire soon.",
      ARCHIVED: "Some demo contracts are archived. The live run may fail; the recorded run below needs no network.",
      RESET: "Testnet looks reset. The recorded run below needs no network; ./deploy.sh rebuilds everything.",
      RPC_DOWN: "Testnet is not reachable right now. The recorded run below needs no network.",
    };
    $("health-text").textContent = `${lead[h.state]} ${h.message}`;
    probe.health = { state: h.state, minTtlDays: h.minTtlDays };
    setButtons();
    return h;
  } catch (e: any) {
    if (c !== chain) return;
    setHealth("RPC_DOWN", `Testnet is not reachable right now. The recorded run below needs no network. (${String(e?.message ?? e).slice(0, 80)})`);
    probe.health = { state: "RPC_DOWN" };
  }
}

// ---------- live ----------
type Live = { ledgers?: Ledgers; txs?: TxLinks; finder: Keypair; thief: Keypair; pair: Pair; state: PairState; wasm: Uint8Array; own?: OwnPair; prep?: StealPrep; prepPromise?: Promise<StealPrep>; pendingArm?: Armed; twinDone?: boolean; claimed?: boolean; armed?: boolean; stolen?: boolean };
/** An arm that landed; kept until its claim is sent, so a retry after an outage claims it instead of arming again. */
type Armed = Awaited<ReturnType<Chain["arm"]>>;
/** XLM a pasted key needs: the thief's account and the bond, plus (for an own pair) the protocol key's 100 XLM. */
const NEED_SPARE_XLM = 80;
const NEED_OWN_XLM = 200;
let live: Live | undefined;
let setupPromise: Promise<Live | undefined> | undefined;
const usedPairs = new Set<string>();
let pastedSecret = "";
let busy = false;

/** True while a button on one of the two cards is running: the status line under them is kept on screen. */
let followStage = false;

/** Scroll only as far as needed to show `el` (not at all if it is already on screen). */
function reveal(el: HTMLElement) {
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/** The thief's outcome, on the protected card itself. */
function cardThief(text: string, tone: "refused" | "busy" | "bad", tx?: string) {
  const el = $("right-thief");
  el.hidden = false;
  el.dataset.tone = tone;
  el.replaceChildren(text);
  if (tx) el.append(" ", link(tx, "Failed transaction"));
}

/** Comet's #14 is its frozen-pool refusal; any other failure is shown as what it was. */
const refusal = (error: string) => (/#14\b/.test(error) ? "Thief refused: pool frozen (Comet #14)." : `Thief's transaction failed: ${error}.`);

/** One status line, shown in the stage (where the buttons are) and in the "Try it live" panel. */
function liveLine(text: string, tone: "busy" | "bad" | "good" | "" = "") {
  for (const id of ["live-line", "stage-line"]) {
    const el = $(id);
    el.textContent = text;
    el.dataset.tone = tone;
  }
  $("live-status").hidden = false;
  if (followStage) reveal($("stage-line"));
}

function setButtons() {
  const ready = !busy;
  // Live buttons are off until the health check has run, and while testnet is down, reset or another network.
  const net = !LIVE_OFF.includes(healthState) || !!live;
  $<HTMLButtonElement>("btn-attack").disabled = !ready || !net || !!live?.twinDone;
  $<HTMLButtonElement>("btn-freeze").disabled = !ready || !net || !!live?.claimed;
  $<HTMLButtonElement>("btn-steal").disabled = !ready || !live?.claimed || !!live?.stolen;
  $<HTMLButtonElement>("btn-live").disabled = !ready || !net || !!live;
  $<HTMLButtonElement>("btn-own").disabled = !ready || !net || (!!live?.pair.kit && !live.claimed);
  $<HTMLButtonElement>("btn-replay").disabled = !ready || !!live || !!setupPromise;
}

function showLivePair(l: Live) {
  const m = $("mode-line");
  m.dataset.mode = "live";
  m.textContent = l.own
    ? `Live on testnet, now · your own pair, made from your keys in ${(l.own.ms / 1000).toFixed(1)} s`
    : `Live on testnet, now · pool pair ${l.pair.id}`;
  $("pool-left").dataset.state = "idle";
  $("left-num").textContent = fmt(units(l.state.twinA));
  $("left-sub").textContent = "in the pool";
  $("left-note").replaceChildren(link(chain!.explorerContract(l.pair.twin), "This pool on the explorer"));
  $("pool-right").dataset.state = "idle";
  $("right-num").textContent = fmt(units(l.state.protA));
  $("right-sub").textContent = "in the pool";
  $("right-note").replaceChildren(link(chain!.explorerContract(l.pair.protected), "This pool on the explorer"));
  $("result").hidden = true;
  $("steal").hidden = true;
  $("right-thief").hidden = true;
  $("right-copy").hidden = true;
  setProgress("none");
  setTimeline({}, 0);
  clearStamp();
  $("timer").textContent = "";
  $("k-pair").textContent = `no protection ${short(l.pair.twin)} · protected ${short(l.pair.protected)}`;
  $("who-deployed").textContent = l.pair.kit
    ? "deployed just now by your own throwaway keys on testnet, with test tokens your protocol key issued"
    : "deployed by us on testnet with our test tokens";
  $("kv-protocol").hidden = !l.pair.kit;
  if (l.pair.kit) $("k-protocol").textContent = `${l.pair.kit.protocol} (issues this pair's TUSDC and TBLND, owns its kit, posted the 50 XLM reward)`;
}

/** Make a fresh pair from the visitor's own keys (no spare pair left, or "Make my own pair"). */
async function makeOwn(finder: Keypair, wasm: Uint8Array, thief?: Keypair, why = ""): Promise<OwnPair> {
  const c = chain!;
  const t0 = performance.now();
  // `why` (no spare pair left, or a refused one) stays at the head of every step line, so it is read, not overwritten.
  const say = (s: string) => liveLine(why ? `${why} ${s}` : s, "busy");
  say("Making your own pair of pools from your keys (15 to 30 s)…");
  const own = await c.makeOwnPair(finder, wasm, {
    extra: thief ? [{ destination: thief.publicKey(), xlm: pastedSecret ? "40" : "100" }] : [],
    onStep: say,
  });
  probe.own = {
    ms: own.ms,
    rounds: own.rounds,
    feeXlm: xlm(own.feeStroops),
    escrowXlm: xlm(own.escrowStroops),
    sentXlm: own.sentXlm,
    steps: own.steps,
    kit: own.pair.kit,
    pair: { protected: own.pair.protected, twin: own.pair.twin, guard: own.pair.guard, verifier: own.pair.verifier },
  };
  probe.timings.ownPairMs = Math.round(performance.now() - t0);
  return own;
}

/** `?pairs=none` behaves as if every spare pair were used, to show (and test) the own-pair fallback. */
const noSpares = new URLSearchParams(location.search).get("pairs") === "none";

async function pickFreshPair(): Promise<{ pair: Pair; state: PairState } | undefined> {
  if (noSpares) return undefined;
  return chain!.pickPair(usedPairs, (p, ok) => {
    if (!ok) usedPairs.add(p.id);
  });
}

function ensureLive(o: { own?: boolean } = {}): Promise<Live | undefined> {
  if (live) return Promise.resolve(live);
  if (setupPromise) return setupPromise;
  if (!deployment || !chain) {
    liveLine("This build has no testnet deployment, so there is no live run. The recorded run above shows the result.", "bad");
    return Promise.resolve(undefined);
  }
  const d = deployment;
  const c = chain;
  setupPromise = (async () => {
    const t0 = performance.now();
    probe.phase = "setup";
    $("live-status").hidden = false;
    // The pair check and the attack's code do not need keys: run them while the keys are funded.
    const pairP = pickFreshPair().then((p) => ((probe.timings.pickMs = Math.round(performance.now() - t0)), p));
    // The page is served at <base>demo/; the attack's Wasm sits at the site's root (public/), under the base.
    const wasmP = fetch(new URL(d.exploitWasm, new URL(import.meta.env.BASE_URL, location.href))).then(async (r) => new Uint8Array(await r.arrayBuffer()));
    pairP.catch(() => undefined);
    wasmP.catch(() => undefined);
    try {
      let finder: Keypair;
      if (pastedSecret) {
        finder = Keypair.fromSecret(pastedSecret);
        $("k-finder").textContent = finder.publicKey();
        liveLine("Checking your key's balance…", "busy");
        const bal = await c.xlmBalance(finder.publicKey());
        if (bal < BigInt(NEED_SPARE_XLM) * 10_000_000n) throw new Error(`Your key holds ${fmt(Number(bal) / 1e7)} XLM on testnet; it needs at least ${NEED_SPARE_XLM}.`);
        probe.pastedBalance = Number(bal) / 1e7;
      } else {
        finder = Keypair.random();
        $("k-finder").textContent = finder.publicKey();
        liveLine("Asking Friendbot for testnet XLM…", "busy");
        const tf = performance.now();
        await c.friendbot(finder.publicKey(), (attempt, waitMs, why) => {
          liveLine(`Friendbot is busy (${why}). Trying again in ${Math.round(waitMs / 1000)} s (try ${attempt + 1} of 6).`, "busy");
          probe.friendbotBusy = (probe.friendbotBusy ?? 0) + 1;
        });
        probe.timings.friendbotMs = Math.round(performance.now() - tf);
      }
      const thief = Keypair.random();
      $("k-thief").textContent = thief.publicKey();
      liveLine("Picking a fresh pair of pools…", "busy");
      const picked = o.own ? undefined : await pairP;
      const wasm = await wasmP;
      const lp = chain!.lastPick;
      if (!picked && !o.own && !noSpares && lp && lp.tried > 0 && lp.failed === lp.tried)
        throw new Error(`the testnet RPC did not answer when the page read the spare pairs (${(lp.lastError ?? "").slice(0, 80)})`);
      if (picked) {
        usedPairs.add(picked.pair.id);
        liveLine("Making the thief's account…", "busy");
        const ca = await c.createAccount(finder, thief.publicKey(), pastedSecret ? "40" : "100");
        probe.timings.createThiefMs = Math.round(ca.ms);
        if (!ca.ok) throw new Error(`could not create the thief's account: ${ca.error}`);
        live = { finder, thief, pair: picked.pair, state: picked.state, wasm };
      } else {
        // No fresh spare pair (or the visitor asked): the visitor's own keys make one. The thief's account is
        // created in the same transaction as the protocol key.
        if (pastedSecret && (probe.pastedBalance ?? 0) < NEED_OWN_XLM)
          throw new Error(`no spare pair is free, and making your own needs at least ${NEED_OWN_XLM} XLM on your key (it holds ${fmt(probe.pastedBalance ?? 0)}).`);
        const own = await makeOwn(finder, wasm, thief, o.own ? "" : "Every spare pair is in use.");
        live = { finder, thief, pair: own.pair, state: own.state, wasm, own };
      }
      probe.timings.setupMs = Math.round(performance.now() - t0);
      probe.pair = live.pair.id;
      probe.pairKind = live.own ? "own" : "spare";
      probe.phase = "ready";
      showLivePair(live);
      prepareStealSoon(live);
      liveLine(`Ready in ${(probe.timings.setupMs / 1000).toFixed(1)} s. Both pools hold ${fmt(units(live.state.twinA))} TUSDC${live.own ? " (your own test TUSDC)" : ""}.`, "good");
      return live;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      probe.errors.push(msg);
      probe.phase = "setup-failed";
      liveLine(/Friendbot/.test(msg) ? "Friendbot is busy. Paste a funded testnet key in Settings and try again, or watch the recorded run above." : rpcTrouble(msg) ?? `Could not start: ${msg}`, "bad");
      setupPromise = undefined;
      return undefined;
    }
  })();
  return setupPromise;
}

/**
 * Simulate the thief's run against the protected pool while the pool is still open, in the background, so
 * "Freeze and claim" does not wait for it. It shows what the attack would do (nothing is sent) and keeps the
 * thief's transaction ready for "Now try to steal it".
 */
function prepareStealSoon(l: Live) {
  const pairId = l.pair.id;
  l.prepPromise = chain!.prepareSteal(l.thief, l.pair, l.wasm).then((p) => {
    if (live?.pair.id === pairId && !live.prep) live.prep = p;
    return p;
  });
  l.prepPromise.catch(() => undefined);
}


async function switchPair(reason: string): Promise<boolean> {
  if (!live) return false;
  usedPairs.add(live.pair.id);
  const picked = await pickFreshPair();
  if (!picked) return switchToOwn(`${reason} Every spare pair is in use, so your keys make their own.`);
  usedPairs.add(picked.pair.id);
  live = { ...live, pair: picked.pair, state: picked.state, own: undefined, prep: undefined, prepPromise: undefined, pendingArm: undefined, twinDone: false, claimed: false, armed: false, stolen: false };
  probe.pair = picked.pair.id;
  probe.pairKind = "spare";
  showLivePair(live);
  prepareStealSoon(live);
  liveLine(`${reason} Switched to a fresh pair of pools.`, "busy");
  return true;
}

/** Replace the current pair with one made from the visitor's own keys (keeps the finder and the thief). */
async function switchToOwn(reason = ""): Promise<boolean> {
  if (!live) return false;
  const own = await makeOwn(live.finder, live.wasm, undefined, reason);
  live = { ...live, pair: own.pair, state: own.state, own, prep: undefined, prepPromise: undefined, pendingArm: undefined, twinDone: false, claimed: false, armed: false, stolen: false };
  probe.pair = own.pair.id;
  probe.pairKind = "own";
  showLivePair(live);
  prepareStealSoon(live);
  liveLine(`Your own pair is ready (${(own.ms / 1000).toFixed(1)} s). Both pools hold ${fmt(units(own.state.twinA))} of your test TUSDC.`, "good");
  return true;
}

/** One plain line for a failure that is the RPC's, not the run's; undefined for any other failure. */
function rpcTrouble(msg: string): string | undefined {
  if (!/did not answer|Network Error|status code (429|5\d\d)|timeout|Failed to fetch|fetch failed|ECONN|ERR_NETWORK/i.test(msg)) return undefined;
  return `Testnet stopped answering (${msg.slice(0, 90)}), so the page stopped here. The recorded run above needs no network; try again in a minute.`;
}

async function withBusy(btn: string, f: () => Promise<void>) {
  if (busy) return;
  busy = true;
  followStage = ["btn-attack", "btn-freeze", "btn-steal", "btn-replay"].includes(btn);
  $(btn).setAttribute("aria-busy", "true");
  setButtons();
  try {
    await f();
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    probe.errors.push(msg);
    liveLine(rpcTrouble(msg) ?? `Something failed: ${msg}`, "bad");
  } finally {
    busy = false;
    followStage = false;
    $(btn).removeAttribute("aria-busy");
    setButtons();
  }
}

async function onAttack() {
  await withBusy("btn-attack", async () => {
    const l = await ensureLive();
    if (!l) return;
    liveLine("The thief is running the August attack on the unprotected pool, for real…", "busy");
    const c = chain!;
    let r = await c.runTwinAttack(l.thief, l.pair, l.wasm);
    // A used pair moves the run to another one; up to three moves (the last fallback, an own pair, is always fresh).
    for (let i = 0; !r.ok && pairTaken(r) && i < 3 && (await switchPair(takenReason(r))); i++) r = await c.runTwinAttack(live!.thief, live!.pair, live!.wasm);
    probe.timings.twinMs = Math.round(r.ms);
    if (!r.ok) throw new Error(`the attack did not go through: ${r.error}`);
    const s = await c.readPair(live!.pair);
    live!.twinDone = true;
    $("pool-left").dataset.state = "drained";
    animateNumber($("left-num"), units(live!.state.twinA), units(s.twinA));
    $("left-sub").textContent = `was ${fmt(units(live!.state.twinA))} · thief +${fmt(units(s.twinThiefCapital) - 2000)} TUSDC`;
    $("left-note").replaceChildren(link(c.explorerTx(r.hash!), "The attack, for real"));
    probe.twin = { hash: r.hash, after: units(s.twinA) };
    tryDone("attack");
    liveLine(`Done in ${(r.ms / 1000).toFixed(1)} s. The unprotected pool lost ${fmt(units(live!.state.twinA - s.twinA))} TUSDC. Now press "Freeze and claim" on the right.`, "good");
  });
}

async function onFreeze() {
  await withBusy("btn-freeze", async () => {
    const l0 = await ensureLive();
    if (!l0) return;
    const t0 = performance.now();
    const tick = setInterval(() => ($("timer").textContent = `${((performance.now() - t0) / 1000).toFixed(1)} s`), 100);
    try {
      $("result").hidden = true;
      setProgress("freeze");
      liveLine("Freezing the pool: the finder posts the deposit and the hash of the attack…", "busy");
      // Before the freeze: what this attack would do to this pool (simulated, nothing sent). Also keeps the
      // thief's ready-made transaction for "Now try to steal it".
      const c = chain!;
      const d = deployment!;
      let prep = live!.prep ?? (await live!.prepPromise) ?? (await c.prepareSteal(live!.thief, live!.pair, live!.wasm));
      // An arm of this run that landed before an outage is claimed now; a new arm would be refused (#21) and the
      // first arm's deposit lost when it expires.
      let arm = live!.pendingArm;
      if (arm) liveLine("Your freeze from before is still open. Revealing the attack for it now…", "busy");
      else {
        arm = await c.arm(live!.finder, live!.pair, live!.wasm);
        for (let i = 0; !arm.ok && pairTaken(arm) && i < 3 && (await switchPair(`The freeze was refused: ${takenReason(arm)}`)); i++) {
          setProgress("freeze");
          prep = (await live!.prepPromise) ?? (await c.prepareSteal(live!.thief, live!.pair, live!.wasm));
          arm = await c.arm(live!.finder, live!.pair, live!.wasm);
        }
        if (!arm.ok) throw new Error(pairTaken(arm) ? `the freeze was refused: ${takenReason(arm)}` : `the freeze did not go through: ${arm.error}`);
        live!.pendingArm = arm;
      }
      const l = live!;
      l.prep = prep;
      l.armed = true;
      probe.timings.armMs = Math.round(arm.ms);
      $("pool-right").dataset.state = "frozen";
      $("right-sub").textContent = "frozen: trading stopped, withdrawals still work";
      stamp("freeze", "FROZEN");
      setTimeline({ freeze: arm.ledger }, 1, { freeze: arm.hash }, c.explorer);
      setProgress("wait");
      const armBond = bondOf(arm.armed?.bond);
      liveLine(`Pool frozen${armBond ? `; the finder's ${fmt(xlm(armBond), 0)} XLM deposit is held` : ""}. Waiting one block before the attack is revealed…`, "busy");
      const tw = performance.now();
      await c.waitForLedger(arm.ledger! + 1);
      probe.timings.ledgerWaitMs = Math.round(performance.now() - tw);
      setProgress("copy");
      liveLine("Running the attack on a throwaway copy of the live pool…", "busy");
      const claim = await c.claimArmed(l.finder, l.pair, l.wasm, arm.salt, arm.ledger);
      probe.timings.claimMs = Math.round(claim.ms);
      if (claim.refused) {
        // The SDK simulated the reveal and it would neither pay nor return the deposit: nothing was sent, and the
        // attack stays private. Say what the simulation showed and why the page stopped.
        probe.claim = { refused: true, outcome: claim.refused.outcome, reason: claim.refused.reason, armHash: arm.hash };
        $("right-note").textContent = `Not sent. Simulated: ${explainOutcome(claim.refused.outcome)}`;
        liveLine(`Claim not sent: ${claim.refused.reason}`, "bad");
        return;
      }
      if (!claim.ok || !claim.outcome) throw new Error(`the claim did not go through: ${claim.error}`);
      const total = performance.now() - t0;
      probe.timings.freezeToResultMs = Math.round(total);
      setProgress("result");
      clearInterval(tick);
      $("timer").textContent = `"Freeze and claim" to result: ${(total / 1000).toFixed(1)} s (budget ${WAIT_BUDGET_MS / 1000} s). Freeze ${(arm.ms / 1000).toFixed(1)} s · one block ${(probe.timings.ledgerWaitMs / 1000).toFixed(1)} s · claim ${(claim.ms / 1000).toFixed(1)} s.`;
      const o = claim.outcome;
      const s = await c.readPair(l.pair);
      const frozen = (await c.isFrozen(l.pair)).frozen;
      l.claimed = true;
      tryDone("freeze");
      probe.claim = { hash: claim.hash, armHash: arm.hash, outcome: o, event: claim.claimed, frozen, protA: units(s.protA), pad: claim.pad, bond: { armed: arm.armed?.bond, returned: claim.disarmed?.bond, to: claim.disarmed?.bondTo, reason: claim.disarmed?.reason } };
      $("right-num").textContent = fmt(units(s.protA));
      $("right-sub").textContent = `was ${fmt(units(l.state.protA))} · still ${fmt(units(s.protA))}`;
      $("right-note").textContent = explainOutcome(o);
      if (!o.paid) {
        liveLine(`Not paid: ${explainOutcome(o)}`, "bad");
        return;
      }
      if (prep.ok) cardCopy(o.lossBps, units(prep.simulatedBefore), units(prep.simulatedAfter));
      else cardCopy(o.lossBps);
      stamp("paid", `PAID ${fmt(xlm(o.amount))} XLM`, 2200);
      setTimeline({ freeze: arm.ledger, paid: claim.ledger }, 2, { freeze: arm.hash, paid: claim.hash }, c.explorer);
      l.ledgers = { freeze: arm.ledger, paid: claim.ledger };
      l.txs = { freeze: arm.hash, paid: claim.hash };
      renderResult({
        title: "Result (live, just now)",
        simBefore: prep.ok ? units(prep.simulatedBefore) : undefined,
        simAfter: prep.ok ? units(prep.simulatedAfter) : undefined,
        realAfter: units(s.protA),
        lossBps: o.lossBps,
        paidStroops: String(o.amount),
        bountyXlm: d.terms.bountyXlm,
        fullAtBps: d.terms.fullAtBps,
        bondStroops: bondOf(claim.disarmed?.bond ?? arm.armed?.bond),
        frozen,
        freezeBlocks: o.paid ? o.freezeBlocks : undefined,
        explorer: c.explorer,
        claimTx: claim.hash,
        armTx: arm.hash,
        pool: l.pair.protected,
        raw: { outcome: explainOutcome(o), event: claim.claimed, disarmed: claim.disarmed, writeBytePad: claim.pad },
      });
      liveLine(`Paid ${fmt(xlm(o.amount))} XLM, and the pool kept every token. Now let the thief try.`, "good");
    } finally {
      clearInterval(tick);
      if (!live?.claimed) stopProgress();
    }
  });
}

async function onSteal() {
  await withBusy("btn-steal", async () => {
    const l = live;
    if (!l?.prep || !l.claimed) return;
    liveLine("The thief sends the same attack, for real, to the frozen pool…", "busy");
    cardThief("The thief is sending the same attack…", "busy");
    const c = chain!;
    const r = await c.steal(l.thief, l.prep);
    probe.timings.stealMs = Math.round(r.ms);
    l.stolen = true;
    tryDone("steal");
    probe.steal = { ok: r.ok, hash: r.hash, error: r.error, errorCode: r.errorCode };
    if (r.ok) {
      liveLine("Unexpected: the thief's transaction went through.", "bad");
      cardThief("Unexpected: the thief's transaction went through.", "bad");
      return;
    }
    const err = /Error\(\w+, #?\w+\)/.exec(r.error ?? "")?.[0] ?? r.error;
    renderSteal(c.explorer, r.hash, err);
    cardThief(refusal(err ?? "no reason returned"), "refused", r.hash && c.explorerTx(r.hash));
    stamp("refused", "THIEF REFUSED", 2200);
    setTimeline({ ...l.ledgers, refused: r.ledger }, 3, { ...l.txs, refused: r.hash }, c.explorer);
    const s = await c.readPair(l.pair);
    $("right-num").textContent = fmt(units(s.protA));
    liveLine(`Refused. The protected pool still holds ${fmt(units(s.protA))} TUSDC.`, "good");
    reveal($("right-thief"));
  });
}

// ---------- replay ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * "Replay the recorded run": the recorded run's steps animated again in about 15 s, from the bundled record only
 * (no network call): the attack on the unprotected pool, the freeze, one block, the throwaway copy, the result,
 * then the thief refused. It ends on the same screen as the page at 0 s.
 */
async function onReplay() {
  await withBusy("btn-replay", async () => {
    const r = rec;
    const t0 = performance.now();
    probe.replay = { phase: "running" };
    const tick = setInterval(() => ($("timer").textContent = `Replay: ${((performance.now() - t0) / 1000).toFixed(1)} s`), 100);
    // The narration sits right under the cards; it is scrolled into view (as far as needed, no further) so it is
    // read during the replay on a 1366x768 laptop too.
    const say = (text: string, tone: "busy" | "good" = "busy") => {
      const el = $("stage-line");
      el.textContent = text;
      el.dataset.tone = tone;
      if (followStage) reveal(el);
    };
    const led = recordedLedgers(r);
    const txs = recordedTxs(r);
    try {
      const m = $("mode-line");
      m.dataset.mode = "recorded";
      m.textContent = `Replaying the recorded run of ${r.date} (no network)`;
      $("pool-left").dataset.state = "idle";
      $("left-num").textContent = fmt(r.twin.before);
      $("left-sub").textContent = "in the pool";
      $("left-note").replaceChildren();
      $("pool-right").dataset.state = "idle";
      $("right-num").textContent = fmt(r.protected.before);
      $("right-sub").textContent = "in the pool";
      $("right-note").textContent = "";
      $("right-copy").hidden = true;
      $("right-thief").hidden = true;
      $("result").hidden = true;
      $("steal").hidden = true;
      setProgress("none");
      setTimeline(led, 0, txs, r.explorer);
      clearStamp();
      say("Replay: the thief runs the August attack on the unprotected pool, for real…");
      await sleep(1500);
      $("pool-left").dataset.state = "drained";
      animateNumber($("left-num"), r.twin.before, r.twin.after, 1200);
      $("left-sub").textContent = `was ${fmt(r.twin.before)} before the attack · thief +${fmt(r.twin.thiefProfit)} TUSDC`;
      await sleep(2000);
      setProgress("freeze");
      say("Replay: the finder posts the deposit and the hash of the attack; the pool freezes at once.");
      await sleep(1500);
      $("pool-right").dataset.state = "frozen";
      $("right-sub").textContent = "frozen: trading stopped, withdrawals still work";
      stamp("freeze", "FROZEN", 1800);
      setTimeline(led, 1, txs, r.explorer);
      setProgress("wait");
      say(`Replay: frozen${led.freeze ? ` in ledger ${led.freeze}` : ""}, and the attack is still secret. Waiting one block before it is revealed…`);
      await sleep(2500);
      setProgress("copy");
      say("Replay: the attack is revealed and runs on a throwaway copy of the live pool, which is then erased…");
      await sleep(2500);
      setProgress("result");
      $("right-note").textContent = `Recorded: ${fmt(xlm(r.claim.paid))} XLM paid to the finder.`;
      cardCopy(r.claim.lossBps, r.simulated?.before ?? r.twin.before, r.simulated?.after ?? (r.code !== "final" ? r.twin.after : undefined));
      stamp("paid", `PAID ${fmt(xlm(r.claim.paid))} XLM`, 1800);
      setTimeline(led, 2, txs, r.explorer);
      say(`Replay: proven and paid${led.paid ? ` in ledger ${led.paid}` : ""}: ${fmt(xlm(r.claim.paid))} XLM for a ${(r.claim.lossBps / 100).toFixed(2)}% loss; the pool kept every token and stays frozen.`);
      await sleep(2200);
      cardThief("The thief is sending the same attack…", "busy");
      say("Replay: the thief sends the same attack, signed before the freeze, to the frozen pool…");
      await sleep(1500);
      showRecorded(r);
      stamp("refused", "THIEF REFUSED", 1500);
      await sleep(1600);
      say("Replay done: the thief was refused on the frozen pool. This is the recorded run; nothing was sent.", "good");
      probe.replay = { phase: "done", ms: Math.round(performance.now() - t0) };
      tryDone("replay");
    } finally {
      clearInterval(tick);
      if (probe.replay.phase !== "done") showRecorded(rec);
      else $("timer").textContent = `${$("timer").textContent ? `${$("timer").textContent} ` : ""}Replay took ${(probe.replay.ms / 1000).toFixed(1)} s.`;
    }
  });
}

// ---------- settings ----------
function initSettings() {
  const rpc = $<HTMLInputElement>("in-rpc");
  rpc.value = rpcUrl;
  $("btn-save").addEventListener("click", () => {
    const secret = $<HTMLInputElement>("in-secret").value.trim();
    const msg = $("settings-msg");
    if (secret && !StrKey.isValidEd25519SecretSeed(secret)) {
      msg.textContent = "That is not a valid secret key (it starts with S).";
      return;
    }
    const url = rpc.value.trim() || DEFAULT_RPC;
    if (!rpcAddress(url)) {
      msg.textContent = "That RPC address is not an https:// URL. Nothing was saved.";
      return;
    }
    pastedSecret = secret;
    if (url !== rpcUrl) {
      rpcUrl = url;
      if (url === DEFAULT_RPC) localStorage.removeItem("bg.rpc");
      else localStorage.setItem("bg.rpc", url);
      if (deployment) chain = new Chain(deployment, rpcUrl);
      void checkHealth();
    }
    msg.textContent = `Saved.${secret ? " Your key will be the finder." : ""}${live ? " Reload the page to start over with these settings." : ""}`;
  });
}

function initFooter() {
  const repo = $("foot-repo");
  repo.replaceChildren(link(REPO_URL, REPO_URL.replace("https://", "")));
  if (deployment) $("arm-window").textContent = `${deployment.terms.armWindow} ledgers, about a minute,`;
  if (!deployment) return;
  const c = deployment.contracts;
  const f = $("foot-ids");
  f.append(`Contracts on testnet (deployed ${deployment.date.slice(0, 10)}): `);
  f.append(link(`${EXPLORER}/contract/${c.registry}`, `Registry ${short(c.registry)}`), " · ");
  f.append(link(`${EXPLORER}/contract/${c.sandbox}`, `Sandbox ${short(c.sandbox)}`), " · ");
  f.append(link(`${EXPLORER}/contract/${c.runner}`, `Runner ${short(c.runner)}`));
}

/** The 01-05 dots on the first screen: anchors to five sections; the one in view is marked. */
function initDots() {
  const dots = [...document.querySelectorAll<HTMLAnchorElement>(".dots a")];
  const targets = dots.map((a) => document.querySelector<HTMLElement>(a.getAttribute("href")!)).filter((t): t is HTMLElement => !!t);
  if (!("IntersectionObserver" in window) || targets.length !== dots.length) return;
  const seen = new Map<Element, number>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) seen.set(e.target, e.intersectionRatio);
      let best = 0;
      targets.forEach((t, i) => {
        if ((seen.get(t) ?? 0) > (seen.get(targets[best]) ?? 0)) best = i;
      });
      dots.forEach((d, i) => (d.dataset.on = String(i === best)));
    },
    { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] },
  );
  targets.forEach((t) => io.observe(t));
}

function initOutcomeTable() {
  const body = document.querySelector("#outcome-table tbody")!;
  for (const r of OUTCOME_TABLE) {
    const tr = document.createElement("tr");
    for (const v of [r.name, r.paid, r.frozen, r.armed, r.text]) {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    }
    body.append(tr);
  }
}

/** "Why freeze first": the recorded races, one square per race, linked to the claim transaction where recorded. */
function initRaces() {
  const box = $("race-rows");
  for (const set of RACES) {
    const all = set.runs.flatMap((r) => r.races);
    const won = all.filter((r) => r.winner === "finder").length;
    const row = document.createElement("div");
    row.className = "race-row";
    row.dataset.kind = set.key;
    const head = document.createElement("div");
    head.className = "race-head";
    const name = document.createElement("b");
    name.textContent = set.title;
    const score = document.createElement("span");
    score.className = "race-score";
    // Sealed is a true race (say who won); freeze first is not (the pool is frozen before the thief's run applies).
    score.textContent =
      set.key === "freeze"
        ? `the thief's run failed on the frozen pool ${won} of ${all.length}`
        : `thief drained the pool ${all.length - won} of ${all.length}; finder paid ${won}`;
    head.append(name, " ", score);
    const how = document.createElement("p");
    how.className = "muted";
    how.textContent = `${set.how}. ${set.when}.`;
    row.append(head, how);
    for (const run of set.runs) {
      const strip = document.createElement("div");
      strip.className = "race-strip";
      const lab = document.createElement("span");
      lab.className = "race-run";
      lab.textContent = run.label;
      strip.append(lab);
      run.races.forEach((r, i) => {
        const label = `race ${i + 1}: ${r.winner === "finder" ? "finder won" : "thief won"}${r.first ? `, ${r.first === "claim" ? "claim" : "thief"} sent first` : ""}`;
        const cell = r.claim ? link(`${EXPLORER}/tx/${r.claim}`, "") : document.createElement("span");
        cell.className = "race-cell";
        cell.dataset.w = r.winner;
        cell.title = label;
        cell.setAttribute("aria-label", label);
        cell.textContent = r.winner === "finder" ? "F" : "T";
        strip.append(cell);
      });
      row.append(strip);
    }
    const note = document.createElement("p");
    note.className = "race-note";
    note.append(`${set.note} Source: `, link(`${REPO_URL}/blob/HEAD/${set.doc}#${set.anchor}`, set.source), ".");
    row.append(note);
    box.append(row);
  }
}

syncBar("left-num", "left-bar");
syncBar("right-num", "right-bar");
showRecorded(rec);
initRaceLine();
initOutcomeTable();
initRaces();
initSettings();
initFooter();
setButtons();
$("btn-attack").addEventListener("click", onAttack);
$("btn-freeze").addEventListener("click", onFreeze);
$("btn-steal").addEventListener("click", onSteal);
$("btn-replay").addEventListener("click", onReplay);
/** After a pair is ready from the "Try it live" panel, bring the two cards (and their buttons) back on screen. */
const toCards = (l: Live | undefined) => {
  if (l) $("pool-left").scrollIntoView({ behavior: "smooth", block: "center" });
};
$("btn-live").addEventListener("click", () => withBusy("btn-live", async () => toCards(await ensureLive())));
$("btn-own").addEventListener("click", () =>
  withBusy("btn-own", async () => {
    if (!live) toCards(await ensureLive({ own: true }));
    else if (await switchToOwn()) toCards(live);
  }),
);
// "Run it live on testnet →": go to the live panel, mark it for a moment and put the focus on its first button.
$("run-live").addEventListener("click", (e) => {
  e.preventDefault();
  const panel = $("live");
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
  panel.dataset.flash = "true";
  setTimeout(() => delete panel.dataset.flash, 1800);
  // The first button when it is on; else the panel itself (the live buttons are off until testnet answers).
  const first = $<HTMLButtonElement>("btn-live");
  (first.disabled ? panel : first).focus({ preventScroll: true });
  history.replaceState(null, "", "#live");
});
// The nav's "Replay" and the thumbnail start the same replay as the black button.
const startReplay = (e: Event) => {
  e.preventDefault();
  $("top").scrollIntoView({ behavior: "smooth", block: "start" });
  const b = $<HTMLButtonElement>("btn-replay");
  b.focus({ preventScroll: true });
  if (!b.disabled) b.click();
};
$("nav-replay").addEventListener("click", startReplay);
$("replay-thumb").addEventListener("click", startReplay);
initDots();
// "Open a transaction on the explorer": any link to a transaction on the explorer, opened by click, middle click or keyboard.
const onExplorer = (e: Event) => {
  const a = (e.target as Element | null)?.closest?.("a[href]");
  if (a && /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\//.test(a.getAttribute("href")!)) tryDone("explorer");
};
document.addEventListener("click", onExplorer);
document.addEventListener("auxclick", onExplorer);
void checkHealth();
