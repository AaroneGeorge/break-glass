// Testnet helpers for deploy-contracts.ts and story.ts.
// Keys come from the stellar CLI's local config (`stellar keys secret <alias>`); they are never printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const WASM_DIR = new URL("../target/wasm32v1-none/release/", import.meta.url);
export const XLM = 10_000_000n;

export const server = new rpc.Server(RPC_URL);
const key = (alias: string) => Keypair.fromSecret(execFileSync("stellar", ["keys", "secret", alias], { encoding: "utf8" }).trim());
export const COMET_WASM = readFileSync(new URL("../target/comet/comet_ef4cbfad.wasm", import.meta.url));
export const IDENTITIES = ["owner", "alice", "whitehat", "thief"];
export const K = Object.fromEntries(IDENTITIES.map((n) => [n, key(`bg-${n}`)])) as Record<string, Keypair>;
export const scAddr = (a: string) => nativeToScVal(Address.fromString(a));
export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const u32 = (v: number) => nativeToScVal(v, { type: "u32" });
export const sym = (s: string) => xdr.ScVal.scvSymbol(s);
export const vec = (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
export const bytes = (b: Buffer) => xdr.ScVal.scvBytes(b);
export const none = () => xdr.ScVal.scvVoid();
/** A contracttype struct: an ScMap with symbol keys in sorted order. */
export const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k] })));
/** A contracttype unit enum variant. */
export const unit = (variant: string) => vec(sym(variant));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const big = (_: string, x: any) => (typeof x === "bigint" ? x.toString() : x);
export const get = (o: any, k: string) => (typeof o?.[k] === "function" ? o[k]() : o?.[k]);

export type Metrics = { simWriteBytes?: number; writePad?: number; instructions: number; diskReadBytes: number; writeBytes: number; ro: number; rw: number; resourceFee: string; feeCharged?: string; txBytes: number; latestLedgerAtSim?: number };
export type Result = { ok: boolean; hash?: string; value?: any; error?: string; ms: number; metrics?: Metrics; footprintRw?: xdr.LedgerKey[]; ledger?: number; applicationOrder?: number };
export type Row = { step: string; actor: string; call: string; outcome: string; hash?: string; ms: number; metrics?: Metrics; ledger?: number };
export const rows: Row[] = [];
export const checks: { test: string; what: string; pass: boolean; detail: string }[] = [];

export function errorText(msg: string) {
  const m = /Error\((\w+), #?(\w+)\)/.exec(msg);
  return m ? `Error(${m[1]}, ${m[2]})` : msg.split("\n")[0].slice(0, 160);
}

export async function poll(h: string) {
  for (let i = 0; i < 90; i++) {
    const r = await server.getTransaction(h);
    if (r.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return r;
    await sleep(1000);
  }
  throw new Error(`tx ${h} not found after 90 s`);
}

function metricsOf(sim: rpc.Api.SimulateTransactionSuccessResponse, txBytes: number): Metrics {
  const data = sim.transactionData.build();
  const res = get(data, "resources");
  const fp = get(res, "footprint");
  return {
    instructions: Number(get(res, "instructions")),
    diskReadBytes: Number(get(res, "diskReadBytes")),
    writeBytes: Number(get(res, "writeBytes")),
    ro: get(fp, "readOnly").length,
    rw: get(fp, "readWrite").length,
    resourceFee: String(sim.minResourceFee),
    txBytes,
    latestLedgerAtSim: sim.latestLedger,
  };
}

export type SendOpts = { extraAuth?: (simAuth: xdr.SorobanAuthorizationEntry[]) => Promise<xdr.SorobanAuthorizationEntry[]>; simulateOnly?: boolean; noWritePad?: boolean };
export type Prepared = { ok: true; tx: Transaction; value: any; metrics: Metrics; footprintRw: xdr.LedgerKey[]; t0: number } | { ok: false; error: string; t0: number };

/**
 * Simulate and sign. `extraAuth` may replace the auth list after the first simulation (then the tx is
 * re-simulated with that list, which the RPC runs in enforcing mode). Write bytes are padded (see padWriteBytes).
 */
export async function prepare(source: Keypair, op: xdr.Operation, opts: SendOpts = {}): Promise<Prepared> {
  const t0 = Date.now();
  const fetched = await server.getAccount(source.publicKey());
  const build = (o: xdr.Operation) =>
    new TransactionBuilder(new Account(source.publicKey(), fetched.sequenceNumber()), { fee: BASE_FEE, networkPassphrase: PASSPHRASE }).addOperation(o).setTimeout(120).build();
  let tx = build(op);
  let sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), t0 };
  if (opts.extraAuth) {
    const auth = await opts.extraAuth(sim.result?.auth ?? []);
    const body = (op.body as any).invokeHostFunctionOp;
    tx = build(Operation.invokeHostFunction({ func: body.hostFunction, auth }));
    sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), t0 };
  }
  const value = sim.result?.retval ? scValToNative(sim.result.retval) : undefined;
  const simWriteBytes = Number(get(get(sim.transactionData.build(), "resources"), "writeBytes"));
  const pad = opts.simulateOnly || opts.noWritePad ? 0 : await padWriteBytes(sim);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(source);
  const txBytes = prepared.toEnvelope().toXDR().length;
  const metrics = metricsOf(sim, txBytes);
  metrics.simWriteBytes = simWriteBytes;
  metrics.writePad = pad;
  const footprintRw = get(get(get(sim.transactionData.build(), "resources"), "footprint"), "readWrite");
  return { ok: true, tx: prepared, value, metrics, footprintRw, t0 };
}

/** Send a prepared tx and wait for it. */
export async function submit(p: Prepared): Promise<Result> {
  if (!p.ok) return { ok: false, error: p.error, ms: Date.now() - p.t0 };
  const sent = await server.sendTransaction(p.tx);
  if (sent.status === "TRY_AGAIN_LATER") return { ok: false, error: "send TRY_AGAIN_LATER", ms: Date.now() - p.t0, hash: sent.hash };
  if (sent.status === "ERROR") {
    let code = "";
    try {
      code = (sent.errorResult as any)?.result().switch().name ?? "";
    } catch {}
    return { ok: false, error: `send ERROR ${code} ${JSON.stringify(sent.errorResult, big)?.slice(0, 160)}`, ms: Date.now() - p.t0, hash: sent.hash };
  }
  const res: any = await poll(sent.hash);
  const where = { ledger: res.ledger as number, applicationOrder: res.applicationOrder as number };
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) return { ok: false, error: `on-chain ${res.status}`, ms: Date.now() - p.t0, hash: sent.hash, metrics: p.metrics, ...where };
  p.metrics.feeCharged = String(get(res.resultXdr, "feeCharged"));
  return { ok: true, hash: sent.hash, value: res.returnValue ? scValToNative(res.returnValue) : undefined, ms: Date.now() - p.t0, metrics: p.metrics, footprintRw: p.footprintRw, ...where };
}

/** Simulate, sign, send, wait. `simulateOnly` stops after simulation. */
export async function send(source: Keypair, op: xdr.Operation, opts: SendOpts = {}): Promise<Result> {
  // A tx that is dropped (never seen on-chain, e.g. another client used the same account's sequence) or refused
  // for a stale sequence is rebuilt and sent again, up to three times.
  for (let attempt = 1; ; attempt++) {
    const p = await prepare(source, op, opts);
    if (!p.ok) return { ok: false, error: p.error, ms: Date.now() - p.t0 };
    if (opts.simulateOnly) return { ok: true, value: p.value, ms: Date.now() - p.t0, metrics: p.metrics, footprintRw: p.footprintRw };
    try {
      const r = await submit(p);
      const retry = !r.ok && /txBadSeq|TRY_AGAIN_LATER|tx_bad_seq/i.test(r.error ?? "");
      if (!retry || attempt >= 3) return r;
    } catch (e) {
      if (attempt >= 3 || !/not found after/.test(String(e))) throw e;
    }
    console.log(`   (resending: attempt ${attempt + 1})`);
    await sleep(3000);
  }
}

/**
 * Simulation under-counts write bytes after a rolled-back frame. The host charges a write for EVERY read-write
 * footprint entry that exists when the tx ends, changed or not (soroban-env-host e2e_invoke.rs). In recording mode
 * the rollback drops entries first loaded inside the failed frame from the storage map, so simulation counts 0 for
 * them; on-chain the map is pre-filled from the footprint and they are counted (first run: "operation byte-write
 * resources exceeds amount specified", 224 > 0). Fix: add the size of every existing read-write entry, and a
 * small fee margin (unused refundable fee is not charged). Mutates `sim` before assembleTransaction.
 */
export async function padWriteBytes(sim: rpc.Api.SimulateTransactionSuccessResponse) {
  const data = sim.transactionData.build();
  const res = get(data, "resources");
  const rw: xdr.LedgerKey[] = get(get(res, "footprint"), "readWrite");
  if (!rw.length) return 0;
  const found = await server.getLedgerEntries(...rw);
  const pad = found.entries.reduce((n, e) => n + e.val.toXDR().length + 8, 0); // LedgerEntry = data + seq + ext
  if (!pad) return 0;
  const fee = BigInt(sim.minResourceFee) + 20_000n;
  sim.transactionData.setResources(Number(get(res, "instructions")), Number(get(res, "diskReadBytes")), Number(get(res, "writeBytes")) + pad);
  sim.transactionData.setResourceFee(fee);
  sim.minResourceFee = fee.toString();
  return pad;
}

export const call = (id: string, fn: string, ...args: xdr.ScVal[]) => new Contract(id).call(fn, ...args);

export async function view(id: string, fn: string, ...args: xdr.ScVal[]) {
  const r = await send(K.owner, call(id, fn, ...args), { simulateOnly: true });
  if (!r.ok) throw new Error(`view ${fn}: ${r.error}`);
  return r.value;
}

export function fmt(v: any) {
  if (v instanceof Uint8Array) return Buffer.from(v).toString("hex");
  return v === undefined ? "" : JSON.stringify(v, big);
}

export function record(step: string, actor: string, what: string, r: Result, expectOk = true) {
  const outcome = r.ok ? `ok ${fmt(r.value)}`.trim() : `REFUSED ${r.error}`;
  rows.push({ step, actor, call: what, outcome, hash: r.hash, ms: r.ms, metrics: r.metrics, ledger: r.ledger });
  const flag = r.ok === expectOk ? "  " : "!!";
  console.log(`${flag} ${step.padEnd(5)} ${actor.padEnd(9)} ${what.padEnd(44)} ${outcome.slice(0, 60).padEnd(60)} ${r.hash ?? "-"} ${r.ms} ms`);
  if (r.ok !== expectOk) throw new Error(`unexpected result at step ${step}: ${outcome}`);
  return r;
}

export function check(test: string, what: string, pass: boolean, detail: string) {
  checks.push({ test, what, pass, detail });
  console.log(`   ${pass ? "PASS" : "FAIL"} ${test} ${what}: ${detail}`);
}

export const contractDataKey = (contract: string, keyVal: xdr.ScVal, durability = xdr.ContractDataDurability.persistent) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(contract).toScAddress(), key: keyVal, durability }));
export const instanceKey = (id: string) => contractDataKey(id, xdr.ScVal.scvLedgerKeyContractInstance());
export const codeKey = (h: Buffer) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: h }));
export const balanceKey = (sac: string, holder: string) => contractDataKey(sac, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), scAddr(holder)]));
export async function exists(k: xdr.LedgerKey) {
  return (await server.getLedgerEntries(k)).entries.length > 0;
}
export const sameKey = (a: xdr.LedgerKey, b: xdr.LedgerKey) => a.toXDR("base64") === b.toXDR("base64");

/** Contract id that `deployer` gets for `salt` (what the Launcher deploys inline). */
export function contractIdFor(deployer: string, salt: Buffer) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(PASSPHRASE)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

export const wasm = (n: string) => readFileSync(new URL(`bg_${n}.wasm`, WASM_DIR));

export async function deploy(step: string, name: string, args: xdr.ScVal[] = [], source = K.owner) {
  const r = record(step, "owner", `deploy ${name}`, await send(source, Operation.createCustomContract({
    address: Address.fromString(source.publicKey()),
    wasmHash: hash(wasm(name.split(":")[0])),
    salt: randomBytes(32),
    constructorArgs: args,
  })));
  return r.value as string;
}

export async function upload(step: string, name: string) {
  record(step, "owner", `upload ${name} (${wasm(name).length} B)`, await send(K.owner, Operation.uploadContractWasm({ wasm: wasm(name) })));
}

export const xlmSac = () => execFileSync("stellar", ["contract", "id", "asset", "--asset", "native", "--network", "testnet"], { encoding: "utf8" }).trim();

export async function latestLedger() {
  return (await server.getLatestLedger()).sequence;
}

/** Wait until the network's latest ledger is at least `seq`. */
export async function waitForLedger(seq: number) {
  for (let i = 0; i < 120; i++) {
    if ((await latestLedger()) >= seq) return;
    await sleep(1000);
  }
  throw new Error(`ledger ${seq} not reached`);
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest();

/** Registry.commitment: sha256("bg1/wasm" || payee XDR || pool XDR || sha256(wasm) || salt). */
export function commitment(payee: string, pool: string, w: Buffer, salt: Buffer) {
  return sha256(Buffer.concat([Buffer.from("bg1/wasm"), scAddr(payee).toXDR(), scAddr(pool).toXDR(), sha256(w), salt]));
}
