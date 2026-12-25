// Deploying the Break Glass stack on testnet, shared by run.sh (scripts/bg-story.ts) and deploy.sh
// (scripts/bg-deploy.ts): test tokens, code uploads, Launcher, KitFactory, a kit, CometKit, Runner, spare pairs.
import { Address, Asset, Contract, Keypair, Operation, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, balanceKey, codeKey, instanceKey, keyId, registryKey, runnerOp, termsArg, type TermsInput, type TxResult } from "../client.js";
import { bytesToHex, get, hexToBytes, randomBytes, scAddress, sha256 } from "../util.js";
import type { DeployedPair, Deployment } from "../deployment.js";

export const XLM = 10_000_000n;
export const U = 10_000_000n; // one unit of a 7-decimal token
export const POOL_A = 1_000n * U; // TUSDC per pool
export const POOL_B = 100_000n * U; // TBLND per pool
export const CAPITAL = 2_000n * U; // attack capital per run (stands in for the attacker's flash loan)

/** The demo terms (docs/bounty-terms.md is the document; its sha256 is pinned as doc_hash). */
export const DEMO_TERMS = { bountyXlm: 50, bondXlm: 5, fullAtBps: 1_000, minLossBps: 10, armWindow: 12, noticeLedgers: 720, graceLedgers: 720, weightA: 0.2 };

export function demoTerms(docHash?: Uint8Array, docUrl = "docs/bounty-terms.md"): TermsInput {
  return {
    bounty: BigInt(DEMO_TERMS.bountyXlm) * XLM,
    bond: BigInt(DEMO_TERMS.bondXlm) * XLM,
    fullAtBps: DEMO_TERMS.fullAtBps,
    minLossBps: DEMO_TERMS.minLossBps,
    noticeLedgers: DEMO_TERMS.noticeLedgers,
    armWindow: DEMO_TERMS.armWindow,
    graceLedgers: DEMO_TERMS.graceLedgers,
    docHash,
    docUrl,
  };
}

/** Wasm short names the stack needs (files bg_<name>.wasm, plus Comet). */
export const PRODUCT_WASM = ["registry", "sandbox", "guard", "launcher", "kit_factory", "cometkit", "verifier_comet"] as const;
export const DEMO_WASM = ["runner", "exploit_comet", "exploit_comet_one_round", "exploit_harmless"] as const;
export const DRILL_WASM = ["drill_floor_verifier", "drill_exploit_vault"] as const;
export const COMET = "comet_ef4cbfad";

/** Every transaction the scripts send, for the step log, the cost total and the explorer links. */
export type Row = { step: string; actor: string; what: string; ok: boolean; hash?: string; feeStroops?: string; ms: number; ledger?: number; error?: string; note?: string };

export class Book {
  rows: Row[] = [];
  constructor(public log: (s: string) => void = (s) => console.log(s)) {}
  /** Record a result; throw if it is not what was expected. */
  add(step: string, actor: string, what: string, r: TxResult, expectOk = true, note?: string): TxResult {
    const row: Row = { step, actor, what, ok: r.ok, hash: r.hash, feeStroops: r.feeCharged?.toString(), ms: r.ms, ledger: r.ledger, error: r.error, note };
    this.rows.push(row);
    const flag = r.ok === expectOk ? "  " : "!!";
    const out = r.ok ? "ok" : `REFUSED ${r.error}`;
    this.log(`${flag} ${step.padEnd(6)} ${actor.padEnd(9)} ${what.slice(0, 58).padEnd(58)} ${out.slice(0, 48).padEnd(48)} ${(r.hash ?? "-").slice(0, 10)} ${(r.ms / 1000).toFixed(1)} s`);
    if (r.ok !== expectOk) throw new Error(`step ${step} (${what}): expected ${expectOk ? "success" : "failure"}, got ${out}`);
    return r;
  }
  /** Total fees charged, stroops. */
  fees(filter: (r: Row) => boolean = () => true): bigint {
    return this.rows.filter(filter).reduce((n, r) => n + BigInt(r.feeStroops ?? 0), 0n);
  }
}

export const xlmSac = (bg: BreakGlass) => Asset.native().contractId(bg.passphrase);

/** A classic asset issued by `issuer`, wrapped as a Stellar Asset Contract (deployed if missing). */
export async function ensureSac(bg: BreakGlass, issuer: Keypair, code: string, book: Book): Promise<string> {
  const asset = new Asset(code, issuer.publicKey());
  const id = asset.contractId(bg.passphrase);
  if (!(await bg.wasmHashOf(id))) book.add("sac", "owner", `deploy SAC ${code}`, await bg.send(issuer, Operation.createStellarAssetContract({ asset })));
  return id;
}

/** Upload a Wasm unless the network already has that code. Returns its sha256 (hex). */
export async function uploadIfMissing(bg: BreakGlass, signer: Keypair, name: string, wasm: Uint8Array, book: Book): Promise<string> {
  const h = bytesToHex(sha256(wasm));
  const { found } = await bg.entries([codeKeyOf(h)]);
  if (!found.size) book.add("upload", "owner", `upload ${name} (${wasm.length} B)`, await bg.send(signer, Operation.uploadContractWasm({ wasm: wasm as any })));
  return h;
}
const codeKeyOf = (h: string) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: hexToBytes(h) as any }));

/** Deploy an instance of uploaded code with constructor args. Returns the contract id. */
export async function deployContract(bg: BreakGlass, signer: Keypair, label: string, wasmHash: string, args: xdr.ScVal[], book: Book, salt = randomBytes(32)): Promise<string> {
  const r = book.add(
    "deploy",
    "owner",
    `deploy ${label}`,
    await bg.send(signer, Operation.createCustomContract({ address: Address.fromString(signer.publicKey()), wasmHash: hexToBytes(wasmHash) as any, salt: salt as any, constructorArgs: args })),
  );
  return r.value as string;
}

export type Stack = {
  owner: string;
  xlm: string;
  tusdc: string;
  tblnd: string;
  launcher: string;
  factory: string;
  registry: string;
  sandbox: string;
  cometkit: string;
  runner: string;
  hashes: Record<string, string>;
  txs: Record<string, string>;
};

/**
 * Upload every Wasm the network lacks and deploy a fresh stack: Launcher, KitFactory, a kit for `owner`,
 * CometKit (approved attacks: the two demo attacks) and the Runner.
 */
export async function deployStack(bg: BreakGlass, owner: Keypair, wasm: Record<string, Uint8Array>, book: Book): Promise<Stack> {
  const tusdc = await ensureSac(bg, owner, "TUSDC", book);
  const tblnd = await ensureSac(bg, owner, "TBLND", book);
  const hashes: Record<string, string> = {};
  for (const [n, w] of Object.entries(wasm)) hashes[n] = await uploadIfMissing(bg, owner, n, w, book);
  const H = (n: string) => {
    if (!hashes[n]) throw new Error(`deployStack: no Wasm for ${n}`);
    return hashes[n];
  };
  const bytesArg = (h: string) => xdr.ScVal.scvBytes(hexToBytes(h) as any);
  const txs: Record<string, string> = {};
  const launcher = await deployContract(bg, owner, "Launcher", H("launcher"), [], book);
  txs.launcher = book.rows.at(-1)!.hash!;
  const factory = await deployContract(bg, owner, "KitFactory", H("kit_factory"), [bytesArg(H("sandbox")), bytesArg(H("registry")), bytesArg(H("guard")), scAddress(launcher)], book);
  txs.factory = book.rows.at(-1)!.hash!;
  const kit = book.add("kit", "owner", "factory.deploy_kit(owner)", await bg.invoke(owner, bg.kitFactoryClient(factory), "deploy_kit", { protocol: owner.publicKey(), salt: randomBytes(32) }));
  txs.kit = kit.hash!;
  const { registry, sandbox } = kit.value as { registry: string; sandbox: string };
  const attacks = xdr.ScVal.scvVec([bytesArg(H("exploit_comet")), bytesArg(H("exploit_comet_one_round"))]);
  const cometkit = await deployContract(bg, owner, "CometKit", H("cometkit"), [bytesArg(H(COMET)), bytesArg(H("verifier_comet")), attacks, nativeToScVal(CAPITAL, { type: "i128" })], book);
  txs.cometkit = book.rows.at(-1)!.hash!;
  const runner = await deployContract(bg, owner, "Runner", H("runner"), [], book);
  txs.runner = book.rows.at(-1)!.hash!;
  bg.registryId = registry;
  return { owner: owner.publicKey(), xlm: xlmSac(bg), tusdc, tblnd, launcher, factory, registry, sandbox, cometkit, runner, hashes, txs };
}

/** The demo pool: 20/80 TUSDC/TBLND, 1,000 / 100,000, 0.3% fee (Comet's own init arguments). */
export function poolSpec(s: Pick<Stack, "tusdc" | "tblnd">) {
  return { tokens: [s.tusdc, s.tblnd], weights: [2_000_000n, 8_000_000n], vweights: [1, 4], balances: [POOL_A, POOL_B], swap_fee: 30_000n };
}

/**
 * Spawn a protected pool and its twin through CometKit.spawn_pair, paid by `owner`. `source` sends it (a channel
 * account in a parallel deploy; then the owner's auth entries are signed for it). Returns the pair.
 */
export async function spawnPair(bg: BreakGlass, s: Stack, owner: Keypair, terms: TermsInput, book: Book, step: string, source: Keypair = owner) {
  const r = book.add(
    step,
    "owner",
    "cometkit.spawn_pair (protected pool + twin)",
    await bg.invoke(source, bg.cometKitClient(s.cometkit), "spawn_pair", { owner: owner.publicKey(), registry: s.registry, spec: poolSpec(s), bounty_token: s.xlm, terms: termsArg(terms), salt: randomBytes(32) }, source === owner ? {} : { authSigners: [owner] }),
  );
  const v = r.value as { protected: { pool: string; guard: string; verifier: string }; twin: string };
  return { pool: v.protected.pool, guard: v.protected.guard, verifier: v.protected.verifier, twin: v.twin, tx: r.hash! };
}

/** Spawn only a protected pool (CometKit.spawn). */
export async function spawnProtected(bg: BreakGlass, s: Stack, owner: Keypair, terms: TermsInput, book: Book, step: string) {
  const r = book.add(step, "owner", "cometkit.spawn (protected pool)", await bg.invoke(owner, bg.cometKitClient(s.cometkit), "spawn", { owner: owner.publicKey(), registry: s.registry, spec: poolSpec(s), bounty_token: s.xlm, terms: termsArg(terms), salt: randomBytes(32) }));
  const v = r.value as { pool: string; guard: string; verifier: string };
  return { ...v, tx: r.hash! };
}

/** Mint `amount` TUSDC (the owner issues it) to a fresh Runner salt's address. Returns the salt (hex). */
export async function fundRunnerSalt(bg: BreakGlass, s: Stack, owner: Keypair, book: Book, step: string, what: string, source: Keypair = owner, amount = CAPITAL): Promise<string> {
  const salt = randomBytes(32);
  const at = bg.runnerAddress(s.runner, salt);
  book.add(step, "owner", what, await bg.transfer(source, s.tusdc, at, amount, owner.publicKey(), source === owner ? undefined : [owner]));
  return bytesToHex(salt);
}

/** A spare pair for the site: spawn_pair plus two funded Runner salts. */
// CometKit numbers its pairs (PairAt(n), pair_count), so two spawns simulated against the same count collide and
// only one survives the ledger. Spawns are therefore queued one at a time; the salt funding around them runs in
// parallel across channel accounts.
let spawnQueue: Promise<unknown> = Promise.resolve();
function serialSpawn<T>(f: () => Promise<T>): Promise<T> {
  const run = spawnQueue.then(f, f);
  spawnQueue = run.catch(() => undefined);
  return run;
}

export async function sparePair(bg: BreakGlass, s: Stack, owner: Keypair, terms: TermsInput, book: Book, id: string, source: Keypair = owner): Promise<DeployedPair> {
  const p = await serialSpawn(() => spawnPair(bg, s, owner, terms, book, id, source));
  const twinSalt = await fundRunnerSalt(bg, s, owner, book, id, "fund twinSalt (2,000 TUSDC at the Runner's address)", source);
  const stealSalt = await fundRunnerSalt(bg, s, owner, book, id, "fund stealSalt (2,000 TUSDC)", source);
  return { id, protected: p.pool, guard: p.guard, verifier: p.verifier, twin: p.twin, twinSalt, stealSalt, spawnTx: p.tx };
}

export { runnerOp };

// ---------- TTL: every entry the demo and the site touch ----------

const persistentOrCode = (k: xdr.LedgerKey) => {
  const t = String(get(k, "type") ?? get(k, "switch")?.name ?? "");
  if (/contractCode/.test(t)) return true;
  if (!/contractData/.test(t)) return false;
  const d = get(get(k, "contractData"), "durability");
  return String(get(d, "name") ?? d) === "persistent";
};

/** Footprint keys (persistent data, instances and code) of a simulated operation; none if the simulation failed. */
export async function footprintKeys(bg: BreakGlass, source: string, op: xdr.Operation): Promise<xdr.LedgerKey[]> {
  const sim = await bg.simulate(source, op);
  if (rpc.Api.isSimulationError(sim)) return [];
  const fp = get(get(sim.transactionData.build(), "resources"), "footprint");
  return [...(get(fp, "readOnly") ?? []), ...(get(fp, "readWrite") ?? [])].filter(persistentOrCode);
}

/**
 * Every ledger entry a deployment needs alive: each instance and code entry, and for every pair (canonical and
 * spare) the entries a claim and a twin attack touch (found by simulating them: pools, verifiers, Guards, token
 * balances, Registry and CometKit records), plus the funded Runner salts and exploit addresses.
 */
export async function deploymentKeys(bg: BreakGlass, d: Deployment, exploit: Uint8Array, log: (s: string) => void = () => {}, ozExploit?: Uint8Array): Promise<xdr.LedgerKey[]> {
  const keys = new Map<string, xdr.LedgerKey>();
  const add = (k: xdr.LedgerKey) => keys.set(keyId(k), k);
  for (const c of Object.values(d.instances)) add(instanceKey(c.id));
  for (const t of [d.contracts.tusdc, d.contracts.tblnd, d.contracts.xlm]) add(instanceKey(t));
  for (const h of new Set([...Object.values(d.instances).map((c) => c.wasm), ...Object.values(d.wasmSha256)])) if (/^[0-9a-f]{64}$/.test(h)) add(codeKey(h));
  for (const a of Object.values(d.inlineExploitAddress ?? {})) add(balanceKey(d.contracts.tusdc, a));
  const pairs = [...(d.canonical ? [d.canonical] : []), ...d.pairs];
  const sandbox = d.contracts.sandbox;
  let i = 0;
  for (const p of pairs) {
    for (const k of await footprintKeys(bg, d.viewSource, new Contract(sandbox).call("run_inline", scAddress(p.protected), scAddress(p.verifier), scAddress(p.guard), xdr.ScVal.scvBytes(exploit as any)))) add(k);
    for (const k of await footprintKeys(bg, d.viewSource, runnerOp(d.contracts.runner, exploit, p.twin, p.twinSalt))) add(k);
    for (const pool of [p.protected, p.twin]) for (const t of [d.contracts.tusdc, d.contracts.tblnd]) add(balanceKey(t, pool));
    for (const salt of [p.twinSalt, p.stealSalt]) add(balanceKey(d.contracts.tusdc, bg.runnerAddress(d.contracts.runner, salt)));
    for (const v of ["Reg", "Listed"]) add(registryKey(d.contracts.registry, v, scAddress(p.protected)));
    add(registryKey(d.contracts.registry, "Guard", scAddress(p.guard)));
    add(registryKey(d.contracts.cometkit, "Twin", scAddress(p.twin)));
    for (const id of [p.protected, p.guard, p.verifier, p.twin]) add(instanceKey(id));
    if (++i % 10 === 0) log(`   collected keys for ${i}/${pairs.length} pairs`);
  }
  const reg = new BreakGlass({ rpcUrl: bg.rpcUrl, passphrase: bg.passphrase, registry: d.contracts.registry, viewSource: d.viewSource });
  const nPools: number = await reg.view(reg.registryClient(), "pool_count");
  for (let j = 0; j < nPools; j++) add(registryKey(d.contracts.registry, "PoolAt", xdr.ScVal.scvU32(j)));
  const nPairs: number = await reg.view(reg.cometKitClient(d.contracts.cometkit), "pair_count");
  for (let j = 0; j < nPairs; j++) add(registryKey(d.contracts.cometkit, "PairAt", xdr.ScVal.scvU32(j)));
  if (d.defindex) {
    const x = d.defindex;
    for (const id of [x.vault, x.guard, x.floorVerifier, x.exploit, x.registry, x.sandbox]) add(instanceKey(id));
    for (const v of ["Reg", "Listed"]) add(registryKey(x.registry, v, scAddress(x.vault)));
    add(registryKey(x.registry, "Guard", scAddress(x.guard)));
    add(registryKey(x.registry, "PoolAt", xdr.ScVal.scvU32(0)));
  }
  if (d.oz) {
    // The OZ vault pairs: what a claim (run_inline on the OZ kit's Sandbox) and a thief's run on the twin touch, the
    // Registry records, the vaults' TUSDC balances, the funded Runner salts and the in-claim exploit address.
    const x = d.oz;
    add(balanceKey(d.contracts.tusdc, x.exploitAddress));
    let j = 0;
    const role = new Set((x.rolePairs ?? []).map((p) => p.id));
    for (const p of [...x.pairs, ...(x.rolePairs ?? [])]) {
      if (ozExploit && !role.has(p.id)) {
        for (const k of await footprintKeys(bg, d.viewSource, new Contract(x.sandbox).call("run_inline", scAddress(p.protected), scAddress(p.verifier), scAddress(p.guard), xdr.ScVal.scvBytes(ozExploit as any)))) add(k);
        for (const k of await footprintKeys(bg, d.viewSource, runnerOp(d.contracts.runner, ozExploit, p.twin, p.twinSalt))) add(k);
      }
      for (const pool of [p.protected, p.twin]) add(balanceKey(d.contracts.tusdc, pool));
      for (const salt of [p.twinSalt, p.stealSalt]) add(balanceKey(d.contracts.tusdc, bg.runnerAddress(d.contracts.runner, salt)));
      for (const v of ["Reg", "Listed"]) add(registryKey(x.registry, v, scAddress(p.protected)));
      add(registryKey(x.registry, "Guard", scAddress(p.guard)));
      add(registryKey(x.registry, "PoolAt", xdr.ScVal.scvU32(j++)));
      for (const id of [p.protected, p.guard, p.verifier, p.twin]) add(instanceKey(id));
    }
    for (const id of [x.registry, x.sandbox]) add(instanceKey(id));
  }
  // Only entries that exist can be extended.
  const { found } = await bg.entries([...keys.values()]);
  return [...keys.values()].filter((k) => found.has(keyId(k)));
}
