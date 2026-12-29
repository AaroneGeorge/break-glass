// Break Glass site: the thin adapter over the browser-safe SDK (../sdk, "@break-glass/sdk"). The SDK does the
// work (retrying RPC, simulate, write-byte pad, arm, claim, event and outcome decoding, health); this file only
// adds what the page needs on top: picking an untouched spare pair, making a fresh pair from the visitor's own
// throwaway keys when none is left (makeOwnPair), and the thief's attempt prepared before the freeze and sent after it.
//
// Keys made by the page are throwaway testnet keys; they live in this tab's memory only.
import { Address, Asset, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  BreakGlass,
  OUTCOME_TABLE,
  balanceKey,
  bytesToHex,
  entryVal,
  explainOutcome,
  instanceKey,
  keyId,
  randomBytes,
  registryKey,
  runnerOp,
  sha256,
  hexToBytes,
  sleep,
  termsArg,
  withRetry,
  type ClaimResult,
  type DeployedPair,
  type Deployment,
  type HealthReport,
  type TxResult,
} from "@break-glass/sdk";
import { pickFirst, type Pick } from "./pairs";

/**
 * A visitor's own kit: a Registry and Sandbox from the shared KitFactory (same pinned code as the demo kit), owned
 * by a throwaway "protocol" key made in this tab, which also issues this pair's TUSDC and TBLND.
 */
export type OwnKit = { protocol: string; registry: string; sandbox: string; tusdc: string; tblnd: string; inClaim: string };
/** A spare pair from deployments/testnet.json, or (with `kit`) one this tab made with makeOwnPair. */
export type Pair = DeployedPair & { kit?: OwnKit };
export type OwnStep = { what: string; ok: boolean; hash?: string; ms: number; feeStroops: string };
export type OwnPair = { pair: Pair; state: PairState; protocol: Keypair; steps: OwnStep[]; rounds: number[]; ms: number; feeStroops: bigint; escrowStroops: bigint; sentXlm: number };
export { explainOutcome, OUTCOME_TABLE };
/** 7-decimal token units to a display number. */
export const units = (v: bigint) => Number(v) / 1e7;
export type { ClaimResult, Deployment, HealthReport, TxResult };

const big = (_: string, x: any) => (typeof x === "bigint" ? x.toString() : x);
export const toJson = (v: any) => JSON.stringify(v, big);
const now = () => performance.now();

export type PairState = {
  twinA: bigint;
  protA: bigint;
  protB: bigint;
  registered: boolean;
  paid: boolean;
  armed: boolean;
  twinAttackUsed: boolean;
  twinThiefCapital: bigint;
};

/** The thief's run against the protected pool, simulated before the freeze (footprint kept for sending later). */
export type StealPrep =
  | { ok: true; op: xdr.Operation; sorobanData: xdr.SorobanTransactionData; resourceFee: bigint; simulatedBefore: bigint; simulatedAfter: bigint }
  | { ok: false; error: string };

const U = 10_000_000n;

/**
 * The page's RPC connection: each HTTP request is given up after RPC_REQUEST_MS (a stalled request is then retried
 * by the SDK like any transient error, on a new request), and each call, the SDK's retries included, settles within
 * RPC_DEADLINE_MS: a hung or failing RPC ends in one plain error, never in a wait with no end. The SDK alone retries
 * for up to about 50 s, and gives a request no time limit.
 */
export const RPC_REQUEST_MS = 12_000;
export const RPC_DEADLINE_MS = 55_000;
export class RpcDeadline extends Error {}

function bounded(bg: BreakGlass, ms = RPC_DEADLINE_MS): BreakGlass {
  const inner = withRetry(new rpc.Server(bg.rpcUrl, { allowHttp: bg.rpcUrl.startsWith("http://"), timeout: RPC_REQUEST_MS }));
  (bg as { server: rpc.Server }).server = new Proxy(inner, {
    get(t, prop, recv) {
      const v = Reflect.get(t, prop, recv);
      if (typeof v !== "function" || typeof prop === "symbol") return v;
      return (...a: any[]) =>
        new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new RpcDeadline(`the testnet RPC did not answer within ${ms / 1000} s (${prop})`)), ms);
          Promise.resolve(v.apply(t, a)).then(
            (x) => (clearTimeout(timer), res(x)),
            (e) => (clearTimeout(timer), rej(e)),
          );
        });
    },
  });
  return bg;
}

export class Chain {
  readonly bg: BreakGlass;
  private kitClients = new Map<string, BreakGlass>();
  constructor(readonly d: Deployment, readonly rpcUrl?: string) {
    this.bg = bounded(new BreakGlass({ deployment: d, rpcUrl }));
  }

  /** The SDK client for a pair's Registry: the demo kit's, or the visitor's own kit's. */
  bgFor(p: Pair): BreakGlass {
    if (!p.kit) return this.bg;
    let b = this.kitClients.get(p.kit.registry);
    if (!b) this.kitClients.set(p.kit.registry, (b = this.bg.forRegistry(p.kit.registry)));
    return b;
  }
  /** Token and Registry ids for a pair. */
  ids(p: Pair) {
    const c = this.d.contracts;
    return p.kit ? { tusdc: p.kit.tusdc, tblnd: p.kit.tblnd, registry: p.kit.registry } : { tusdc: c.tusdc, tblnd: c.tblnd, registry: c.registry };
  }

  get explorer() {
    return this.bg.explorer;
  }
  explorerTx = (h: string) => this.bg.explorerTx(h);
  explorerContract = (id: string) => this.bg.explorerContract(id);
  health = () => this.bg.health();
  /** The network passphrase the RPC serves (getNetwork), to catch an RPC of another network before any send. */
  network = async () => (await this.bg.server.getNetwork()).passphrase;
  friendbot = (pub: string, onBusy?: (attempt: number, waitMs: number, why: string) => void) => this.bg.friendbot(pub, { onBusy });
  xlmBalance = (pub: string) => this.bg.xlmBalance(pub);
  waitForLedger = (seq: number) => this.bg.waitForLedger(seq);

  /** One Friendbot call serves both keys: the finder creates the thief with a plain createAccount. */
  createAccount(from: Keypair, to: string, xlm: string) {
    return this.bg.sendClassic(from, [Operation.createAccount({ destination: to, startingBalance: xlm })]);
  }

  /** Everything that says whether a pair is untouched, in one getLedgerEntries call. */
  async readPair(p: Pair): Promise<PairState> {
    const c = this.ids(p);
    const twinThief = this.bg.runnerAddress(this.d.contracts.runner, p.twinSalt);
    const keys = [
      balanceKey(c.tusdc, p.twin),
      balanceKey(c.tusdc, p.protected),
      balanceKey(c.tblnd, p.protected),
      registryKey(c.registry, "Reg", Address.fromString(p.protected).toScVal()),
      registryKey(c.registry, "Arm", Address.fromString(p.protected).toScVal()),
      instanceKey(twinThief),
      balanceKey(c.tusdc, twinThief),
    ];
    const r = await this.bg.server.getLedgerEntries(...keys);
    const by = new Map(r.entries.map((e) => [keyId(e.key), e.val]));
    const val = (k: xdr.LedgerKey) => by.get(keyId(k));
    const bal = (k: xdr.LedgerKey) => {
      const v = val(k);
      return v ? BigInt(scValToNative(entryVal(v)).amount) : 0n;
    };
    const regV = val(keys[3]);
    const reg = regV ? scValToNative(entryVal(regV)) : undefined;
    return {
      twinA: bal(keys[0]),
      protA: bal(keys[1]),
      protB: bal(keys[2]),
      registered: !!reg,
      paid: !!reg?.paid,
      armed: !!val(keys[4]),
      twinAttackUsed: !!val(keys[5]),
      twinThiefCapital: bal(keys[6]),
    };
  }

  /** Untouched: twin full and its attack not run, protected pool registered, unpaid and not armed. */
  untouched(s: PairState) {
    return s.registered && !s.paid && !s.armed && !s.twinAttackUsed && s.twinA === s.protA && s.twinA > 0n && s.twinThiefCapital > 0n;
  }

  /**
   * Pick a spare pair at random and check on-chain that it is untouched; on a used pair, try the next one. Two
   * visitors can still pick the same pair within seconds; the page then retries on another pair (#21 Armed).
   */
  async pickPair(skip: Set<string> = new Set(), onTry?: (p: Pair, ok: boolean) => void): Promise<{ pair: Pair; state: PairState } | undefined> {
    const candidates = shuffle(this.d.pairs.filter((p) => !skip.has(p.id))).slice(0, 12);
    // A pair frozen by anyone (an owner hold, or a grace hold after someone else's arm) is never picked: its arm
    // would be refused with #29 Frozen.
    this.lastPick = await pickFirst(candidates, async (p: Pair) => {
      const state = await this.readPair(p);
      return { ok: this.untouched(state) && !(await this.isFrozen(p)).frozen, state };
    }, { onTry });
    return this.lastPick.found;
  }
  /** The last pickPair's counts: when every read threw, the RPC is down, not every pair used. */
  lastPick?: Pick<Pair, PairState>;

  /** A classic transaction from `source` whose operations need several signers (ops with their own source). */
  private async sendSignedBy(source: Keypair, signers: Keypair[], ops: xdr.Operation[]): Promise<TxResult> {
    const t0 = now();
    const acct = await this.bg.server.getAccount(source.publicKey());
    const b = new TransactionBuilder(acct, { fee: this.bg.inclusionFee, networkPassphrase: this.bg.passphrase });
    for (const op of ops) b.addOperation(op);
    const tx = b.setTimeout(this.bg.timeoutSec).build();
    for (const k of signers) tx.sign(k);
    return this.bg.submit({ ok: true, tx, t0, resources: { instructions: 0, diskReadBytes: 0, writeBytes: 0, readOnly: 0, readWrite: 0, resourceFee: "0" } });
  }

  isFrozen(p: Pair) {
    const c = this.ids(p);
    return this.bg.cometFrozen(p.protected, c.tusdc, c.tblnd);
  }

  /**
   * A fresh pair from the visitor's own throwaway keys, for when no spare pair is left (or on request). The demo
   * kit's Registry registers only pools of its own protocol (bg-owner), so a visitor cannot add a pool to it.
   * Instead the visitor's keys do what any protocol would, through the contracts already deployed:
   *   accounts  one classic transaction: the finder creates a "protocol" key P and two helper accounts (plus
   *             `extra`, e.g. the thief); the finder and the helpers trust P's TUSDC and P pays each the capital
   *             for one attack run, so the funding below needs no signature from P
   *   batch 1   P issues its own TUSDC and TBLND (two Stellar Asset Contracts) and gets its own kit from the
   *             shared KitFactory (deploy_kit: a Registry and a Sandbox running the factory's pinned code)
   *   batch 2   CometKit.spawn_pair(owner P, P's Registry): a protected Comet pool (Guard, verifier, registered,
   *             50 XLM reward escrowed from P) and its unprotected twin, both funded by P; at the same time the
   *             finder and the helpers send their capital to the in-claim address of P's Sandbox and the Runner's
   *             two salt addresses
   * Every key is made here and stays in this tab; every XLM comes from the visitor's Friendbot funding.
   */
  async makeOwnPair(finder: Keypair, wasm: Uint8Array, o: { extra?: { destination: string; xlm: string }[]; onStep?: (s: string) => void } = {}): Promise<OwnPair> {
    const t0 = now();
    const bg = this.bg;
    const d = this.d;
    const P = Keypair.random();
    const helpers = [Keypair.random(), Keypair.random()];
    const steps: OwnStep[] = [];
    const rounds: number[] = [];
    const rec = <T extends TxResult>(what: string, r: T): T => {
      steps.push({ what, ok: r.ok, hash: r.hash, ms: Math.round(r.ms), feeStroops: String(r.feeCharged ?? 0n) });
      if (!r.ok) throw new Error(`${what}: ${r.error}`);
      return r;
    };
    const lap = (t: number) => rounds.push(Math.round(now() - t));

    const capital = BigInt(d.capital.perRunTusdc) * U;
    const tusdcA = new Asset("TUSDC", P.publicKey());
    const tblndA = new Asset("TBLND", P.publicKey());
    const tusdc = tusdcA.contractId(bg.passphrase);
    const tblnd = tblndA.contractId(bg.passphrase);

    o.onStep?.("Making your protocol key and two helper accounts…");
    let t = now();
    const accounts = [...(o.extra ?? []), { destination: P.publicKey(), xlm: "100" }, ...helpers.map((k) => ({ destination: k.publicKey(), xlm: "5" }))];
    const holders = [finder, ...helpers];
    const amount = (Number(capital) / 1e7).toFixed(7);
    rec(
      "create accounts; P pays each holder its capital",
      await this.sendSignedBy(finder, [finder, P, ...helpers], [
        ...accounts.map((a) => Operation.createAccount({ destination: a.destination, startingBalance: a.xlm })),
        ...holders.map((k) => Operation.changeTrust({ asset: tusdcA, source: k.publicKey() })),
        ...holders.map((k) => Operation.payment({ destination: k.publicKey(), asset: tusdcA, amount, source: P.publicKey() })),
      ]),
    );
    lap(t);

    o.onStep?.("Issuing your own test tokens and getting your own kit from the factory…");
    t = now();
    const [sa, sb, kr] = await Promise.all([
      bg.send(P, Operation.createStellarAssetContract({ asset: tusdcA })),
      bg.send(helpers[0], Operation.createStellarAssetContract({ asset: tblndA })),
      bg.invoke(helpers[1], bg.kitFactoryClient(d.contracts.factory), "deploy_kit", { protocol: P.publicKey(), salt: randomBytes(32) }, { authSigners: [P] }),
    ]);
    rec("TUSDC token (P issues it)", sa);
    rec("TBLND token (P issues it)", sb);
    const kv = rec("factory.deploy_kit(P)", kr).value as { registry: string; sandbox: string };
    lap(t);

    o.onStep?.("Making the two pools and funding the attack capital…");
    t = now();
    const inClaim = bg.launcherAddressFor(d.contracts.launcher, kv.sandbox, sha256(wasm));
    const twinSalt = randomBytes(32);
    const stealSalt = randomBytes(32);
    const spec = {
      tokens: [tusdc, tblnd],
      weights: [2_000_000n, 8_000_000n],
      vweights: [1, 4],
      balances: [BigInt(d.capital.poolTusdc) * U, BigInt(d.capital.poolTblnd) * U],
      swap_fee: 30_000n,
    };
    const terms = termsArg({
      bounty: BigInt(d.terms.bountyXlm) * U,
      bond: BigInt(d.terms.bondXlm) * U,
      fullAtBps: d.terms.fullAtBps,
      minLossBps: d.terms.minLossBps,
      noticeLedgers: d.terms.noticeLedgers,
      armWindow: d.terms.armWindow,
      docHash: d.terms.docSha256 ? hexToBytes(d.terms.docSha256) : undefined,
      docUrl: d.terms.docUrl,
    });
    // CometKit numbers its pairs; two visitors spawning in the same ledger collide and one is refused. Retry.
    const spawn = async () => {
      for (let i = 0; ; i++) {
        const r = await bg.invoke(P, bg.cometKitClient(d.contracts.cometkit), "spawn_pair", { owner: P.publicKey(), registry: kv.registry, spec, bounty_token: d.contracts.xlm, terms, salt: randomBytes(32) });
        if (r.ok || i >= 2) return r;
        await sleep(1000 + Math.random() * 1500);
      }
    };
    const [sp, f1, f2, f3] = await Promise.all([
      spawn(),
      bg.transfer(finder, tusdc, inClaim, capital),
      bg.transfer(helpers[0], tusdc, bg.runnerAddress(d.contracts.runner, twinSalt), capital),
      bg.transfer(helpers[1], tusdc, bg.runnerAddress(d.contracts.runner, stealSalt), capital),
    ]);
    const v = rec("cometkit.spawn_pair(P)", sp).value as { protected: { pool: string; guard: string; verifier: string }; twin: string };
    rec("capital: in-claim address of P's Sandbox", f1);
    rec("capital: twin attack (Runner salt)", f2);
    rec("capital: thief's attempt (Runner salt)", f3);
    lap(t);

    const pair: Pair = {
      id: `own-${v.protected.pool.slice(0, 6)}`,
      protected: v.protected.pool,
      guard: v.protected.guard,
      verifier: v.protected.verifier,
      twin: v.twin,
      twinSalt: bytesToHex(twinSalt),
      stealSalt: bytesToHex(stealSalt),
      spawnTx: sp.hash,
      kit: { protocol: P.publicKey(), registry: kv.registry, sandbox: kv.sandbox, tusdc, tblnd, inClaim },
    };
    const state = await this.readPair(pair);
    const feeStroops = steps.reduce((n, s) => n + BigInt(s.feeStroops), 0n);
    const sentXlm = accounts.reduce((n, a) => n + Number(a.xlm), 0);
    return { pair, state, protocol: P, steps, rounds, ms: Math.round(now() - t0), feeStroops, escrowStroops: BigInt(d.terms.bountyXlm) * U, sentXlm };
  }

  /** Left pool: the thief runs the August attack for real (the Runner deploys it at a pre-funded address). */
  runTwinAttack(thief: Keypair, pair: Pair, wasm: Uint8Array) {
    return this.bg.send(thief, runnerOp(this.d.contracts.runner, wasm, pair.twin, pair.twinSalt));
  }

  /**
   * Before the freeze: simulate the thief's run against the protected pool. The simulation's state changes show
   * what the attack would do to this pool (nothing is sent), and its footprint lets the thief send the very same
   * attack after the freeze, as the strongest thief would.
   */
  async prepareSteal(thief: Keypair, pair: Pair, wasm: Uint8Array): Promise<StealPrep> {
    const op = runnerOp(this.d.contracts.runner, wasm, pair.protected, pair.stealSalt);
    const sim = await this.bg.simulate(thief.publicKey(), op);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: sim.error.split("\n")[0] };
    const before = (await this.readPair(pair)).protA;
    const after = balanceAfter(sim, balanceKey(this.ids(pair).tusdc, pair.protected)) ?? before;
    return { ok: true, op, sorobanData: sim.transactionData.build(), resourceFee: BigInt(sim.minResourceFee), simulatedBefore: before, simulatedAfter: after };
  }

  /** After the freeze: send the prepared attack anyway (it must fail on-chain with Comet's #14). */
  async steal(thief: Keypair, prep: StealPrep): Promise<TxResult> {
    const t0 = now();
    if (!prep.ok) return { ok: false, error: prep.error, events: [], ms: 0 };
    const acct = await this.bg.server.getAccount(thief.publicKey());
    const tx = new TransactionBuilder(acct, { fee: (prep.resourceFee + 100_000n).toString(), networkPassphrase: this.bg.passphrase })
      .addOperation(prep.op)
      .setSorobanData(prep.sorobanData)
      .setTimeout(120)
      .build();
    tx.sign(thief);
    return this.bg.submit({ ok: true, tx, t0, resources: { instructions: 0, diskReadBytes: 0, writeBytes: 0, readOnly: 0, readWrite: 0, resourceFee: prep.resourceFee.toString() } });
  }

  /** Freeze first: bond and freeze in one transaction; keep the returned salt for the claim. */
  arm(finder: Keypair, pair: Pair, wasm: Uint8Array) {
    return this.bgFor(pair).arm(finder, { pool: pair.protected, payee: finder.publicKey(), wasm });
  }

  /**
   * Reveal (padded by the SDK). Call after the ledger following the arm. The SDK's pin check ran at the arm a few
   * seconds earlier, so it is skipped here to save two simulations; if a pin did change in between, the Registry
   * itself returns NotPaid(1009) and the bond to the finder, and the page shows that outcome. A reveal whose
   * simulation would neither pay nor return the deposit (1002, 1004, 1005) is not sent: the result has `refused`.
   */
  claimArmed(finder: Keypair, pair: Pair, wasm: Uint8Array, salt: Uint8Array, armedAtLedger?: number): Promise<ClaimResult> {
    return this.bgFor(pair).claimArmed(finder, { pool: pair.protected, payee: finder.publicKey(), wasm, salt }, { armedAtLedger, allowPinChange: true });
  }
}

// ---------- helpers ----------
/** From a simulation's state changes: the token amount a balance entry would hold after the call. */
function balanceAfter(sim: rpc.Api.SimulateTransactionSuccessResponse, key: xdr.LedgerKey): bigint | undefined {
  const id = keyId(key);
  for (const ch of (sim as any).stateChanges ?? []) {
    if (ch.key && keyId(ch.key) === id && ch.after) return BigInt(scValToNative(entryVal(typeof ch.after.data === "function" ? ch.after.data() : ch.after.data)).amount);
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
