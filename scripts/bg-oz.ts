// The OZ vault story on testnet: Break Glass on a share vault built on OpenZeppelin Stellar Contracts' Pausable
// (contracts/examples/oz-vault), with the Guard holding the vault's narrow `pauser` role.
//
//   twin      bg_exploit_oz_vault runs FOR REAL on the unprotected twin: a 1 TUSDC deposit takes the whole vault
//   protect   probe (paid, 10000 bps; normal use 1002), arm (bond, paused at once through OZ Pausable),
//             claim_armed -> paid, still paused, balance unchanged, bond back; the thief's run, signed before the
//             arm, refused with OpenZeppelin's EnforcedPause (#1000)
//
// Modes:
//   (default)    a fresh stack and one OZ pair from the Wasm given (built, or --prebuilt by hash): ./run.sh --oz
//   --published  the published pair (deployments/testnet.json oz.pairs, --pair oz-1 by default; each pair can be
//                used once) and the evidence file deployments/evidence/oz-vault-<date>.json
// Only deterministic outcomes are asserted. Output: target/runs/oz-<stamp>.json and .md.
// Usage: node sdk/dist/scripts/bg-oz.js [--published [--pair oz-1]] [--prebuilt]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { BreakGlass, FriendbotBusyError, units, type DeployedPair } from "../sdk/src/index.js";
import {
  Book,
  COMET,
  DEMO_WASM,
  OZ,
  OZ_WASM,
  PRODUCT_WASM,
  XLM,
  demoTerms,
  deployStack,
  ensureFunded,
  fetchPrebuilt,
  gitCommit,
  keyMode,
  loadDeployment,
  ozPair,
  ozStory,
  readWasm,
  repoRoot,
  setupOzKit,
  sha256Hex,
  wasmSource,
  writeJson,
  type OzKit,
  type Stack,
} from "../sdk/src/node/index.js";
import { sha256 } from "../sdk/src/util.js";

const { values: o } = parseArgs({ options: { published: { type: "boolean", default: false }, pair: { type: "string", default: "oz-1" }, prebuilt: { type: "boolean", default: false } } });
const ROOT = repoRoot();

type Check = { section: string; what: string; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (section: string, what: string, pass: boolean, detail: string) => {
  checks.push({ section, what, pass, detail });
  console.log(`   ${pass ? "PASS" : "FAIL"} ${what}: ${detail}`);
};

async function main() {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const lap = (k: string, since: number) => (timings[k] = Math.round((Date.now() - since) / 100) / 10);
  const bg = new BreakGlass({ rpcUrl: process.env.RPC_URL });
  const book = new Book();
  console.log(`RPC ${bg.rpcUrl}; keys from ${keyMode() === "stellar" ? "the stellar CLI (bg-* identities)" : "memory (throwaway, BG_KEYS=ephemeral)"}; ${o.published ? `published pair ${o.pair}` : "fresh stack"}`);
  const tk = Date.now();
  const [owner, finder, whitehat, thief] = await Promise.all(["bg-owner", "bg-alice", "bg-whitehat", "bg-thief"].map((a) => ensureFunded(bg, a)));
  bg.viewSource = owner.publicKey();
  lap("keys", tk);
  const docHash = sha256(new Uint8Array(readFileSync(join(ROOT, "docs/bounty-terms.md"))));
  const terms = { ...demoTerms(docHash), bounty: BigInt(OZ.bountyXlm) * XLM };

  let s: Stack;
  let kit: OzKit;
  let pair: DeployedPair;
  let wasm: Record<string, Uint8Array>;
  const tw = Date.now();
  if (o.published) {
    const d = loadDeployment();
    if (!d.oz) throw new Error("deployments/testnet.json has no oz section: run ./deploy.sh first");
    const p = d.oz.pairs.find((x) => x.id === o.pair);
    if (!p) throw new Error(`no OZ pair ${o.pair} in deployments/testnet.json`);
    const src = o.prebuilt ? await fetchPrebuilt(bg, { exploit_oz_vault: d.wasmSha256.exploit_oz_vault, exploit_oz_normal: d.wasmSha256.exploit_oz_normal }, ROOT) : wasmSource(ROOT, "build");
    wasm = Object.fromEntries(["exploit_oz_vault", "exploit_oz_normal"].map((n) => [n, readWasm(src, n)]));
    if (sha256Hex(wasm.exploit_oz_vault) !== d.oz.exploitSha256) throw new Error("the built exploit_oz_vault differs from the deployment's (its funded in-claim address is for that Wasm): rebuild at the deployment's commit or use --prebuilt");
    const c = d.contracts;
    s = { owner: d.owner, xlm: c.xlm, tusdc: c.tusdc, tblnd: c.tblnd, launcher: c.launcher, factory: c.factory, registry: c.registry, sandbox: c.sandbox, cometkit: c.cometkit, runner: c.runner, hashes: d.wasmSha256, txs: d.deployTxs ?? {} };
    const k = new BreakGlass({ rpcUrl: bg.rpcUrl, passphrase: bg.passphrase, registry: d.oz.registry, viewSource: owner.publicKey() });
    kit = { registry: d.oz.registry, sandbox: d.oz.sandbox, exploitAddress: d.oz.exploitAddress, normalAddress: await k.exploitAddress(wasm.exploit_oz_normal), bg: k, txs: d.oz.kitTxs ?? {} };
    const reg = await k.registration(p.protected);
    const [twinA] = await bg.sacBalances([{ token: c.tusdc, holder: p.twin }]);
    if (!reg || reg.paid || (await k.armOf(p.protected)) || twinA !== BigInt(OZ.seedTusdc) * 10_000_000n) throw new Error(`OZ pair ${o.pair} was used already (paid, armed or twin drained): pick another with --pair`);
    pair = p;
    lap("load", tw);
  } else {
    const names = [...PRODUCT_WASM, ...DEMO_WASM, ...OZ_WASM, COMET];
    let src = wasmSource(ROOT, "build");
    if (o.prebuilt) {
      const d = loadDeployment();
      const want = Object.fromEntries(names.map((n) => [n, d.wasmSha256[n]]));
      if (Object.values(want).some((h) => !h)) throw new Error("deployments/testnet.json lacks an OZ Wasm hash; the prebuilt path needs a deploy.sh deployment with OZ pairs");
      src = await fetchPrebuilt(bg, want, ROOT, (x) => console.log(`   ${x}`));
    }
    wasm = Object.fromEntries(names.map((n) => [n, readWasm(src, n)]));
    lap("wasm", tw);
    console.log("\n== stack: tokens, code, Launcher, KitFactory, kit, CometKit, Runner; then the OZ vault kit and one pair");
    const ts = Date.now();
    s = await deployStack(bg, owner, wasm, book);
    kit = await setupOzKit(bg, s, owner, { exploit: wasm.exploit_oz_vault, normal: wasm.exploit_oz_normal }, book);
    pair = await ozPair(bg, s, kit, owner, terms, { vault: s.hashes.oz_vault, verifier: s.hashes.verifier_vault }, book, "oz");
    lap("stack", ts);
  }

  console.log(`\n== oz: the vault's own bug, for real on the twin; freeze first on the protected vault (${pair.protected})`);
  const tr = Date.now();
  const r = await ozStory(bg, s, kit, pair, { finder, whitehat, thief }, { exploit: wasm.exploit_oz_vault, normal: wasm.exploit_oz_normal }, terms, book, check);
  lap("story", tr);
  timings.freezeToResult = r.timings.freezeToResult;
  timings.total = Math.round((Date.now() - t0) / 100) / 10;

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const failed = checks.filter((c) => !c.pass);
  const result = { date: new Date().toISOString(), commit: gitCommit(ROOT), mode: { published: o.published, pair: o.published ? o.pair : "fresh", prebuilt: o.prebuilt, keys: keyMode() }, rpcUrl: bg.rpcUrl, stack: s, kit: { registry: kit.registry, sandbox: kit.sandbox, exploitAddress: kit.exploitAddress, txs: kit.txs }, pair, ...r, timings, checks, rows: book.rows, feesXlm: units(book.fees()) };
  writeJson(join(ROOT, `target/runs/oz-${stamp}.json`), result);
  const link = (h?: string) => (h ? `[${h.slice(0, 10)}...](${bg.explorerTx(h)})` : "-");
  const md = [
    `# Break Glass OZ vault run ${result.date}`,
    "",
    `Commit ${result.commit ?? "?"}; ${o.published ? `published pair ${o.pair}` : "fresh stack"}; total ${timings.total} s; fees ${result.feesXlm} XLM.`,
    "",
    "| check | result | detail |",
    "|---|---|---|",
    ...checks.map((c) => `| ${c.what} | ${c.pass ? "PASS" : "FAIL"} | ${c.detail.replace(/\|/g, "/")} |`),
    "",
    "| step | actor | call | result | tx | s |",
    "|---|---|---|---|---|---|",
    ...book.rows.map((x) => `| ${x.step} | ${x.actor} | ${x.what} | ${x.ok ? "ok" : x.error?.replace(/\|/g, "/")} | ${link(x.hash)} | ${(x.ms / 1000).toFixed(1)} |`),
  ].join("\n");
  writeFileSync(join(ROOT, `target/runs/oz-${stamp}.md`), md + "\n");

  if (o.published) {
    const d = loadDeployment();
    const ev = {
      about:
        "Break Glass on a share vault built on OpenZeppelin Stellar Contracts' Pausable and Ownable (contracts/examples/oz-vault), on the published testnet deployment: the vault's planted bug drains the unprotected twin for real; on the protected vault the Guard holds the narrow pauser role, the finder arms (paused at once), the claim is paid by the loss and the vault stays paused; the thief's run, signed before the arm, is refused with OpenZeppelin's EnforcedPause (#1000). Every hash links to stellar.expert.",
      date: result.date,
      commit: result.commit,
      deployment: { commit: d.commit, date: d.date, file: "deployments/testnet.json", ozRegistry: d.oz!.registry, ozSandbox: d.oz!.sandbox },
      openzeppelin: { repo: "https://github.com/OpenZeppelin/stellar-contracts", rev: "bb10b0a51dd331e6cacb6adf7bf87b706e413a12", crates: ["stellar-contract-utils (Pausable)", "stellar-access (Ownable)", "stellar-macros (when_not_paused, only_owner)"], licence: "MIT" },
      guard: { freeze: "pause(__self)", unfreeze: "unpause(__self)", role: "pauser" },
      bug: "withdraw clamps the shares it burns to what the caller holds (burn = min(needed, held)) instead of refusing: one share withdraws the whole vault",
      wasmSha256: { oz_vault: d.wasmSha256.oz_vault, verifier_vault: d.wasmSha256.verifier_vault, exploit_oz_vault: d.wasmSha256.exploit_oz_vault, exploit_oz_normal: d.wasmSha256.exploit_oz_normal, guard: d.wasmSha256.guard, registry: d.wasmSha256.registry, sandbox: d.wasmSha256.sandbox },
      pair: { id: pair.id, vault: pair.protected, twin: pair.twin, guard: pair.guard, verifier: pair.verifier },
      terms: { bountyXlm: OZ.bountyXlm, bondXlm: Number(terms.bond / XLM), fullAtBps: terms.fullAtBps, minLossBps: terms.minLossBps, armWindow: terms.armWindow, seedTusdc: OZ.seedTusdc, capitalTusdc: OZ.capitalTusdc },
      deployTxs: { kit: d.oz!.kitTxs, pair: pair.txs },
      twin: r.twin,
      probe: r.probe,
      protected: r.protected,
      claim: r.claim,
      steal: r.steal,
      timings,
      checks,
      transactions: book.rows.filter((x) => x.hash).map((x) => ({ step: x.step, actor: x.actor, what: x.what, ok: x.ok, hash: x.hash, ledger: x.ledger, feeStroops: x.feeStroops, url: bg.explorerTx(x.hash!), error: x.error })),
      runReport: `target/runs/oz-${stamp}.md (not committed)`,
    };
    const out = join(ROOT, `deployments/evidence/oz-vault-${result.date.slice(0, 10)}.json`);
    writeJson(out, ev);
    console.log(`\nwrote ${out}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed; target/runs/oz-${stamp}.md; ${timings.total} s (${Object.entries(timings).map(([k, v]) => `${k} ${v}`).join(", ")})`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  if (e instanceof FriendbotBusyError) {
    console.error(`\nbg-oz: ${e.message}`);
    process.exit(3);
  }
  console.error(e);
  process.exit(1);
});
