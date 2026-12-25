// E0 only (throwaway): make spare pairs on the SPIKE's round-3 contracts so the browser check has something to
// attack. Final spare pairs come from deploy.sh (track D2) into deployments/testnet.json; this file goes away then.
// Uses the spike's bg-owner key from the stellar CLI (never printed). Run: node tools/e0-pairs.ts [count]
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Address, Operation, hash, xdr, TransactionBuilder, BASE_FEE, Account, rpc, SorobanDataBuilder } from "@stellar/stellar-sdk";
import {
  K, PASSPHRASE, call, contractIdFor, i128, instanceKey, codeKey, record, scAddr, send, server, struct, u32, vec, bytes, wasm, view,
} from "../../../spike-bg/scripts/lib.ts";

const RUN = JSON.parse(readFileSync(new URL("../../../spike-bg/out/run3-2026-12-20T00-37-28-925Z.json", import.meta.url), "utf8")).ids;
const COUNT = Number(process.argv[2] ?? 3);
const U = 10_000_000n;
const POOL_A = 1_000n * U, POOL_B = 100_000n * U, CAPITAL = 2_000n * U;
const XLM = 10_000_000n;
const owner = K.owner.publicKey();
const A = RUN.TUSDC, B = RUN.TBLND;
const terms = struct({ arm_window: u32(6), bond: i128(5n * XLM), bounty: i128(50n * XLM), full_at_bps: u32(1000), min_loss_bps: u32(10), notice_ledgers: u32(3) });
const mint = (to: string, token: string, amt: bigint) => send(K.owner, call(token, "transfer", scAddr(owner), scAddr(to), i128(amt)));
const cometHash = Buffer.from(RUN.cometWasmSha256, "hex");

async function extendTtl() {
  // Keep the shared round-3 pieces alive for the E0 window (runner and launcher code were ~1,100 ledgers from expiry).
  const keys = [
    ...["launcher", "sandbox", "registry", "cometkit", "runner", "TUSDC", "TBLND", "factory"].map((n) => instanceKey(RUN[n])),
    ...["launcher", "runner", "sandbox3", "guard3", "comet_verifier", "exploit_comet", "cometkit", "registry3"].map((n) => codeKey(Buffer.from(hash(wasm(n))))),
    codeKey(cometHash),
  ];
  const acct = await server.getAccount(owner);
  const data = new SorobanDataBuilder().setReadOnly(keys).build();
  let tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.extendFootprintTtl({ extendTo: 200_000 })).setSorobanData(data).setTimeout(120).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  tx = rpc.assembleTransaction(tx, sim).build();
  tx.sign(K.owner);
  const s = await server.sendTransaction(tx);
  for (let i = 0; i < 60; i++) {
    const r: any = await server.getTransaction(s.hash);
    if (r.status !== "NOT_FOUND") { console.log(`extend TTL to 200,000 ledgers for ${keys.length} entries: ${r.status} ${s.hash} fee ${sim.minResourceFee} stroops`); return; }
    await new Promise((res) => setTimeout(res, 1000));
  }
}

async function main() {
  if (!process.argv.includes("--no-ttl")) await extendTtl();
  const inline = RUN.exploitInlineAddress;
  const inlineBal = BigInt(await view(A, "balance", scAddr(inline)));
  console.log(`claim capital at the Sandbox's inline exploit address: ${Number(inlineBal) / 1e7} TUSDC`);
  if (inlineBal < CAPITAL) record("cap", "owner", "top up inline exploit capital", await mint(inline, A, CAPITAL - inlineBal));
  record("kit", "owner", `fund CometKit for ${COUNT} pools`, await mint(RUN.cometkit, A, POOL_A * BigInt(COUNT)));
  record("kit", "owner", `fund CometKit for ${COUNT} pools`, await mint(RUN.cometkit, B, POOL_B * BigInt(COUNT)));
  const out = JSON.parse((() => { try { return readFileSync(new URL("../src/data/e0-pairs.json", import.meta.url), "utf8"); } catch { return '{"pairs":[]}'; } })());
  for (let i = 0; i < COUNT; i++) {
    const sp = record(`p${i}`, "owner", "cometkit.spawn (protected)", await send(K.owner, call(RUN.cometkit, "spawn", scAddr(owner), scAddr(RUN.registry),
      struct({ balances: vec(i128(POOL_A), i128(POOL_B)), swap_fee: i128(30_000n), tokens: vec(scAddr(A), scAddr(B)), vweights: vec(u32(1), u32(4)), weights: vec(i128(2_000_000n), i128(8_000_000n)) }),
      scAddr(RUN.xlm), terms, bytes(randomBytes(32))))).value;
    const twin = record(`t${i}`, "owner", "deploy Comet twin", await send(K.owner, Operation.createCustomContract({ address: Address.fromString(owner), wasmHash: cometHash, salt: randomBytes(32) }))).value as string;
    record(`t${i}`, "owner", "init twin", await send(K.owner, call(twin, "init", scAddr(owner), vec(scAddr(A), scAddr(B)), vec(i128(2_000_000n), i128(8_000_000n)), vec(i128(POOL_A), i128(POOL_B)), i128(30_000n))));
    const twinSalt = randomBytes(32), stealSalt = randomBytes(32);
    record(`f${i}`, "owner", "fund twin attack capital", await mint(contractIdFor(RUN.runner, twinSalt), A, CAPITAL));
    record(`f${i}`, "owner", "fund steal attempt capital", await mint(contractIdFor(RUN.runner, stealSalt), A, CAPITAL));
    out.pairs.push({ id: `e0-${Date.now().toString(36)}-${i}`, protected: sp.pool, guard: sp.guard, verifier: sp.verifier, twin, twinSalt: twinSalt.toString("hex"), stealSalt: stealSalt.toString("hex") });
    writeFileSync(new URL("../src/data/e0-pairs.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
  }
  console.log(`${out.pairs.length} pairs in src/data/e0-pairs.json`);
}
main().catch((e) => { console.error(e); process.exit(1); });
