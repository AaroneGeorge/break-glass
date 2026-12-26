// deploy.sh's driver: the whole testnet deployment from nothing, written to deployments/testnet.json.
//   stack     TUSDC/TBLND (classic assets of bg-owner as SACs), every Wasm, Launcher, KitFactory, the Comet kit,
//             CometKit (with a capital float for its attack runner), the Runner, funded in-claim exploit addresses
//   canonical one pair for the README and the canonical run (never handed to visitors)
//   spares    PAIRS spare pairs for the site (protected + twin, two funded Runner salts each), sent in parallel
//             from CHANNELS throwaway channel accounts with bg-owner's auth entries signed for them
//   drill     the DeFindex vault behind our Guard, on a second kit (skipped with a message if DeFindex is gone)
//   oz        OZ_PAIRS OzVault pairs (a share vault on OpenZeppelin Pausable with our Guard as its pauser, and an
//             unprotected twin) on a kit of their own, with registered bounties; the first is the one the README cites;
//             then ROLE_PAIRS OzRoleVault pairs on the same kit (OZ AccessControl, a has_role Guard granted `pauser`)
//   sdex      standing SDEX offers from the issuer, TUSDC and TBLND for XLM (sdk/src/node/faucet.ts SDEX_OFFERS), so
//             anyone can buy an exploit's capital (cli/bg faucet); kept or refreshed, never stacked, on a redeploy
//   ttl       every instance, code and data entry above extended to the network's maximum TTL (about 180 days)
// Cost: every fee charged, the escrow, deposits and TTL rent are summed into `cost`.
// Usage: node sdk/dist/scripts/bg-deploy.js [--pairs 30] [--channels 4] [--oz-pairs 3] [--role-pairs 1] [--prebuilt] [--no-drill] [--no-oz]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, Operation } from "@stellar/stellar-sdk";
import { BreakGlass, FriendbotBusyError, TESTNET, units, type DeployedPair, type Deployment } from "../sdk/src/index.js";
import {
  Book,
  CAPITAL,
  COMET,
  DEMO_TERMS,
  DEMO_WASM,
  DRILL_WASM,
  OZ,
  OZ_WASM,
  POOL_A,
  POOL_B,
  PRODUCT_WASM,
  XLM,
  defindexAlive,
  demoTerms,
  deploymentKeys,
  deploymentPath,
  deployStack,
  ensureFunded,
  ensureSellOffer,
  fetchPrebuilt,
  HORIZON_TESTNET,
  SDEX_OFFERS,
  type SdexOffer,
  gitCommit,

  loadDeployment,
  ozPair,
  ozRolePair,
  readWasm,
  repoRoot,
  setupDrill,
  setupOzKit,
  sha256Hex,
  sparePair,
  topUp,
  uploadIfMissing,
  wasmSource,
  writeJson,
} from "../sdk/src/node/index.js";
import { sha256 } from "../sdk/src/util.js";

const { values: o } = parseArgs({
  options: {
    pairs: { type: "string", default: process.env.PAIRS ?? "30" },
    channels: { type: "string", default: process.env.CHANNELS ?? "4" },
    prebuilt: { type: "boolean", default: false },
    "no-drill": { type: "boolean", default: false },
    "oz-pairs": { type: "string", default: process.env.OZ_PAIRS ?? "3" },
    "no-oz": { type: "boolean", default: false },
    "role-pairs": { type: "string", default: process.env.ROLE_PAIRS ?? "1" },
    out: { type: "string" },
  },
});
const PAIRS = Number(o.pairs);
const CHANNELS = Math.max(1, Math.min(Number(o.channels), PAIRS || 1));
const OZ_PAIRS = o["no-oz"] ? 0 : Number(o["oz-pairs"]);
const ROLE_PAIRS = OZ_PAIRS ? Number(o["role-pairs"]) : 0;
const ROOT = repoRoot();
const OUT = o.out ?? deploymentPath(ROOT);

async function main() {
  const t0 = Date.now();
  const bg = new BreakGlass({ rpcUrl: process.env.RPC_URL });
  const book = new Book();
  const startLedger = await bg.latestLedger();
  console.log(`deploy to ${bg.rpcUrl} at ledger ${startLedger}: ${PAIRS} spare pairs over ${CHANNELS} channels, ${OZ_PAIRS} OZ vault pairs, ${ROLE_PAIRS} OZ role vault pairs`);

  // ---------- keys and XLM ----------
  const owner = await ensureFunded(bg, "bg-owner");
  const finder = await ensureFunded(bg, "bg-whitehat");
  bg.viewSource = owner.publicKey();
  const need = BigInt(DEMO_TERMS.bountyXlm) * BigInt(PAIRS + 1) + BigInt(OZ.bountyXlm * (OZ_PAIRS + ROLE_PAIRS)) + 600n;
  await topUp(bg, owner, need, (s) => console.log(`   ${s}`));
  const xlm0 = await bg.xlmBalance(owner.publicKey());
  const finder0 = await bg.xlmBalance(finder.publicKey());

  // ---------- Wasm ----------
  const names = [...PRODUCT_WASM, ...DEMO_WASM, ...(o["no-drill"] ? [] : DRILL_WASM), ...(OZ_PAIRS ? OZ_WASM : []), COMET];
  let src = wasmSource(ROOT, "build");
  if (o.prebuilt) {
    const prev = loadDeployment(OUT);
    src = await fetchPrebuilt(bg, Object.fromEntries(names.map((n) => [n, prev.wasmSha256[n]])), ROOT, (s) => console.log(`   ${s}`));
  }
  const wasm: Record<string, Uint8Array> = Object.fromEntries(names.map((n) => [n, readWasm(src, n)]));
  const docBytes = new Uint8Array(readFileSync(join(ROOT, "docs/bounty-terms.md")));
  const docHash = sha256(docBytes);
  const terms = demoTerms(docHash);

  // ---------- stack ----------
  console.log("\n== stack");
  const tS = Date.now();
  const stackWasm = Object.fromEntries(Object.entries(wasm).filter(([k]) => !(DRILL_WASM as readonly string[]).includes(k)));
  const s = await deployStack(bg, owner, stackWasm, book);
  const inline: Record<string, string> = {};
  for (const nm of ["exploit_comet", "exploit_comet_one_round"]) {
    const f = await bg.fundExploit(owner, wasm[nm], s.tusdc, CAPITAL);
    book.add("fund", "owner", `fund ${nm}'s in-claim address (2,000 TUSDC)`, f);
    inline[nm] = f.address;
  }
  book.add("float", "owner", "fund CometKit's attack float (12 runs x 2,000 TUSDC)", await bg.transfer(owner, s.tusdc, s.cometkit, CAPITAL * 12n));
  const stackSecs = (Date.now() - tS) / 1000;

  // ---------- SDEX offers: anyone can buy TUSDC and TBLND for XLM (cli/bg faucet) ----------
  console.log("\n== SDEX offers");
  const offers: SdexOffer[] = [];
  for (const x of SDEX_OFFERS) {
    try {
      const f = await ensureSellOffer(bg, owner, x.code, x.amount, x.priceXlm, process.env.HORIZON_URL ?? HORIZON_TESTNET);
      offers.push(f);
      console.log(`   ${f.action} offer ${f.offerId}: sell ${f.amount} ${f.code} at ${f.priceXlm} XLM${f.tx ? ` (tx ${f.tx.slice(0, 10)})` : ""}`);
    } catch (e: any) {
      // Horizon lists the issuer's offers; without it no offer is placed (never a second one by mistake).
      console.log(`   SKIPPED ${x.code}: ${String(e?.message ?? e).slice(0, 160)}; cli/bg faucet has nothing to buy from until the next deploy`);
    }
  }

  // ---------- canonical and spare pairs ----------
  console.log("\n== canonical pair");
  const canonical = await sparePair(bg, s, owner, terms, book, "canonical");
  console.log(`\n== ${PAIRS} spare pairs`);
  const tP = Date.now();
  const channels: Keypair[] = [];
  if (PAIRS > 0 && CHANNELS > 1) {
    const ops = Array.from({ length: CHANNELS }, () => Keypair.random());
    book.add("chan", "owner", `create ${CHANNELS} channel accounts (20 XLM each)`, await bg.sendClassic(owner, ops.map((k) => Operation.createAccount({ destination: k.publicKey(), startingBalance: "20" }))));
    channels.push(...ops);
  } else channels.push(owner);
  const pairs: (DeployedPair | undefined)[] = new Array(PAIRS);
  let next = 0;
  await Promise.all(
    channels.map(async (ch) => {
      while (next < PAIRS) {
        const i = next++;
        for (let attempt = 1; ; attempt++) {
          try {
            pairs[i] = await sparePair(bg, s, owner, terms, book, `pair-${i + 1}`, ch);
            break;
          } catch (e: any) {
            if (attempt >= 3) throw e;
            console.log(`   pair-${i + 1}: retry ${attempt} after ${String(e?.message ?? e).slice(0, 120)}`);
          }
        }
      }
    }),
  );
  if (channels[0] !== owner) book.add("chan", "owner", "merge the channel accounts back", await mergeAll(bg, channels, owner));
  const pairSecs = (Date.now() - tP) / 1000;

  // ---------- DeFindex drill ----------
  let defindex: Deployment["defindex"];
  if (!o["no-drill"]) {
    console.log("\n== DeFindex drill");
    if (!(await defindexAlive(bg))) console.log("   SKIPPED: DeFindex's testnet factory or XLM strategy is gone; the drill stays as dated history in docs/spike/RESULTS.md");
    else {
      for (const nm of DRILL_WASM) s.hashes[nm] = await uploadIfMissing(bg, owner, nm, wasm[nm], book);
      defindex = await setupDrill(bg, s, owner, finder, { floor: s.hashes.drill_floor_verifier, exploit: s.hashes.drill_exploit_vault }, book, docHash);
      const vh = await bg.wasmHashOf(defindex.vault);
      if (vh) s.hashes.defindex_vault = vh;
    }
  }

  // ---------- OZ vault pairs ----------
  let oz: Deployment["oz"];
  let ozSecs = 0;
  if (OZ_PAIRS > 0) {
    console.log(`\n== ${OZ_PAIRS} OZ vault pairs (OpenZeppelin Pausable, our Guard as pauser) on a kit of their own`);
    const tO = Date.now();
    const kit = await setupOzKit(bg, s, owner, { exploit: wasm.exploit_oz_vault, normal: wasm.exploit_oz_normal }, book);
    const ozTerms = { ...terms, bounty: BigInt(OZ.bountyXlm) * XLM };
    const ozPairs: DeployedPair[] = [];
    for (let i = 1; i <= OZ_PAIRS; i++) {
      ozPairs.push(await ozPair(bg, s, kit, owner, ozTerms, { vault: s.hashes.oz_vault, verifier: s.hashes.verifier_vault }, book, `oz-${i}`));
    }
    const rolePairs: DeployedPair[] = [];
    if (ROLE_PAIRS) console.log(`== ${ROLE_PAIRS} OZ role vault pairs (OpenZeppelin AccessControl; a has_role Guard holds role pauser)`);
    for (let i = 1; i <= ROLE_PAIRS; i++) {
      rolePairs.push(await ozRolePair(bg, s, kit, owner, ozTerms, { roleVault: s.hashes.oz_role_vault, verifier: s.hashes.verifier_vault }, book, `role-${i}`));
    }
    oz = { registry: kit.registry, sandbox: kit.sandbox, kitTxs: kit.txs, exploitAddress: kit.exploitAddress, exploitSha256: s.hashes.exploit_oz_vault, seedTusdc: OZ.seedTusdc, capitalTusdc: OZ.capitalTusdc, canaryTusdc: OZ.canaryTusdc, bountyXlm: OZ.bountyXlm, pairs: ozPairs, ...(rolePairs.length ? { rolePairs } : {}) };
    ozSecs = (Date.now() - tO) / 1000;
  }

  // ---------- the file (before the TTL step, so a failure there still leaves a usable file) ----------
  const H = s.hashes;
  const instances: Deployment["instances"] = {
    launcher: { id: s.launcher, wasm: H.launcher },
    factory: { id: s.factory, wasm: H.kit_factory },
    registry: { id: s.registry, wasm: H.registry },
    sandbox: { id: s.sandbox, wasm: H.sandbox },
    cometkit: { id: s.cometkit, wasm: H.cometkit },
    runner: { id: s.runner, wasm: H.runner },
    "canonical.protected": { id: canonical.protected, wasm: H[COMET] },
    "canonical.guard": { id: canonical.guard, wasm: H.guard },
    "canonical.verifier": { id: canonical.verifier, wasm: H.verifier_comet },
    "canonical.twin": { id: canonical.twin, wasm: H[COMET] },
  };
  if (defindex) {
    Object.assign(instances, {
      "defindex.registry": { id: defindex.registry, wasm: H.registry },
      "defindex.sandbox": { id: defindex.sandbox, wasm: H.sandbox },
      "defindex.guard": { id: defindex.guard, wasm: H.guard },
      "defindex.floorVerifier": { id: defindex.floorVerifier, wasm: H.drill_floor_verifier },
      "defindex.exploit": { id: defindex.exploit, wasm: H.drill_exploit_vault },
      "defindex.vault": { id: defindex.vault, wasm: H.defindex_vault ?? "" },
    });
  }
  if (oz) {
    instances["oz.registry"] = { id: oz.registry, wasm: H.registry };
    instances["oz.sandbox"] = { id: oz.sandbox, wasm: H.sandbox };
    for (const p of oz.pairs) {
      Object.assign(instances, {
        [`${p.id}.vault`]: { id: p.protected, wasm: H.oz_vault },
        [`${p.id}.guard`]: { id: p.guard, wasm: H.guard },
        [`${p.id}.verifier`]: { id: p.verifier, wasm: H.verifier_vault },
        [`${p.id}.twin`]: { id: p.twin, wasm: H.oz_vault },
      });
    }
    for (const p of oz.rolePairs ?? []) {
      Object.assign(instances, {
        [`${p.id}.vault`]: { id: p.protected, wasm: H.oz_role_vault },
        [`${p.id}.guard`]: { id: p.guard, wasm: H.guard },
        [`${p.id}.verifier`]: { id: p.verifier, wasm: H.verifier_vault },
        [`${p.id}.twin`]: { id: p.twin, wasm: H.oz_role_vault },
      });
    }
  }
  const d: Deployment & { sdex?: { horizon: string; offers: SdexOffer[] } } = {
    network: "testnet",
    date: new Date(t0).toISOString(),
    ledger: startLedger,
    rpcUrl: TESTNET.rpcUrl,
    passphrase: bg.passphrase,
    friendbotUrl: TESTNET.friendbotUrl,
    viewSource: owner.publicKey(),
    owner: owner.publicKey(),
    contracts: { registry: s.registry, sandbox: s.sandbox, launcher: s.launcher, runner: s.runner, factory: s.factory, cometkit: s.cometkit, xlm: s.xlm, tusdc: s.tusdc, tblnd: s.tblnd },
    inlineExploitAddress: inline,
    exploitWasm: "exploit_comet.wasm",
    exploitSha256: H.exploit_comet,
    wasmSha256: H,
    terms: { ...DEMO_TERMS, docSha256: sha256Hex(docBytes), docUrl: "docs/bounty-terms.md" },
    capital: { perRunTusdc: Number(CAPITAL / 10_000_000n), poolTusdc: Number(POOL_A / 10_000_000n), poolTblnd: Number(POOL_B / 10_000_000n) },
    pairs: pairs.filter((p): p is DeployedPair => !!p),
    deployTxs: s.txs,
    version: 2,
    explorer: TESTNET.explorer,
    commit: gitCommit(ROOT),
    instances,
    kits: {
      comet: { protocol: owner.publicKey(), registry: s.registry, sandbox: s.sandbox },
      ...(defindex ? { defindex: { protocol: owner.publicKey(), registry: defindex.registry, sandbox: defindex.sandbox } } : {}),
      ...(oz ? { oz: { protocol: owner.publicKey(), registry: oz.registry, sandbox: oz.sandbox } } : {}),
    },
    canonical,
    defindex,
    oz,
    ...(offers.length ? { sdex: { horizon: process.env.HORIZON_URL ?? HORIZON_TESTNET, offers } } : {}),
  };
  writeJson(OUT, d);
  console.log(`\nwrote ${OUT} (${d.pairs.length} spare pairs)`);

  // ---------- TTL ----------
  console.log("\n== TTL: extend every entry to the network maximum");
  const tT = Date.now();
  const keys = await deploymentKeys(bg, d, wasm.exploit_comet, (x) => console.log(x), wasm.exploit_oz_vault);
  const ext = await bg.extendTtl(owner, keys, undefined, 60, (n, r) => {
    book.add("ttl", "owner", `extend ${n}/${keys.length} entries`, r);
  });
  const liveUntil = (await bg.latestLedger()) + ext.extendTo;
  d.ttl = { extendedTo: ext.extendTo, liveUntilLedger: liveUntil, entries: ext.entries, at: new Date().toISOString() };
  const ttlSecs = (Date.now() - tT) / 1000;

  // ---------- cost ----------
  const xlm1 = await bg.xlmBalance(owner.publicKey());
  const finder1 = await bg.xlmBalance(finder.publicKey());
  const fees = book.fees();
  const ttlFees = book.fees((r) => r.step === "ttl");
  const escrow = BigInt(DEMO_TERMS.bountyXlm) * XLM * BigInt(d.pairs.length + 1) + (defindex ? BigInt(defindex.bountyXlm) * XLM : 0n) + (oz ? BigInt(oz.bountyXlm * (oz.pairs.length + (oz.rolePairs?.length ?? 0))) * XLM : 0n);
  d.cost = {
    totalXlm: units(xlm0 - xlm1 + (finder0 - finder1)),
    feesXlm: units(fees),
    ttlRentXlm: units(ttlFees),
    escrowXlm: units(escrow),
    defindexDepositsXlm: defindex ? String(defindex.depositXlm + 10) : "0",
    transactions: book.rows.filter((r) => r.hash).length,
    seconds: { stack: Math.round(stackSecs), pairs: Math.round(pairSecs), oz: Math.round(ozSecs), ttl: Math.round(ttlSecs), total: Math.round((Date.now() - t0) / 1000) },
    note: "XLM is testnet XLM. totalXlm is the drop in bg-owner's and bg-whitehat's balances: fees (including TTL rent) plus escrow and DeFindex deposits, which stay recoverable. TUSDC and TBLND are minted by their issuer and cost nothing.",
  };
  writeJson(OUT, d);
  writeJson(join(ROOT, `target/runs/deploy-${d.date.replace(/[:.]/g, "-")}.json`), { deployment: d, rows: book.rows });
  console.log(`\nTTL: ${ext.entries} entries extended to ${ext.extendTo} ledgers (live until ledger ${liveUntil}), rent ${units(ttlFees)} XLM`);
  console.log(`cost: total ${d.cost.totalXlm} XLM (fees ${d.cost.feesXlm}, of which TTL ${d.cost.ttlRentXlm}; escrow ${d.cost.escrowXlm}); ${d.cost.transactions} transactions; ${d.cost.seconds.total} s`);
  console.log(`wrote ${OUT}`);
}

async function mergeAll(bg: BreakGlass, channels: Keypair[], to: Keypair) {
  let last: any;
  for (const c of channels) last = await bg.sendClassic(c, [Operation.accountMerge({ destination: to.publicKey() })]);
  return last;
}

main().catch((e) => {
  if (e instanceof FriendbotBusyError) {
    console.error(`\ndeploy.sh: ${e.message}`);
    process.exit(3);
  }
  console.error(e);
  process.exit(1);
});

