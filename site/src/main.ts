// Break Glass site: the page. The recorded run is on screen at 0 s with no network call; "Try it live" runs the
// same three steps on testnet with throwaway keys made in this tab. All chain access goes through ./chain.ts.
import "@fontsource/sora/600.css";
import "@fontsource/sora/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "./style.css";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { Chain, randomBytes, toJson, units, type PairState, type StealPrep, type TxResult } from "./chain";
import { DEFAULT_RPC, loadDeployment, type Pair } from "./config";
import { recordedRun, type RecordedRun } from "./recorded";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const xlm = (stroops: string | bigint | number) => Number(stroops) / 1e7;
const WAIT_BUDGET_MS = 30_000;

/** For the smoke tests: what the page is doing, and the measured waits. */
const probe: any = { phase: "recorded", timings: {}, errors: [] };
(window as any).__bg = probe;

let rpcUrl = localStorage.getItem("bg.rpc") || DEFAULT_RPC;
let deployment = loadDeployment(rpcUrl);
let chain = new Chain(deployment);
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
  const ai = active === "all" ? order.length : active === "none" ? -1 : order.indexOf(active);
  document.querySelectorAll<HTMLElement>("#progress li").forEach((li, i) => {
    li.dataset.s = ai === -1 ? "" : i < ai ? "done" : i === ai ? (active === "result" ? "done" : "active") : "";
  });
}

function link(href: string, text: string) {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = text;
  a.target = "_blank";
  a.rel = "noopener";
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
  bondXlm: number;
  frozen: boolean;
  explorer: string;
  claimTx?: string;
  armTx?: string;
  pool: string;
  raw: any;
};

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
    $("r-why").textContent = `The attack took ${took}% of the pool's TUSDC and none of its TBLND. TUSDC is 20% of this pool by weight, so one pool share lost ${pct}% of its value: (${fmt(after)} ÷ ${fmt(before, 0)})^0.2 = ${share.toFixed(3)}. Measured on-chain: ${v.lossBps} basis points. The reward is sized on that ${pct}%.`;
  } else {
    $("r-why").textContent = `One pool share lost ${pct}% of its value (${v.lossBps} basis points, measured on-chain). The reward is sized on that number.`;
  }
  const paid = xlm(v.paidStroops);
  $("r-paid").textContent = `${fmt(paid)} of ${fmt(v.bountyXlm, 0)} XLM: ${fmt(v.bountyXlm, 0)} × ${(v.lossBps / 100).toFixed(2)}% ÷ ${v.fullAtBps / 100}% (this pool pays the full reward at a ${v.fullAtBps / 100}% loss). The ${fmt(v.bondXlm, 0)} XLM deposit went back to the finder.`;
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
  $("left-sub").textContent = `was ${fmt(r.twin.before)} · thief +${fmt(r.twin.thiefProfit)} TUSDC`;
  $("left-note").replaceChildren(...(r.twin.tx ? [link(`${r.explorer}/tx/${r.twin.tx}`, "The attack, for real (recorded)")] : []));
  $("pool-right").dataset.state = r.protected.frozen ? "frozen" : "idle";
  $("right-num").textContent = fmt(r.protected.after);
  $("right-sub").textContent = `was ${fmt(r.protected.before)} · still ${fmt(r.protected.after)}`;
  $("right-note").textContent = `Recorded: ${fmt(xlm(r.claim.paid))} XLM paid to the finder.`;
  setProgress("all");
  $("timer").textContent = r.waits?.freezeToResultMs ? `Recorded: "Freeze and claim" to result in ${(r.waits.freezeToResultMs / 1000).toFixed(1)} s.` : "";
  renderResult({
    title: `Result (recorded run, ${r.date}, ${r.code === "final" ? "final code" : "spike code"})`,
    simBefore: r.simulated?.before,
    simAfter: r.simulated?.after ?? (r.code !== "final" ? r.twin.after : undefined),
    realAfter: r.protected.after,
    lossBps: r.claim.lossBps,
    paidStroops: r.claim.paid,
    bountyXlm: r.terms.bountyXlm,
    fullAtBps: r.terms.fullAtBps,
    bondXlm: r.terms.bondXlm,
    frozen: r.protected.frozen,
    explorer: r.explorer,
    claimTx: r.claim.tx,
    armTx: r.claim.armTx,
    pool: r.pair.protected,
    raw: r.claim.event ?? r.claim,
  });
  if (r.steal) renderSteal(r.explorer, r.steal.tx, r.steal.error);
}

// ---------- health ----------
async function checkHealth() {
  const el = $("health");
  el.dataset.state = "checking";
  $("health-text").textContent = "Checking Stellar testnet…";
  $("health-source").textContent = `Contracts: ${deployment.source}${deployment.date ? `, ${deployment.date}` : ""} · ${deployment.pairs.length} spare pool pairs`;
  try {
    const h = await chain.health();
    el.dataset.state = h.state;
    const lead: Record<string, string> = {
      OK: "Testnet is up.",
      EXPIRING: "Testnet is up, but the demo contracts expire soon.",
      ARCHIVED: "Some demo contracts are archived. The live run may fail; the recorded run below needs no network.",
      RESET: "Testnet was reset. Watch the recorded run below, or run ./deploy.sh to rebuild everything.",
      RPC_DOWN: "Testnet is not reachable right now. The recorded run below needs no network.",
    };
    $("health-text").textContent = `${lead[h.state]} ${h.detail}`;
    probe.health = h;
    return h;
  } catch (e: any) {
    el.dataset.state = "RPC_DOWN";
    $("health-text").textContent = `Testnet is not reachable right now. The recorded run below needs no network. (${String(e?.message ?? e).slice(0, 80)})`;
    probe.health = { state: "RPC_DOWN" };
  }
}

// ---------- live ----------
type Live = { finder: Keypair; thief: Keypair; pair: Pair; state: PairState; wasm: Uint8Array; prep?: StealPrep; twinDone?: boolean; claimed?: boolean; armed?: boolean; stolen?: boolean };
let live: Live | undefined;
let setupPromise: Promise<Live | undefined> | undefined;
const usedPairs = new Set<string>();
let pastedSecret = "";
let busy = false;

/** One status line, shown in the stage (where the buttons are) and in the "Try it live" panel. */
function liveLine(text: string, tone: "busy" | "bad" | "good" | "" = "") {
  for (const id of ["live-line", "stage-line"]) {
    const el = $(id);
    el.textContent = text;
    el.dataset.tone = tone;
  }
  $("live-status").hidden = false;
}

function setButtons() {
  const ready = !busy;
  $<HTMLButtonElement>("btn-attack").disabled = !ready || !!live?.twinDone;
  $<HTMLButtonElement>("btn-freeze").disabled = !ready || !!live?.claimed;
  $<HTMLButtonElement>("btn-steal").disabled = !ready || !live?.claimed || !!live?.stolen;
  $<HTMLButtonElement>("btn-live").disabled = !ready || !!live;
}

function showLivePair(l: Live) {
  const m = $("mode-line");
  m.dataset.mode = "live";
  m.textContent = `Live on testnet, now · pool pair ${l.pair.id}`;
  $("pool-left").dataset.state = "idle";
  $("left-num").textContent = fmt(units(l.state.twinA));
  $("left-sub").textContent = "in the pool";
  $("left-note").replaceChildren(link(`${deployment.explorer}/contract/${l.pair.twin}`, "This pool on the explorer"));
  $("pool-right").dataset.state = "idle";
  $("right-num").textContent = fmt(units(l.state.protA));
  $("right-sub").textContent = "in the pool";
  $("right-note").replaceChildren(link(`${deployment.explorer}/contract/${l.pair.protected}`, "This pool on the explorer"));
  $("result").hidden = true;
  $("steal").hidden = true;
  setProgress("none");
  $("timer").textContent = "";
  $("k-pair").textContent = `no protection ${short(l.pair.twin)} · protected ${short(l.pair.protected)}`;
}

async function pickFreshPair(): Promise<{ pair: Pair; state: PairState } | undefined> {
  return chain.pickPair(usedPairs, (p, ok) => {
    if (!ok) usedPairs.add(p.id);
  });
}

function ensureLive(): Promise<Live | undefined> {
  if (live) return Promise.resolve(live);
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    const t0 = performance.now();
    probe.phase = "setup";
    $("live-status").hidden = false;
    // The pair check and the attack's code do not need keys: run them while the keys are funded.
    const pairP = pickFreshPair().then((p) => ((probe.timings.pickMs = Math.round(performance.now() - t0)), p));
    const wasmP = fetch(deployment.exploitWasm).then(async (r) => new Uint8Array(await r.arrayBuffer()));
    pairP.catch(() => undefined);
    wasmP.catch(() => undefined);
    try {
      let finder: Keypair;
      if (pastedSecret) {
        finder = Keypair.fromSecret(pastedSecret);
        $("k-finder").textContent = finder.publicKey();
        liveLine("Checking your key's balance…", "busy");
        const bal = await chain.xlmBalance(finder.publicKey());
        if (bal < 80n * 10_000_000n) throw new Error(`Your key holds ${fmt(Number(bal) / 1e7)} XLM on testnet; it needs at least 80.`);
      } else {
        finder = Keypair.random();
        $("k-finder").textContent = finder.publicKey();
        liveLine("Asking Friendbot for testnet XLM…", "busy");
        const tf = performance.now();
        await chain.friendbot(finder.publicKey(), (attempt, waitMs, why) => {
          liveLine(`Friendbot is busy (${why}). Trying again in ${Math.round(waitMs / 1000)} s (try ${attempt + 1} of 6).`, "busy");
          probe.friendbotBusy = (probe.friendbotBusy ?? 0) + 1;
        });
        probe.timings.friendbotMs = Math.round(performance.now() - tf);
      }
      const thief = Keypair.random();
      $("k-thief").textContent = thief.publicKey();
      liveLine("Making the thief's account…", "busy");
      const ca = await chain.createAccount(finder, thief.publicKey(), pastedSecret ? "40" : "100");
      probe.timings.createThiefMs = Math.round(ca.ms);
      if (!ca.ok) throw new Error(`could not create the thief's account: ${ca.error}`);
      liveLine("Picking a fresh pair of pools…", "busy");
      const picked = await pairP;
      if (!picked) {
        liveLine("No spare pool pair is left right now. The recorded run above shows the result; ./run.sh in the repository runs it yourself.", "bad");
        probe.phase = "no-pairs";
        return undefined;
      }
      usedPairs.add(picked.pair.id);
      const wasm = await wasmP;
      live = { finder, thief, pair: picked.pair, state: picked.state, wasm };
      probe.timings.setupMs = Math.round(performance.now() - t0);
      probe.pair = picked.pair.id;
      probe.phase = "ready";
      showLivePair(live);
      liveLine(`Ready in ${(probe.timings.setupMs / 1000).toFixed(1)} s. Both pools hold ${fmt(units(picked.state.twinA))} TUSDC.`, "good");
      return live;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      probe.errors.push(msg);
      probe.phase = "setup-failed";
      liveLine(/Friendbot/.test(msg) ? "Friendbot is busy. Paste a funded testnet key in Settings and try again, or watch the recorded run above." : `Could not start: ${msg}`, "bad");
      setupPromise = undefined;
      return undefined;
    }
  })();
  return setupPromise;
}

/** Errors that mean someone else used this pair first. */
const pairTaken = (e?: string) => /#21\b|#3\b|#22\b|ExistingValue|already exists|#24\b/.test(e ?? "");

async function switchPair(reason: string): Promise<boolean> {
  if (!live) return false;
  usedPairs.add(live.pair.id);
  const picked = await pickFreshPair();
  if (!picked) {
    liveLine("No spare pool pair is left right now. The recorded run above shows the result.", "bad");
    return false;
  }
  usedPairs.add(picked.pair.id);
  live = { ...live, pair: picked.pair, state: picked.state, prep: undefined, twinDone: false, claimed: false, armed: false, stolen: false };
  probe.pair = picked.pair.id;
  showLivePair(live);
  liveLine(`${reason} Switched to a fresh pair of pools.`, "busy");
  return true;
}

async function withBusy(btn: string, f: () => Promise<void>) {
  if (busy) return;
  busy = true;
  $(btn).setAttribute("aria-busy", "true");
  setButtons();
  try {
    await f();
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    probe.errors.push(msg);
    liveLine(`Something failed: ${msg}`, "bad");
  } finally {
    busy = false;
    $(btn).removeAttribute("aria-busy");
    setButtons();
  }
}

async function onAttack() {
  await withBusy("btn-attack", async () => {
    const l = await ensureLive();
    if (!l) return;
    liveLine("The thief is running the August attack on the unprotected pool, for real…", "busy");
    let r = await chain.runTwinAttack(l.thief, l.pair, l.wasm);
    if (!r.ok && pairTaken(r.error) && (await switchPair("Someone else just used that pool."))) r = await chain.runTwinAttack(live!.thief, live!.pair, live!.wasm);
    probe.timings.twinMs = Math.round(r.ms);
    if (!r.ok) throw new Error(`the attack did not go through: ${r.error}`);
    const s = await chain.readPair(live!.pair);
    live!.twinDone = true;
    $("pool-left").dataset.state = "drained";
    animateNumber($("left-num"), units(live!.state.twinA), units(s.twinA));
    $("left-sub").textContent = `was ${fmt(units(live!.state.twinA))} · thief +${fmt(units(s.twinThiefCapital) - 2000)} TUSDC`;
    $("left-note").replaceChildren(link(chain.explorerTx(r.hash!), "The attack, for real"));
    probe.twin = { hash: r.hash, after: units(s.twinA) };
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
      liveLine("Freezing the pool: the finder posts the 5 XLM deposit and the hash of the attack…", "busy");
      // Before the freeze: what this attack would do to this pool (simulated, nothing sent). Also keeps the
      // thief's ready-made transaction for "Now try to steal it".
      let prep = await chain.prepareSteal(live!.thief, live!.pair, live!.wasm);
      let salt = randomBytes(32);
      let arm: TxResult = await chain.arm(live!.finder, live!.pair, chain.commitment(live!.finder.publicKey(), live!.pair.protected, live!.wasm, salt));
      if (!arm.ok && pairTaken(arm.error) && (await switchPair("Someone else just froze that pool."))) {
        setProgress("freeze");
        prep = await chain.prepareSteal(live!.thief, live!.pair, live!.wasm);
        salt = randomBytes(32);
        arm = await chain.arm(live!.finder, live!.pair, chain.commitment(live!.finder.publicKey(), live!.pair.protected, live!.wasm, salt));
      }
      if (!arm.ok) throw new Error(`the freeze did not go through: ${arm.error}`);
      const l = live!;
      l.prep = prep;
      l.armed = true;
      probe.timings.armMs = Math.round(arm.ms);
      $("pool-right").dataset.state = "frozen";
      $("right-sub").textContent = "frozen: trading stopped, withdrawals still work";
      setProgress("wait");
      liveLine("Pool frozen. Waiting one block before the attack is revealed…", "busy");
      const tw = performance.now();
      await chain.waitForLedger(arm.ledger! + 1);
      probe.timings.ledgerWaitMs = Math.round(performance.now() - tw);
      setProgress("copy");
      liveLine("Running the attack on a throwaway copy of the live pool…", "busy");
      const claim = await chain.claimArmed(l.finder, l.pair, l.wasm, salt);
      probe.timings.claimMs = Math.round(claim.ms);
      if (!claim.ok) throw new Error(`the claim did not go through: ${claim.error}`);
      const total = performance.now() - t0;
      probe.timings.freezeToResultMs = Math.round(total);
      setProgress("result");
      clearInterval(tick);
      $("timer").textContent = `"Freeze and claim" to result: ${(total / 1000).toFixed(1)} s (budget ${WAIT_BUDGET_MS / 1000} s). Freeze ${(arm.ms / 1000).toFixed(1)} s · one block ${(probe.timings.ledgerWaitMs / 1000).toFixed(1)} s · claim ${(claim.ms / 1000).toFixed(1)} s.`;
      const ev = claim.events?.find((e) => e.name === "claimed");
      const v = claim.value;
      const paid = Array.isArray(v) && v[0] === "Paid";
      const s = await chain.readPair(l.pair);
      const frozen = (await chain.isFrozen(l.pair.protected, l.finder.publicKey())).frozen;
      l.claimed = true;
      probe.claim = { hash: claim.hash, value: v, event: ev?.data, frozen, protA: units(s.protA) };
      $("right-num").textContent = fmt(units(s.protA));
      $("right-sub").textContent = `was ${fmt(units(l.state.protA))} · still ${fmt(units(s.protA))}`;
      $("right-note").textContent = paid ? `${fmt(xlm(v[1]))} XLM paid to the finder.` : `Not paid: ${toJson(v)}`;
      if (!paid) {
        liveLine(`The claim was not paid: ${toJson(v)}.`, "bad");
        return;
      }
      renderResult({
        title: "Result (live, just now)",
        simBefore: prep.ok ? units(prep.simulatedBefore) : undefined,
        simAfter: prep.ok ? units(prep.simulatedAfter) : undefined,
        realAfter: units(s.protA),
        lossBps: Number(v[2]),
        paidStroops: String(v[1]),
        bountyXlm: deployment.terms.bountyXlm,
        fullAtBps: deployment.terms.fullAtBps,
        bondXlm: deployment.terms.bondXlm,
        frozen,
        explorer: deployment.explorer,
        claimTx: claim.hash,
        armTx: arm.hash,
        pool: l.pair.protected,
        raw: { event: ev, result: v, writeBytes: { simulated: claim.simWriteBytes, pad: claim.writePad } },
      });
      liveLine(`Paid ${fmt(xlm(v[1]))} XLM, and the pool kept every token. Now let the thief try.`, "good");
    } finally {
      clearInterval(tick);
    }
  });
}

async function onSteal() {
  await withBusy("btn-steal", async () => {
    const l = live;
    if (!l?.prep || !l.claimed) return;
    liveLine("The thief sends the same attack, for real, to the frozen pool…", "busy");
    const r = await chain.steal(l.thief, l.pair, l.prep, l.wasm);
    probe.timings.stealMs = Math.round(r.ms);
    l.stolen = true;
    probe.steal = { ok: r.ok, hash: r.hash, error: r.error, simError: r.simError };
    if (r.ok) {
      liveLine("Unexpected: the thief's transaction went through.", "bad");
      return;
    }
    const err = (r.error ?? "").replace(/^failed on-chain:?\s*/, "") || r.simError;
    renderSteal(deployment.explorer, r.hash, err);
    const s = await chain.readPair(l.pair);
    $("right-num").textContent = fmt(units(s.protA));
    liveLine(`Refused. The protected pool still holds ${fmt(units(s.protA))} TUSDC.`, "good");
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
    pastedSecret = secret;
    const url = rpc.value.trim() || DEFAULT_RPC;
    if (url !== rpcUrl) {
      rpcUrl = url;
      if (url === DEFAULT_RPC) localStorage.removeItem("bg.rpc");
      else localStorage.setItem("bg.rpc", url);
      deployment = loadDeployment(rpcUrl);
      chain = new Chain(deployment);
      void checkHealth();
    }
    msg.textContent = `Saved.${secret ? " Your key will be the finder." : ""}${live ? " Reload the page to start over with these settings." : ""}`;
  });
}

function initFooter() {
  const c = deployment.contracts;
  const f = $("foot-ids");
  f.append(`Contracts (${deployment.source}): `);
  f.append(link(chain.explorerContract(c.registry), `Registry ${short(c.registry)}`), " · ");
  f.append(link(chain.explorerContract(c.sandbox), `Sandbox ${short(c.sandbox)}`), " · ");
  f.append(link(chain.explorerContract(c.runner), `Runner ${short(c.runner)}`));
}

showRecorded(rec);
initSettings();
initFooter();
setButtons();
$("btn-attack").addEventListener("click", onAttack);
$("btn-freeze").addEventListener("click", onFreeze);
$("btn-steal").addEventListener("click", onSteal);
$("btn-live").addEventListener("click", () => withBusy("btn-live", async () => void (await ensureLive())));
void checkHealth();
