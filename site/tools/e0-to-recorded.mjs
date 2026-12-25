// Turn one E0 run (e0/runs/*.json) into the page's recorded-run file (src/data/recorded-e0.json). The page shows
// it at 0 s until deployments/canonical.json from the final code's canonical run replaces it.
// Run: node tools/e0-to-recorded.mjs e0/runs/<file>.json
import { readFileSync, writeFileSync } from "node:fs";
const r = JSON.parse(readFileSync(process.argv[2], "utf8"));
const s = Object.fromEntries(r.steps.map((x) => [x.name.split(":")[0].trim(), x]));
const by = (prefix) => r.steps.find((x) => x.name.startsWith(prefix));
const claim = by("click 2c");
const ev = (claim.events ?? []).find((e) => e.name === "claimed");
const out = {
  kind: "recorded",
  code: "spike round 3",
  codeNote: "spike code from 20 Dec; the final code's canonical run replaces this",
  date: r.started.slice(0, 10),
  time: r.started.slice(11, 16) + " UTC",
  explorer: "https://stellar.expert/explorer/testnet",
  pair: { protected: r.pair.protected, twin: r.pair.twin },
  twin: { before: by("pick").twinA, after: by("read twin after").twinA, thiefProfit: Number(by("read twin after").thiefProfit.toFixed(2)), tx: by("click 1").hash },
  simulated: { before: by("click 2a").simulatedBefore, after: by("click 2a").simulatedAfter },
  protected: { before: by("pick").protA, after: by("read pair after").protA, frozen: by("frozen probe after claim").frozen },
  claim: { tx: claim.hash, armTx: by("click 2b").hash, outcome: claim.value, lossBps: ev?.data?.loss_bps, paid: ev?.data?.paid, code: ev?.data?.code, frozen: ev?.data?.frozen, event: ev },
  terms: { bountyXlm: 50, bondXlm: 5, fullAtBps: 1000 },
  steal: { tx: by("click 3").hash, error: by("click 3").error?.replace(/^failed on-chain: /, "") ?? by("click 3").simError },
  waits: { freezeToResultMs: r.freezeToResultMs, armMs: by("click 2b").ms, ledgerWaitMs: by("wait one ledger").ms, claimMs: claim.ms, twinMs: by("click 1").ms },
};
writeFileSync("src/data/recorded-e0.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
