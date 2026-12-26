// Attack rows that need the real network, on testnet, through the SDK. Every row is asserted; the run fails if one
// row fails. It deploys its own stack from the locally built Wasm (the commit under test), so nothing from
// deployments/testnet.json is used except by the health row.
//
//   race    Row 4: RACES freeze-first races. Before each arm the thief simulates and signs his real run against
//           the live pool; after the arm both are sent, alternating which goes first. The finder must win every
//           one: paid, the thief's transaction fails on-chain, the pool keeps every token and stays frozen.
//   pad     Row 11: on the first race pool, a claim_armed sent WITHOUT the write-byte pad must fail on-chain (the
//           simulation under-counts the bytes the erased frame writes); the padded claim then pays.
//   burner  Row 3: a sealed claim whose exploit burns CPU until the budget is gone, sent with a hand-built
//           footprint and 100M instructions (simulation refuses it, a hostile client would not care). It fails
//           whole on-chain: only the sender pays the fee; no escrow moves, nothing freezes.
//   pins    Row 6: a verifier deployed through a Protocol 28 executable reference is repointed to an always-OK
//           verifier without any call on it. pins_ok turns false; a sealed claim gets NotPaid(1009) and marks the
//           change; an arm is refused with #26; the escrow does not move.
//   health  Row 12 (testnet half): the TTL health check over deployments/testnet.json (read-only).
//
// Keys: the stellar CLI identities bg-attack-{owner,finder,whitehat,thief} (made and funded by Friendbot if
// missing, never printed), or BG_KEYS=ephemeral. Output: one JSON file
// (target/attack/testnet-<stamp>.json) that attack/run.sh reads into docs/attack-report.md.
// Usage: node attack/scripts/testnet.ts [--only=race,pad,burner,pins,health]   (RACES=16 by default)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Contract, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, codeKey, contractDataKey, explainOutcome, instanceKey, keyId, parseError, units } from "../../sdk/dist/sdk/src/index.js";
import {
  Book,
  CAPITAL,
  COMET,
  DEMO_WASM,
  POOL_A,
  POOL_B,
  PRODUCT_WASM,
  XLM,
  deployContract,
  deployStack,
  ensureFunded,
  fundRunnerSalt,
  gitCommit,
  keyMode,
  loadDeployment,
  readWasm,
  repoRoot,
  runnerOp,
  spawnProtected,
  uploadIfMissing,
  wasmSource,
} from "../../sdk/dist/sdk/src/node/index.js";
import { get } from "../../sdk/dist/sdk/src/util.js";

const ROOT = repoRoot();
const only = (process.argv.find((a) => a.startsWith("--only=")) ?? "--only=race,pad,burner,pins,health").slice(7).split(",");
const RACES = Number(process.env.RACES ?? 16);

type Row = { row: number; what: string; pass: boolean; detail: string; txs: string[] };
const rows: Row[] = [];
const result = (row: number, what: string, pass: boolean, detail: string, txs: (string | undefined)[] = []) => {
  rows.push({ row, what, pass, detail, txs: txs.filter((t): t is string => !!t) });
  console.log(`   ${pass ? "PASS" : "FAIL"} row ${row}: ${what}: ${detail}`);
};

// Small terms: the run spawns about 20 pools, each escrows its bounty.
const TERMS = { bounty: 10n * XLM, bond: 2n * XLM, fullAtBps: 1_000, minLossBps: 10, noticeLedgers: 720, armWindow: 12 };
const sc = {
  addr: (a: string) => nativeToScVal(Address.fromString(a)),
  u32: (n: number) => xdr.ScVal.scvU32(n),
  bytes: (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b)),
  str: (s: string) => nativeToScVal(s, { type: "string" }),
  i128: (n: bigint) => nativeToScVal(n, { type: "i128" }),
  vec: (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v),
};
const rand = () => crypto.getRandomValues(new Uint8Array(32));

async function main() {
  const t0 = Date.now();
  const bg = new BreakGlass({ rpcUrl: process.env.RPC_URL });
  const book = new Book();
  console.log(`RPC ${bg.rpcUrl}; keys ${keyMode()}; rows ${only.join(",")}`);
  // Own identities, so a run never races another script for bg-owner's sequence number.
  const [owner, finder, whitehat, thief] = await Promise.all(["owner", "finder", "whitehat", "thief"].map((a) => ensureFunded(bg, `bg-attack-${a}`)));
  bg.viewSource = owner.publicKey();

  const src = wasmSource(ROOT, "build");
  const names = [...PRODUCT_WASM, ...DEMO_WASM, COMET, "ref_publisher", "verifier_ok"];
  const wasm: Record<string, Uint8Array> = Object.fromEntries(names.map((n) => [n, readWasm(src, n)]));
  const BURNER = new Uint8Array(readFileSync(join(ROOT, "attack/fixtures/wasm/bg_attack_burner.wasm")));
  const EXPLOIT = wasm.exploit_comet;
  const HARMLESS = wasm.exploit_harmless;
  const stackWasm = Object.fromEntries(Object.entries(wasm).filter(([k]) => k !== "ref_publisher" && k !== "verifier_ok"));

  const needStack = only.some((r) => r !== "health");
  if (needStack) console.log("\n== stack (fresh, from this commit's Wasm)");
  const s = needStack ? await deployStack(bg, owner, stackWasm, book) : ({} as Awaited<ReturnType<typeof deployStack>>);
  const A = s.tusdc;
  const B = s.tblnd;
  if (needStack) book.add("fund", "owner", "fund exploit_comet's in-claim address", await bg.fundExploit(owner, EXPLOIT, A, CAPITAL));
  const frozen = async (p: string) => (await bg.cometFrozen(p, A, B)).frozen;
  const terms = { ...TERMS };

  // ---------- rows 4 and 11: freeze-first races, the unpadded claim ----------
  const race: any[] = [];
  if (only.includes("race") || only.includes("pad")) {
    console.log(`\n== rows 11 and 4: the unpadded claim on its own pool, then ${only.includes("race") ? RACES : 0} freeze-first races`);
    const decode = (v: xdr.ScVal) => bg.registryClient().spec.funcResToNative("claim_armed", v);
    if (only.includes("pad")) {
      const p = await spawnProtected(bg, s, owner, terms, book, "pad");
      const a = await bg.arm(finder, { pool: p.pool, payee: whitehat.publicKey(), wasm: EXPLOIT });
      book.add("pad", "finder", "arm (bond, freeze now)", a);
      await bg.waitForLedger((a.ledger ?? 0) + 1);
      const args = { payee: whitehat.publicKey(), pool: p.pool, wasm: EXPLOIT, salt: a.salt };
      const un = await bg.send(finder, bg.op(bg.registryClient(), "claim_armed", args), { pad: false, decode });
      book.add("pad", "finder", "claim_armed WITHOUT the write-byte pad", un, un.ok);
      const still = (await frozen(p.pool)) && !!(await bg.armOf(p.pool));
      const padded = await bg.send(finder, bg.op(bg.registryClient(), "claim_armed", args), { pad: true, decode });
      book.add("pad", "finder", "the same claim, padded", padded);
      const pv: any = padded.value;
      result(11, "unpadded claim_armed fails on-chain and changes nothing; the same claim padded pays", !un.ok && !!un.ledger && still && padded.ok && (Array.isArray(pv) ? pv[0] === "Paid" : pv?.tag === "Paid"), `unpadded: ${un.error ?? "it succeeded"}; padded: ${padded.ok ? "paid" : padded.error}`, [un.hash, padded.hash]);
    }
    const n = only.includes("race") ? RACES : 0;
    // A failed run is rolled back, so the thief can reuse one funded Runner address for every race.
    const thiefSalt = n ? await fundRunnerSalt(bg, s, owner, book, "thief", "fund the thief's Runner address (2,000 TUSDC)") : "";
    for (let i = 1; i <= n; i++) {
      const p = await spawnProtected(bg, s, owner, terms, book, `r${i}`);
      const pt = await bg.prepare(thief, runnerOp(s.runner, EXPLOIT, p.pool, thiefSalt));
      if (!pt.ok) throw new Error(`race ${i}: the thief's run did not simulate before the arm: ${pt.error}`);
      const a = await bg.arm(finder, { pool: p.pool, payee: whitehat.publicKey(), wasm: EXPLOIT });
      book.add(`r${i}`, "finder", "arm (bond, freeze now)", a);
      await bg.waitForLedger((a.ledger ?? 0) + 1);
      const claimArgs = { payee: whitehat.publicKey(), pool: p.pool, wasm: EXPLOIT, salt: a.salt };
      const [x0, y0] = await bg.sacBalances([{ token: A, holder: p.pool }, { token: B, holder: p.pool }]);
      const pc = await bg.prepare(finder, bg.op(bg.registryClient(), "claim_armed", claimArgs), { pad: true, decode });
      if (!pc.ok) throw new Error(`race ${i}: claim did not simulate: ${pc.error}`);
      const claimFirst = i % 2 === 1;
      const [rc, rt] = claimFirst
        ? await (async () => {
            const c = bg.submit(pc);
            const t = bg.submit(pt);
            return [await c, await t];
          })()
        : await (async () => {
            const t = bg.submit(pt);
            const c = bg.submit(pc);
            return [await c, await t];
          })();
      const [x1, y1] = await bg.sacBalances([{ token: A, holder: p.pool }, { token: B, holder: p.pool }]);
      const v: any = rc.value;
      const paid = rc.ok && Array.isArray(v) ? v[0] === "Paid" : rc.ok && v?.tag === "Paid";
      const still = await frozen(p.pool);
      const winner = paid && !rt.ok ? "finder" : rt.ok ? "THIEF" : "neither";
      const te = parseError(rt.error);
      race.push({ trial: i, sentFirst: claimFirst ? "claim" : "thief", claim: { hash: rc.hash, ledger: rc.ledger, ok: rc.ok, value: rc.ok ? JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)) : rc.error }, thief: { hash: rt.hash, ledger: rt.ledger, ok: rt.ok, error: te ? `${te.kind} #${te.code}` : rt.error }, poolUnchanged: x0 === x1 && y0 === y1, frozenAfter: still, winner });
      console.log(`   race ${String(i).padStart(2)}: first ${claimFirst ? "claim" : "thief"}; claim L${rc.ledger} ${rc.ok ? "ok" : rc.error}; thief L${rt.ledger} ${rt.ok ? "DRAINED" : rt.error}; pool ${x0 === x1 && y0 === y1 ? "unchanged" : "CHANGED"} -> ${winner}`);
    }
    if (only.includes("race")) {
      // A race counts only if the thief's transaction reached the ledger and failed there.
      const wins = race.filter((r) => r.winner === "finder" && r.poolUnchanged && r.frozenAfter && r.thief.ledger !== undefined).length;
      result(4, `freeze first: the thief's run, signed before the arm and sent with the reveal, fails on the frozen pool`, wins === race.length && race.length === RACES, `thief's run failed ${wins} of ${race.length}; thief ${race.filter((r) => r.winner === "THIEF").length}; same ledger ${race.filter((r) => r.claim.ledger === r.thief.ledger).length}`, race.slice(0, 2).flatMap((r) => [r.claim.hash, r.thief.hash]));
    }
  }

  // ---------- row 3: budget burner on-chain ----------
  if (only.includes("burner")) {
    console.log("\n== row 3: budget burner on-chain, hand-built footprint");
    const z = await spawnProtected(bg, s, owner, { ...terms, bond: 0n }, book, "z");
    const hh = await uploadIfMissing(bg, owner, "exploit_harmless", HARMLESS, book);
    const bh = await uploadIfMissing(bg, owner, "attack burner", BURNER, book);
    const harmless = await deployContract(bg, owner, "exploit_harmless", hh, [], book);
    const burner = await deployContract(bg, owner, "attack burner (CPU until the budget is gone)", bh, [sc.u32(5), sc.u32(4_000_000_000)], book);
    const wh = whitehat.publicKey();
    const [sh, sb] = [rand(), rand()];
    const hashH = bg.commitmentAt(wh, z.pool, harmless, sh);
    const hashB = bg.commitmentAt(wh, z.pool, burner, sb);
    // Two commitments by two accounts (one open commitment per account and pool): the harmless one only gives the
    // simulation a valid footprint.
    book.add("z", "alice", "commit(harmless)", await bg.commit(finder, z.pool, hashH));
    const cb = book.add("z", "whitehat", "commit(burner)", await bg.commit(whitehat, z.pool, hashB));
    await bg.waitForLedger(Number(cb.value) + 1);
    const opFor = (ex: string, salt: Uint8Array) => new Contract(s.registry).call("claim_sealed_at", sc.addr(wh), sc.addr(z.pool), sc.addr(ex), sc.bytes(salt));
    const sim = await bg.simulate(wh, opFor(harmless, sh));
    if (rpc.Api.isSimulationError(sim)) throw new Error(`row 3: base simulation failed: ${sim.error}`);
    const burnSim = await bg.simulate(wh, opFor(burner, sb));
    const data = sim.transactionData;
    const fp: any = get(get(data.build(), "resources"), "footprint");
    const commitKey = (h: Uint8Array) => contractDataKey(s.registry, sc.vec(xdr.ScVal.scvSymbol("Commit"), sc.addr(z.pool), sc.bytes(h)), xdr.ContractDataDurability.temporary);
    const swap = new Map<string, xdr.LedgerKey>([
      [keyId(instanceKey(harmless)), instanceKey(burner)],
      [keyId(codeKey(hh)), codeKey(bh)],
      [keyId(commitKey(hashH)), commitKey(hashB)],
    ]);
    const swapKey = (k: xdr.LedgerKey) => swap.get(keyId(k)) ?? k;
    data.setReadOnly(get(fp, "readOnly").map(swapKey));
    data.setReadWrite(get(fp, "readWrite").map(swapKey));
    const res: any = get(data.build(), "resources");
    data.setResources(100_000_000, Number(get(res, "diskReadBytes")), Number(get(res, "writeBytes")));
    const resourceFee = BigInt(sim.minResourceFee) + 2_000_000n;
    data.setResourceFee(resourceFee);
    const op = Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(s.registry).toScAddress(), functionName: "claim_sealed_at", args: [sc.addr(wh), sc.addr(z.pool), sc.addr(burner), sc.bytes(sb)] })),
      auth: [],
    });
    const acct = await bg.server.getAccount(wh);
    const tx = new TransactionBuilder(acct, { fee: (100n + resourceFee).toString(), networkPassphrase: bg.passphrase }).addOperation(op).setSorobanData(data.build()).setTimeout(120).build();
    tx.sign(whitehat);
    const [esc0, w0] = [await bg.balance(s.xlm, s.registry), await bg.xlmBalance(wh)];
    const rb = await bg.submit({ ok: true, tx, resources: { instructions: 100_000_000, diskReadBytes: 0, writeBytes: 0, readOnly: 0, readWrite: 0, resourceFee: resourceFee.toString() }, t0: performance.now() });
    book.add("z", "whitehat", "claim_sealed_at(burner), 100M instructions declared", rb, false);
    const [esc1, w1] = [await bg.balance(s.xlm, s.registry), await bg.xlmBalance(wh)];
    const reg = await bg.registration(z.pool);
    result(3, "burner fails whole on-chain; only the sender pays; no escrow moves, nothing freezes or pays",
      !rb.ok && !!rb.hash && esc1 === esc0 && !(await frozen(z.pool)) && !reg.paid && w1 < w0 && w0 - w1 <= 100n + resourceFee,
      `simulation: ${rpc.Api.isSimulationError(burnSim) ? parseError(burnSim.error)?.text ?? "refused" : "accepted"}; on-chain: ${rb.error}; sender paid ${units(w0 - w1)} XLM; escrow ${units(esc1)} XLM unchanged`, [rb.hash]);
  }

  // ---------- row 6: pin change through an executable reference ----------
  if (only.includes("pins")) {
    console.log("\n== row 6: verifier swapped through a Protocol 28 executable reference");
    const cometHash = await uploadIfMissing(bg, owner, COMET, wasm[COMET], book);
    const vh = await uploadIfMissing(bg, owner, "verifier_comet", wasm.verifier_comet, book);
    const okh = await uploadIfMissing(bg, owner, "verifier_ok", wasm.verifier_ok, book);
    const rph = await uploadIfMissing(bg, owner, "ref_publisher", wasm.ref_publisher, book);
    const o = owner.publicKey();
    const pool = await deployContract(bg, owner, "Comet pool U (verifier behind a reference)", cometHash, [], book);
    book.add("u", "owner", "comet.init(20/80 TUSDC/TBLND)", await bg.send(owner, new Contract(pool).call("init", sc.addr(o), sc.vec(sc.addr(A), sc.addr(B)), sc.vec(sc.i128(2_000_000n), sc.i128(8_000_000n)), sc.vec(sc.i128(POOL_A), sc.i128(POOL_B)), sc.i128(30_000n))));
    const rp = await deployContract(bg, owner, "RefPublisher", rph, [sc.addr(o)], book);
    const tag = sc.str("comet-verifier");
    book.add("u", "owner", "ref.publish(tag, CometVerifier)", await bg.send(owner, new Contract(rp).call("publish", tag, sc.bytes(Buffer.from(vh, "hex")))));
    // The verifier's canary: LP shares at the address the reference deploys it at, before it exists.
    const vsalt = rand();
    const lp = await bg.balance(pool, o);
    book.add("u", "owner", "comet.transfer(LP / 1000 to the verifier's address: its canary)", await bg.transfer(owner, pool, bg.contractIdFor(rp, vsalt), lp / 1000n));
    const vr = book.add("u", "owner", "ref.deploy(tag) -> verifier running the referenced code", await bg.send(owner, new Contract(rp).call("deploy", tag, sc.bytes(vsalt), sc.vec(sc.addr(pool), sc.vec(sc.addr(A), sc.addr(B)), sc.vec(sc.u32(1), sc.u32(4))))));
    const verifier = vr.value as string;
    if (verifier !== bg.contractIdFor(rp, vsalt)) throw new Error(`the reference deployed the verifier at ${verifier}, not at its canary's address`);
    const g = book.add("u", "owner", "registry.new_guard(U)", await bg.newGuard(owner, { target: pool, freeze: [{ func: "set_freeze_status", args: [xdr.ScVal.scvBool(true)] }], unfreeze: [{ func: "set_freeze_status", args: [xdr.ScVal.scvBool(false)] }], role: "get_controller" }));
    const guard = g.value as string;
    book.add("u", "owner", "comet.set_controller(guard)", await bg.send(owner, new Contract(pool).call("set_controller", sc.addr(guard))));
    book.add("u", "owner", "registry.register(U, verifier behind the reference)", await bg.register(owner, { pool, guard, verifier, token: s.xlm, terms }));
    const ok0 = await bg.pinsOk(pool);
    const esc0 = await bg.balance(s.xlm, s.registry);
    const sw = book.add("u", "owner", "ref.publish(tag, VerifierOk): the swap, no call on the verifier", await bg.send(owner, new Contract(rp).call("publish", tag, sc.bytes(Buffer.from(okh, "hex")))));
    const ok1 = await bg.pinsOk(pool);
    // force: this row sends the claim the clients would refuse (NotPaid(1009)), to show the Registry marks it.
    const r = await bg.sealedClaim(whitehat, { pool, payee: whitehat.publicKey(), wasm: EXPLOIT }, { allowPinChange: true, force: true });
    book.add("u", "whitehat", "commit", r.commit);
    book.add("u", "whitehat", "claim_sealed after the swap", r.claim!);
    const o1 = r.claim!.outcome;
    const reg = await bg.registration(pool);
    const arm = await bg.arm(finder, { pool, payee: whitehat.publicKey(), wasm: EXPLOIT }, { allowPinChange: true });
    book.add("u", "finder", "arm after the swap", arm, false);
    const esc1 = await bg.balance(s.xlm, s.registry);
    result(6, "swap through a reference: pins_ok false, claim NotPaid(1009) and marked, arm refused #26, escrow kept",
      ok0 && !ok1 && !!o1 && !o1.paid && (o1 as any).code === 1009 && reg.changed_at !== undefined && reg.changed_at !== null && !reg.paid && !arm.ok && arm.errorCode === 26 && esc1 === esc0 && !(await frozen(pool)),
      `pins_ok ${ok0} -> ${ok1}; claim ${o1 ? explainOutcome(o1) : r.claim?.error}; changed_at ${reg.changed_at}; arm ${arm.error}`, [sw.hash, r.claim?.hash, arm.hash]);
  }

  // ---------- row 12: health of the published deployment ----------
  if (only.includes("health")) {
    console.log("\n== row 12: TTL health of deployments/testnet.json");
    try {
      const d = loadDeployment();
      const h: any = await new BreakGlass({ deployment: d }).health(d);
      result(12, "published deployment: every entry alive (no archived entry, no reset)", h.state === "OK" || h.state === "EXPIRING", `${h.state}: ${h.message} (${h.checked} entries checked, ${h.missing?.length ?? 0} missing)`);
    } catch (e: any) {
      result(12, "published deployment health", false, String(e?.message ?? e));
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = join(ROOT, "target/attack");
  mkdirSync(out, { recursive: true });
  const file = join(out, `testnet-${stamp}.json`);
  const big = (_k: string, v: any) => (typeof v === "bigint" ? v.toString() : v);
  writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), commit: process.env.BG_COMMIT ?? gitCommit(ROOT), rpcUrl: bg.rpcUrl, explorer: bg.explorer, stack: s, rows, race, steps: book.rows, feesXlm: units(book.fees()), seconds: Math.round((Date.now() - t0) / 1000) }, big, 2));
  writeFileSync(join(out, "testnet-latest.json"), readFileSync(file));
  const failed = rows.filter((r) => !r.pass);
  console.log(`\n${rows.length - failed.length}/${rows.length} testnet rows passed; ${file}; ${Math.round((Date.now() - t0) / 1000)} s; fees ${units(book.fees())} XLM`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
