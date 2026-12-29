// BreakGlass: the SDK's client. Browser-safe (fetch, Web Crypto, @stellar/stellar-sdk only).
//
// It is built on the generated bindings (bindings/, copied into src/bindings/ by scripts/gen-bindings.sh): every contract call is encoded with the binding's contract
// spec (`spec.funcArgsToScVals`) and its result decoded with it (`spec.funcResToNative`), so names and types come
// from the contracts. The transaction path itself is ours, because claims need the write-byte pad between
// simulation and assembly (pad.ts), which the bindings' AssembledTransaction cannot do.
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Client as RegistryClient } from "./bindings/registry.js";
import { Client as SandboxClient } from "./bindings/sandbox.js";
import { Client as GuardClient } from "./bindings/guard.js";
import { Client as CometKitClient } from "./bindings/cometkit.js";
import { Client as KitFactoryClient } from "./bindings/kit-factory.js";
import { Client as LauncherClient } from "./bindings/launcher.js";
import { Client as VerifierClient } from "./bindings/verifier-comet.js";
import { CODE, COMET_FROZEN_ERROR, OZ_ENFORCED_PAUSE, claimVerdict, decodeLoss, decodeOutcome, errorText, parseError, type ClaimVerdict, type Outcome } from "./codes.js";
import { decodeEvents, firstDiagnosticError, registryEvents, type DecodedEvent, type RegistryEvent } from "./events.js";
import { padWriteBytes, type PadResult } from "./pad.js";
import { TESTNET, type Deployment } from "./deployment.js";
import { friendbot, type FriendbotOptions } from "./friendbot.js";
import {
  asXdrBytes,
  bytesToHex,
  concatBytes,
  contractIdFor,
  get,
  hashBytes,
  hexToBytes,
  randomBytes,
  scAddress,
  scI128,
  sha256,
  sleep,
} from "./util.js";

/** A source of read-only simulations when no key is given (any account id works; it need not exist). */
export const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export type BreakGlassOptions = {
  rpcUrl?: string;
  passphrase?: string;
  friendbotUrl?: string;
  explorer?: string;
  /** The kit's Registry. Taken from `deployment.contracts.registry` if absent. */
  registry?: string;
  /** deployments/testnet.json, parsed. Gives the registry, explorer and the health check's targets. */
  deployment?: Deployment;
  /** Source account of read-only simulations (default: the deployment's viewSource, else a null account). */
  viewSource?: string;
  /** Inclusion fee per transaction in stroops (default BASE_FEE, 100). */
  inclusionFee?: string;
  /** Poll interval for getTransaction, ms (default 500). */
  pollMs?: number;
  /** Transaction timeout, seconds (default 60). */
  timeoutSec?: number;
};

export type Resources = { instructions: number; diskReadBytes: number; writeBytes: number; readOnly: number; readWrite: number; resourceFee: string };

export type TxResult<T = any> = {
  ok: boolean;
  hash?: string;
  ledger?: number;
  /** Return value, decoded with the contract's spec when the call went through `invoke`. */
  value?: T;
  /** Error text, e.g. "Error(Contract, #21)" or "failed on-chain: Error(Contract, #14)". */
  error?: string;
  /** Contract error code if the error is one. */
  errorCode?: number;
  /** The transaction was never included before its time bound (send() then retries once with 10x the fee). */
  dropped?: boolean;
  events: DecodedEvent[];
  /** Fee charged on-chain, stroops. */
  feeCharged?: bigint;
  /** What padWriteBytes changed (claims). */
  pad?: PadResult;
  resources?: Resources;
  /** Not sent: the simulation's result failed `SendOptions.vet` (a claim that would neither pay nor return the bond). */
  refused?: ClaimVerdict;
  /** Wall time from the first RPC call to the final result. */
  ms: number;
};

export type SendOptions = {
  /** Pad write bytes after simulation (default false; claims set it). */
  pad?: boolean;
  /** Stop after simulation; nothing is signed or sent. */
  simulateOnly?: boolean;
  /** Keys that sign address-credential auth entries the simulation asks for (when they are not the source). */
  authSigners?: Keypair[];
  /** Override the inclusion fee for this transaction (stroops). */
  inclusionFee?: string;
  /** Decode the return value with this function. */
  decode?: (v: xdr.ScVal) => any;
  /**
   * Judge the simulated (decoded) return value before anything is signed: a verdict with `send: false` stops here
   * and the result comes back `ok: false` with `refused` set. The claim helpers set it (`claimVerdict`) unless
   * `force`.
   */
  vet?: (value: any) => ClaimVerdict;
};

/** A prepared (simulated, padded, signed) transaction, ready to send later. */
export type Prepared = { ok: true; tx: Transaction; pad?: PadResult; resources: Resources; t0: number; decode?: (v: xdr.ScVal) => any } | { ok: false; error: string; errorCode?: number; refused?: ClaimVerdict; t0: number };

export type ClaimInput = { pool: string; payee: string; wasm: Uint8Array; salt: Uint8Array };
/**
 * `force`: send even when the simulated outcome would neither pay nor return the bond (`claimVerdict`). Only the
 * boolean `true` forces (and only `true` for `allowPinChange`); any other value, `"false"` or `1` included, does not. Without it
 * the claim helpers refuse such a claim: nothing is signed or sent, and the result has `refused` (the verdict, with
 * the simulated outcome and the reason) and `outcome` set to the simulated one.
 */
export type ClaimOptions = { allowPinChange?: boolean; force?: boolean };
export type ClaimResult = TxResult & { outcome?: Outcome; claimed?: Extract<RegistryEvent, { name: "claimed" }>; disarmed?: Extract<RegistryEvent, { name: "disarmed" }> };

export type HealthState = "OK" | "EXPIRING" | "ARCHIVED" | "RESET" | "RPC_DOWN";
export type HealthReport = {
  state: HealthState;
  /** One sentence for people. */
  message: string;
  latestLedger?: number;
  /** Fewest ledgers any checked entry has left. */
  minTtl?: number;
  /** About how many days that is (5 s ledgers). */
  minTtlDays?: number;
  checked: number;
  missing: string[];
  wrongCode: { name: string; id: string; expected: string; found: string }[];
  expiring: { name: string; ttl: number }[];
};

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const ms = (t0: number) => Math.round(now() - t0);

// ---------- ledger keys ----------

export const contractDataKey = (contract: string, key: xdr.ScVal, durability: any = xdr.ContractDataDurability.persistent) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(contract).toScAddress(), key, durability }));
export const instanceKey = (id: string) => contractDataKey(id, xdr.ScVal.scvLedgerKeyContractInstance());
export const codeKey = (wasmHash: Uint8Array | string) =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: asXdrBytes(typeof wasmHash === "string" ? hexToBytes(wasmHash) : wasmHash) }));
/** A Stellar Asset Contract balance entry of a contract holder. */
export const balanceKey = (sac: string, holder: string) => contractDataKey(sac, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), scAddress(holder)]));
/** A Registry storage entry keyed by one value: Reg(pool), Arm(pool), Guard(guard), Listed(pool), PoolAt(u32). */
export const registryKey = (registry: string, variant: string, arg: xdr.ScVal) => contractDataKey(registry, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant), arg]));
export const accountKey = (g: string) => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(g).xdrPublicKey() }));
export const keyId = (k: xdr.LedgerKey) => k.toXDR("base64");

/** The contract data value stored in a ledger entry. */
export const entryVal = (entryData: any): xdr.ScVal => get(get(entryData, "contractData"), "val");

/** From a simulation's state changes: the amount a SAC balance entry (`balanceKey`) would hold after the call. */
export function balanceAfter(sim: rpc.Api.SimulateTransactionSuccessResponse, key: xdr.LedgerKey): bigint | undefined {
  const id = keyId(key);
  for (const ch of (sim as any).stateChanges ?? []) {
    if (ch.key && keyId(ch.key) === id && ch.after) return BigInt(scValToNative(entryVal(typeof ch.after.data === "function" ? ch.after.data() : ch.after.data)).amount);
  }
  return undefined;
}

// ---------- the client ----------

export class BreakGlass {
  readonly server: rpc.Server;
  readonly rpcUrl: string;
  readonly passphrase: string;
  readonly friendbotUrl: string;
  readonly explorer: string;
  readonly deployment?: Deployment;
  registryId?: string;
  viewSource: string;
  inclusionFee: string;
  pollMs: number;
  timeoutSec: number;
  private clients = new Map<string, any>();

  constructor(o: BreakGlassOptions = {}) {
    const d = o.deployment;
    this.deployment = d;
    this.rpcUrl = o.rpcUrl ?? d?.rpcUrl ?? TESTNET.rpcUrl;
    this.passphrase = o.passphrase ?? d?.passphrase ?? TESTNET.passphrase;
    this.friendbotUrl = o.friendbotUrl ?? d?.friendbotUrl ?? TESTNET.friendbotUrl;
    this.explorer = o.explorer ?? d?.explorer ?? TESTNET.explorer;
    this.registryId = o.registry ?? d?.contracts.registry;
    this.viewSource = o.viewSource ?? d?.viewSource ?? NULL_ACCOUNT;
    // 10,000 stroops (0.001 XLM): enough to clear testnet surge pricing; only the clearing price is charged.
    this.inclusionFee = o.inclusionFee ?? "10000";
    this.pollMs = o.pollMs ?? 500;
    this.timeoutSec = o.timeoutSec ?? 60;
    this.server = withRetry(new rpc.Server(this.rpcUrl, { allowHttp: this.rpcUrl.startsWith("http://") }));
  }

  /** A client on another Registry (a kit's) that shares this one's RPC connection and settings. */
  forRegistry(registry: string, viewSource = this.viewSource): BreakGlass {
    const b = new BreakGlass({ rpcUrl: this.rpcUrl, passphrase: this.passphrase, friendbotUrl: this.friendbotUrl, explorer: this.explorer, registry, viewSource, inclusionFee: this.inclusionFee, pollMs: this.pollMs, timeoutSec: this.timeoutSec });
    (b as { server: rpc.Server }).server = this.server;
    return b;
  }

  // ---------- bindings ----------

  private client<T>(Ctor: new (o: any) => T, id: string): T {
    const k = `${Ctor.name}:${id}`;
    let c = this.clients.get(k);
    if (!c) {
      c = new Ctor({ contractId: id, networkPassphrase: this.passphrase, rpcUrl: this.rpcUrl, allowHttp: this.rpcUrl.startsWith("http://") });
      this.clients.set(k, c);
    }
    return c;
  }
  registryClient = (id = this.reg()) => this.client(RegistryClient, id);
  sandboxClient = (id: string) => this.client(SandboxClient, id);
  guardClient = (id: string) => this.client(GuardClient, id);
  cometKitClient = (id: string) => this.client(CometKitClient, id);
  kitFactoryClient = (id: string) => this.client(KitFactoryClient, id);
  launcherClient = (id: string) => this.client(LauncherClient, id);
  verifierClient = (id: string) => this.client(VerifierClient, id);

  private reg(): string {
    if (!this.registryId) throw new Error("no registry: pass `registry` or a deployment");
    return this.registryId;
  }

  /** Build the operation for `fn` on contract `id`, with args encoded by the binding's spec. */
  op(c: { spec: any; options: { contractId: string } }, fn: string, args: Record<string, any> = {}): xdr.Operation {
    return new Contract(c.options.contractId).call(fn, ...c.spec.funcArgsToScVals(fn, args));
  }

  /** Simulate `fn` and decode its result with the binding's spec. Throws with the contract error on failure. */
  async view<T = any>(c: { spec: any; options: { contractId: string } }, fn: string, args: Record<string, any> = {}, source = this.viewSource): Promise<T> {
    const sim = await this.simulate(source, this.op(c, fn, args));
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(`${fn}: ${errorText(sim.error)}`, parseError(sim.error)?.code);
    return c.spec.funcResToNative(fn, sim.result?.retval ?? xdr.ScVal.scvVoid());
  }

  /** Sign, send and wait for `fn`, decoding the result with the binding's spec. */
  invoke<T = any>(signer: Keypair, c: { spec: any; options: { contractId: string } }, fn: string, args: Record<string, any> = {}, opts: SendOptions = {}): Promise<TxResult<T>> {
    return this.send(signer, this.op(c, fn, args), { decode: (v) => c.spec.funcResToNative(fn, v), ...opts });
  }

  // ---------- transactions ----------

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }

  /** Wait until the network's latest ledger is at least `seq`. */
  async waitForLedger(seq: number, onTick?: (latest: number) => void, timeoutMs = 120_000): Promise<number> {
    const t0 = now();
    for (;;) {
      const l = await this.latestLedger();
      onTick?.(l);
      if (l >= seq) return l;
      if (now() - t0 > timeoutMs) throw new Error(`ledger ${seq} not reached in ${timeoutMs / 1000} s (latest ${l})`);
      await sleep(this.pollMs);
    }
  }

  private async sourceAccount(pub: string): Promise<Account> {
    try {
      return await this.server.getAccount(pub);
    } catch {
      return new Account(pub, "0");
    }
  }

  private build(source: Account, op: xdr.Operation, fee = this.inclusionFee) {
    return new TransactionBuilder(source, { fee, networkPassphrase: this.passphrase }).addOperation(op).setTimeout(this.timeoutSec).build();
  }

  /** Simulate one operation from `source` (an account id; it need not exist for read-only calls). */
  async simulate(source: string, op: xdr.Operation) {
    return this.server.simulateTransaction(this.build(await this.sourceAccount(source), op));
  }

  /**
   * Simulate, optionally sign foreign auth entries and pad write bytes, assemble and sign. Nothing is sent, so
   * the result can be sent later (the strongest thief signs his run before the freeze).
   */
  async prepare(signer: Keypair, op: xdr.Operation, opts: SendOptions = {}): Promise<Prepared> {
    const t0 = now();
    const acct = await this.server.getAccount(signer.publicKey());
    const fee = opts.inclusionFee ?? this.inclusionFee;
    let tx = this.build(new Account(acct.accountId(), acct.sequenceNumber()), op, fee);
    let sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), errorCode: parseError(sim.error)?.code, t0 };
    if (opts.authSigners?.length) {
      const signed = await this.signAuth(sim.result?.auth ?? [], opts.authSigners);
      const body = get(get(op, "body"), "invokeHostFunctionOp");
      tx = this.build(new Account(acct.accountId(), acct.sequenceNumber()), Operation.invokeHostFunction({ func: get(body, "hostFunction"), auth: signed }), fee);
      sim = await this.server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), errorCode: parseError(sim.error)?.code, t0 };
    }
    if (opts.vet) {
      const rv = sim.result?.retval;
      const verdict = opts.vet(rv ? (opts.decode ? opts.decode(rv) : scValToNative(rv)) : undefined);
      if (!verdict.send) return { ok: false, error: verdict.reason, refused: verdict, t0 };
    }
    const pad = opts.pad && !opts.simulateOnly ? await padWriteBytes(sim, this.server) : undefined;
    const resources = resourcesOf(sim);
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);
    return { ok: true, tx: prepared, pad, resources, t0, decode: opts.decode };
  }

  /** Sign address-credential auth entries for the given keys; source-account entries are left as they are. */
  async signAuth(entries: xdr.SorobanAuthorizationEntry[], signers: Keypair[]): Promise<xdr.SorobanAuthorizationEntry[]> {
    const until = (await this.latestLedger()) + 200;
    const byPub = new Map(signers.map((k) => [k.publicKey(), k]));
    const out: xdr.SorobanAuthorizationEntry[] = [];
    for (const e of entries) {
      const creds = get(e, "credentials");
      // Protocol 30 simulations return ADDRESS_V2 credentials (CAP-71); older ones ADDRESS; delegates nest them.
      const addr = get(creds, "address") ?? get(creds, "addressV2") ?? get(get(creds, "addressWithDelegates"), "addressCredentials");
      if (!addr) {
        out.push(e);
        continue;
      }
      const who = Address.fromScAddress(get(addr, "address")).toString();
      const kp = byPub.get(who);
      out.push(kp ? await authorizeEntry(e, kp, until, this.passphrase) : e);
    }
    return out;
  }

  /** Send a prepared transaction and wait for its result. */
  async submit<T = any>(p: Prepared): Promise<TxResult<T>> {
    if (!p.ok) return { ok: false, error: p.error, errorCode: p.errorCode, refused: p.refused, events: [], ms: ms(p.t0) };
    let sent = await this.server.sendTransaction(p.tx);
    for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 10; i++) {
      await sleep(1000 + i * 500);
      sent = await this.server.sendTransaction(p.tx);
    }
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")
      return { ok: false, hash: sent.hash, error: `send ${sent.status}${sent.status === "ERROR" ? ` ${resultCode(get(sent, "errorResult"))}` : ""}`, events: [], ms: ms(p.t0), pad: p.pad, resources: p.resources };
    const t0 = now();
    for (;;) {
      const r: any = await this.server.getTransaction(sent.hash);
      if (r.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) {
        const base = { hash: sent.hash, ledger: r.ledger as number, events: decodeEvents(r), feeCharged: feeCharged(r), pad: p.pad, resources: p.resources, ms: ms(p.t0) };
        if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          const rv: xdr.ScVal | undefined = r.returnValue;
          return { ok: true, ...base, value: rv ? (p.decode ? p.decode(rv) : scValToNative(rv)) : undefined };
        }
        const diag = firstDiagnosticError(r);
        return { ok: false, ...base, error: `failed on-chain (${resultCode(r.resultXdr)})${diag ? `: ${diag}` : ""}`, errorCode: parseError(diag)?.code };
      }
      // Past its time bound a transaction can no longer be included: it was dropped (fee too low under surge
      // pricing, or lost), and building it again is safe.
      const maxTime = Number(get(p.tx, "timeBounds")?.maxTime ?? 0) * 1000;
      if (now() > (maxTime > 0 ? maxTime + 15_000 : t0 + 90_000))
        return { ok: false, hash: sent.hash, dropped: true, error: `dropped: not included before its time bound (${Math.round((now() - t0) / 1000)} s)`, events: [], ms: ms(p.t0) };
      await sleep(this.pollMs);
    }
  }

  /** Simulate, (pad,) sign, send, wait. With `simulateOnly` it stops after simulation. */
  async send<T = any>(signer: Keypair, op: xdr.Operation, opts: SendOptions = {}): Promise<TxResult<T>> {
    if (opts.simulateOnly) {
      const t0 = now();
      const sim = await this.simulate(signer.publicKey(), op);
      if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), errorCode: parseError(sim.error)?.code, events: [], ms: ms(t0) };
      const rv = sim.result?.retval;
      return { ok: true, value: rv ? (opts.decode ? opts.decode(rv) : scValToNative(rv)) : undefined, events: [], resources: resourcesOf(sim), ms: ms(t0) };
    }
    return this.resending(opts.inclusionFee ?? this.inclusionFee, async (inclusionFee) => this.submit<T>(await this.prepare(signer, op, { ...opts, inclusionFee })));
  }

  /**
   * Build and send again, from a fresh sequence number, when the network says the sequence was stale (txBadSeq:
   * another transaction from the same account landed first) up to 3 times, or when the transaction was dropped
   * (once, with 10x the inclusion fee).
   */
  private async resending<T>(fee: string, attempt: (fee: string) => Promise<TxResult<T>>): Promise<TxResult<T>> {
    let r = await attempt(fee);
    for (let i = 0; i < 3 && !r.ok && /txBadSeq|tx_bad_seq/.test(r.error ?? ""); i++) {
      await sleep(500 + Math.random() * 1500);
      r = await attempt(fee);
    }
    if (r.dropped) r = await attempt(String(Number(fee) * 10));
    return r;
  }

  /** A plain classic transaction (payments, createAccount, trustlines). */
  async sendClassic(signer: Keypair, ops: xdr.Operation[], fee = this.inclusionFee): Promise<TxResult> {
    return this.resending(fee, (f) => this.sendClassicOnce(signer, ops, f));
  }

  private async sendClassicOnce(signer: Keypair, ops: xdr.Operation[], fee: string): Promise<TxResult> {
    const t0 = now();
    const acct = await this.server.getAccount(signer.publicKey());
    const b = new TransactionBuilder(acct, { fee, networkPassphrase: this.passphrase });
    for (const o of ops) b.addOperation(o);
    const tx = b.setTimeout(this.timeoutSec).build();
    tx.sign(signer);
    return this.submit({ ok: true, tx, resources: { instructions: 0, diskReadBytes: 0, writeBytes: 0, readOnly: 0, readWrite: 0, resourceFee: "0" }, t0 });
  }

  explorerTx = (h: string) => `${this.explorer}/tx/${h}`;
  explorerContract = (id: string) => `${this.explorer}/contract/${id}`;
  explorerAccount = (id: string) => `${this.explorer}/account/${id}`;

  // ---------- keys and funding ----------

  /** Fund a testnet account with Friendbot, with retry and backoff ("already funded" counts as success). */
  friendbot(pub: string, opts: FriendbotOptions = {}) {
    return friendbot(this.friendbotUrl, pub, opts);
  }

  async accountExists(pub: string): Promise<boolean> {
    return (await this.server.getLedgerEntries(accountKey(pub))).entries.length > 0;
  }

  /** XLM balance of an account (G...) in stroops; 0 if it does not exist. */
  async xlmBalance(pub: string): Promise<bigint> {
    const r = await this.server.getLedgerEntries(accountKey(pub));
    return r.entries.length ? BigInt(String(get(get(r.entries[0].val, "account"), "balance"))) : 0n;
  }

  /** Token balance of any holder, by simulating `token.balance(holder)` (works for SACs and Wasm tokens). */
  async balance(token: string, holder: string): Promise<bigint> {
    const sim = await this.simulate(this.viewSource, new Contract(token).call("balance", scAddress(holder)));
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(`balance: ${errorText(sim.error)}`, parseError(sim.error)?.code);
    return BigInt(scValToNative(sim.result!.retval));
  }

  /** SAC balances of contract holders in one `getLedgerEntries` call (missing entry = 0). */
  async sacBalances(pairs: { token: string; holder: string }[]): Promise<bigint[]> {
    const keys = pairs.map((p) => balanceKey(p.token, p.holder));
    const r = await this.server.getLedgerEntries(...keys);
    const by = new Map(r.entries.map((e) => [keyId(e.key), e.val]));
    return keys.map((k) => {
      const v = by.get(keyId(k));
      return v ? BigInt(scValToNative(entryVal(v)).amount) : 0n;
    });
  }

  /** Transfer `amount` of `token` from the signer to `to` (an issuer's transfer of its own asset mints). */
  transfer(signer: Keypair, token: string, to: string, amount: bigint, from = signer.publicKey(), authSigners?: Keypair[]) {
    return this.send(signer, new Contract(token).call("transfer", scAddress(from), scAddress(to), scI128(amount)), { authSigners });
  }

  // ---------- Registry: views ----------

  registration(pool: string) {
    return this.view<any>(this.registryClient(), "registration", { pool });
  }
  armOf(pool: string) {
    return this.view<any>(this.registryClient(), "arm_of", { pool });
  }
  pinsOk(pool: string) {
    return this.view<boolean>(this.registryClient(), "pins_ok", { pool });
  }
  async pools(): Promise<string[]> {
    const out: string[] = [];
    for (let start = 0; ; start += 50) {
      const page: string[] = await this.view(this.registryClient(), "pools", { start, limit: 50 });
      out.push(...page);
      if (page.length < 50) return out;
    }
  }
  /** Where an inline exploit with this Wasm runs during a claim on this kit (fund it with the attack's capital). */
  exploitAddress(wasm: Uint8Array): Promise<string> {
    return this.view<string>(this.registryClient(), "exploit_address", { wasm_hash: sha256(wasm) });
  }

  /** Commitment for an inline or armed claim, computed locally (matches `Registry.commitment`). */
  commitment(payee: string, pool: string, wasm: Uint8Array, salt: Uint8Array): Uint8Array {
    return sha256(concatBytes(new TextEncoder().encode("bg1/wasm"), xdrOf(payee), xdrOf(pool), sha256(wasm), salt));
  }
  /** Commitment for a claim by address (matches `Registry.commitment_at`). */
  commitmentAt(payee: string, pool: string, exploit: string, salt: Uint8Array): Uint8Array {
    return sha256(concatBytes(new TextEncoder().encode("bg1/addr"), xdrOf(payee), xdrOf(pool), xdrOf(exploit), salt));
  }

  /**
   * Pin check before sending: every code hash pinned at `register` (verifier, pool, Guard) still matches. A claim
   * after a pin change pays nothing (1009), so the claim helpers refuse to send unless `allowPinChange`.
   */
  async pinCheck(pool: string): Promise<{ ok: boolean; registered: boolean; detail: string }> {
    const reg = await this.registration(pool);
    if (!reg) return { ok: false, registered: false, detail: "pool is not registered in this Registry" };
    const ok = await this.pinsOk(pool);
    return { ok, registered: true, detail: ok ? "pins match" : "a pinned code hash (verifier, pool or Guard) changed since register: a claim would be NotPaid(1009)" };
  }

  // ---------- finder side ----------

  /** Record a commitment for a plain sealed claim. Returns the ledger it was first recorded at. */
  commit(by: Keypair, pool: string, hash: Uint8Array) {
    return this.invoke<number>(by, this.registryClient(), "commit", { by: by.publicKey(), pool, hash });
  }

  /**
   * Freeze first: arm `pool` with the commitment of (payee, wasm, salt). The bond (`armBond(pool)`, it doubles after
   * each slashed or expired arm) moves from the finder and the pool is frozen in this transaction. Refused with
   * `Frozen` (29) when the pool is already frozen by anyone, and with `ArmBudget` (33) when the pool's arm budget
   * for the period is spent (`armBudget(pool)`). Keep `salt`: the reveal needs it.
   */
  async arm(finder: Keypair, c: Omit<ClaimInput, "salt"> & { salt?: Uint8Array }, opts: { allowPinChange?: boolean } = {}) {
    const salt = c.salt ?? randomBytes(32);
    await this.guardPins(c.pool, opts.allowPinChange);
    const commitment = this.commitment(c.payee, c.pool, c.wasm, salt);
    const r = await this.invoke<number>(finder, this.registryClient(), "arm", { finder: finder.publicKey(), pool: c.pool, hash: commitment });
    return { ...r, salt, commitment, until: r.value, armed: registryEvents(r.events, this.registryId).find((e) => e.name === "armed") };
  }

  /**
   * Reveal an armed claim. Waits until one ledger after the arm. Anyone may submit it; no signature is needed.
   * Refused (nothing sent, `refused` set) when the simulation shows it would neither pay nor return the bond, e.g.
   * NotPaid(1002) after a donation to the pool since the arm; `force` sends it anyway (`claimVerdict`).
   */
  async claimArmed(submitter: Keypair, c: ClaimInput, opts: ClaimOptions & { armedAtLedger?: number } = {}): Promise<ClaimResult> {
    await this.guardPins(c.pool, opts.allowPinChange);
    const at = opts.armedAtLedger ?? (await this.armOf(c.pool))?.at;
    if (at !== undefined) await this.waitForLedger(Number(at) + 1);
    return this.claimResult(await this.invoke(submitter, this.registryClient(), "claim_armed", { payee: c.payee, pool: c.pool, wasm: c.wasm, salt: c.salt }, { pad: true, vet: this.vetFor("armed", opts.force) }));
  }

  /**
   * A plain sealed claim whose commitment is already recorded (at least one ledger ago). It also settles while the
   * pool is armed if the commitment is no newer than the arm (the open arm then ends `Superseded`, bond back); a
   * commitment made after the arm is refused with `Armed` (21). Refused (nothing sent) when the simulation shows
   * it would pay nothing (only a pool found broken, 1003, is sent unpaid); `force` sends it anyway.
   */
  async claimSealed(submitter: Keypair, c: ClaimInput, opts: ClaimOptions = {}): Promise<ClaimResult> {
    await this.guardPins(c.pool, opts.allowPinChange);
    return this.claimResult(await this.invoke(submitter, this.registryClient(), "claim_sealed", { payee: c.payee, pool: c.pool, wasm: c.wasm, salt: c.salt }, { pad: true, vet: this.vetFor("sealed", opts.force) }));
  }

  /** A sealed claim with an already-deployed exploit (commitment_at must be recorded). Refused as `claimSealed`. */
  async claimSealedAt(submitter: Keypair, c: { pool: string; payee: string; exploit: string; salt: Uint8Array }, opts: ClaimOptions = {}): Promise<ClaimResult> {
    await this.guardPins(c.pool, opts.allowPinChange);
    return this.claimResult(await this.invoke(submitter, this.registryClient(), "claim_sealed_at", { payee: c.payee, pool: c.pool, exploit: c.exploit, salt: c.salt }, { pad: true, vet: this.vetFor("sealed", opts.force) }));
  }

  /**
   * Commit, wait one ledger, claim (plain sealed, inline Wasm). `by` signs the commit and submits the claim. Unless
   * `force`, the probe runs first and nothing is committed when it shows the claim would pay nothing (`refused`).
   */
  async sealedClaim(by: Keypair, c: Omit<ClaimInput, "salt"> & { salt?: Uint8Array }, opts: ClaimOptions = {}): Promise<SealedRun> {
    const salt = c.salt ?? randomBytes(32);
    await this.guardPins(c.pool, opts.allowPinChange);
    if (opts.force !== true) {
      const v = claimVerdict((await this.probe(c.pool, c.wasm)).outcome, "sealed");
      if (!v.send) return refusedRun(v, salt);
    }
    const commit = await this.commit(by, c.pool, this.commitment(c.payee, c.pool, c.wasm, salt));
    if (!commit.ok) return { commit, claim: undefined, salt };
    await this.waitForLedger(Number(commit.value) + 1);
    const claim = await this.claimSealed(by, { ...c, salt }, { allowPinChange: true, force: opts.force });
    return { commit, claim, salt, refused: claim.refused };
  }

  /** Commit, wait, claim by address. Unless `force`, `probeAt` runs first, as in `sealedClaim`. */
  async sealedClaimAt(by: Keypair, c: { pool: string; payee: string; exploit: string; salt?: Uint8Array }, opts: ClaimOptions = {}): Promise<SealedRun> {
    const salt = c.salt ?? randomBytes(32);
    await this.guardPins(c.pool, opts.allowPinChange);
    if (opts.force !== true) {
      const v = claimVerdict(await this.probeAt(c.pool, c.exploit), "sealed");
      if (!v.send) return refusedRun(v, salt);
    }
    const commit = await this.commit(by, c.pool, this.commitmentAt(c.payee, c.pool, c.exploit, salt));
    if (!commit.ok) return { commit, claim: undefined, salt };
    await this.waitForLedger(Number(commit.value) + 1);
    const claim = await this.claimSealedAt(by, { ...c, salt }, { allowPinChange: true, force: opts.force });
    return { commit, claim, salt, refused: claim.refused };
  }

  /**
   * Report a broken pool: a plain sealed claim with a do-nothing Wasm. Expect NotPaid(1003) and a frozen pool. Sent
   * whatever the simulation says (`force`): the do-nothing Wasm has nothing to keep private.
   */
  report(by: Keypair, pool: string, harmlessWasm: Uint8Array, payee = by.publicKey()) {
    return this.sealedClaim(by, { pool, payee, wasm: harmlessWasm }, { allowPinChange: true, force: true });
  }

  /** The `vet` a claim helper sends with: `claimVerdict` on the simulated Outcome, none only when `force` is the boolean true (a string such as "false" from a file or an environment variable does not force). */
  private vetFor(kind: "armed" | "sealed", force?: boolean): SendOptions["vet"] {
    return force === true ? undefined : (v) => claimVerdict(decodeOutcome(v), kind);
  }

  /**
   * After the arm window: bond to the protocol and a strike (the next arm costs double); the arm's own freeze is
   * kept as a grace hold through `grace_ledgers` after the window's last ledger (lifted at once when that is 0 or
   * has passed), never an owner's hold. If the Guard lost its role (`RoleLost`) or a pin changed, the bond goes back
   * to the finder. A bond its recipient cannot receive joins the pool's escrow (`disarmed.bond_to` is then the
   * Registry). Anyone may call it. Padded like a claim: a refused bond transfer is a rolled-back frame, whose writes
   * the simulation undercounts (`pad.ts`).
   */
  async expire(submitter: Keypair, pool: string) {
    const r = await this.invoke<bigint>(submitter, this.registryClient(), "expire", { pool }, { pad: true });
    return { ...r, disarmed: registryEvents(r.events, this.registryId).find((e) => e.name === "disarmed") };
  }

  /** Keep-alive: extend the Registry, the registration and every contract a claim on `pool` runs. */
  bump(submitter: Keypair, pool: string) {
    return this.invoke(submitter, this.registryClient(), "bump", { pool });
  }

  /**
   * Fund the exploit's in-claim address with its capital. The capital is locked there for good: no claim spends it
   * (the run is rolled back) and nothing can withdraw it; later claims with the same Wasm on this kit reuse it.
   */
  async fundExploit(signer: Keypair, wasm: Uint8Array, token: string, amount: bigint) {
    const to = await this.exploitAddress(wasm);
    return { ...(await this.transfer(signer, token, to, amount)), address: to };
  }

  /**
   * Probe, nothing sent: simulate `Sandbox.run_inline(pool, verifier, guard, wasm)` and read the code. It answers
   * "would this claim pay, and how much loss would it prove", against the live pool, for free, also on a frozen pool
   * (the Sandbox lifts the freeze inside its own rolled-back frame). After a proven loss it also simulates the freeze
   * check the claim runs (`Sandbox.run_frozen`: the same exploit against the pool frozen) and reports it as
   * `outcome.freezeBlocks` and `freezeCode`.
   */
  async probe(pool: string, wasm: Uint8Array, source = this.viewSource) {
    const reg = await this.registration(pool);
    if (!reg) throw new Error(`pool ${pool} is not registered in ${this.registryId}`);
    const sandbox: string = await this.view(this.registryClient(), "sandbox");
    const args = { pool, verifier: reg.verifier, guard: reg.guard, wasm };
    const codeOf = (sim: rpc.Api.SimulateTransactionResponse) => {
      const err = rpc.Api.isSimulationError(sim) ? parseError(sim.error) : undefined;
      return err?.kind === "Contract" ? err.code : 0;
    };
    const sim = await this.simulate(source, this.op(this.sandboxClient(sandbox), "run_inline", args));
    const code = codeOf(sim);
    const proven = decodeLoss(code) !== undefined;
    const freezeCode = proven ? codeOf(await this.simulate(source, this.op(this.sandboxClient(sandbox), "run_frozen", args))) : undefined;
    const freezeBlocks = freezeCode === CODE.NOT_PROVEN || freezeCode === CODE.PROVEN_NO_LOSS;
    const outcome = decodeOutcome(proven ? ["Paid", payoutOf(reg.terms, code - 100_000), code - 100_000, true, freezeBlocks] : ["NotPaid", code]);
    const terms = reg.terms;
    const underFloor = outcome.paid && outcome.lossBps < Number(terms.min_loss_bps);
    return {
      pool,
      code,
      raw: rpc.Api.isSimulationError(sim) ? errorText(sim.error) : "Ok (unexpected: the Sandbox never returns Ok)",
      outcome: underFloor ? decodeOutcome(["NotPaid", 1007]) : outcome,
      paid: reg.paid as boolean,
      exploitAddress: await this.exploitAddress(wasm),
      /** The freeze check's own code (1002/1006: blocked; a loss code: not blocked; 1010: could not freeze). */
      freezeCode,
    };
  }

  /**
   * `probe` for a claim by address: simulate `Sandbox.run(pool, verifier, guard, exploit)` and read the Outcome a
   * sealed `claim_sealed_at` would settle with (no freeze check). Nothing is sent.
   */
  async probeAt(pool: string, exploit: string, source = this.viewSource): Promise<Outcome> {
    const reg = await this.registration(pool);
    if (!reg) throw new Error(`pool ${pool} is not registered in ${this.registryId}`);
    const sandbox: string = await this.view(this.registryClient(), "sandbox");
    const sim = await this.simulate(source, this.op(this.sandboxClient(sandbox), "run", { pool, verifier: reg.verifier, guard: reg.guard, exploit }));
    const err = rpc.Api.isSimulationError(sim) ? parseError(sim.error) : undefined;
    const code = err?.kind === "Contract" ? err.code : 0;
    const loss = decodeLoss(code);
    if (loss === undefined) return decodeOutcome(["NotPaid", code]);
    if (loss < Number(reg.terms.min_loss_bps)) return decodeOutcome(["NotPaid", CODE.UNDER_FLOOR]);
    return decodeOutcome(["Paid", payoutOf(reg.terms, loss), loss, true]);
  }

  private async guardPins(pool: string, allow?: boolean) {
    if (allow === true) return;
    const p = await this.pinCheck(pool);
    if (!p.ok) throw new PinCheckError(`pin check failed for ${pool}: ${p.detail}`);
  }

  private claimResult(r: TxResult): ClaimResult {
    const evs = registryEvents(r.events, this.registryId);
    return {
      ...r,
      outcome: r.ok && r.value !== undefined ? decodeOutcome(r.value) : r.refused?.outcome,
      claimed: evs.find((e) => e.name === "claimed") as any,
      disarmed: evs.find((e) => e.name === "disarmed") as any,
    };
  }

  // ---------- protocol side ----------

  /**
   * Deploy a Guard on `target` through the Registry. `role` is a no-argument getter that names the role holder
   * (Comet: `get_controller`; the OZ example vault: `pauser`), or with `hasRole: true` an OpenZeppelin
   * AccessControl role name (`Registry.new_role_guard`: the Guard asks the target's `has_role(guard, role)`).
   */
  newGuard(owner: Keypair, a: { target: string; freeze: { func: string; args: xdr.ScVal[] }[]; unfreeze: { func: string; args: xdr.ScVal[] }[]; role: string; hasRole?: boolean; salt?: Uint8Array }) {
    // Guard call args are Vec<Val>; encode them by hand so any ScVal (including the `__self` symbol) passes through.
    const callVec = (l: typeof a.freeze) =>
      xdr.ScVal.scvVec(l.map((c) => xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("args"), val: xdr.ScVal.scvVec(c.args) }), new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("func"), val: xdr.ScVal.scvSymbol(c.func) })])));
    const fn = a.hasRole ? "new_role_guard" : "new_guard";
    const op = new Contract(this.reg()).call(fn, scAddress(owner.publicKey()), scAddress(a.target), callVec(a.freeze), callVec(a.unfreeze), xdr.ScVal.scvSymbol(a.role), xdr.ScVal.scvBytes(asXdrBytes(a.salt ?? randomBytes(32))));
    return this.send<string>(owner, op);
  }

  /** Anyone: lift the grace hold a slashed or expired arm left on `pool`, once its last ledger has passed. */
  endGrace(signer: Keypair, pool: string) {
    return this.invoke<boolean>(signer, this.registryClient(), "end_grace", { pool });
  }

  /** Register a pool: escrow `terms.bounty` of `token` and pin the code hashes. Signed by the protocol. */
  register(protocol: Keypair, a: { pool: string; guard: string; verifier: string; token: string; terms: TermsInput }) {
    return this.invoke(protocol, this.registryClient(), "register", { pool: a.pool, guard: a.guard, verifier: a.verifier, token: a.token, terms: termsArg(a.terms) });
  }

  requestWithdraw(owner: Keypair, pool: string) {
    return this.invoke<number>(owner, this.registryClient(), "request_withdraw", { pool });
  }
  withdraw(owner: Keypair, pool: string) {
    return this.invoke<bigint>(owner, this.registryClient(), "withdraw", { pool });
  }

  // ---------- Comet helpers (the demo's pools) ----------

  /**
   * Comet's freeze, read the way a trader meets it: simulate a 1-unit swap of the pool's first token. Comet's
   * #14 means frozen. `source` should hold the token (the deployer, its issuer, does).
   */
  async cometFrozen(pool: string, tokenIn: string, tokenOut: string, source = this.viewSource): Promise<{ frozen: boolean; error?: string }> {
    const op = new Contract(pool).call("swap_exact_amount_in", scAddress(tokenIn), scI128(10_000_000n), scAddress(tokenOut), scI128(0n), scI128(2n ** 126n), scAddress(source));
    const sim = await this.simulate(source, op);
    if (!rpc.Api.isSimulationError(sim)) return { frozen: false };
    const e = parseError(sim.error);
    return { frozen: e?.kind === "Contract" && e.code === COMET_FROZEN_ERROR, error: e?.text ?? errorText(sim.error) };
  }

  /** What the next arm on `pool` costs now (stroops): `terms.bond * 2^strikes`. */
  async armBond(pool: string): Promise<bigint> {
    return BigInt(await this.view(this.registryClient(), "arm_bond", { pool }));
  }

  /**
   * The pool's arm budget now: ledgers of arm-held freeze still free in the current period (`left`) and the ledger a
   * new period starts with the whole budget (`resetsAt`). An arm reserves `arm_window + grace_ledgers + 1`; one that does
   * not fit is refused with `ArmBudget` (33). Arms may hold a pool for at most ARM_BUDGET_LEDGERS (4,320, about six
   * hours) in each ARM_BUDGET_PERIOD (17,280 ledgers, about a day). A sealed claim needs no budget.
   */
  async armBudget(pool: string): Promise<{ left: number; resetsAt: number }> {
    const b = await this.view<any>(this.registryClient(), "arm_budget", { pool });
    return { left: Number(b.left), resetsAt: Number(b.resets_at) };
  }

  /**
   * Who holds a pool's freeze, by its Guard's record: "Nobody", "Arm" (an open arm; only that arm's end lifts it),
   * "Grace" (a slashed or expired arm's freeze, kept for terms.grace_ledgers; the owner may release it at any time
   * and anyone may end it after `graceUntil`), or a hold only the owner lifts: "Owner", "FoundBroken", "Proven",
   * "PinChanged".
   */
  async frozenBy(guard: string): Promise<string> {
    const v = await this.view(this.guardClient(guard), "frozen_by");
    return Array.isArray(v) ? String(v[0]) : typeof v === "object" && v && "tag" in v ? String((v as any).tag) : String(v);
  }

  /** The last ledger of a grace hold (`Guard.grace_until`); 0 when the Guard holds none. */
  async graceUntil(guard: string): Promise<number> {
    return Number(await this.view(this.guardClient(guard), "grace_until"));
  }

  /** Owner only: freeze the pool and hold it (`Guard.hold`); an open arm's end will not lift it. */
  hold(owner: Keypair, guard: string) {
    return this.invoke(owner, this.guardClient(guard), "hold", {});
  }

  /** Owner only: lift any freeze through the Guard (`Guard.release`) and clear the record. */
  release(owner: Keypair, guard: string) {
    return this.invoke(owner, this.guardClient(guard), "release", {});
  }

  // ---------- OzVault helpers (the second pool shape: OpenZeppelin FungibleVault and Pausable) ----------

  /** OZ Pausable's `paused()` on the vault; undefined if the call fails (not a vault, or archived). */
  async vaultPaused(pool: string, source = this.viewSource): Promise<boolean | undefined> {
    const sim = await this.simulate(source, new Contract(pool).call("paused"));
    if (rpc.Api.isSimulationError(sim)) return undefined;
    return scValToNative(sim.result?.retval ?? xdr.ScVal.scvVoid()) === true;
  }

  /**
   * The vault's freeze, read the way a depositor meets it: simulate a 1-unit deposit by `source` (it must hold the
   * asset; the deployer, its issuer, does). OpenZeppelin's EnforcedPause (#1000) means frozen.
   */
  async vaultFrozen(pool: string, source = this.viewSource): Promise<{ frozen: boolean; error?: string }> {
    const sim = await this.simulate(source, new Contract(pool).call("deposit", scI128(10_000_000n), scAddress(source), scAddress(source), scAddress(source)));
    if (!rpc.Api.isSimulationError(sim)) return { frozen: false };
    const e = parseError(sim.error);
    return { frozen: e?.kind === "Contract" && e.code === OZ_ENFORCED_PAUSE, error: e?.text ?? errorText(sim.error) };
  }

  /** A vault's own record of what it owes holders, and its share supply. */
  async vaultBook(pool: string, source = this.viewSource): Promise<{ totalAssets: bigint; totalSupply: bigint }> {
    const read = async (fn: string) => {
      const sim = await this.simulate(source, new Contract(pool).call(fn));
      if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(`${fn}: ${errorText(sim.error)}`, parseError(sim.error)?.code);
      return BigInt(scValToNative(sim.result?.retval ?? xdr.ScVal.scvVoid()));
    };
    const [totalAssets, totalSupply] = await Promise.all([read("total_assets"), read("total_supply")]);
    return { totalAssets, totalSupply };
  }

  // ---------- code, TTL and health ----------

  /** The Wasm hash a contract instance runs (hex), "stellar_asset" for a SAC, or undefined if not found. */
  async wasmHashOf(id: string): Promise<string | undefined> {
    const r = await this.server.getLedgerEntries(instanceKey(id));
    return r.entries.length ? executableOf(r.entries[0].val) : undefined;
  }

  /** Download a Wasm from the network by its hash and check it. Browser-safe. */
  async fetchWasm(wasmHash: string): Promise<Uint8Array> {
    const r = await this.server.getLedgerEntries(codeKey(wasmHash));
    if (!r.entries.length) throw new Error(`code ${wasmHash.slice(0, 16)}... is not on this network (archived, or the network was reset)`);
    const code = get(get(r.entries[0].val, "contractCode"), "code") as Uint8Array;
    const got = bytesToHex(sha256(code));
    if (got !== wasmHash) throw new Error(`code ${wasmHash.slice(0, 16)}... came back with sha256 ${got.slice(0, 16)}...`);
    return new Uint8Array(code);
  }

  /** Entries that exist, with their live-until ledger, in batches of 200 keys. */
  async entries(keys: xdr.LedgerKey[]) {
    const out = new Map<string, { val: any; liveUntil?: number }>();
    let latest = 0;
    for (let i = 0; i < keys.length; i += 200) {
      const r = await this.server.getLedgerEntries(...keys.slice(i, i + 200));
      latest = r.latestLedger;
      for (const e of r.entries) out.set(keyId(e.key), { val: e.val, liveUntil: e.liveUntilLedgerSeq });
    }
    return { found: out, latest };
  }

  /** The network's maximum entry TTL (state archival setting), and the largest `extendTo` it allows. */
  async maxTtl(): Promise<{ maxEntryTtl: number; extendTo: number }> {
    try {
      const k = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId.configSettingStateArchival }));
      const r = await this.server.getLedgerEntries(k);
      const sa = get(get(r.entries[0].val, "configSetting"), "stateArchivalSettings") ?? get(get(r.entries[0].val, "configSetting"), "stateArchival");
      const max = Number(get(sa, "maxEntryTtl"));
      if (max > 0) return { maxEntryTtl: max, extendTo: max - 1 };
    } catch {
      /* fall through to the value read on 2026-12-25 */
    }
    return { maxEntryTtl: 3_110_400, extendTo: 3_110_399 };
  }

  /**
   * Extend the TTL of `keys` to `extendTo` ledgers from now, in batches (one ExtendFootprintTTL per batch).
   * Entries already live that long cost nothing. Returns the fees charged.
   */
  async extendTtl(signer: Keypair, keys: xdr.LedgerKey[], extendTo?: number, batch = 60, onBatch?: (done: number, r: TxResult) => void) {
    const to = extendTo ?? (await this.maxTtl()).extendTo;
    let fee = 0n;
    const results: TxResult[] = [];
    const uniq = [...new Map(keys.map((k) => [keyId(k), k])).values()];
    for (let i = 0; i < uniq.length; i += batch) {
      const part = uniq.slice(i, i + batch);
      const r = await this.footprintOp(signer, Operation.extendFootprintTtl({ extendTo: to }), part, "readOnly");
      if (!r.ok && batch > 5 && /limit|exceed|size|resource/i.test(r.error ?? "")) {
        const sub = await this.extendTtl(signer, part, to, Math.ceil(batch / 3), onBatch);
        fee += sub.fee;
        results.push(...sub.results);
        continue;
      }
      results.push(r);
      fee += r.feeCharged ?? 0n;
      onBatch?.(Math.min(i + batch, uniq.length), r);
      if (!r.ok) throw new Error(`extend TTL batch ${i / batch + 1}: ${r.error}`);
    }
    return { fee, results, extendTo: to, entries: uniq.length };
  }

  /** Restore archived entries (RestoreFootprint). */
  restore(signer: Keypair, keys: xdr.LedgerKey[]) {
    return this.footprintOp(signer, Operation.restoreFootprint({}), keys, "readWrite");
  }

  private async footprintOp(signer: Keypair, op: xdr.Operation, keys: xdr.LedgerKey[], side: "readOnly" | "readWrite", fee = this.inclusionFee): Promise<TxResult> {
    return this.resending(fee, (f) => this.footprintOpOnce(signer, op, keys, side, f));
  }

  private async footprintOpOnce(signer: Keypair, op: xdr.Operation, keys: xdr.LedgerKey[], side: "readOnly" | "readWrite", fee: string): Promise<TxResult> {
    const t0 = now();
    const acct = await this.server.getAccount(signer.publicKey());
    const data = side === "readOnly" ? new SorobanDataBuilder().setReadOnly(keys).build() : new SorobanDataBuilder().setReadWrite(keys).build();
    const tx = new TransactionBuilder(acct, { fee, networkPassphrase: this.passphrase }).addOperation(op).setSorobanData(data).setTimeout(this.timeoutSec).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: errorText(sim.error), events: [], ms: ms(t0) };
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);
    return this.submit({ ok: true, tx: prepared, resources: resourcesOf(sim), t0 });
  }

  /**
   * Health check against a deployment: every instance exists and runs the Wasm the file records, every code entry
   * exists, and how long they have left. States: OK; EXPIRING (under `expiringBelow` ledgers left, default 7 days);
   * ARCHIVED (some entries gone or past their TTL); RESET (none left, a ledger number below the deploy's, or an id
   * running other code); RPC_DOWN (the RPC did not answer).
   */
  async health(d: Deployment | undefined = this.deployment, opts: { expiringBelow?: number; answerWithinMs?: number } = {}): Promise<HealthReport> {
    if (!d) throw new Error("health needs a deployment (deployments/testnet.json)");
    const below = opts.expiringBelow ?? 120_960;
    const base = { checked: 0, missing: [] as string[], wrongCode: [] as HealthReport["wrongCode"], expiring: [] as HealthReport["expiring"] };
    let latest: number;
    try {
      // At most about 15 s: the retries ride out a busy RPC, but an RPC that is not there answers RPC_DOWN at once
      // rather than after the full 50 s of retries.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_, no) => {
        const ms = opts.answerWithinMs ?? 15_000;
        timer = setTimeout(() => no(new Error(`no answer within ${ms / 1000} s`)), ms);
      });
      try {
        latest = await Promise.race([this.latestLedger(), deadline]);
      } finally {
        clearTimeout(timer);
      }
    } catch (e: any) {
      return { state: "RPC_DOWN", message: `The testnet RPC (${this.rpcUrl}) did not answer: ${String(e?.message ?? e).slice(0, 120)}. Try again in a minute, or use another testnet RPC.`, ...base };
    }
    const recorded = `watch the recorded run of ${d.date.slice(0, 10)}, or run ./deploy.sh`;
    if (latest < d.ledger) return { state: "RESET", latestLedger: latest, message: `Testnet was reset (ledger ${latest} is below the deploy's ${d.ledger}); ${recorded}.`, ...base };
    const names = Object.keys(d.instances);
    const codes = [...new Set([...Object.values(d.instances).map((c) => c.wasm), ...Object.values(d.wasmSha256 ?? {})].filter((w) => /^[0-9a-f]{64}$/.test(w)))];
    const keys = [...names.map((n) => instanceKey(d.instances[n].id)), ...codes.map((h) => codeKey(h))];
    const { found } = await this.entries(keys);
    const r: HealthReport = { state: "OK", message: "", latestLedger: latest, ...base, checked: keys.length };
    let minTtl = Number.MAX_SAFE_INTEGER;
    const look = (label: string, k: xdr.LedgerKey) => {
      const e = found.get(keyId(k));
      if (!e || (e.liveUntil !== undefined && e.liveUntil < latest)) {
        r.missing.push(label);
        return undefined;
      }
      const ttl = (e.liveUntil ?? latest) - latest;
      minTtl = Math.min(minTtl, ttl);
      if (ttl < below) r.expiring.push({ name: label, ttl });
      return e;
    };
    for (const n of names) {
      const e = look(n, instanceKey(d.instances[n].id));
      const want = d.instances[n].wasm;
      if (e && want) {
        const got = executableOf(e.val);
        if (got !== want) r.wrongCode.push({ name: n, id: d.instances[n].id, expected: want, found: got ?? "?" });
      }
    }
    for (const h of codes) look(`code ${h.slice(0, 12)}`, codeKey(h));
    if (minTtl !== Number.MAX_SAFE_INTEGER) {
      r.minTtl = minTtl;
      r.minTtlDays = Math.round((minTtl * 5) / 86_400);
    }
    if (r.missing.length === keys.length) return { ...r, state: "RESET", message: `None of the deployment's contracts exist on testnet: it was probably reset; ${recorded}.` };
    if (r.wrongCode.length) return { ...r, state: "RESET", message: `${r.wrongCode.length} contract id(s) run other code than deployments/testnet.json records (${r.wrongCode[0].name}); ${recorded}.` };
    if (r.missing.length) return { ...r, state: "ARCHIVED", message: `${r.missing.length} of ${keys.length} entries are archived or gone (${r.missing.slice(0, 3).join(", ")}); restore them with \`bg keepalive --restore\` or run ./deploy.sh.` };
    if (r.expiring.length) return { ...r, state: "EXPIRING", message: `${r.expiring.length} entries expire in under ${Math.round((below * 5) / 86_400)} days (soonest ${r.expiring[0].name}, ${Math.round((minTtl * 5) / 3600)} h); run \`bg keepalive\`.` };
    return { ...r, state: "OK", message: `All ${keys.length} entries live; the soonest expires in about ${r.minTtlDays} days (testnet ledger ${latest}).` };
  }

  // ---------- addresses ----------

  /** Contract id `deployer` gets for `salt` on this network. */
  contractIdFor(deployer: string, salt: Uint8Array) {
    return contractIdFor(deployer, salt, this.passphrase);
  }
  /** Where the Runner deploys an attack for `salt` (fund it before a real run). */
  runnerAddress(runner: string, salt: Uint8Array | string) {
    return contractIdFor(runner, typeof salt === "string" ? hexToBytes(salt) : salt, this.passphrase);
  }
  /** `Launcher.address_for(caller, wasm_hash)` computed locally (Registry.exploit_address uses caller = Sandbox). */
  launcherAddressFor(launcher: string, caller: string, wasmHash: Uint8Array) {
    return contractIdFor(launcher, sha256(concatBytes(xdrOf(caller), wasmHash)), this.passphrase);
  }
}

// ---------- helpers ----------

export class PinCheckError extends Error {}

/** What `sealedClaim` and `sealedClaimAt` return; `refused` when nothing (or only the commitment) was sent. */
export type SealedRun = { commit: TxResult<number>; claim?: ClaimResult; salt: Uint8Array; refused?: ClaimVerdict };

function refusedRun(v: ClaimVerdict, salt: Uint8Array): SealedRun {
  return { commit: { ok: false, error: v.reason, refused: v, events: [], ms: 0 }, claim: undefined, salt, refused: v };
}
export class ContractCallError extends Error {
  constructor(msg: string, public readonly code?: number) {
    super(msg);
  }
}

/** Terms as the CLI and scripts give them (amounts in the token's smallest unit). */
export type TermsInput = {
  bounty: bigint;
  fullAtBps: number;
  minLossBps: number;
  noticeLedgers: number;
  bond: bigint;
  armWindow: number;
  /**
   * Ledgers the pool stays frozen after a slashed or expired arm (0..=17,280; default 0: lifted at once), counted
   * from the reveal for a slash and from the window's end for an expiry. With a bond, armWindow + graceLedgers must
   * be at most 4,320 (one arm must fit the arm budget).
   */
  graceLedgers?: number;
  docHash?: Uint8Array;
  docUrl?: string;
};

/** Terms in the bindings' shape. */
export function termsArg(t: TermsInput) {
  return {
    bounty: t.bounty,
    full_at_bps: t.fullAtBps,
    min_loss_bps: t.minLossBps,
    notice_ledgers: t.noticeLedgers,
    bond: t.bond,
    arm_window: t.armWindow,
    grace_ledgers: t.graceLedgers ?? 0,
    doc_hash: t.docHash ?? new Uint8Array(32),
    doc_url: t.docUrl ?? "",
  };
}

function payoutOf(terms: any, lossBps: number): bigint {
  const full = Number(terms.full_at_bps);
  return (BigInt(terms.bounty) * BigInt(Math.min(lossBps, full))) / BigInt(full);
}

/**
 * The demo Runner's real (unsandboxed) run of an attack Wasm against `pool`, deployed at the Runner's address for
 * `salt` (hex or bytes; fund that address first). It is what a thief who copied the Wasm would send.
 */
export function runnerOp(runner: string, wasm: Uint8Array, pool: string, salt: string | Uint8Array): xdr.Operation {
  const s = typeof salt === "string" ? hexToBytes(salt) : salt;
  return new Contract(runner).call("run", xdr.ScVal.scvBytes(asXdrBytes(wasm)), scAddress(pool), xdr.ScVal.scvBytes(asXdrBytes(s)));
}

/** ScVal XDR of an address, as the contracts hash it (`Address::to_xdr`). */
export const xdrOf = (a: string) => new Uint8Array(scAddress(a).toXDR());

function executableOf(entryData: any): string | undefined {
  const inst = get(entryVal(entryData), "instance");
  const exe = get(inst, "executable");
  const t = String(get(exe, "type") ?? get(exe, "switch")?.name ?? "");
  if (/stellarAsset/i.test(t)) return "stellar_asset";
  const h = get(exe, "wasmHash");
  return h ? bytesToHex(hashBytes(h)) : undefined;
}

function resourcesOf(sim: rpc.Api.SimulateTransactionSuccessResponse): Resources {
  const res = get(sim.transactionData.build(), "resources");
  const fp = get(res, "footprint");
  return {
    instructions: Number(get(res, "instructions")),
    diskReadBytes: Number(get(res, "diskReadBytes")),
    writeBytes: Number(get(res, "writeBytes")),
    readOnly: (get(fp, "readOnly") ?? []).length,
    readWrite: (get(fp, "readWrite") ?? []).length,
    resourceFee: String(sim.minResourceFee),
  };
}

function feeCharged(r: any): bigint | undefined {
  try {
    const v = get(r.resultXdr, "feeCharged");
    return v === undefined ? undefined : BigInt(String(v));
  } catch {
    return undefined;
  }
}

/** True for RPC errors worth retrying: overload (-32004 "queue full", 429, 503), timeouts and dropped connections. */
export function transientRpcError(e: any): boolean {
  // Axios puts its own string in `code` ("ERR_BAD_RESPONSE") and the HTTP status in `response.status`.
  const codes = [e?.code, e?.response?.status, e?.status, e?.response?.data?.error?.code];
  if (codes.some((c) => c === -32004 || c === 429 || c === 502 || c === 503 || c === 504 || c === "ECONNRESET" || c === "ETIMEDOUT" || c === "ECONNABORTED")) return true;
  const msg = String(e?.message ?? e?.response?.data?.error?.message ?? e ?? "");
  return /queue full|retry later|status code (429|50[234])|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|timeout|Too Many Requests|fetch failed/i.test(msg);
}

/**
 * The RPC server with every call retried on transient errors (up to 9 tries over about 50 s: 0.5 s doubling to 8 s,
 * with jitter).
 * Public testnet RPC sheds load with -32004 "preflight queue full; retry later" when many transactions are
 * simulated at once. sendTransaction is retried too: the same signed transaction has the same hash, so a repeat
 * is at worst a DUPLICATE, which submit() then polls like any pending one.
 */
export function withRetry(server: rpc.Server, tries = 9): rpc.Server {
  return new Proxy(server, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof v !== "function" || typeof prop === "symbol") return v;
      return async (...a: any[]) => {
        for (let i = 1; ; i++) {
          try {
            return await v.apply(target, a);
          } catch (e) {
            if (i >= tries || !transientRpcError(e)) throw e;
            await sleep(Math.min(8000, 500 * 2 ** (i - 1)) * (0.75 + Math.random() / 2));
          }
        }
      };
    },
  });
}

/** Name of a TransactionResult's code, e.g. "txFailed: resource_limit_exceeded" (either XDR object style). */
function resultCode(res: any): string {
  try {
    const r = get(res, "result");
    const top = String(get(r, "type") ?? get(r, "switch")?.name ?? "?");
    const ops = get(r, "results");
    if (Array.isArray(ops) && ops.length) {
      const j = JSON.stringify(ops[0], (_k, v) => (typeof v === "bigint" ? String(v) : v));
      const inner = /"([A-Za-z_]+)"\}*$/.exec(j ?? "")?.[1];
      return inner ? `${top}: ${inner}` : top;
    }
    return top;
  } catch {
    return "?";
  }
}
