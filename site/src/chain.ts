// Break Glass site: the thin chain adapter. Everything the page does on testnet goes through this file, so it can
// be swapped for the browser SDK in ../sdk (track C) without touching the page. Browser-safe: no Node APIs.
//
// Keys made here are throwaway testnet keys; they live in this tab's memory (and sessionStorage, so a reload keeps
// them) and are never sent anywhere except as signatures on testnet transactions.
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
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
import type { Deployment, Pair } from "./config";

export type Timed<T> = T & { ms: number };
export type TxResult = {
  ok: boolean;
  hash?: string;
  ledger?: number;
  value?: any;
  error?: string;
  events?: DecodedEvent[];
  ms: number;
  /** Write bytes from simulation, and the pad added (see padWriteBytes). */
  simWriteBytes?: number;
  writePad?: number;
  feeCharged?: string;
};
export type DecodedEvent = { contract: string; name: string; topics: any[]; data: any };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const get = (o: any, k: string) => (typeof o?.[k] === "function" ? o[k]() : o?.[k]);

export const scAddr = (a: string) => nativeToScVal(Address.fromString(a));
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));
export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const bytesVal = (b: Uint8Array) => xdr.ScVal.scvBytes(b as any);
export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};

/** Short form of a Stellar error, e.g. "Error(Contract, #14)". */
export function errorText(msg: string) {
  const m = /Error\((\w+), #?(\w+)\)/.exec(msg);
  return m ? `Error(${m[1]}, #${m[2]})` : msg.split("\n")[0].slice(0, 200);
}

export class Chain {
  server: rpc.Server;
  constructor(public d: Deployment) {
    this.server = new rpc.Server(d.rpcUrl, { allowHttp: d.rpcUrl.startsWith("http://") });
  }

  explorerTx(h: string) {
    return `${this.d.explorer}/tx/${h}`;
  }
  explorerContract(id: string) {
    return `${this.d.explorer}/contract/${id}`;
  }

  // ---------- health ----------
  /** Health: RPC reachable, and the kit's contracts still live, with how many ledgers they have left. */
  async health(): Promise<{ state: "OK" | "EXPIRING" | "ARCHIVED" | "RESET" | "RPC_DOWN"; latest?: number; minTtl?: number; detail: string }> {
    let latest: number;
    try {
      latest = (await this.server.getLatestLedger()).sequence;
    } catch (e: any) {
      return { state: "RPC_DOWN", detail: `The testnet RPC (${this.d.rpcUrl}) did not answer: ${String(e?.message ?? e).slice(0, 120)}` };
    }
    const keys = [this.d.contracts.registry, this.d.contracts.sandbox, this.d.contracts.launcher, this.d.contracts.runner].map(instanceKey);
    const found = await this.server.getLedgerEntries(...keys);
    if (found.entries.length === 0) return { state: "RESET", latest, detail: "None of the demo contracts exist on testnet. Testnet may have been reset." };
    if (found.entries.length < keys.length) return { state: "ARCHIVED", latest, detail: `${keys.length - found.entries.length} of ${keys.length} demo contracts are archived or gone.` };
    const minTtl = Math.min(...found.entries.map((e) => (e.liveUntilLedgerSeq ?? latest) - latest));
    if (minTtl < 17_280) return { state: "EXPIRING", latest, minTtl, detail: `The demo contracts expire in about ${Math.round((minTtl * 5) / 3600)} hours.` };
    return { state: "OK", latest, minTtl, detail: `Testnet ledger ${latest}; demo contracts live for about ${Math.round((minTtl * 5) / 86400)} more days.` };
  }

  async latestLedger() {
    return (await this.server.getLatestLedger()).sequence;
  }

  async waitForLedger(seq: number, onTick?: (latest: number) => void) {
    for (let i = 0; i < 240; i++) {
      const l = await this.latestLedger();
      onTick?.(l);
      if (l >= seq) return l;
      await sleep(500);
    }
    throw new Error(`ledger ${seq} not reached`);
  }

  // ---------- keys and funding ----------
  /**
   * Friendbot with retry and backoff. Calls onBusy(attempt, waitMs) before each wait so the page can say
   * "Friendbot is busy". "Already funded" counts as success.
   */
  async friendbot(pub: string, onBusy?: (attempt: number, waitMs: number, why: string) => void, tries = 6) {
    let wait = 1500;
    for (let attempt = 1; attempt <= tries; attempt++) {
      let why = "";
      try {
        const r = await fetch(`${this.d.friendbotUrl}?addr=${encodeURIComponent(pub)}`);
        if (r.ok) return;
        const body = await r.text();
        if (r.status === 400 && /already|exist/i.test(body)) return;
        why = `HTTP ${r.status}`;
      } catch (e: any) {
        why = String(e?.message ?? e);
      }
      if (attempt === tries) throw new Error(`Friendbot is busy (${why}) after ${tries} tries`);
      onBusy?.(attempt, wait, why);
      await sleep(wait);
      wait = Math.min(wait * 2, 20_000);
    }
  }

  async accountExists(pub: string) {
    try {
      await this.server.getAccount(pub);
      return true;
    } catch {
      return false;
    }
  }

  async xlmBalance(pub: string): Promise<bigint> {
    const r = await this.server.getLedgerEntries(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(pub).xdrPublicKey() })));
    if (!r.entries.length) return 0n;
    return BigInt(String(get(get(r.entries[0].val, "account"), "balance")));
  }

  /** Classic createAccount from a funded key (one Friendbot call serves both throwaway keys). */
  async createAccount(from: Keypair, to: string, xlm: string): Promise<TxResult> {
    const t0 = now();
    const acct = await this.server.getAccount(from.publicKey());
    const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: this.d.passphrase })
      .addOperation(Operation.createAccount({ destination: to, startingBalance: xlm }))
      .setTimeout(60)
      .build();
    tx.sign(from);
    return this.submitSigned(tx, t0);
  }

  // ---------- reads ----------
  async readPair(p: Pair): Promise<PairState> {
    const c = this.d.contracts;
    const twinThief = contractIdFor(c.runner, hexToBytes(p.twinSalt), this.d.passphrase);
    const keys = [
      balanceKey(c.tusdc, p.twin),
      balanceKey(c.tblnd, p.twin),
      balanceKey(c.tusdc, p.protected),
      balanceKey(c.tblnd, p.protected),
      registryKey(c.registry, "Reg", p.protected),
      registryKey(c.registry, "Arm", p.protected),
      instanceKey(twinThief),
      balanceKey(c.tusdc, twinThief),
    ];
    const r = await this.server.getLedgerEntries(...keys);
    const byKey = new Map(r.entries.map((e) => [e.key.toXDR("base64"), e.val]));
    const val = (k: xdr.LedgerKey) => byKey.get(k.toXDR("base64"));
    const bal = (k: xdr.LedgerKey) => {
      const v = val(k);
      return v ? BigInt(scValToNative(cdVal(v)).amount) : 0n;
    };
    const regV = val(keys[4]);
    const reg = regV ? scValToNative(cdVal(regV)) : undefined;
    const armV = val(keys[5]);
    const arm = armV ? scValToNative(cdVal(armV)) : undefined;
    return {
      twinA: bal(keys[0]),
      twinB: bal(keys[1]),
      protA: bal(keys[2]),
      protB: bal(keys[3]),
      registered: !!reg,
      paid: !!reg?.paid,
      escrow: reg ? BigInt(reg.escrow) : 0n,
      bounty: reg ? BigInt(reg.terms.bounty) : 0n,
      bond: reg ? BigInt(reg.terms.bond) : 0n,
      armed: !!arm,
      twinAttackUsed: !!val(keys[6]),
      twinThiefCapital: bal(keys[7]),
      latestLedger: r.latestLedger,
    };
  }

  /** A pair nobody has touched: twin full, twin attack not run, protected pool registered, unpaid, not armed. */
  untouched(s: PairState) {
    return s.registered && !s.paid && !s.armed && !s.twinAttackUsed && s.twinA === s.protA && s.twinA > 0n && s.twinThiefCapital > 0n;
  }

  /**
   * Pick a spare pair at random and check on-chain that it is untouched; on a used pair, try the next one.
   * Two visitors can still pick the same pair in the same few seconds; the arm then fails with #21 (Armed) for
   * the second one, and the page retries on another pair.
   */
  async pickPair(skip: Set<string> = new Set(), onTry?: (p: Pair, ok: boolean) => void): Promise<{ pair: Pair; state: PairState } | undefined> {
    const order = shuffle(this.d.pairs.filter((p) => !skip.has(p.id)));
    for (const p of order.slice(0, 12)) {
      try {
        const s = await this.readPair(p);
        const ok = this.untouched(s);
        onTry?.(p, ok);
        if (ok) return { pair: p, state: s };
      } catch {
        onTry?.(p, false);
      }
    }
    return undefined;
  }

  /** Comet's freeze, read the way a trader meets it: simulate a 1 TUSDC swap. Comet's #14 = frozen. */
  async isFrozen(pool: string, source: string): Promise<{ frozen: boolean; error?: string }> {
    const c = this.d.contracts;
    const op = call(pool, "swap_exact_amount_in", scAddr(c.tusdc), i128(10_000_000n), scAddr(c.tblnd), i128(0n), i128(2n ** 126n), scAddr(source));
    const sim = await this.simulate(source, op);
    if (!rpc.Api.isSimulationError(sim)) return { frozen: false };
    const e = errorText(sim.error);
    return { frozen: e === "Error(Contract, #14)", error: e };
  }

  // ---------- transactions ----------
  async simulate(source: string, op: xdr.Operation) {
    const acct = await this.accountOrDummy(source);
    const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: this.d.passphrase }).addOperation(op).setTimeout(120).build();
    return this.server.simulateTransaction(tx);
  }

  private async accountOrDummy(pub: string) {
    try {
      return await this.server.getAccount(pub);
    } catch {
      return new Account(pub, "0");
    }
  }

  /**
   * Simulate, pad write bytes, sign, send, wait. The pad is required for any call that touches existing entries
   * inside a rolled-back frame (claim_armed): simulation under-counts their write bytes and the transaction
   * fails on-chain without it (spike RESULTS rule 9, attack row 11).
   */
  async send(source: Keypair, op: xdr.Operation, opts: { pad?: boolean } = {}): Promise<TxResult> {
    const t0 = now();
    const acct = await this.server.getAccount(source.publicKey());
    const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: this.d.passphrase }).addOperation(op).setTimeout(120).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), ms: now() - t0 };
    const simWriteBytes = Number(get(get(sim.transactionData.build(), "resources"), "writeBytes"));
    const writePad = opts.pad === false ? 0 : await this.padWriteBytes(sim);
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(source);
    const r = await this.submitSigned(prepared, t0);
    return { ...r, simWriteBytes, writePad };
  }

  async padWriteBytes(sim: rpc.Api.SimulateTransactionSuccessResponse) {
    const data = sim.transactionData.build();
    const res = get(data, "resources");
    const rw: xdr.LedgerKey[] = get(get(res, "footprint"), "readWrite");
    if (!rw.length) return 0;
    const found = await this.server.getLedgerEntries(...rw);
    const pad = found.entries.reduce((n, e) => n + e.val.toXDR().length + 8, 0);
    if (!pad) return 0;
    const fee = BigInt(sim.minResourceFee) + 20_000n;
    sim.transactionData.setResources(Number(get(res, "instructions")), Number(get(res, "diskReadBytes")), Number(get(res, "writeBytes")) + pad);
    sim.transactionData.setResourceFee(fee);
    sim.minResourceFee = fee.toString();
    return pad;
  }

  async submitSigned(tx: Transaction, t0 = now()): Promise<TxResult> {
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")
      return { ok: false, hash: sent.hash, error: `send ${sent.status}`, ms: now() - t0 };
    for (let i = 0; i < 120; i++) {
      const r = await this.server.getTransaction(sent.hash);
      if (r.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) {
        const events = decodeEvents(r);
        const feeCharged = r.status !== "FAILED" && (r as any).resultXdr ? String(get((r as any).resultXdr, "feeCharged")) : undefined;
        if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          const s = r as rpc.Api.GetSuccessfulTransactionResponse;
          return { ok: true, hash: sent.hash, ledger: s.ledger, value: s.returnValue ? scValToNative(s.returnValue) : undefined, events, ms: now() - t0, feeCharged };
        }
        const err = firstDiagnosticError((r as any).diagnosticEventsXdr ?? []);
        return { ok: false, hash: sent.hash, ledger: (r as any).ledger, error: `failed on-chain${err ? `: ${err}` : ""}`, events, ms: now() - t0 };
      }
      await sleep(500);
    }
    return { ok: false, hash: sent.hash, error: "not found after 60 s", ms: now() - t0 };
  }

  // ---------- the demo's three actions ----------
  /** Left pool: the thief runs the August attack for real (Runner deploys the exploit at a pre-funded address). */
  runTwinAttack(thief: Keypair, pair: Pair, wasm: Uint8Array) {
    return this.send(thief, call(this.d.contracts.runner, "run", bytesVal(wasm), scAddr(pair.twin), bytesVal(hexToBytes(pair.twinSalt))), { pad: false });
  }

  /**
   * Before the freeze: simulate the thief's run against the protected pool. It shows what the attack would do to
   * this pool (balance changes from simulation, nothing sent), and keeps a valid footprint so the thief can send
   * the very same attack after the freeze, as the strongest thief would.
   */
  async prepareSteal(thief: Keypair, pair: Pair, wasm: Uint8Array): Promise<StealPrep> {
    const c = this.d.contracts;
    const op = call(c.runner, "run", bytesVal(wasm), scAddr(pair.protected), bytesVal(hexToBytes(pair.stealSalt)));
    const sim = await this.simulate(thief.publicKey(), op);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error) };
    const before = (await this.readPair(pair)).protA;
    const after = tusdcAfter(sim, c.tusdc, pair.protected) ?? before;
    return { ok: true, op, sorobanData: sim.transactionData.build(), resourceFee: BigInt(sim.minResourceFee), simulatedBefore: before, simulatedAfter: after };
  }

  /** After the freeze: send the thief's prepared attack anyway (it must fail on-chain), and read Comet's error by simulation. */
  async steal(thief: Keypair, pair: Pair, prep: StealPrep, wasm: Uint8Array): Promise<TxResult & { simError?: string }> {
    const t0 = now();
    const c = this.d.contracts;
    const op = call(c.runner, "run", bytesVal(wasm), scAddr(pair.protected), bytesVal(hexToBytes(pair.stealSalt)));
    const sim = await this.simulate(thief.publicKey(), op);
    const simError = rpc.Api.isSimulationError(sim) ? errorText(sim.error) : undefined;
    if (!prep.ok) return { ok: false, error: simError ?? prep.error, simError, ms: now() - t0 };
    const acct = await this.server.getAccount(thief.publicKey());
    const fee = (prep.resourceFee + 100_000n).toString();
    const tx = new TransactionBuilder(acct, { fee, networkPassphrase: this.d.passphrase }).addOperation(prep.op).setSorobanData(prep.sorobanData).setTimeout(120).build();
    tx.sign(thief);
    const r = await this.submitSigned(tx, t0);
    return { ...r, simError };
  }

  commitment(payee: string, pool: string, wasm: Uint8Array, salt: Uint8Array) {
    return new Uint8Array(hash(concat(scAddr(payee).toXDR() as any, scAddr(pool).toXDR() as any, new Uint8Array(hash(wasm as any)), salt) as any));
  }

  arm(finder: Keypair, pair: Pair, commitment: Uint8Array) {
    return this.send(finder, call(this.d.contracts.registry, "arm", scAddr(finder.publicKey()), scAddr(pair.protected), bytesVal(commitment)), { pad: false });
  }

  claimArmed(finder: Keypair, pair: Pair, wasm: Uint8Array, salt: Uint8Array) {
    return this.send(finder, call(this.d.contracts.registry, "claim_armed", scAddr(finder.publicKey()), scAddr(pair.protected), bytesVal(wasm), bytesVal(salt)), { pad: true });
  }
}

export type PairState = {
  twinA: bigint;
  twinB: bigint;
  protA: bigint;
  protB: bigint;
  registered: boolean;
  paid: boolean;
  escrow: bigint;
  bounty: bigint;
  bond: bigint;
  armed: boolean;
  twinAttackUsed: boolean;
  twinThiefCapital: bigint;
  latestLedger: number;
};
export type StealPrep =
  | { ok: true; op: xdr.Operation; sorobanData: xdr.SorobanTransactionData; resourceFee: bigint; simulatedBefore: bigint; simulatedAfter: bigint }
  | { ok: false; error: string };

// ---------- helpers ----------
export const call = (id: string, fn: string, ...args: xdr.ScVal[]) => new Contract(id).call(fn, ...args);

const contractDataKey = (contract: string, keyVal: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(contract).toScAddress(), key: keyVal, durability: xdr.ContractDataDurability.persistent }));
export const instanceKey = (id: string) => contractDataKey(id, xdr.ScVal.scvLedgerKeyContractInstance());
export const balanceKey = (sac: string, holder: string) => contractDataKey(sac, xdr.ScVal.scvVec([sym("Balance"), scAddr(holder)]));
const registryKey = (registry: string, variant: string, pool: string) => contractDataKey(registry, xdr.ScVal.scvVec([sym(variant), scAddr(pool)]));

/** Contract id that `deployer` gets for `salt` (where the Runner or the Sandbox's Launcher deploys the attack). */
export function contractIdFor(deployer: string, salt: Uint8Array, passphrase: string) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(new TextEncoder().encode(passphrase) as any),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt: salt as any }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR() as any) as any);
}

function scValToNativeSafe(v: xdr.ScVal) {
  try {
    return scValToNative(v);
  } catch {
    return (v as any).type ?? (v as any).switch?.().name ?? "?";
  }
}

const big = (_: string, x: any) => (typeof x === "bigint" ? x.toString() : x);
export const toJson = (v: any) => JSON.stringify(v, big);

/** Contract events of a transaction, decoded (RPC `events.contractEventsXdr`, else the v4/v3 meta). */
export function decodeEvents(r: any): DecodedEvent[] {
  let evs: any[] = [];
  const ce = r?.events?.contractEventsXdr;
  if (Array.isArray(ce) && ce.length) evs = ce.flat();
  else {
    try {
      const meta: any = r.resultMetaXdr;
      const v4 = get(meta, "v4");
      const v3 = get(meta, "v3");
      if (v4) evs = get(v4, "operations").flatMap((o: any) => get(o, "events") ?? []);
      else if (v3) evs = get(get(v3, "sorobanMeta"), "events") ?? [];
    } catch {
      /* no meta */
    }
  }
  return evs.map((e) => {
    const body = get(get(e, "body"), "v0");
    const topics = (get(body, "topics") as xdr.ScVal[]).map(scValToNativeSafe);
    const cid = get(e, "contractId");
    const raw = cid ? (cid.value ?? cid) : undefined;
    const contract = raw ? StrKey.encodeContract(raw) : "";
    return { contract, name: String(topics[0] ?? ""), topics: topics.slice(1), data: scValToNativeSafe(get(body, "data")) };
  });
}

/** The first error a failed transaction's diagnostic events report, e.g. "Error(Contract, #14)". */
function firstDiagnosticError(diag: any[]): string | undefined {
  for (const d of diag) {
    const topics = (get(get(get(get(d, "event"), "body"), "v0"), "topics") ?? []) as xdr.ScVal[];
    const t = topics.map(scValToNativeSafe);
    if (t[0] === "error" && t[1] && typeof t[1] === "object" && "code" in t[1]) {
      const kind = String(t[1].type ?? "");
      return `Error(${kind.charAt(0).toUpperCase()}${kind.slice(1)}, #${t[1].code})`;
    }
  }
  return undefined;
}

/** The ScVal stored in a contract-data ledger entry. */
const cdVal = (entry: any): xdr.ScVal => get(get(entry, "contractData"), "val");

/** From a simulation's state changes: the TUSDC balance `holder` would have after the call. */
function tusdcAfter(sim: rpc.Api.SimulateTransactionSuccessResponse, sac: string, holder: string): bigint | undefined {
  const key = balanceKey(sac, holder).toXDR("base64");
  for (const ch of (sim as any).stateChanges ?? []) {
    if (ch.key?.toXDR("base64") === key && ch.after) return BigInt(scValToNative(cdVal(get(ch.after, "data"))).amount);
  }
  return undefined;
}

function shuffle<T>(a: T[]) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

/** 7-decimal token units to a display number. */
export const units = (v: bigint) => Number(v) / 1e7;
