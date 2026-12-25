// Break Glass site: the thin adapter over the browser-safe SDK (../sdk, "@break-glass/sdk"). The SDK does the
// work (retrying RPC, simulate, write-byte pad, arm, claim, event and outcome decoding, health); this file only
// adds what the page needs on top: picking an untouched spare pair, and the thief's attempt prepared before the
// freeze and sent after it.
//
// Keys made by the page are throwaway testnet keys; they live in this tab's memory only.
import { Address, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  BreakGlass,
  OUTCOME_TABLE,
  balanceKey,
  entryVal,
  explainOutcome,
  instanceKey,
  keyId,
  registryKey,
  runnerOp,
  type ClaimResult,
  type DeployedPair,
  type Deployment,
  type HealthReport,
  type TxResult,
} from "@break-glass/sdk";

export type Pair = DeployedPair;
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

export class Chain {
  readonly bg: BreakGlass;
  constructor(readonly d: Deployment, rpcUrl?: string) {
    this.bg = new BreakGlass({ deployment: d, rpcUrl });
  }

  get explorer() {
    return this.bg.explorer;
  }
  explorerTx = (h: string) => this.bg.explorerTx(h);
  explorerContract = (id: string) => this.bg.explorerContract(id);
  health = () => this.bg.health();
  friendbot = (pub: string, onBusy?: (attempt: number, waitMs: number, why: string) => void) => this.bg.friendbot(pub, { onBusy });
  xlmBalance = (pub: string) => this.bg.xlmBalance(pub);
  waitForLedger = (seq: number) => this.bg.waitForLedger(seq);

  /** One Friendbot call serves both keys: the finder creates the thief with a plain createAccount. */
  createAccount(from: Keypair, to: string, xlm: string) {
    return this.bg.sendClassic(from, [Operation.createAccount({ destination: to, startingBalance: xlm })]);
  }

  /** Everything that says whether a pair is untouched, in one getLedgerEntries call. */
  async readPair(p: Pair): Promise<PairState> {
    const c = this.d.contracts;
    const twinThief = this.bg.runnerAddress(c.runner, p.twinSalt);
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
    for (const p of shuffle(this.d.pairs.filter((p) => !skip.has(p.id))).slice(0, 12)) {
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

  isFrozen(pool: string) {
    return this.bg.cometFrozen(pool, this.d.contracts.tusdc, this.d.contracts.tblnd);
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
    const after = balanceAfter(sim, balanceKey(this.d.contracts.tusdc, pair.protected)) ?? before;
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
    return this.bg.arm(finder, { pool: pair.protected, payee: finder.publicKey(), wasm });
  }

  /**
   * Reveal (padded by the SDK). Call after the ledger following the arm. The SDK's pin check ran at the arm a few
   * seconds earlier, so it is skipped here to save two simulations; if a pin did change in between, the Registry
   * itself returns NotPaid(1009) and the bond to the finder, and the page shows that outcome.
   */
  claimArmed(finder: Keypair, pair: Pair, wasm: Uint8Array, salt: Uint8Array, armedAtLedger?: number): Promise<ClaimResult> {
    return this.bg.claimArmed(finder, { pool: pair.protected, payee: finder.publicKey(), wasm, salt }, { armedAtLedger, allowPinChange: true });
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
