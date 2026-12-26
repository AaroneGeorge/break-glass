import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





export interface Pins {
  guard: Buffer;
  pool: Buffer;
  verifier: Buffer;
}



/**
 * What is left of a pool's arm budget (`arm_budget`): ledgers of arm-held freeze still free in the current period,
 * and the ledger from which a new period starts with the whole budget.
 */
export interface Budget {
  left: u32;
  resets_at: u32;
}



export interface ArmState {
  at: u32;
  bond: i128;
  finder: string;
  hash: Buffer;
  until: u32;
}


export type ClaimKind = {tag: "Inline", values: void} | {tag: "ByAddress", values: void} | {tag: "Armed", values: void};





export interface CommitState {
  at: u32;
  by: string;
}


/**
 * Why an arm ended and where its bond went.
 */
export type DisarmReason = {tag: "Proven", values: void} | {tag: "FoundBroken", values: void} | {tag: "PinChanged", values: void} | {tag: "Slashed", values: void} | {tag: "Expired", values: void} | {tag: "RoleLost", values: void} | {tag: "Unpaid", values: void} | {tag: "Superseded", values: void};


export interface Registration {
  /**
 * The arm budget (F19): the first ledger of the current budget period, and the ledgers its arms reserved.
 */
budget_from: u32;
  budget_used: u32;
  changed_at: Option<u32>;
  escrow: i128;
  guard: string;
  next_arm_at: u32;
  owner: string;
  paid: boolean;
  pins: Pins;
  strike_at: u32;
  /**
 * Slashed or expired arms counted in the next arm's bond (see `arm_bond`), as of `strike_at`.
 */
strikes: u32;
  terms: Terms;
  token: string;
  verifier: string;
  withdraw_at: Option<u32>;
}

export const RegistryError = {
  1: {message:"NotRegistered"},
  2: {message:"AlreadyRegistered"},
  3: {message:"AlreadyPaid"},
  4: {message:"BadBounty"},
  5: {message:"NotPauser"},
  6: {message:"NotGuard"},
  7: {message:"GuardTargetMismatch"},
  8: {message:"BadFullAt"},
  9: {message:"BadNotice"},
  10: {message:"NoWithdrawRequest"},
  11: {message:"NoticeNotOver"},
  12: {message:"NoCommitment"},
  13: {message:"CommitTooYoung"},
  14: {message:"CommitTooOld"},
  15: {message:"NotSac"},
  16: {message:"NotWasm"},
  17: {message:"NotProtocol"},
  18: {message:"BadMinLoss"},
  19: {message:"BadBond"},
  20: {message:"ArmingDisabled"},
  21: {message:"Armed"},
  22: {message:"NotArmed"},
  23: {message:"ArmCooldown"},
  24: {message:"ArmExpired"},
  25: {message:"ArmNotExpired"},
  26: {message:"PinChanged"},
  27: {message:"ChangeNoticeNotOver"},
  28: {message:"BadDocUrl"},
  /**
   * `arm` on a pool that is already frozen (by the owner, a found-broken claim, a proven loss, anyone); or
   * `register` with a new Guard on a pool its last registration's Guard still holds (hold through the new one).
   */
  29: {message:"Frozen"},
  /**
   * `terms.grace_ledgers` above `MAX_GRACE_LEDGERS`, or with a bond `arm_window + grace_ledgers + 1` above
   * `ARM_BUDGET_LEDGERS` (one arm must fit in the arm budget).
   */
  30: {message:"BadGrace"},
  /**
   * `end_grace` on a pool whose Guard records no grace hold.
   */
  31: {message:"NotInGrace"},
  /**
   * `end_grace` before the grace hold's last ledger has passed.
   */
  32: {message:"GraceNotOver"},
  /**
   * `arm` when the pool's arm budget for the period cannot fit this arm's `arm_window + grace_ledgers + 1` (F19).
   */
  33: {message:"ArmBudget"}
}




/**
 * One call a Guard makes on its target. An argument equal to the symbol `__self` is replaced by the Guard's own
 * address at call time (for interfaces such as DeFindex `rescue(strategy, caller)`).
 */
export interface Call {
  args: Array<any>;
  func: string;
}


/**
 * What a protocol offers for one pool. Loss is measured in the verifier's unit (for Comet: basis points of LP
 * value per share), so `full_at_bps` and `min_loss_bps` are set in that unit.
 */
export interface Terms {
  /**
 * Ledgers an arm stays open. 1..=17,280 when `bond` > 0.
 */
arm_window: u32;
  /**
 * Bond a finder posts to `arm` (freeze first). 0 disables arming.
 */
bond: i128;
  /**
 * Escrowed at `register`, in a Stellar Asset Contract token. MIN_BOUNTY..=MAX_BOUNTY.
 */
bounty: i128;
  /**
 * sha256 of the protocol's bounty terms document.
 */
doc_hash: Buffer;
  /**
 * Where that document is published. At most 256 bytes.
 */
doc_url: string;
  /**
 * Loss at which the whole bounty is paid. 1..=10000.
 */
full_at_bps: u32;
  /**
 * Ledgers the pool stays frozen after an arm ends with the bond slashed (a claim that proved nothing, or no
 * claim before the window closed): the revealed Wasm may be public. 0..=17,280; 0 lifts the arm's freeze at
 * once. The owner may release the hold at any time; anyone may end it after these ledgers.
 */
grace_ledgers: u32;
  /**
 * Smallest loss that pays. At least 10 and at most `full_at_bps`.
 */
min_loss_bps: u32;
  /**
 * Ledgers between `request_withdraw` and `withdraw`. 2..=535,680.
 */
notice_ledgers: u32;
}

/**
 * What a claim returns. `Paid(amount, loss_bps, frozen, freeze_blocks)`: `frozen` is false only if the freeze
 * call failed (the role was taken back after `register`); the bounty is still paid. `freeze_blocks` is the freeze
 * check: the same exploit, run again in a second rolled-back frame against the pool frozen, proved no loss there.
 * False means it still took value while frozen, the pool could not be frozen in the frame, or that run failed in
 * another way (1003 to 1005): the freeze is not shown to stop this attack, and the bounty is paid all the same. `NotPaid(code)` carries the code table value.
 */
export type Outcome = {tag: "Paid", values: readonly [i128, u32, boolean, boolean]} | {tag: "NotPaid", values: readonly [u32]};

export interface Client {
  /**
   * Construct and simulate a arm transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freeze first: post the bond (`arm_bond(pool)`) and freeze `pool` now. `hash` is the inline commitment
   * (`commitment(payee, pool, wasm, salt)`); the exploit itself is not public yet. Reveal with `claim_armed`
   * within `arm_window` ledgers. Returns the last ledger of the window. Refused (`Frozen`) on a pool that is
   * already frozen: an arm only ever freezes, and so can only ever lift, an open pool.
   */
  arm: ({finder, pool, hash}: {finder: string, pool: string, hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a bump transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Keep-alive, open to anyone: extend the TTL of this Registry, the registration of `pool` and every contract
   * a claim on it runs. It also records a pin change no claim has seen yet (event `pins_changed`), which starts
   * the full notice `withdraw` then waits for.
   */
  bump: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a pools transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Every pool ever registered here, in order (`registration` is `None` once withdrawn). At most 50 per page.
   */
  pools: ({start, limit}: {start: u32, limit: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a arm_of transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The open arm on `pool`, if any.
   */
  arm_of: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<ArmState>>>

  /**
   * Construct and simulate a commit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Record a commitment `hash` for a sealed claim on `pool`; returns the ledger it was first recorded at.
   * Needs `by`'s authorization; `by` pays the fee and the rent of the temporary entry, which expires on its own
   * after `MAX_COMMIT_AGE` ledgers. No call removes a commitment except the claim that uses it, so a copier who
   * front-runs the same hash cannot delete it later. Reveal at least one ledger later and within
   * `MAX_COMMIT_AGE` ledgers.
   */
  commit: ({by, pool, hash}: {by: string, pool: string, hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a expire transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * No reveal in time: anyone may end the arm after its window. The bond goes to the protocol, a strike is
   * added and the arm's own freeze is kept as a grace hold until `terms.grace_ledgers` after the window's last
   * ledger, lifted at once if 0 or if that ledger is reached already (`Expired`, F19; a hold the owner made
   * meanwhile stays). If the Guard no
   * longer holds the pool's role (the protocol took it back during the arm), the bond goes back to the finder
   * instead and the freeze is the protocol's (`RoleLost`). If a pinned code hash changed, the bond goes back and
   * the pool stays frozen under a hold (`PinChanged`), as on a reveal. Returns the bond.
   */
  expire: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a pins_ok transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * True while every pinned code hash still matches.
   */
  pins_ok: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a sandbox transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  sandbox: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a arm_bond transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The bond the next arm on `pool` costs now: `terms.bond * 2^strikes` (see `MAX_STRIKES`,
   * `STRIKE_DECAY_LEDGERS`).
   */
  arm_bond: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a is_guard transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_guard: ({addr}: {addr: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a launcher transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  launcher: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a protocol transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  protocol: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a register transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Register `pool` and escrow `terms.bounty` of `token` (a Stellar Asset Contract) from the protocol.
   * `guard` must be a Guard of this Registry on `pool`, owned by the protocol, and must hold the role now.
   */
  register: ({pool, guard, verifier, token, terms}: {pool: string, guard: string, verifier: string, token: string, terms: Terms}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the escrow to the protocol and end the registration. Not while armed. Without a paid claim, only
   * after the notice period. After a pin change, not before a full notice period from the ledger the change was
   * recorded (by a claim or `bump`), even after a paid claim; a change not recorded yet refuses with 27.
   */
  withdraw: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a commit_of transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  commit_of: ({pool, hash}: {pool: string, hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<CommitState>>>

  /**
   * Construct and simulate a end_grace transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Open to anyone: lift the grace hold an arm left on `pool` once its last ledger has passed (`NotInGrace`,
   * `GraceNotOver` otherwise). The owner may release it earlier with its Guard's `release`. True if the Guard
   * lifted it (false: the owner took the role back meanwhile, so the freeze is the owner's now).
   */
  end_grace: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a new_guard transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deploy a Guard on `target` whose pauser is this Registry and whose thaw belongs to this Registry's Sandbox.
   * Needs `owner`'s authorization; the deploy salt is derived from `owner` and `salt`.
   */
  new_guard: ({owner, target, freeze, unfreeze, role, salt}: {owner: string, target: string, freeze: Array<Call>, unfreeze: Array<Call>, role: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a arm_budget transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What is left of `pool`'s arm budget now (F19): ledgers of arm-held freeze free in the current period, and
   * the ledger a new period (the whole `ARM_BUDGET_LEDGERS`) starts. An arm needs `arm_window + grace_ledgers + 1`.
   */
  arm_budget: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<Budget>>

  /**
   * Construct and simulate a commitment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  commitment: ({payee, pool, wasm, salt}: {payee: string, pool: string, wasm: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a guard_wasm transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  guard_wasm: (options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a pool_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  pool_count: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a claim_armed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Reveal an armed claim. Anyone may submit it; the bounty goes to the committed `payee`, the bond back to the
   * finder. A reveal that proves nothing (1002, 1004, 1005) slashes the bond and keeps the arm's own freeze as a
   * grace hold for `terms.grace_ledgers`, lifted at once if 0 (never a hold the owner made meanwhile). These
   * return the bond and keep the pool frozen under a hold (freezing again if the owner lifted it): "already
   * broken" (1003), a pin change (1009), and a loss proven but not paid (1007, 1006). A thaw that failed (1008, the protocol took the Guard's role back) returns the bond as `RoleLost` and
   * leaves the freeze to the protocol, which holds the role again. The published `frozen` is the result of that
   * freeze call or the Guard's record, never assumed.
   */
  claim_armed: ({payee, pool, wasm, salt}: {payee: string, pool: string, wasm: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Outcome>>

  /**
   * Construct and simulate a claim_sealed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sealed inline claim. Anyone may submit it; the bounty goes to the committed `payee`. Freezes after the proof
   * (or on "found broken"). Under an open arm only with a commitment no newer than the arm (else `Armed`): a
   * paid claim then ends the arm as `Superseded`, its bond back to its finder (F17).
   */
  claim_sealed: ({payee, pool, wasm, salt}: {payee: string, pool: string, wasm: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Outcome>>

  /**
   * Construct and simulate a registration transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The registration of `pool`, if any (also after a payout, until `withdraw`).
   */
  registration: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Registration>>>

  /**
   * Construct and simulate a commitment_at transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  commitment_at: ({payee, pool, exploit, salt}: {payee: string, pool: string, exploit: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a new_role_guard transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `new_guard` for a target whose emergency role is an OpenZeppelin `AccessControl` role: the Guard reads it
   * with the target's `has_role(account, role) -> Option<u32>` (OZ's exact signature), and is armed while the
   * target answers `Some` for the Guard and `None` for this Registry's Sandbox (which holds no role anywhere: a
   * query that ignores its account never reads armed). `role` is the role's name, e.g. `pauser`. The protocol's
   * admin grants the role to the Guard with OZ's `grant_role`, and can revoke it at any time.
   */
  new_role_guard: ({owner, target, freeze, unfreeze, role, salt}: {owner: string, target: string, freeze: Array<Call>, unfreeze: Array<Call>, role: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a claim_sealed_at transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sealed claim with an exploit contract that is already deployed (for exploits that need setup state). Under an
   * open arm as `claim_sealed`.
   */
  claim_sealed_at: ({payee, pool, exploit, salt}: {payee: string, pool: string, exploit: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Outcome>>

  /**
   * Construct and simulate a exploit_address transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Where an inline exploit with this Wasm hash runs during a claim here; fund it with the exploit's capital.
   * The capital is locked there for good (no claim spends it and nothing can withdraw it); later claims with the
   * same Wasm on this kit reuse it.
   */
  exploit_address: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a request_withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Start the notice period; returns the first ledger at which `withdraw` succeeds. Claims keep paying until
   * `withdraw` runs.
   */
  request_withdraw: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {protocol, sandbox, guard_wasm}: {protocol: string, sandbox: string, guard_wasm: Buffer},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({protocol, sandbox, guard_wasm}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAABFBpbnMAAAADAAAAAAAAAAVndWFyZAAAAAAAA+4AAAAgAAAAAAAAAARwb29sAAAD7gAAACAAAAAAAAAACHZlcmlmaWVyAAAD7gAAACA=",
        "AAAABQAAAAAAAAAAAAAABUFybWVkAAAAAAAAAQAAAAVhcm1lZAAAAAAAAAUAAAAAAAAABHBvb2wAAAATAAAAAQAAAAAAAAAGZmluZGVyAAAAAAATAAAAAQAAAAAAAAAEaGFzaAAAA+4AAAAgAAAAAAAAAAAAAAAFdW50aWwAAAAAAAAEAAAAAAAAAAAAAAAEYm9uZAAAAAsAAAAAAAAAAg==",
        "AAAAAQAAALVXaGF0IGlzIGxlZnQgb2YgYSBwb29sJ3MgYXJtIGJ1ZGdldCAoYGFybV9idWRnZXRgKTogbGVkZ2VycyBvZiBhcm0taGVsZCBmcmVlemUgc3RpbGwgZnJlZSBpbiB0aGUgY3VycmVudCBwZXJpb2QsCmFuZCB0aGUgbGVkZ2VyIGZyb20gd2hpY2ggYSBuZXcgcGVyaW9kIHN0YXJ0cyB3aXRoIHRoZSB3aG9sZSBidWRnZXQuAAAAAAAAAAAAAAZCdWRnZXQAAAAAAAIAAAAAAAAABGxlZnQAAAAEAAAAAAAAAAlyZXNldHNfYXQAAAAAAAAE",
        "AAAABQAAAeBQdWJsaXNoZWQgZm9yIGV2ZXJ5IHNldHRsZWQgY2xhaW0sIHBhaWQgb3Igbm90LiBgY29kZWAgaXMgdGhlIGNvZGUgdGFibGUgdmFsdWUgKGBiZ19pZmFjZTo6Y29kZWApLgpgZnJlZXplX2Jsb2Nrc2AgaXMgdGhlIGZyZWV6ZSBjaGVjayAoRjE4KSwgcnVuIG9ubHkgYWZ0ZXIgYSBwcm92ZW4gbG9zcyAoYGxvc3NfYnBzID4gMGApOiB0cnVlIGlmIHRoZSBzYW1lCmV4cGxvaXQsIHJ1biBhZ2FpbiBhZ2FpbnN0IHRoZSBwb29sIGZyb3plbiwgcHJvdmVkIG5vIGxvc3MuIFdpdGggYGxvc3NfYnBzID4gMGAgYW5kIGBmcmVlemVfYmxvY2tzYCBmYWxzZSB0aGUKZnJlZXplIGRvZXMgbm90IHN0b3AgdGhpcyBhdHRhY2ssIHRoZSBwb29sIGNvdWxkIG5vdCBiZSBmcm96ZW4gaW4gdGhlIGZyYW1lLCBvciB0aGF0IHJ1biBmYWlsZWQgaW4gYW5vdGhlciB3YXkKKDEwMDMgdG8gMTAwNSkuIEFsd2F5cyBmYWxzZSB3aGVuIG5vdGhpbmcgd2FzIHByb3Zlbi4AAAAAAAAAB0NsYWltZWQAAAAAAQAAAAdjbGFpbWVkAAAAAAgAAAAAAAAABHBvb2wAAAATAAAAAQAAAAAAAAAFcGF5ZWUAAAAAAAATAAAAAQAAAAAAAAAEa2luZAAAB9AAAAAJQ2xhaW1LaW5kAAAAAAAAAAAAAAAAAAAEY29kZQAAAAQAAAAAAAAAAAAAAAhsb3NzX2JwcwAAAAQAAAAAAAAAAAAAAARwYWlkAAAACwAAAAAAAAAAAAAABmZyb3plbgAAAAAAAQAAAAAAAAAAAAAADWZyZWV6ZV9ibG9ja3MAAAAAAAABAAAAAAAAAAI=",
        "AAAAAQAAAAAAAAAAAAAACEFybVN0YXRlAAAABQAAAAAAAAACYXQAAAAAAAQAAAAAAAAABGJvbmQAAAALAAAAAAAAAAZmaW5kZXIAAAAAABMAAAAAAAAABGhhc2gAAAPuAAAAIAAAAAAAAAAFdW50aWwAAAAAAAAE",
        "AAAABQAAALBBbiBhcm0gZW5kZWQuIGBib25kX3RvYCBpcyB3aGVyZSBpdHMgYm9uZCB3ZW50OiB0aGUgZmluZGVyLCB0aGUgcHJvdG9jb2wsIG9yIHRoZSBSZWdpc3RyeSBpdHNlbGYgd2hlbiB0aGF0CmFjY291bnQgY291bGQgbm90IHJlY2VpdmUgaXQgKHRoZSBib25kIHRoZW4gam9pbnMgdGhlIHBvb2wncyBlc2Nyb3cpLgAAAAAAAAAIRGlzYXJtZWQAAAABAAAACGRpc2FybWVkAAAABQAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAZyZWFzb24AAAAAB9AAAAAMRGlzYXJtUmVhc29uAAAAAAAAAAAAAAAHYm9uZF90bwAAAAATAAAAAAAAAAAAAAAEYm9uZAAAAAsAAAAAAAAAAAAAAAh1bmZyb3plbgAAAAEAAAAAAAAAAg==",
        "AAAAAgAAAAAAAAAAAAAACUNsYWltS2luZAAAAAAAAAMAAAAAAAAAAAAAAAZJbmxpbmUAAAAAAAAAAAAAAAAACUJ5QWRkcmVzcwAAAAAAAAAAAAAAAAAABUFybWVkAAAA",
        "AAAABQAAAGVBbiBhcm0gZW5kZWQgd2l0aCBpdHMgYm9uZCBzbGFzaGVkIGFuZCB0aGUgYXJtJ3MgZnJlZXplIGlzIGtlcHQgYXMgYSBncmFjZSBob2xkIHVudGlsIGxlZGdlciBgdW50aWxgLgAAAAAAAAAAAAAJR3JhY2VIZWxkAAAAAAAAAQAAAApncmFjZV9oZWxkAAAAAAACAAAAAAAAAARwb29sAAAAEwAAAAEAAAAAAAAABXVudGlsAAAAAAAABAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACVdpdGhkcmF3bgAAAAAAAAEAAAAJd2l0aGRyYXduAAAAAAAAAgAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAClJlZ2lzdGVyZWQAAAAAAAEAAAAKcmVnaXN0ZXJlZAAAAAAABgAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAVndWFyZAAAAAAAABMAAAAAAAAAAAAAAAh2ZXJpZmllcgAAABMAAAAAAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAAAAAAV0ZXJtcwAAAAAAB9AAAAAFVGVybXMAAAAAAAAAAAAAAAAAAARwaW5zAAAH0AAAAARQaW5zAAAAAAAAAAI=",
        "AAAAAQAAAAAAAAAAAAAAC0NvbW1pdFN0YXRlAAAAAAIAAAAAAAAAAmF0AAAAAAAEAAAAAAAAAAJieQAAAAAAEw==",
        "AAAABQAAAAAAAAAAAAAAC1BpbnNDaGFuZ2VkAAAAAAEAAAAMcGluc19jaGFuZ2VkAAAAAgAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAlhdF9sZWRnZXIAAAAAAAAEAAAAAAAAAAI=",
        "AAAAAgAAAClXaHkgYW4gYXJtIGVuZGVkIGFuZCB3aGVyZSBpdHMgYm9uZCB3ZW50LgAAAAAAAAAAAAAMRGlzYXJtUmVhc29uAAAACAAAAAAAAAA8UHJvdmVuIGFuZCBwYWlkOiBib25kIGJhY2sgdG8gdGhlIGZpbmRlciwgcG9vbCBzdGF5cyBmcm96ZW4uAAAABlByb3ZlbgAAAAAAAAAAAE5BbHJlYWR5IGJyb2tlbiBiZWZvcmUgdGhlIGV4cGxvaXQ6IGJvbmQgYmFjayB0byB0aGUgZmluZGVyLCBwb29sIHN0YXlzIGZyb3plbi4AAAAAAAtGb3VuZEJyb2tlbgAAAAAAAAAAVUEgcGlubmVkIGNvZGUgaGFzaCBjaGFuZ2VkIHVuZGVyIHRoZSBhcm06IGJvbmQgYmFjayB0byB0aGUgZmluZGVyLCBwb29sIHN0YXlzIGZyb3plbi4AAAAAAAAKUGluQ2hhbmdlZAAAAAAAAAAAAJpSZXZlYWxlZCwgcHJvdmVuIG5vdGhpbmc6IGJvbmQgdG8gdGhlIHByb3RvY29sLCBhIHN0cmlrZSBhZGRlZCwgdGhlIGFybSdzIG93biBmcmVlemUga2VwdCBhcyBhIGdyYWNlIGhvbGQKZm9yIGB0ZXJtcy5ncmFjZV9sZWRnZXJzYCAobGlmdGVkIGF0IG9uY2UgaWYgMCkuAAAAAAAHU2xhc2hlZAAAAAAAAAAA0E5vdCByZXZlYWxlZCB3aXRoaW4gdGhlIHdpbmRvdzogYm9uZCB0byB0aGUgcHJvdG9jb2wsIGEgc3RyaWtlIGFkZGVkLCB0aGUgYXJtJ3Mgb3duIGZyZWV6ZSBrZXB0IGFzIGEgZ3JhY2UKaG9sZCB1bnRpbCBgdGVybXMuZ3JhY2VfbGVkZ2Vyc2AgYWZ0ZXIgdGhlIHdpbmRvdydzIGVuZCAobGlmdGVkIGF0IG9uY2UgaWYgdGhhdCBoYXMgcGFzc2VkLCBvciBpZiAwKS4AAAAHRXhwaXJlZAAAAAAAAAAAxlRoZSBHdWFyZCBsb3N0IHRoZSBwb29sJ3Mgcm9sZSB3aGlsZSBhcm1lZCAodGhlIHRoYXcgZmFpbGVkLCBvciBpdCBpcyBubyBsb25nZXIgYXJtZWQgYXQgZXhwaXJ5KTogdGhlCnByb3RvY29sIHRvb2sgaXRzIHJvbGUgYmFjaywgc28gdGhlIGJvbmQgZ29lcyBiYWNrIHRvIHRoZSBmaW5kZXIuIFRoZSBmcmVlemUgaXMgdGhlIG93bmVyJ3Mgbm93LgAAAAAACFJvbGVMb3N0AAAAAAAAALpBIGxvc3Mgd2FzIHByb3ZlbiBidXQgbm90IHBhaWQgKHVuZGVyIHRoZSBmbG9vciwgMTAwNzsgb3IgdGhlIHZlcmlmaWVyIHJlYWRzIGJyb2tlbiBhZnRlciwgMTAwNik6IGJvbmQgYmFjawp0byB0aGUgZmluZGVyLCB0aGUgcG9vbCBzdGF5cyBmcm96ZW4gdW5kZXIgYSBob2xkICh0aGUgZXhwbG9pdCBpcyBwdWJsaWMgbm93KS4AAAAAAAZVbnBhaWQAAAAAAAAAAACzQSBzZWFsZWQgY2xhaW0gY29tbWl0dGVkIG5vIGxhdGVyIHRoYW4gdGhlIGFybSB3YXMgcGFpZCB3aGlsZSB0aGUgYXJtIHdhcyBvcGVuIChGMTcpOiBib25kIGJhY2sgdG8gdGhlCmZpbmRlciwgbm8gc3RyaWtlLCB0aGUgcG9vbCBzdGF5cyBmcm96ZW4gdW5kZXIgdGhlIHBheW91dCdzIGhvbGQgKGBQcm92ZW5gKS4AAAAAClN1cGVyc2VkZWQAAA==",
        "AAAAAQAAAAAAAAAAAAAADFJlZ2lzdHJhdGlvbgAAAA8AAABnVGhlIGFybSBidWRnZXQgKEYxOSk6IHRoZSBmaXJzdCBsZWRnZXIgb2YgdGhlIGN1cnJlbnQgYnVkZ2V0IHBlcmlvZCwgYW5kIHRoZSBsZWRnZXJzIGl0cyBhcm1zIHJlc2VydmVkLgAAAAALYnVkZ2V0X2Zyb20AAAAABAAAAAAAAAALYnVkZ2V0X3VzZWQAAAAABAAAAAAAAAAKY2hhbmdlZF9hdAAAAAAD6AAAAAQAAAAAAAAABmVzY3JvdwAAAAAACwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAtuZXh0X2FybV9hdAAAAAAEAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAABHBhaWQAAAABAAAAAAAAAARwaW5zAAAH0AAAAARQaW5zAAAAAAAAAAlzdHJpa2VfYXQAAAAAAAAEAAAAW1NsYXNoZWQgb3IgZXhwaXJlZCBhcm1zIGNvdW50ZWQgaW4gdGhlIG5leHQgYXJtJ3MgYm9uZCAoc2VlIGBhcm1fYm9uZGApLCBhcyBvZiBgc3RyaWtlX2F0YC4AAAAAB3N0cmlrZXMAAAAABAAAAAAAAAAFdGVybXMAAAAAAAfQAAAABVRlcm1zAAAAAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAALd2l0aGRyYXdfYXQAAAAD6AAAAAQ=",
        "AAAABAAAAAAAAAAAAAAADVJlZ2lzdHJ5RXJyb3IAAAAAAAAhAAAAAAAAAA1Ob3RSZWdpc3RlcmVkAAAAAAAAAQAAAAAAAAARQWxyZWFkeVJlZ2lzdGVyZWQAAAAAAAACAAAAAAAAAAtBbHJlYWR5UGFpZAAAAAADAAAAAAAAAAlCYWRCb3VudHkAAAAAAAAEAAAAAAAAAAlOb3RQYXVzZXIAAAAAAAAFAAAAAAAAAAhOb3RHdWFyZAAAAAYAAAAAAAAAE0d1YXJkVGFyZ2V0TWlzbWF0Y2gAAAAABwAAAAAAAAAJQmFkRnVsbEF0AAAAAAAACAAAAAAAAAAJQmFkTm90aWNlAAAAAAAACQAAAAAAAAARTm9XaXRoZHJhd1JlcXVlc3QAAAAAAAAKAAAAAAAAAA1Ob3RpY2VOb3RPdmVyAAAAAAAACwAAAAAAAAAMTm9Db21taXRtZW50AAAADAAAAAAAAAAOQ29tbWl0VG9vWW91bmcAAAAAAA0AAAAAAAAADENvbW1pdFRvb09sZAAAAA4AAAAAAAAABk5vdFNhYwAAAAAADwAAAAAAAAAHTm90V2FzbQAAAAAQAAAAAAAAAAtOb3RQcm90b2NvbAAAAAARAAAAAAAAAApCYWRNaW5Mb3NzAAAAAAASAAAAAAAAAAdCYWRCb25kAAAAABMAAAAAAAAADkFybWluZ0Rpc2FibGVkAAAAAAAUAAAAAAAAAAVBcm1lZAAAAAAAABUAAAAAAAAACE5vdEFybWVkAAAAFgAAAAAAAAALQXJtQ29vbGRvd24AAAAAFwAAAAAAAAAKQXJtRXhwaXJlZAAAAAAAGAAAAAAAAAANQXJtTm90RXhwaXJlZAAAAAAAABkAAAAAAAAAClBpbkNoYW5nZWQAAAAAABoAAAAAAAAAE0NoYW5nZU5vdGljZU5vdE92ZXIAAAAAGwAAAAAAAAAJQmFkRG9jVXJsAAAAAAAAHAAAANJgYXJtYCBvbiBhIHBvb2wgdGhhdCBpcyBhbHJlYWR5IGZyb3plbiAoYnkgdGhlIG93bmVyLCBhIGZvdW5kLWJyb2tlbiBjbGFpbSwgYSBwcm92ZW4gbG9zcywgYW55b25lKTsgb3IKYHJlZ2lzdGVyYCB3aXRoIGEgbmV3IEd1YXJkIG9uIGEgcG9vbCBpdHMgbGFzdCByZWdpc3RyYXRpb24ncyBHdWFyZCBzdGlsbCBob2xkcyAoaG9sZCB0aHJvdWdoIHRoZSBuZXcgb25lKS4AAAAAAAZGcm96ZW4AAAAAAB0AAAChYHRlcm1zLmdyYWNlX2xlZGdlcnNgIGFib3ZlIGBNQVhfR1JBQ0VfTEVER0VSU2AsIG9yIHdpdGggYSBib25kIGBhcm1fd2luZG93ICsgZ3JhY2VfbGVkZ2VycyArIDFgIGFib3ZlCmBBUk1fQlVER0VUX0xFREdFUlNgIChvbmUgYXJtIG11c3QgZml0IGluIHRoZSBhcm0gYnVkZ2V0KS4AAAAAAAAIQmFkR3JhY2UAAAAeAAAAOGBlbmRfZ3JhY2VgIG9uIGEgcG9vbCB3aG9zZSBHdWFyZCByZWNvcmRzIG5vIGdyYWNlIGhvbGQuAAAACk5vdEluR3JhY2UAAAAAAB8AAAA7YGVuZF9ncmFjZWAgYmVmb3JlIHRoZSBncmFjZSBob2xkJ3MgbGFzdCBsZWRnZXIgaGFzIHBhc3NlZC4AAAAADEdyYWNlTm90T3ZlcgAAACAAAABtYGFybWAgd2hlbiB0aGUgcG9vbCdzIGFybSBidWRnZXQgZm9yIHRoZSBwZXJpb2QgY2Fubm90IGZpdCB0aGlzIGFybSdzIGBhcm1fd2luZG93ICsgZ3JhY2VfbGVkZ2VycyArIDFgIChGMTkpLgAAAAAAAAlBcm1CdWRnZXQAAAAAAAAh",
        "AAAABQAAAAAAAAAAAAAADUd1YXJkRGVwbG95ZWQAAAAAAAABAAAADmd1YXJkX2RlcGxveWVkAAAAAAADAAAAAAAAAAZ0YXJnZXQAAAAAABMAAAABAAAAAAAAAAVndWFyZAAAAAAAABMAAAAAAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAEVdpdGhkcmF3UmVxdWVzdGVkAAAAAAAAAQAAABJ3aXRoZHJhd19yZXF1ZXN0ZWQAAAAAAAIAAAAAAAAABHBvb2wAAAATAAAAAQAAAAAAAAAJYXRfbGVkZ2VyAAAAAAAABAAAAAAAAAAC",
        "AAAAAAAAAYpGcmVlemUgZmlyc3Q6IHBvc3QgdGhlIGJvbmQgKGBhcm1fYm9uZChwb29sKWApIGFuZCBmcmVlemUgYHBvb2xgIG5vdy4gYGhhc2hgIGlzIHRoZSBpbmxpbmUgY29tbWl0bWVudAooYGNvbW1pdG1lbnQocGF5ZWUsIHBvb2wsIHdhc20sIHNhbHQpYCk7IHRoZSBleHBsb2l0IGl0c2VsZiBpcyBub3QgcHVibGljIHlldC4gUmV2ZWFsIHdpdGggYGNsYWltX2FybWVkYAp3aXRoaW4gYGFybV93aW5kb3dgIGxlZGdlcnMuIFJldHVybnMgdGhlIGxhc3QgbGVkZ2VyIG9mIHRoZSB3aW5kb3cuIFJlZnVzZWQgKGBGcm96ZW5gKSBvbiBhIHBvb2wgdGhhdCBpcwphbHJlYWR5IGZyb3plbjogYW4gYXJtIG9ubHkgZXZlciBmcmVlemVzLCBhbmQgc28gY2FuIG9ubHkgZXZlciBsaWZ0LCBhbiBvcGVuIHBvb2wuAAAAAAADYXJtAAAAAAMAAAAAAAAABmZpbmRlcgAAAAAAEwAAAAAAAAAEcG9vbAAAABMAAAAAAAAABGhhc2gAAAPuAAAAIAAAAAEAAAAE",
        "AAAAAAAAAQFLZWVwLWFsaXZlLCBvcGVuIHRvIGFueW9uZTogZXh0ZW5kIHRoZSBUVEwgb2YgdGhpcyBSZWdpc3RyeSwgdGhlIHJlZ2lzdHJhdGlvbiBvZiBgcG9vbGAgYW5kIGV2ZXJ5IGNvbnRyYWN0CmEgY2xhaW0gb24gaXQgcnVucy4gSXQgYWxzbyByZWNvcmRzIGEgcGluIGNoYW5nZSBubyBjbGFpbSBoYXMgc2VlbiB5ZXQgKGV2ZW50IGBwaW5zX2NoYW5nZWRgKSwgd2hpY2ggc3RhcnRzCnRoZSBmdWxsIG5vdGljZSBgd2l0aGRyYXdgIHRoZW4gd2FpdHMgZm9yLgAAAAAAAARidW1wAAAAAQAAAAAAAAAEcG9vbAAAABMAAAAA",
        "AAAAAAAAAGlFdmVyeSBwb29sIGV2ZXIgcmVnaXN0ZXJlZCBoZXJlLCBpbiBvcmRlciAoYHJlZ2lzdHJhdGlvbmAgaXMgYE5vbmVgIG9uY2Ugd2l0aGRyYXduKS4gQXQgbW9zdCA1MCBwZXIgcGFnZS4AAAAAAAAFcG9vbHMAAAAAAAACAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAAB9UaGUgb3BlbiBhcm0gb24gYHBvb2xgLCBpZiBhbnkuAAAAAAZhcm1fb2YAAAAAAAEAAAAAAAAABHBvb2wAAAATAAAAAQAAA+gAAAfQAAAACEFybVN0YXRl",
        "AAAAAAAAAbRSZWNvcmQgYSBjb21taXRtZW50IGBoYXNoYCBmb3IgYSBzZWFsZWQgY2xhaW0gb24gYHBvb2xgOyByZXR1cm5zIHRoZSBsZWRnZXIgaXQgd2FzIGZpcnN0IHJlY29yZGVkIGF0LgpOZWVkcyBgYnlgJ3MgYXV0aG9yaXphdGlvbjsgYGJ5YCBwYXlzIHRoZSBmZWUgYW5kIHRoZSByZW50IG9mIHRoZSB0ZW1wb3JhcnkgZW50cnksIHdoaWNoIGV4cGlyZXMgb24gaXRzIG93bgphZnRlciBgTUFYX0NPTU1JVF9BR0VgIGxlZGdlcnMuIE5vIGNhbGwgcmVtb3ZlcyBhIGNvbW1pdG1lbnQgZXhjZXB0IHRoZSBjbGFpbSB0aGF0IHVzZXMgaXQsIHNvIGEgY29waWVyIHdobwpmcm9udC1ydW5zIHRoZSBzYW1lIGhhc2ggY2Fubm90IGRlbGV0ZSBpdCBsYXRlci4gUmV2ZWFsIGF0IGxlYXN0IG9uZSBsZWRnZXIgbGF0ZXIgYW5kIHdpdGhpbgpgTUFYX0NPTU1JVF9BR0VgIGxlZGdlcnMuAAAABmNvbW1pdAAAAAAAAwAAAAAAAAACYnkAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAARoYXNoAAAD7gAAACAAAAABAAAABA==",
        "AAAAAAAAAodObyByZXZlYWwgaW4gdGltZTogYW55b25lIG1heSBlbmQgdGhlIGFybSBhZnRlciBpdHMgd2luZG93LiBUaGUgYm9uZCBnb2VzIHRvIHRoZSBwcm90b2NvbCwgYSBzdHJpa2UgaXMKYWRkZWQgYW5kIHRoZSBhcm0ncyBvd24gZnJlZXplIGlzIGtlcHQgYXMgYSBncmFjZSBob2xkIHVudGlsIGB0ZXJtcy5ncmFjZV9sZWRnZXJzYCBhZnRlciB0aGUgd2luZG93J3MgbGFzdApsZWRnZXIsIGxpZnRlZCBhdCBvbmNlIGlmIDAgb3IgaWYgdGhhdCBsZWRnZXIgaXMgcmVhY2hlZCBhbHJlYWR5IChgRXhwaXJlZGAsIEYxOTsgYSBob2xkIHRoZSBvd25lciBtYWRlCm1lYW53aGlsZSBzdGF5cykuIElmIHRoZSBHdWFyZCBubwpsb25nZXIgaG9sZHMgdGhlIHBvb2wncyByb2xlICh0aGUgcHJvdG9jb2wgdG9vayBpdCBiYWNrIGR1cmluZyB0aGUgYXJtKSwgdGhlIGJvbmQgZ29lcyBiYWNrIHRvIHRoZSBmaW5kZXIKaW5zdGVhZCBhbmQgdGhlIGZyZWV6ZSBpcyB0aGUgcHJvdG9jb2wncyAoYFJvbGVMb3N0YCkuIElmIGEgcGlubmVkIGNvZGUgaGFzaCBjaGFuZ2VkLCB0aGUgYm9uZCBnb2VzIGJhY2sgYW5kCnRoZSBwb29sIHN0YXlzIGZyb3plbiB1bmRlciBhIGhvbGQgKGBQaW5DaGFuZ2VkYCksIGFzIG9uIGEgcmV2ZWFsLiBSZXR1cm5zIHRoZSBib25kLgAAAAAGZXhwaXJlAAAAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAL",
        "AAAAAAAAADBUcnVlIHdoaWxlIGV2ZXJ5IHBpbm5lZCBjb2RlIGhhc2ggc3RpbGwgbWF0Y2hlcy4AAAAHcGluc19vawAAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAB",
        "AAAAAAAAAAAAAAAHc2FuZGJveAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAHBUaGUgYm9uZCB0aGUgbmV4dCBhcm0gb24gYHBvb2xgIGNvc3RzIG5vdzogYHRlcm1zLmJvbmQgKiAyXnN0cmlrZXNgIChzZWUgYE1BWF9TVFJJS0VTYCwKYFNUUklLRV9ERUNBWV9MRURHRVJTYCkuAAAACGFybV9ib25kAAAAAQAAAAAAAAAEcG9vbAAAABMAAAABAAAACw==",
        "AAAAAAAAAAAAAAAIaXNfZ3VhcmQAAAABAAAAAAAAAARhZGRyAAAAEwAAAAEAAAAB",
        "AAAAAAAAAAAAAAAIbGF1bmNoZXIAAAAAAAAAAQAAABM=",
        "AAAAAAAAAAAAAAAIcHJvdG9jb2wAAAAAAAAAAQAAABM=",
        "AAAAAAAAAMlSZWdpc3RlciBgcG9vbGAgYW5kIGVzY3JvdyBgdGVybXMuYm91bnR5YCBvZiBgdG9rZW5gIChhIFN0ZWxsYXIgQXNzZXQgQ29udHJhY3QpIGZyb20gdGhlIHByb3RvY29sLgpgZ3VhcmRgIG11c3QgYmUgYSBHdWFyZCBvZiB0aGlzIFJlZ2lzdHJ5IG9uIGBwb29sYCwgb3duZWQgYnkgdGhlIHByb3RvY29sLCBhbmQgbXVzdCBob2xkIHRoZSByb2xlIG5vdy4AAAAAAAAIcmVnaXN0ZXIAAAAFAAAAAAAAAARwb29sAAAAEwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAh2ZXJpZmllcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAFdGVybXMAAAAAAAfQAAAABVRlcm1zAAAAAAAAAA==",
        "AAAAAAAAAThSZXR1cm4gdGhlIGVzY3JvdyB0byB0aGUgcHJvdG9jb2wgYW5kIGVuZCB0aGUgcmVnaXN0cmF0aW9uLiBOb3Qgd2hpbGUgYXJtZWQuIFdpdGhvdXQgYSBwYWlkIGNsYWltLCBvbmx5CmFmdGVyIHRoZSBub3RpY2UgcGVyaW9kLiBBZnRlciBhIHBpbiBjaGFuZ2UsIG5vdCBiZWZvcmUgYSBmdWxsIG5vdGljZSBwZXJpb2QgZnJvbSB0aGUgbGVkZ2VyIHRoZSBjaGFuZ2Ugd2FzCnJlY29yZGVkIChieSBhIGNsYWltIG9yIGBidW1wYCksIGV2ZW4gYWZ0ZXIgYSBwYWlkIGNsYWltOyBhIGNoYW5nZSBub3QgcmVjb3JkZWQgeWV0IHJlZnVzZXMgd2l0aCAyNy4AAAAId2l0aGRyYXcAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAL",
        "AAAAAAAAAAAAAAAJY29tbWl0X29mAAAAAAAAAgAAAAAAAAAEcG9vbAAAABMAAAAAAAAABGhhc2gAAAPuAAAAIAAAAAEAAAPoAAAH0AAAAAtDb21taXRTdGF0ZQA=",
        "AAAAAAAAAS9PcGVuIHRvIGFueW9uZTogbGlmdCB0aGUgZ3JhY2UgaG9sZCBhbiBhcm0gbGVmdCBvbiBgcG9vbGAgb25jZSBpdHMgbGFzdCBsZWRnZXIgaGFzIHBhc3NlZCAoYE5vdEluR3JhY2VgLApgR3JhY2VOb3RPdmVyYCBvdGhlcndpc2UpLiBUaGUgb3duZXIgbWF5IHJlbGVhc2UgaXQgZWFybGllciB3aXRoIGl0cyBHdWFyZCdzIGByZWxlYXNlYC4gVHJ1ZSBpZiB0aGUgR3VhcmQKbGlmdGVkIGl0IChmYWxzZTogdGhlIG93bmVyIHRvb2sgdGhlIHJvbGUgYmFjayBtZWFud2hpbGUsIHNvIHRoZSBmcmVlemUgaXMgdGhlIG93bmVyJ3Mgbm93KS4AAAAACWVuZF9ncmFjZQAAAAAAAAEAAAAAAAAABHBvb2wAAAATAAAAAQAAAAE=",
        "AAAAAAAAAL5EZXBsb3kgYSBHdWFyZCBvbiBgdGFyZ2V0YCB3aG9zZSBwYXVzZXIgaXMgdGhpcyBSZWdpc3RyeSBhbmQgd2hvc2UgdGhhdyBiZWxvbmdzIHRvIHRoaXMgUmVnaXN0cnkncyBTYW5kYm94LgpOZWVkcyBgb3duZXJgJ3MgYXV0aG9yaXphdGlvbjsgdGhlIGRlcGxveSBzYWx0IGlzIGRlcml2ZWQgZnJvbSBgb3duZXJgIGFuZCBgc2FsdGAuAAAAAAAJbmV3X2d1YXJkAAAAAAAABgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAZ0YXJnZXQAAAAAABMAAAAAAAAABmZyZWV6ZQAAAAAD6gAAB9AAAAAEQ2FsbAAAAAAAAAAIdW5mcmVlemUAAAPqAAAH0AAAAARDYWxsAAAAAAAAAARyb2xlAAAAEQAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAABM=",
        "AAAAAAAAANlXaGF0IGlzIGxlZnQgb2YgYHBvb2xgJ3MgYXJtIGJ1ZGdldCBub3cgKEYxOSk6IGxlZGdlcnMgb2YgYXJtLWhlbGQgZnJlZXplIGZyZWUgaW4gdGhlIGN1cnJlbnQgcGVyaW9kLCBhbmQKdGhlIGxlZGdlciBhIG5ldyBwZXJpb2QgKHRoZSB3aG9sZSBgQVJNX0JVREdFVF9MRURHRVJTYCkgc3RhcnRzLiBBbiBhcm0gbmVlZHMgYGFybV93aW5kb3cgKyBncmFjZV9sZWRnZXJzICsgMWAuAAAAAAAACmFybV9idWRnZXQAAAAAAAEAAAAAAAAABHBvb2wAAAATAAAAAQAAB9AAAAAGQnVkZ2V0AAA=",
        "AAAAAAAAAAAAAAAKY29tbWl0bWVudAAAAAAABAAAAAAAAAAFcGF5ZWUAAAAAAAATAAAAAAAAAARwb29sAAAAEwAAAAAAAAAEd2FzbQAAAA4AAAAAAAAABHNhbHQAAAPuAAAAIAAAAAEAAAPuAAAAIA==",
        "AAAAAAAAAAAAAAAKZ3VhcmRfd2FzbQAAAAAAAAAAAAEAAAPuAAAAIA==",
        "AAAAAAAAAAAAAAAKcG9vbF9jb3VudAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAAv9SZXZlYWwgYW4gYXJtZWQgY2xhaW0uIEFueW9uZSBtYXkgc3VibWl0IGl0OyB0aGUgYm91bnR5IGdvZXMgdG8gdGhlIGNvbW1pdHRlZCBgcGF5ZWVgLCB0aGUgYm9uZCBiYWNrIHRvIHRoZQpmaW5kZXIuIEEgcmV2ZWFsIHRoYXQgcHJvdmVzIG5vdGhpbmcgKDEwMDIsIDEwMDQsIDEwMDUpIHNsYXNoZXMgdGhlIGJvbmQgYW5kIGtlZXBzIHRoZSBhcm0ncyBvd24gZnJlZXplIGFzIGEKZ3JhY2UgaG9sZCBmb3IgYHRlcm1zLmdyYWNlX2xlZGdlcnNgLCBsaWZ0ZWQgYXQgb25jZSBpZiAwIChuZXZlciBhIGhvbGQgdGhlIG93bmVyIG1hZGUgbWVhbndoaWxlKS4gVGhlc2UKcmV0dXJuIHRoZSBib25kIGFuZCBrZWVwIHRoZSBwb29sIGZyb3plbiB1bmRlciBhIGhvbGQgKGZyZWV6aW5nIGFnYWluIGlmIHRoZSBvd25lciBsaWZ0ZWQgaXQpOiAiYWxyZWFkeQpicm9rZW4iICgxMDAzKSwgYSBwaW4gY2hhbmdlICgxMDA5KSwgYW5kIGEgbG9zcyBwcm92ZW4gYnV0IG5vdCBwYWlkICgxMDA3LCAxMDA2KS4gQSB0aGF3IHRoYXQgZmFpbGVkICgxMDA4LCB0aGUgcHJvdG9jb2wgdG9vayB0aGUgR3VhcmQncyByb2xlIGJhY2spIHJldHVybnMgdGhlIGJvbmQgYXMgYFJvbGVMb3N0YCBhbmQKbGVhdmVzIHRoZSBmcmVlemUgdG8gdGhlIHByb3RvY29sLCB3aGljaCBob2xkcyB0aGUgcm9sZSBhZ2Fpbi4gVGhlIHB1Ymxpc2hlZCBgZnJvemVuYCBpcyB0aGUgcmVzdWx0IG9mIHRoYXQKZnJlZXplIGNhbGwgb3IgdGhlIEd1YXJkJ3MgcmVjb3JkLCBuZXZlciBhc3N1bWVkLgAAAAALY2xhaW1fYXJtZWQAAAAABAAAAAAAAAAFcGF5ZWUAAAAAAAATAAAAAAAAAARwb29sAAAAEwAAAAAAAAAEd2FzbQAAAA4AAAAAAAAABHNhbHQAAAPuAAAAIAAAAAEAAAfQAAAAB091dGNvbWUA",
        "AAAAAAAAASZTZWFsZWQgaW5saW5lIGNsYWltLiBBbnlvbmUgbWF5IHN1Ym1pdCBpdDsgdGhlIGJvdW50eSBnb2VzIHRvIHRoZSBjb21taXR0ZWQgYHBheWVlYC4gRnJlZXplcyBhZnRlciB0aGUgcHJvb2YKKG9yIG9uICJmb3VuZCBicm9rZW4iKS4gVW5kZXIgYW4gb3BlbiBhcm0gb25seSB3aXRoIGEgY29tbWl0bWVudCBubyBuZXdlciB0aGFuIHRoZSBhcm0gKGVsc2UgYEFybWVkYCk6IGEKcGFpZCBjbGFpbSB0aGVuIGVuZHMgdGhlIGFybSBhcyBgU3VwZXJzZWRlZGAsIGl0cyBib25kIGJhY2sgdG8gaXRzIGZpbmRlciAoRjE3KS4AAAAAAAxjbGFpbV9zZWFsZWQAAAAEAAAAAAAAAAVwYXllZQAAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAR3YXNtAAAADgAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAB9AAAAAHT3V0Y29tZQA=",
        "AAAAAAAAAEtUaGUgcmVnaXN0cmF0aW9uIG9mIGBwb29sYCwgaWYgYW55IChhbHNvIGFmdGVyIGEgcGF5b3V0LCB1bnRpbCBgd2l0aGRyYXdgKS4AAAAADHJlZ2lzdHJhdGlvbgAAAAEAAAAAAAAABHBvb2wAAAATAAAAAQAAA+gAAAfQAAAADFJlZ2lzdHJhdGlvbg==",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAACHByb3RvY29sAAAAEwAAAAAAAAAHc2FuZGJveAAAAAATAAAAAAAAAApndWFyZF93YXNtAAAAAAPuAAAAIAAAAAA=",
        "AAAAAAAAAAAAAAANY29tbWl0bWVudF9hdAAAAAAAAAQAAAAAAAAABXBheWVlAAAAAAAAEwAAAAAAAAAEcG9vbAAAABMAAAAAAAAAB2V4cGxvaXQAAAAAEwAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAA+4AAAAg",
        "AAAAAAAAAgVgbmV3X2d1YXJkYCBmb3IgYSB0YXJnZXQgd2hvc2UgZW1lcmdlbmN5IHJvbGUgaXMgYW4gT3BlblplcHBlbGluIGBBY2Nlc3NDb250cm9sYCByb2xlOiB0aGUgR3VhcmQgcmVhZHMgaXQKd2l0aCB0aGUgdGFyZ2V0J3MgYGhhc19yb2xlKGFjY291bnQsIHJvbGUpIC0+IE9wdGlvbjx1MzI+YCAoT1oncyBleGFjdCBzaWduYXR1cmUpLCBhbmQgaXMgYXJtZWQgd2hpbGUgdGhlCnRhcmdldCBhbnN3ZXJzIGBTb21lYCBmb3IgdGhlIEd1YXJkIGFuZCBgTm9uZWAgZm9yIHRoaXMgUmVnaXN0cnkncyBTYW5kYm94ICh3aGljaCBob2xkcyBubyByb2xlIGFueXdoZXJlOiBhCnF1ZXJ5IHRoYXQgaWdub3JlcyBpdHMgYWNjb3VudCBuZXZlciByZWFkcyBhcm1lZCkuIGByb2xlYCBpcyB0aGUgcm9sZSdzIG5hbWUsIGUuZy4gYHBhdXNlcmAuIFRoZSBwcm90b2NvbCdzCmFkbWluIGdyYW50cyB0aGUgcm9sZSB0byB0aGUgR3VhcmQgd2l0aCBPWidzIGBncmFudF9yb2xlYCwgYW5kIGNhbiByZXZva2UgaXQgYXQgYW55IHRpbWUuAAAAAAAADm5ld19yb2xlX2d1YXJkAAAAAAAGAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAABnRhcmdldAAAAAAAEwAAAAAAAAAGZnJlZXplAAAAAAPqAAAH0AAAAARDYWxsAAAAAAAAAAh1bmZyZWV6ZQAAA+oAAAfQAAAABENhbGwAAAAAAAAABHJvbGUAAAARAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAAEw==",
        "AAAAAAAAAIlTZWFsZWQgY2xhaW0gd2l0aCBhbiBleHBsb2l0IGNvbnRyYWN0IHRoYXQgaXMgYWxyZWFkeSBkZXBsb3llZCAoZm9yIGV4cGxvaXRzIHRoYXQgbmVlZCBzZXR1cCBzdGF0ZSkuIFVuZGVyIGFuCm9wZW4gYXJtIGFzIGBjbGFpbV9zZWFsZWRgLgAAAAAAAA9jbGFpbV9zZWFsZWRfYXQAAAAABAAAAAAAAAAFcGF5ZWUAAAAAAAATAAAAAAAAAARwb29sAAAAEwAAAAAAAAAHZXhwbG9pdAAAAAATAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAH0AAAAAdPdXRjb21lAA==",
        "AAAAAAAAAPZXaGVyZSBhbiBpbmxpbmUgZXhwbG9pdCB3aXRoIHRoaXMgV2FzbSBoYXNoIHJ1bnMgZHVyaW5nIGEgY2xhaW0gaGVyZTsgZnVuZCBpdCB3aXRoIHRoZSBleHBsb2l0J3MgY2FwaXRhbC4KVGhlIGNhcGl0YWwgaXMgbG9ja2VkIHRoZXJlIGZvciBnb29kIChubyBjbGFpbSBzcGVuZHMgaXQgYW5kIG5vdGhpbmcgY2FuIHdpdGhkcmF3IGl0KTsgbGF0ZXIgY2xhaW1zIHdpdGggdGhlCnNhbWUgV2FzbSBvbiB0aGlzIGtpdCByZXVzZSBpdC4AAAAAAA9leHBsb2l0X2FkZHJlc3MAAAAAAQAAAAAAAAAJd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAAEw==",
        "AAAAAAAAAHlTdGFydCB0aGUgbm90aWNlIHBlcmlvZDsgcmV0dXJucyB0aGUgZmlyc3QgbGVkZ2VyIGF0IHdoaWNoIGB3aXRoZHJhd2Agc3VjY2VlZHMuIENsYWltcyBrZWVwIHBheWluZyB1bnRpbApgd2l0aGRyYXdgIHJ1bnMuAAAAAAAAEHJlcXVlc3Rfd2l0aGRyYXcAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAE",
        "AAAAAQAAAMBPbmUgY2FsbCBhIEd1YXJkIG1ha2VzIG9uIGl0cyB0YXJnZXQuIEFuIGFyZ3VtZW50IGVxdWFsIHRvIHRoZSBzeW1ib2wgYF9fc2VsZmAgaXMgcmVwbGFjZWQgYnkgdGhlIEd1YXJkJ3Mgb3duCmFkZHJlc3MgYXQgY2FsbCB0aW1lIChmb3IgaW50ZXJmYWNlcyBzdWNoIGFzIERlRmluZGV4IGByZXNjdWUoc3RyYXRlZ3ksIGNhbGxlcilgKS4AAAAAAAAABENhbGwAAAACAAAAAAAAAARhcmdzAAAD6gAAAAAAAAAAAAAABGZ1bmMAAAAR",
        "AAAAAQAAALdXaGF0IGEgcHJvdG9jb2wgb2ZmZXJzIGZvciBvbmUgcG9vbC4gTG9zcyBpcyBtZWFzdXJlZCBpbiB0aGUgdmVyaWZpZXIncyB1bml0IChmb3IgQ29tZXQ6IGJhc2lzIHBvaW50cyBvZiBMUAp2YWx1ZSBwZXIgc2hhcmUpLCBzbyBgZnVsbF9hdF9icHNgIGFuZCBgbWluX2xvc3NfYnBzYCBhcmUgc2V0IGluIHRoYXQgdW5pdC4AAAAAAAAAAAVUZXJtcwAAAAAAAAkAAAA2TGVkZ2VycyBhbiBhcm0gc3RheXMgb3Blbi4gMS4uPTE3LDI4MCB3aGVuIGBib25kYCA+IDAuAAAAAAAKYXJtX3dpbmRvdwAAAAAABAAAAD9Cb25kIGEgZmluZGVyIHBvc3RzIHRvIGBhcm1gIChmcmVlemUgZmlyc3QpLiAwIGRpc2FibGVzIGFybWluZy4AAAAABGJvbmQAAAALAAAAU0VzY3Jvd2VkIGF0IGByZWdpc3RlcmAsIGluIGEgU3RlbGxhciBBc3NldCBDb250cmFjdCB0b2tlbi4gTUlOX0JPVU5UWS4uPU1BWF9CT1VOVFkuAAAAAAZib3VudHkAAAAAAAsAAAAvc2hhMjU2IG9mIHRoZSBwcm90b2NvbCdzIGJvdW50eSB0ZXJtcyBkb2N1bWVudC4AAAAACGRvY19oYXNoAAAD7gAAACAAAAA0V2hlcmUgdGhhdCBkb2N1bWVudCBpcyBwdWJsaXNoZWQuIEF0IG1vc3QgMjU2IGJ5dGVzLgAAAAdkb2NfdXJsAAAAABAAAAAyTG9zcyBhdCB3aGljaCB0aGUgd2hvbGUgYm91bnR5IGlzIHBhaWQuIDEuLj0xMDAwMC4AAAAAAAtmdWxsX2F0X2JwcwAAAAAEAAABLExlZGdlcnMgdGhlIHBvb2wgc3RheXMgZnJvemVuIGFmdGVyIGFuIGFybSBlbmRzIHdpdGggdGhlIGJvbmQgc2xhc2hlZCAoYSBjbGFpbSB0aGF0IHByb3ZlZCBub3RoaW5nLCBvciBubwpjbGFpbSBiZWZvcmUgdGhlIHdpbmRvdyBjbG9zZWQpOiB0aGUgcmV2ZWFsZWQgV2FzbSBtYXkgYmUgcHVibGljLiAwLi49MTcsMjgwOyAwIGxpZnRzIHRoZSBhcm0ncyBmcmVlemUgYXQKb25jZS4gVGhlIG93bmVyIG1heSByZWxlYXNlIHRoZSBob2xkIGF0IGFueSB0aW1lOyBhbnlvbmUgbWF5IGVuZCBpdCBhZnRlciB0aGVzZSBsZWRnZXJzLgAAAA1ncmFjZV9sZWRnZXJzAAAAAAAABAAAAD9TbWFsbGVzdCBsb3NzIHRoYXQgcGF5cy4gQXQgbGVhc3QgMTAgYW5kIGF0IG1vc3QgYGZ1bGxfYXRfYnBzYC4AAAAADG1pbl9sb3NzX2JwcwAAAAQAAAA/TGVkZ2VycyBiZXR3ZWVuIGByZXF1ZXN0X3dpdGhkcmF3YCBhbmQgYHdpdGhkcmF3YC4gMi4uPTUzNSw2ODAuAAAAAA5ub3RpY2VfbGVkZ2VycwAAAAAABA==",
        "AAAAAgAAAlZXaGF0IGEgY2xhaW0gcmV0dXJucy4gYFBhaWQoYW1vdW50LCBsb3NzX2JwcywgZnJvemVuLCBmcmVlemVfYmxvY2tzKWA6IGBmcm96ZW5gIGlzIGZhbHNlIG9ubHkgaWYgdGhlIGZyZWV6ZQpjYWxsIGZhaWxlZCAodGhlIHJvbGUgd2FzIHRha2VuIGJhY2sgYWZ0ZXIgYHJlZ2lzdGVyYCk7IHRoZSBib3VudHkgaXMgc3RpbGwgcGFpZC4gYGZyZWV6ZV9ibG9ja3NgIGlzIHRoZSBmcmVlemUKY2hlY2s6IHRoZSBzYW1lIGV4cGxvaXQsIHJ1biBhZ2FpbiBpbiBhIHNlY29uZCByb2xsZWQtYmFjayBmcmFtZSBhZ2FpbnN0IHRoZSBwb29sIGZyb3plbiwgcHJvdmVkIG5vIGxvc3MgdGhlcmUuCkZhbHNlIG1lYW5zIGl0IHN0aWxsIHRvb2sgdmFsdWUgd2hpbGUgZnJvemVuLCB0aGUgcG9vbCBjb3VsZCBub3QgYmUgZnJvemVuIGluIHRoZSBmcmFtZSwgb3IgdGhhdCBydW4gZmFpbGVkIGluCmFub3RoZXIgd2F5ICgxMDAzIHRvIDEwMDUpOiB0aGUgZnJlZXplIGlzIG5vdCBzaG93biB0byBzdG9wIHRoaXMgYXR0YWNrLCBhbmQgdGhlIGJvdW50eSBpcyBwYWlkIGFsbCB0aGUgc2FtZS4gYE5vdFBhaWQoY29kZSlgIGNhcnJpZXMgdGhlIGNvZGUgdGFibGUgdmFsdWUuAAAAAAAAAAAAB091dGNvbWUAAAAAAgAAAAEAAAAAAAAABFBhaWQAAAAEAAAACwAAAAQAAAABAAAAAQAAAAEAAAAAAAAAB05vdFBhaWQAAAAAAQAAAAQ=" ]),
      options
    )
  }
  public readonly fromJSON = {
    arm: this.txFromJSON<u32>,
        bump: this.txFromJSON<null>,
        pools: this.txFromJSON<Array<string>>,
        arm_of: this.txFromJSON<Option<ArmState>>,
        commit: this.txFromJSON<u32>,
        expire: this.txFromJSON<i128>,
        pins_ok: this.txFromJSON<boolean>,
        sandbox: this.txFromJSON<string>,
        arm_bond: this.txFromJSON<i128>,
        is_guard: this.txFromJSON<boolean>,
        launcher: this.txFromJSON<string>,
        protocol: this.txFromJSON<string>,
        register: this.txFromJSON<null>,
        withdraw: this.txFromJSON<i128>,
        commit_of: this.txFromJSON<Option<CommitState>>,
        end_grace: this.txFromJSON<boolean>,
        new_guard: this.txFromJSON<string>,
        arm_budget: this.txFromJSON<Budget>,
        commitment: this.txFromJSON<Buffer>,
        guard_wasm: this.txFromJSON<Buffer>,
        pool_count: this.txFromJSON<u32>,
        claim_armed: this.txFromJSON<Outcome>,
        claim_sealed: this.txFromJSON<Outcome>,
        registration: this.txFromJSON<Option<Registration>>,
        commitment_at: this.txFromJSON<Buffer>,
        new_role_guard: this.txFromJSON<string>,
        claim_sealed_at: this.txFromJSON<Outcome>,
        exploit_address: this.txFromJSON<string>,
        request_withdraw: this.txFromJSON<u32>
  }
}