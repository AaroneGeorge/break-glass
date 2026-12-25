// E0 (throwaway): the whole browser path in one run, with timings. Playwright reads window.__e0.
import { Keypair } from "@stellar/stellar-sdk";
import { Chain, randomBytes, toJson, units } from "./chain";
import { loadDeployment } from "./config";

const logEl = document.getElementById("log")!;
const out: any = { steps: [] as any[], ok: false };
(window as any).__e0 = out;
const log = (s: string) => (logEl.textContent += s + "\n");
const t = performance.now.bind(performance);

async function step<T>(name: string, f: () => Promise<T>, summary?: (v: T) => any): Promise<T> {
  const t0 = t();
  try {
    const v = await f();
    const ms = Math.round(t() - t0);
    const s = summary ? summary(v) : undefined;
    out.steps.push({ name, ms, ok: true, ...(s ?? {}) });
    log(`ok   ${name.padEnd(38)} ${String(ms).padStart(6)} ms ${s ? toJson(s) : ""}`);
    return v;
  } catch (e: any) {
    out.steps.push({ name, ms: Math.round(t() - t0), ok: false, error: String(e?.message ?? e) });
    log(`FAIL ${name} ${e?.message ?? e}`);
    throw e;
  }
}

async function run() {
  out.started = new Date().toISOString();
  out.userAgent = navigator.userAgent;
  const d = await step("load deployment", async () => loadDeployment(new URLSearchParams(location.search).get("rpc") ?? undefined), (d) => ({ source: d.source, pairs: d.pairs.length, rpc: d.rpcUrl }));
  const chain = new Chain(d);
  await step("health", () => chain.health(), (h) => h);
  const finder = Keypair.random();
  const thief = Keypair.random();
  out.keys = { finder: finder.publicKey(), thief: thief.publicKey() };
  await step("friendbot (finder)", () => chain.friendbot(finder.publicKey(), (a, w, why) => log(`     friendbot busy (${why}), try ${a}, waiting ${w} ms`)));
  await step("create thief account (classic tx)", () => chain.createAccount(finder, thief.publicKey(), "100"), (r) => { if (!r.ok) throw new Error(r.error); return { hash: r.hash }; });
  const picked = await step("pick an untouched spare pair", () => chain.pickPair(), (p) => { if (!p) throw new Error("no spare pair left"); return { pair: p.pair.id, twinA: units(p.state.twinA), protA: units(p.state.protA) }; });
  const pair = picked!.pair;
  out.pair = pair;
  const wasm = await step("fetch exploit wasm", async () => new Uint8Array(await (await fetch(d.exploitWasm)).arrayBuffer()), (w) => ({ bytes: w.length }));

  const twin = await step("click 1: attack on the unprotected twin", () => chain.runTwinAttack(thief, pair, wasm), (r) => { if (!r.ok) throw new Error(r.error); return { hash: r.hash, ledger: r.ledger }; });
  const afterTwin = await step("read twin after", () => chain.readPair(pair), (s) => ({ twinA: units(s.twinA), twinB: units(s.twinB), thiefProfit: units(s.twinThiefCapital) - 2000 }));

  const tFreeze = t();
  const prep = await step("click 2a: simulate thief on protected (before freeze)", () => chain.prepareSteal(thief, pair, wasm), (p) => { if (!p.ok) throw new Error(p.error); return { simulatedBefore: units(p.simulatedBefore), simulatedAfter: units(p.simulatedAfter) }; });
  const salt = randomBytes(32);
  const commitment = chain.commitment(finder.publicKey(), pair.protected, wasm, salt);
  const arm = await step("click 2b: arm (bond, freeze)", () => chain.arm(finder, pair, commitment), (r) => { if (!r.ok) throw new Error(r.error); return { hash: r.hash, ledger: r.ledger, until: r.value, events: r.events?.map((e) => e.name) }; });
  const frozenAfterArm = await step("frozen probe after arm", () => chain.isFrozen(pair.protected, finder.publicKey()), (f) => f);
  await step("wait one ledger", () => chain.waitForLedger(arm.ledger! + 1), (l) => ({ ledger: l }));
  const claim = await step("click 2c: claim_armed (padded)", () => chain.claimArmed(finder, pair, wasm, salt), (r) => { if (!r.ok) throw new Error(r.error); return { hash: r.hash, ledger: r.ledger, value: r.value, simWriteBytes: r.simWriteBytes, writePad: r.writePad, events: r.events }; });
  out.freezeToResultMs = Math.round(t() - tFreeze);
  log(`     freeze-and-claim to result: ${out.freezeToResultMs} ms`);
  const after = await step("read pair after claim", () => chain.readPair(pair), (s) => ({ protA: units(s.protA), protB: units(s.protB), paid: s.paid, armed: s.armed }));
  const fr = await step("frozen probe after claim", () => chain.isFrozen(pair.protected, finder.publicKey()), (f) => f);
  const steal = await step("click 3: thief sends the same attack on the frozen pool", () => chain.steal(thief, pair, prep, wasm), (r) => ({ ok: r.ok, hash: r.hash, error: r.error, simError: r.simError }));
  out.ok = claim.ok && Array.isArray(claim.value) && claim.value[0] === "Paid" && fr.frozen && !steal.ok && !!steal.hash && after.protA === picked!.state.protA && afterTwin.twinA < picked!.state.twinA && frozenAfterArm.frozen;
  out.summary = { twin: twin.hash, arm: arm.hash, claim: claim.hash, steal: steal.hash, outcome: claim.value };
  log(`\nE0 ${out.ok ? "PASS" : "FAIL"}`);
  out.done = true;
}
document.getElementById("go")!.addEventListener("click", () => run().catch((e) => { out.error = String(e?.message ?? e); out.done = true; log(`\nE0 FAIL: ${out.error}`); }));
if (new URLSearchParams(location.search).has("auto")) document.getElementById("go")!.click();
