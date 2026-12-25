// Deploy the final Break Glass contracts to testnet and write deployments/testnet.json.
//   tokens   TUSDC and TBLND: classic assets issued by bg-owner, wrapped as Stellar Asset Contracts (testnet only)
//   code     Comet ef4cbfad, every product contract, the two demo attacks, the Runner
//   kit      Launcher, KitFactory, one kit (Registry + Sandbox) for bg-owner, CometKit with its capital float
//   pairs    PAIRS spare pairs (protected pool + unprotected twin) through CometKit.spawn_pair, each with two funded
//            Runner salts: twinSalt (the real run on the twin) and stealSalt (the thief's try on the frozen pool)
// Keys come from `stellar keys secret bg-*` and are never printed. Run through scripts/deploy-contracts.sh.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Asset, Operation, hash, xdr } from "@stellar/stellar-sdk";
import {
  COMET_WASM, K, PASSPHRASE, RPC_URL, XLM, bytes, call, codeKey, contractIdFor, deploy, exists, i128, instanceKey, latestLedger, record,
  rows, scAddr, send, sha256, struct, u32, upload, vec, view, wasm, xlmSac,
} from "./lib.ts";

const PAIRS = Number(process.env.PAIRS ?? 4);
const U = 10_000_000n;
const POOL_A = 1_000n * U; // TUSDC
const POOL_B = 100_000n * U; // TBLND
const CAPITAL = 2_000n * U; // per attack run (stands in for a flash loan)
const TERMS = { bountyXlm: 50, bondXlm: 5, fullAtBps: 1_000, minLossBps: 10, armWindow: 12, noticeLedgers: 720, weightA: 0.2 };
const DOC = readFileSync(new URL("../docs/bounty-terms.md", import.meta.url));
const DOC_URL = process.env.DOC_URL ?? "docs/bounty-terms.md";
const PRODUCT = ["registry", "sandbox", "guard", "launcher", "kit_factory", "cometkit", "verifier_comet"];
const DEMO = ["exploit_comet", "exploit_comet_one_round", "exploit_harmless", "runner"];

const terms = () =>
  struct({
    arm_window: u32(TERMS.armWindow),
    bond: i128(BigInt(TERMS.bondXlm) * XLM),
    bounty: i128(BigInt(TERMS.bountyXlm) * XLM),
    doc_hash: bytes(sha256(DOC)),
    doc_url: xdrString(DOC_URL),
    full_at_bps: u32(TERMS.fullAtBps),
    min_loss_bps: u32(TERMS.minLossBps),
    notice_ledgers: u32(TERMS.noticeLedgers),
  });
const xdrString = (s: string) => xdr.ScVal.scvString(s);

async function main() {
  const t0 = Date.now();
  const owner = K.owner.publicKey();
  const xlm = xlmSac();
  console.log(`RPC ${RPC_URL}; owner ${owner}; ${PAIRS} spare pairs\n`);

  const tok: Record<string, string> = {};
  for (const code of ["TUSDC", "TBLND"]) {
    const asset = new Asset(code, owner);
    const id = asset.contractId(PASSPHRASE);
    if (!(await exists(instanceKey(id)))) record("0.1", "owner", `deploy SAC ${code}`, await send(K.owner, Operation.createStellarAssetContract({ asset })));
    tok[code] = id;
  }
  const [A, B] = [tok.TUSDC, tok.TBLND];
  const mint = async (step: string, what: string, to: string, token: string, amt: bigint) =>
    record(step, "owner", what, await send(K.owner, call(token, "transfer", scAddr(owner), scAddr(to), i128(amt))));

  const cometHash = sha256(COMET_WASM);
  if (!(await exists(codeKey(cometHash))))
    record("0.2", "owner", `upload Comet ef4cbfad (${COMET_WASM.length} B)`, await send(K.owner, Operation.uploadContractWasm({ wasm: COMET_WASM })));
  let n = 0;
  for (const nm of [...PRODUCT, ...DEMO]) if (!(await exists(codeKey(Buffer.from(hash(wasm(nm))))))) await upload(`0.3.${++n}`, nm);
  const h = (nm: string) => Buffer.from(hash(wasm(nm)));

  const launcher = await deploy("0.4", "launcher");
  const factory = await deploy("0.5", "kit_factory", [bytes(h("sandbox")), bytes(h("registry")), bytes(h("guard")), scAddr(launcher)]);
  const kit = record("0.6", "owner", "factory.deploy_kit(owner)", await send(K.owner, call(factory, "deploy_kit", scAddr(owner), bytes(randomBytes(32))))).value;
  const registry: string = kit.registry;
  const sandbox: string = kit.sandbox;
  const attacks = vec(bytes(h("exploit_comet")), bytes(h("exploit_comet_one_round")));
  const cometkit = await deploy("0.7", "cometkit", [bytes(cometHash), bytes(h("verifier_comet")), attacks, i128(CAPITAL)]);
  const runner = await deploy("0.8", "runner");

  // Capital: CometKit's float (3 runs per twin), and the two inline exploit addresses of this kit's Sandbox.
  await mint("0.9", `fund CometKit float (${PAIRS * 3 + 3} runs of 2,000 TUSDC)`, cometkit, A, CAPITAL * BigInt(PAIRS * 3 + 3));
  const inline: Record<string, string> = {};
  for (const nm of ["exploit_comet", "exploit_comet_one_round"]) {
    inline[nm] = await view(registry, "exploit_address", bytes(h(nm)));
    await mint("0.10", `fund inline address of ${nm} (2,000 TUSDC)`, inline[nm], A, CAPITAL);
  }

  const spec = struct({
    balances: vec(i128(POOL_A), i128(POOL_B)),
    swap_fee: i128(30_000n),
    tokens: vec(scAddr(A), scAddr(B)),
    vweights: vec(u32(1), u32(4)),
    weights: vec(i128(2_000_000n), i128(8_000_000n)),
  });
  const pairs: any[] = [];
  for (let i = 0; i < PAIRS; i++) {
    const r = record(`1.${i + 1}`, "owner", "cometkit.spawn_pair(owner, registry, 20/80 TUSDC/TBLND)",
      await send(K.owner, call(cometkit, "spawn_pair", scAddr(owner), scAddr(registry), spec, scAddr(xlm), terms(), bytes(randomBytes(32)))));
    const p = r.value;
    const twinSalt = randomBytes(32);
    const stealSalt = randomBytes(32);
    await mint(`1.${i + 1}a`, "fund twinSalt Runner address (2,000 TUSDC)", contractIdFor(runner, twinSalt), A, CAPITAL);
    await mint(`1.${i + 1}b`, "fund stealSalt Runner address (2,000 TUSDC)", contractIdFor(runner, stealSalt), A, CAPITAL);
    pairs.push({
      id: `pair-${i + 1}`,
      protected: p.protected.pool,
      guard: p.protected.guard,
      verifier: p.protected.verifier,
      twin: p.twin,
      twinSalt: twinSalt.toString("hex"),
      stealSalt: stealSalt.toString("hex"),
      spawnTx: r.hash,
    });
  }

  const ledger = await latestLedger();
  const out = {
    network: "testnet",
    date: new Date().toISOString(),
    ledger,
    rpcUrl: RPC_URL,
    passphrase: PASSPHRASE,
    friendbotUrl: "https://friendbot.stellar.org",
    viewSource: owner,
    owner,
    contracts: { registry, sandbox, launcher, runner, factory, cometkit, xlm, tusdc: A, tblnd: B },
    inlineExploitAddress: inline,
    exploitWasm: "exploit_comet.wasm",
    exploitSha256: h("exploit_comet").toString("hex"),
    wasmSha256: Object.fromEntries([...PRODUCT, ...DEMO].map((nm) => [nm, h(nm).toString("hex")]).concat([["comet_ef4cbfad", cometHash.toString("hex")]])),
    terms: { ...TERMS, docSha256: sha256(DOC).toString("hex"), docUrl: DOC_URL },
    capital: { perRunTusdc: Number(CAPITAL / U), poolTusdc: Number(POOL_A / U), poolTblnd: Number(POOL_B / U) },
    pairs,
    deployTxs: rows.filter((r) => r.hash).map((r) => ({ step: r.step, call: r.call, hash: r.hash, ledger: r.ledger })),
  };
  mkdirSync(new URL("../deployments/", import.meta.url), { recursive: true });
  writeFileSync(new URL("../deployments/testnet.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
  console.log(`\nwrote deployments/testnet.json (${pairs.length} pairs, ledger ${ledger}) in ${Math.round((Date.now() - t0) / 1000)} s`);
}

await main();
