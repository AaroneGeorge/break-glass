// One protected/twin story on the deployed final contracts (deployments/testnet.json), end to end on testnet:
//   twin       CometKit.attack runs the 25 Aug 2026 attack FOR REAL on the unprotected twin: it loses TUSDC
//   probe      simulate Sandbox.run_inline with each demo attack on the protected pool: two codes, two losses
//   protected  bg-alice arms (bond, freeze now), bg-whitehat reveals with claim_armed: paid by loss, still frozen,
//              balances unchanged, bond back; the thief's real run on the frozen pool fails with Comet's #14
//   A5         the one-round attack on a second protected pool through a plain sealed claim pays less
// Spawns its own pools, so the spare pairs stay fresh for the site. Appends `story` to deployments/testnet.json.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { nativeToScVal } from "@stellar/stellar-sdk";
import {
  K, XLM, bytes, call, commitment, i128, record, scAddr, send, sha256, struct, u32, vec, view, waitForLedger, wasm,
} from "./lib.ts";
import { xdr } from "@stellar/stellar-sdk";

const FILE = new URL("../deployments/testnet.json", import.meta.url);
const D = JSON.parse(readFileSync(FILE, "utf8"));
const C = D.contracts;
const U = 10_000_000n;
const EXPLOIT = wasm("exploit_comet");
const ONE = wasm("exploit_comet_one_round");
const T = D.terms;
const checks: { what: string; pass: boolean; detail: string }[] = [];
const check = (what: string, pass: boolean, detail: string) => {
  checks.push({ what, pass, detail });
  console.log(`   ${pass ? "PASS" : "FAIL"} ${what}: ${detail}`);
};
const txs: Record<string, string | undefined> = {};

const terms = () =>
  struct({
    arm_window: u32(T.armWindow),
    bond: i128(BigInt(T.bondXlm) * XLM),
    bounty: i128(BigInt(T.bountyXlm) * XLM),
    doc_hash: bytes(Buffer.from(T.docSha256, "hex")),
    doc_url: xdr.ScVal.scvString(T.docUrl),
    full_at_bps: u32(T.fullAtBps),
    min_loss_bps: u32(T.minLossBps),
    notice_ledgers: u32(T.noticeLedgers),
  });
const spec = struct({
  balances: vec(i128(1_000n * U), i128(100_000n * U)),
  swap_fee: i128(30_000n),
  tokens: vec(scAddr(C.tusdc), scAddr(C.tblnd)),
  vweights: vec(u32(1), u32(4)),
  weights: vec(i128(2_000_000n), i128(8_000_000n)),
});
const bal = async (holder: string, token = C.xlm) => BigInt(await view(token, "balance", scAddr(holder)));
const payout = (bps: number) => (BigInt(T.bountyXlm) * XLM * BigInt(Math.min(bps, T.fullAtBps))) / BigInt(T.fullAtBps);
const codeOf = (e?: string) => Number(/Error\(Contract, #?(\d+)\)/.exec(e ?? "")?.[1] ?? -1);
async function frozen(pool: string) {
  const owner = K.owner.publicKey();
  const r = await send(K.owner, call(pool, "swap_exact_amount_in", scAddr(C.tusdc), i128(U), scAddr(C.tblnd), i128(0n), i128(2n ** 126n), scAddr(owner)), { simulateOnly: true });
  return !r.ok && codeOf(r.error) === 14;
}

async function main() {
  const owner = K.owner.publicKey();
  const wh = K.whitehat.publicKey();
  const finder = K.alice;
  console.log("Story on", C.registry);

  const sp = record("S1", "owner", "cometkit.spawn_pair (story pair)", await send(K.owner, call(C.cometkit, "spawn_pair", scAddr(owner), scAddr(C.registry), spec, scAddr(C.xlm), terms(), bytes(randomBytes(32)))));
  txs.spawnPair = sp.hash;
  const P: string = sp.value.protected.pool;
  const V: string = sp.value.protected.verifier;
  const twin: string = sp.value.twin;

  // Twin: the real attack, with the kit's capital.
  const t0 = await bal(twin, C.tusdc);
  const at = record("S2", "thief", "cometkit.attack(twin, exploit_comet) FOR REAL", await send(K.thief, call(C.cometkit, "attack", scAddr(twin), bytes(sha256(EXPLOIT)))));
  txs.twinAttack = at.hash;
  const t1 = await bal(twin, C.tusdc);
  check("twin loses TUSDC for real", t1 < t0 && BigInt(at.value.after) === t1, `${Number(t0) / 1e7} -> ${Number(t1) / 1e7} TUSDC`);

  // Probe: two attacks, two codes on the same protected pool (simulation only).
  const probe = async (w: Buffer) => codeOf((await send(K.whitehat, call(C.sandbox, "run_inline", scAddr(P), scAddr(V), nativeToScVal(w)), { simulateOnly: true })).error);
  const [c2, c1] = [await probe(EXPLOIT), await probe(ONE)];
  check("probe codes differ (two rounds > one round)", c2 > c1 && c1 > 100_000, `two rounds ${c2}, one round ${c1}`);

  // Commitment computed locally matches the Registry's.
  const salt = randomBytes(32);
  const hLocal = commitment(wh, P, EXPLOIT, salt);
  const hChain = Buffer.from(await view(C.registry, "commitment", scAddr(wh), scAddr(P), nativeToScVal(EXPLOIT), bytes(salt)));
  check("local commitment = Registry.commitment", hLocal.equals(hChain), hLocal.toString("hex").slice(0, 16));

  // Freeze first.
  const f0 = await bal(finder.publicKey());
  const arm = record("S3", "alice", "registry.arm(alice, P, commitment) [bond, freeze now]", await send(finder, call(C.registry, "arm", scAddr(finder.publicKey()), scAddr(P), bytes(hLocal))));
  txs.arm = arm.hash;
  check("arm froze the pool", await frozen(P), "swap simulation: Error(Contract, #14)");
  const [pa, pb] = [await bal(P, C.tusdc), await bal(P, C.tblnd)];
  await waitForLedger(arm.ledger! + 1);
  const w0 = await bal(wh);
  const cl = record("S4", "whitehat", "registry.claim_armed(whitehat, P, exploit_comet) [padded]", await send(K.whitehat, call(C.registry, "claim_armed", scAddr(wh), scAddr(P), nativeToScVal(EXPLOIT), bytes(salt))));
  txs.claimArmed = cl.hash;
  const [tag, amount, bps, isFrozen] = cl.value;
  check("claim paid by loss, frozen", tag === "Paid" && isFrozen === true && BigInt(amount) === payout(Number(bps)) && Number(bps) === c2 - 100_000, `${Number(amount) / 1e7} XLM for ${bps} bps`);
  check("whitehat received the payout", (await bal(wh)) - w0 + BigInt(cl.metrics?.feeCharged ?? 0) === BigInt(amount), `+${Number(amount) / 1e7} XLM before fee`);
  check("bond back to the finder", (await bal(finder.publicKey())) + BigInt(arm.metrics?.feeCharged ?? 0) === f0, `${T.bondXlm} XLM`);
  check("protected balances unchanged", (await bal(P, C.tusdc)) === pa && (await bal(P, C.tblnd)) === pb, `TUSDC ${Number(pa) / 1e7}`);
  check("protected pool still frozen", await frozen(P), "#14");
  const pair = D.pairs[0];
  const steal = await send(K.thief, call(C.runner, "run", nativeToScVal(EXPLOIT), scAddr(P), bytes(Buffer.from(pair.stealSalt, "hex"))), { simulateOnly: true });
  check("thief's real run on the frozen pool fails", !steal.ok && codeOf(steal.error) === 14, steal.error ?? "");

  // A5: the one-round attack through a plain sealed claim on a second protected pool pays less.
  const sp2 = record("S5", "owner", "cometkit.spawn (second protected pool)", await send(K.owner, call(C.cometkit, "spawn", scAddr(owner), scAddr(C.registry), spec, scAddr(C.xlm), terms(), bytes(randomBytes(32)))));
  const P2: string = sp2.value.pool;
  const s2 = randomBytes(32);
  const cm = record("S6", "whitehat", "registry.commit(whitehat, P2, commitment(one round))", await send(K.whitehat, call(C.registry, "commit", scAddr(wh), scAddr(P2), bytes(commitment(wh, P2, ONE, s2)))));
  await waitForLedger(cm.ledger! + 1);
  const cs = record("S7", "whitehat", "registry.claim_sealed(whitehat, P2, exploit_comet_one_round) [padded]", await send(K.whitehat, call(C.registry, "claim_sealed", scAddr(wh), scAddr(P2), nativeToScVal(ONE), bytes(s2))));
  txs.spawnSecond = sp2.hash;
  txs.commitOneRound = cm.hash;
  txs.claimSealedOneRound = cs.hash;
  check("one round pays less than two rounds", cs.value[0] === "Paid" && BigInt(cs.value[1]) < BigInt(amount) && Number(cs.value[2]) === c1 - 100_000, `${Number(cs.value[1]) / 1e7} XLM (${cs.value[2]} bps) < ${Number(amount) / 1e7} XLM (${bps} bps)`);
  check("P2 frozen by the sealed claim", await frozen(P2), "#14");

  D.story = {
    date: new Date().toISOString(),
    protected: P,
    twin,
    secondProtected: P2,
    twinLossTusdc: Number(t0 - t1) / 1e7,
    probeCodes: { twoRounds: c2, oneRound: c1 },
    claimArmed: { paidXlm: Number(amount) / 1e7, lossBps: Number(bps), frozen: isFrozen, fee: cl.metrics?.feeCharged, writePad: cl.metrics?.writePad },
    claimSealedOneRound: { paidXlm: Number(cs.value[1]) / 1e7, lossBps: Number(cs.value[2]), fee: cs.metrics?.feeCharged, writePad: cs.metrics?.writePad },
    txs,
    checks,
  };
  writeFileSync(FILE, JSON.stringify(D, null, 2) + "\n");
  const failed = checks.filter((c) => !c.pass).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed; story appended to deployments/testnet.json`);
  if (failed) process.exit(1);
}

await main();
