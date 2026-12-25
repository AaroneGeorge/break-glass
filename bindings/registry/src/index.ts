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
export type DisarmReason = {tag: "Proven", values: void} | {tag: "FoundBroken", values: void} | {tag: "PinChanged", values: void} | {tag: "Slashed", values: void} | {tag: "Expired", values: void} | {tag: "RoleLost", values: void};


export interface Registration {
  changed_at: Option<u32>;
  escrow: i128;
  guard: string;
  next_arm_at: u32;
  owner: string;
  paid: boolean;
  pins: Pins;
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
  28: {message:"BadDocUrl"}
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
 * Smallest loss that pays. At least 10 and at most `full_at_bps`.
 */
min_loss_bps: u32;
  /**
 * Ledgers between `request_withdraw` and `withdraw`. 2..=535,680.
 */
notice_ledgers: u32;
}

/**
 * What a claim returns. `Paid(amount, loss_bps, frozen)`: `frozen` is false only if the freeze call failed (the
 * role was taken back after `register`); the bounty is still paid. `NotPaid(code)` carries the code table value.
 */
export type Outcome = {tag: "Paid", values: readonly [i128, u32, boolean]} | {tag: "NotPaid", values: readonly [u32]};

export interface Client {
  /**
   * Construct and simulate a arm transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freeze first: post the bond and freeze `pool` now. `hash` is the inline commitment
   * (`commitment(payee, pool, wasm, salt)`); the exploit itself is not public yet. Reveal with `claim_armed`
   * within `arm_window` ledgers. Returns the last ledger of the window.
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
   * No reveal in time: anyone may end the arm after its window. The bond goes to the protocol and the freeze
   * is lifted (`Expired`). If the Guard no longer holds the pool's role (the protocol took it back during the
   * arm), the bond goes back to the finder instead and the freeze is left to the protocol (`RoleLost`). Returns
   * the bond.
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
   * Construct and simulate a new_guard transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deploy a Guard on `target` whose pauser is this Registry and whose thaw belongs to this Registry's Sandbox.
   * Needs `owner`'s authorization; the deploy salt is derived from `owner` and `salt`.
   */
  new_guard: ({owner, target, freeze, unfreeze, role, salt}: {owner: string, target: string, freeze: Array<Call>, unfreeze: Array<Call>, role: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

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
   * finder. Any result other than a proven loss above the floor slashes the bond and lifts the freeze, except:
   * "already broken" (1003) and a pin change (1009), which keep the freeze (freezing again if the owner lifted
   * it) and return the bond; and a thaw that failed (1008, the protocol took the Guard's role back), which
   * returns the bond as `RoleLost` and leaves the freeze to the protocol, which holds the role again. The
   * published `frozen` is the result of that freeze call, never assumed.
   */
  claim_armed: ({payee, pool, wasm, salt}: {payee: string, pool: string, wasm: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Outcome>>

  /**
   * Construct and simulate a claim_sealed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sealed inline claim on an unarmed pool. Anyone may submit it; the bounty goes to the committed `payee`.
   * Freezes after the proof (or on "found broken").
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
   * Construct and simulate a claim_sealed_at transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sealed claim with an exploit contract that is already deployed (for exploits that need setup state).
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
        "AAAABQAAAGJQdWJsaXNoZWQgZm9yIGV2ZXJ5IHNldHRsZWQgY2xhaW0sIHBhaWQgb3Igbm90LiBgY29kZWAgaXMgdGhlIGNvZGUgdGFibGUgdmFsdWUgKGBiZ19pZmFjZTo6Y29kZWApLgAAAAAAAAAAAAdDbGFpbWVkAAAAAAEAAAAHY2xhaW1lZAAAAAAHAAAAAAAAAARwb29sAAAAEwAAAAEAAAAAAAAABXBheWVlAAAAAAAAEwAAAAEAAAAAAAAABGtpbmQAAAfQAAAACUNsYWltS2luZAAAAAAAAAAAAAAAAAAABGNvZGUAAAAEAAAAAAAAAAAAAAAIbG9zc19icHMAAAAEAAAAAAAAAAAAAAAEcGFpZAAAAAsAAAAAAAAAAAAAAAZmcm96ZW4AAAAAAAEAAAAAAAAAAg==",
        "AAAAAQAAAAAAAAAAAAAACEFybVN0YXRlAAAABQAAAAAAAAACYXQAAAAAAAQAAAAAAAAABGJvbmQAAAALAAAAAAAAAAZmaW5kZXIAAAAAABMAAAAAAAAABGhhc2gAAAPuAAAAIAAAAAAAAAAFdW50aWwAAAAAAAAE",
        "AAAABQAAAAAAAAAAAAAACERpc2FybWVkAAAAAQAAAAhkaXNhcm1lZAAAAAUAAAAAAAAABHBvb2wAAAATAAAAAQAAAAAAAAAGcmVhc29uAAAAAAfQAAAADERpc2FybVJlYXNvbgAAAAAAAAAAAAAAB2JvbmRfdG8AAAAAEwAAAAAAAAAAAAAABGJvbmQAAAALAAAAAAAAAAAAAAAIdW5mcm96ZW4AAAABAAAAAAAAAAI=",
        "AAAAAgAAAAAAAAAAAAAACUNsYWltS2luZAAAAAAAAAMAAAAAAAAAAAAAAAZJbmxpbmUAAAAAAAAAAAAAAAAACUJ5QWRkcmVzcwAAAAAAAAAAAAAAAAAABUFybWVkAAAA",
        "AAAABQAAAAAAAAAAAAAACVdpdGhkcmF3bgAAAAAAAAEAAAAJd2l0aGRyYXduAAAAAAAAAgAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAClJlZ2lzdGVyZWQAAAAAAAEAAAAKcmVnaXN0ZXJlZAAAAAAABgAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAVndWFyZAAAAAAAABMAAAAAAAAAAAAAAAh2ZXJpZmllcgAAABMAAAAAAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAAAAAAV0ZXJtcwAAAAAAB9AAAAAFVGVybXMAAAAAAAAAAAAAAAAAAARwaW5zAAAH0AAAAARQaW5zAAAAAAAAAAI=",
        "AAAAAQAAAAAAAAAAAAAAC0NvbW1pdFN0YXRlAAAAAAIAAAAAAAAAAmF0AAAAAAAEAAAAAAAAAAJieQAAAAAAEw==",
        "AAAABQAAAAAAAAAAAAAAC1BpbnNDaGFuZ2VkAAAAAAEAAAAMcGluc19jaGFuZ2VkAAAAAgAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAlhdF9sZWRnZXIAAAAAAAAEAAAAAAAAAAI=",
        "AAAAAgAAAClXaHkgYW4gYXJtIGVuZGVkIGFuZCB3aGVyZSBpdHMgYm9uZCB3ZW50LgAAAAAAAAAAAAAMRGlzYXJtUmVhc29uAAAABgAAAAAAAAA8UHJvdmVuIGFuZCBwYWlkOiBib25kIGJhY2sgdG8gdGhlIGZpbmRlciwgcG9vbCBzdGF5cyBmcm96ZW4uAAAABlByb3ZlbgAAAAAAAAAAAE5BbHJlYWR5IGJyb2tlbiBiZWZvcmUgdGhlIGV4cGxvaXQ6IGJvbmQgYmFjayB0byB0aGUgZmluZGVyLCBwb29sIHN0YXlzIGZyb3plbi4AAAAAAAtGb3VuZEJyb2tlbgAAAAAAAAAAVUEgcGlubmVkIGNvZGUgaGFzaCBjaGFuZ2VkIHVuZGVyIHRoZSBhcm06IGJvbmQgYmFjayB0byB0aGUgZmluZGVyLCBwb29sIHN0YXlzIGZyb3plbi4AAAAAAAAKUGluQ2hhbmdlZAAAAAAAAAAAAFJSZXZlYWxlZCBidXQgbm90IHByb3ZlbiAob3IgdW5kZXIgdGhlIGZsb29yKTogYm9uZCB0byB0aGUgcHJvdG9jb2wsIHBvb2wgdW5mcm96ZW4uAAAAAAAHU2xhc2hlZAAAAAAAAAAARE5vdCByZXZlYWxlZCB3aXRoaW4gdGhlIHdpbmRvdzogYm9uZCB0byB0aGUgcHJvdG9jb2wsIHBvb2wgdW5mcm96ZW4uAAAAB0V4cGlyZWQAAAAAAAAAAM5UaGUgR3VhcmQgbG9zdCB0aGUgcG9vbCdzIHJvbGUgd2hpbGUgYXJtZWQgKHRoZSB0aGF3IGZhaWxlZCwgb3IgaXQgaXMgbm8gbG9uZ2VyIGFybWVkIGF0IGV4cGlyeSk6IHRoZQpwcm90b2NvbCB0b29rIGl0cyByb2xlIGJhY2ssIHNvIHRoZSBib25kIGdvZXMgYmFjayB0byB0aGUgZmluZGVyLiBUaGUgUmVnaXN0cnkgY2Fubm90IGNoYW5nZSB0aGUgZnJlZXplLgAAAAAACFJvbGVMb3N0",
        "AAAAAQAAAAAAAAAAAAAADFJlZ2lzdHJhdGlvbgAAAAsAAAAAAAAACmNoYW5nZWRfYXQAAAAAA+gAAAAEAAAAAAAAAAZlc2Nyb3cAAAAAAAsAAAAAAAAABWd1YXJkAAAAAAAAEwAAAAAAAAALbmV4dF9hcm1fYXQAAAAABAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAARwYWlkAAAAAQAAAAAAAAAEcGlucwAAB9AAAAAEUGlucwAAAAAAAAAFdGVybXMAAAAAAAfQAAAABVRlcm1zAAAAAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAALd2l0aGRyYXdfYXQAAAAD6AAAAAQ=",
        "AAAABAAAAAAAAAAAAAAADVJlZ2lzdHJ5RXJyb3IAAAAAAAAcAAAAAAAAAA1Ob3RSZWdpc3RlcmVkAAAAAAAAAQAAAAAAAAARQWxyZWFkeVJlZ2lzdGVyZWQAAAAAAAACAAAAAAAAAAtBbHJlYWR5UGFpZAAAAAADAAAAAAAAAAlCYWRCb3VudHkAAAAAAAAEAAAAAAAAAAlOb3RQYXVzZXIAAAAAAAAFAAAAAAAAAAhOb3RHdWFyZAAAAAYAAAAAAAAAE0d1YXJkVGFyZ2V0TWlzbWF0Y2gAAAAABwAAAAAAAAAJQmFkRnVsbEF0AAAAAAAACAAAAAAAAAAJQmFkTm90aWNlAAAAAAAACQAAAAAAAAARTm9XaXRoZHJhd1JlcXVlc3QAAAAAAAAKAAAAAAAAAA1Ob3RpY2VOb3RPdmVyAAAAAAAACwAAAAAAAAAMTm9Db21taXRtZW50AAAADAAAAAAAAAAOQ29tbWl0VG9vWW91bmcAAAAAAA0AAAAAAAAADENvbW1pdFRvb09sZAAAAA4AAAAAAAAABk5vdFNhYwAAAAAADwAAAAAAAAAHTm90V2FzbQAAAAAQAAAAAAAAAAtOb3RQcm90b2NvbAAAAAARAAAAAAAAAApCYWRNaW5Mb3NzAAAAAAASAAAAAAAAAAdCYWRCb25kAAAAABMAAAAAAAAADkFybWluZ0Rpc2FibGVkAAAAAAAUAAAAAAAAAAVBcm1lZAAAAAAAABUAAAAAAAAACE5vdEFybWVkAAAAFgAAAAAAAAALQXJtQ29vbGRvd24AAAAAFwAAAAAAAAAKQXJtRXhwaXJlZAAAAAAAGAAAAAAAAAANQXJtTm90RXhwaXJlZAAAAAAAABkAAAAAAAAAClBpbkNoYW5nZWQAAAAAABoAAAAAAAAAE0NoYW5nZU5vdGljZU5vdE92ZXIAAAAAGwAAAAAAAAAJQmFkRG9jVXJsAAAAAAAAHA==",
        "AAAABQAAAAAAAAAAAAAADUd1YXJkRGVwbG95ZWQAAAAAAAABAAAADmd1YXJkX2RlcGxveWVkAAAAAAADAAAAAAAAAAZ0YXJnZXQAAAAAABMAAAABAAAAAAAAAAVndWFyZAAAAAAAABMAAAAAAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAEVdpdGhkcmF3UmVxdWVzdGVkAAAAAAAAAQAAABJ3aXRoZHJhd19yZXF1ZXN0ZWQAAAAAAAIAAAAAAAAABHBvb2wAAAATAAAAAQAAAAAAAAAJYXRfbGVkZ2VyAAAAAAAABAAAAAAAAAAC",
        "AAAAAAAAAP9GcmVlemUgZmlyc3Q6IHBvc3QgdGhlIGJvbmQgYW5kIGZyZWV6ZSBgcG9vbGAgbm93LiBgaGFzaGAgaXMgdGhlIGlubGluZSBjb21taXRtZW50CihgY29tbWl0bWVudChwYXllZSwgcG9vbCwgd2FzbSwgc2FsdClgKTsgdGhlIGV4cGxvaXQgaXRzZWxmIGlzIG5vdCBwdWJsaWMgeWV0LiBSZXZlYWwgd2l0aCBgY2xhaW1fYXJtZWRgCndpdGhpbiBgYXJtX3dpbmRvd2AgbGVkZ2Vycy4gUmV0dXJucyB0aGUgbGFzdCBsZWRnZXIgb2YgdGhlIHdpbmRvdy4AAAAAA2FybQAAAAADAAAAAAAAAAZmaW5kZXIAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAARoYXNoAAAD7gAAACAAAAABAAAABA==",
        "AAAAAAAAAQFLZWVwLWFsaXZlLCBvcGVuIHRvIGFueW9uZTogZXh0ZW5kIHRoZSBUVEwgb2YgdGhpcyBSZWdpc3RyeSwgdGhlIHJlZ2lzdHJhdGlvbiBvZiBgcG9vbGAgYW5kIGV2ZXJ5IGNvbnRyYWN0CmEgY2xhaW0gb24gaXQgcnVucy4gSXQgYWxzbyByZWNvcmRzIGEgcGluIGNoYW5nZSBubyBjbGFpbSBoYXMgc2VlbiB5ZXQgKGV2ZW50IGBwaW5zX2NoYW5nZWRgKSwgd2hpY2ggc3RhcnRzCnRoZSBmdWxsIG5vdGljZSBgd2l0aGRyYXdgIHRoZW4gd2FpdHMgZm9yLgAAAAAAAARidW1wAAAAAQAAAAAAAAAEcG9vbAAAABMAAAAA",
        "AAAAAAAAAGlFdmVyeSBwb29sIGV2ZXIgcmVnaXN0ZXJlZCBoZXJlLCBpbiBvcmRlciAoYHJlZ2lzdHJhdGlvbmAgaXMgYE5vbmVgIG9uY2Ugd2l0aGRyYXduKS4gQXQgbW9zdCA1MCBwZXIgcGFnZS4AAAAAAAAFcG9vbHMAAAAAAAACAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAAB9UaGUgb3BlbiBhcm0gb24gYHBvb2xgLCBpZiBhbnkuAAAAAAZhcm1fb2YAAAAAAAEAAAAAAAAABHBvb2wAAAATAAAAAQAAA+gAAAfQAAAACEFybVN0YXRl",
        "AAAAAAAAAbRSZWNvcmQgYSBjb21taXRtZW50IGBoYXNoYCBmb3IgYSBzZWFsZWQgY2xhaW0gb24gYHBvb2xgOyByZXR1cm5zIHRoZSBsZWRnZXIgaXQgd2FzIGZpcnN0IHJlY29yZGVkIGF0LgpOZWVkcyBgYnlgJ3MgYXV0aG9yaXphdGlvbjsgYGJ5YCBwYXlzIHRoZSBmZWUgYW5kIHRoZSByZW50IG9mIHRoZSB0ZW1wb3JhcnkgZW50cnksIHdoaWNoIGV4cGlyZXMgb24gaXRzIG93bgphZnRlciBgTUFYX0NPTU1JVF9BR0VgIGxlZGdlcnMuIE5vIGNhbGwgcmVtb3ZlcyBhIGNvbW1pdG1lbnQgZXhjZXB0IHRoZSBjbGFpbSB0aGF0IHVzZXMgaXQsIHNvIGEgY29waWVyIHdobwpmcm9udC1ydW5zIHRoZSBzYW1lIGhhc2ggY2Fubm90IGRlbGV0ZSBpdCBsYXRlci4gUmV2ZWFsIGF0IGxlYXN0IG9uZSBsZWRnZXIgbGF0ZXIgYW5kIHdpdGhpbgpgTUFYX0NPTU1JVF9BR0VgIGxlZGdlcnMuAAAABmNvbW1pdAAAAAAAAwAAAAAAAAACYnkAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAARoYXNoAAAD7gAAACAAAAABAAAABA==",
        "AAAAAAAAAUhObyByZXZlYWwgaW4gdGltZTogYW55b25lIG1heSBlbmQgdGhlIGFybSBhZnRlciBpdHMgd2luZG93LiBUaGUgYm9uZCBnb2VzIHRvIHRoZSBwcm90b2NvbCBhbmQgdGhlIGZyZWV6ZQppcyBsaWZ0ZWQgKGBFeHBpcmVkYCkuIElmIHRoZSBHdWFyZCBubyBsb25nZXIgaG9sZHMgdGhlIHBvb2wncyByb2xlICh0aGUgcHJvdG9jb2wgdG9vayBpdCBiYWNrIGR1cmluZyB0aGUKYXJtKSwgdGhlIGJvbmQgZ29lcyBiYWNrIHRvIHRoZSBmaW5kZXIgaW5zdGVhZCBhbmQgdGhlIGZyZWV6ZSBpcyBsZWZ0IHRvIHRoZSBwcm90b2NvbCAoYFJvbGVMb3N0YCkuIFJldHVybnMKdGhlIGJvbmQuAAAABmV4cGlyZQAAAAAAAQAAAAAAAAAEcG9vbAAAABMAAAABAAAACw==",
        "AAAAAAAAADBUcnVlIHdoaWxlIGV2ZXJ5IHBpbm5lZCBjb2RlIGhhc2ggc3RpbGwgbWF0Y2hlcy4AAAAHcGluc19vawAAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAB",
        "AAAAAAAAAAAAAAAHc2FuZGJveAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAAAAAAAIaXNfZ3VhcmQAAAABAAAAAAAAAARhZGRyAAAAEwAAAAEAAAAB",
        "AAAAAAAAAAAAAAAIbGF1bmNoZXIAAAAAAAAAAQAAABM=",
        "AAAAAAAAAAAAAAAIcHJvdG9jb2wAAAAAAAAAAQAAABM=",
        "AAAAAAAAAMlSZWdpc3RlciBgcG9vbGAgYW5kIGVzY3JvdyBgdGVybXMuYm91bnR5YCBvZiBgdG9rZW5gIChhIFN0ZWxsYXIgQXNzZXQgQ29udHJhY3QpIGZyb20gdGhlIHByb3RvY29sLgpgZ3VhcmRgIG11c3QgYmUgYSBHdWFyZCBvZiB0aGlzIFJlZ2lzdHJ5IG9uIGBwb29sYCwgb3duZWQgYnkgdGhlIHByb3RvY29sLCBhbmQgbXVzdCBob2xkIHRoZSByb2xlIG5vdy4AAAAAAAAIcmVnaXN0ZXIAAAAFAAAAAAAAAARwb29sAAAAEwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAh2ZXJpZmllcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAFdGVybXMAAAAAAAfQAAAABVRlcm1zAAAAAAAAAA==",
        "AAAAAAAAAThSZXR1cm4gdGhlIGVzY3JvdyB0byB0aGUgcHJvdG9jb2wgYW5kIGVuZCB0aGUgcmVnaXN0cmF0aW9uLiBOb3Qgd2hpbGUgYXJtZWQuIFdpdGhvdXQgYSBwYWlkIGNsYWltLCBvbmx5CmFmdGVyIHRoZSBub3RpY2UgcGVyaW9kLiBBZnRlciBhIHBpbiBjaGFuZ2UsIG5vdCBiZWZvcmUgYSBmdWxsIG5vdGljZSBwZXJpb2QgZnJvbSB0aGUgbGVkZ2VyIHRoZSBjaGFuZ2Ugd2FzCnJlY29yZGVkIChieSBhIGNsYWltIG9yIGBidW1wYCksIGV2ZW4gYWZ0ZXIgYSBwYWlkIGNsYWltOyBhIGNoYW5nZSBub3QgcmVjb3JkZWQgeWV0IHJlZnVzZXMgd2l0aCAyNy4AAAAId2l0aGRyYXcAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAL",
        "AAAAAAAAAAAAAAAJY29tbWl0X29mAAAAAAAAAgAAAAAAAAAEcG9vbAAAABMAAAAAAAAABGhhc2gAAAPuAAAAIAAAAAEAAAPoAAAH0AAAAAtDb21taXRTdGF0ZQA=",
        "AAAAAAAAAL5EZXBsb3kgYSBHdWFyZCBvbiBgdGFyZ2V0YCB3aG9zZSBwYXVzZXIgaXMgdGhpcyBSZWdpc3RyeSBhbmQgd2hvc2UgdGhhdyBiZWxvbmdzIHRvIHRoaXMgUmVnaXN0cnkncyBTYW5kYm94LgpOZWVkcyBgb3duZXJgJ3MgYXV0aG9yaXphdGlvbjsgdGhlIGRlcGxveSBzYWx0IGlzIGRlcml2ZWQgZnJvbSBgb3duZXJgIGFuZCBgc2FsdGAuAAAAAAAJbmV3X2d1YXJkAAAAAAAABgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAZ0YXJnZXQAAAAAABMAAAAAAAAABmZyZWV6ZQAAAAAD6gAAB9AAAAAEQ2FsbAAAAAAAAAAIdW5mcmVlemUAAAPqAAAH0AAAAARDYWxsAAAAAAAAAARyb2xlAAAAEQAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAABM=",
        "AAAAAAAAAAAAAAAKY29tbWl0bWVudAAAAAAABAAAAAAAAAAFcGF5ZWUAAAAAAAATAAAAAAAAAARwb29sAAAAEwAAAAAAAAAEd2FzbQAAAA4AAAAAAAAABHNhbHQAAAPuAAAAIAAAAAEAAAPuAAAAIA==",
        "AAAAAAAAAAAAAAAKZ3VhcmRfd2FzbQAAAAAAAAAAAAEAAAPuAAAAIA==",
        "AAAAAAAAAAAAAAAKcG9vbF9jb3VudAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAAlNSZXZlYWwgYW4gYXJtZWQgY2xhaW0uIEFueW9uZSBtYXkgc3VibWl0IGl0OyB0aGUgYm91bnR5IGdvZXMgdG8gdGhlIGNvbW1pdHRlZCBgcGF5ZWVgLCB0aGUgYm9uZCBiYWNrIHRvIHRoZQpmaW5kZXIuIEFueSByZXN1bHQgb3RoZXIgdGhhbiBhIHByb3ZlbiBsb3NzIGFib3ZlIHRoZSBmbG9vciBzbGFzaGVzIHRoZSBib25kIGFuZCBsaWZ0cyB0aGUgZnJlZXplLCBleGNlcHQ6CiJhbHJlYWR5IGJyb2tlbiIgKDEwMDMpIGFuZCBhIHBpbiBjaGFuZ2UgKDEwMDkpLCB3aGljaCBrZWVwIHRoZSBmcmVlemUgKGZyZWV6aW5nIGFnYWluIGlmIHRoZSBvd25lciBsaWZ0ZWQKaXQpIGFuZCByZXR1cm4gdGhlIGJvbmQ7IGFuZCBhIHRoYXcgdGhhdCBmYWlsZWQgKDEwMDgsIHRoZSBwcm90b2NvbCB0b29rIHRoZSBHdWFyZCdzIHJvbGUgYmFjayksIHdoaWNoCnJldHVybnMgdGhlIGJvbmQgYXMgYFJvbGVMb3N0YCBhbmQgbGVhdmVzIHRoZSBmcmVlemUgdG8gdGhlIHByb3RvY29sLCB3aGljaCBob2xkcyB0aGUgcm9sZSBhZ2Fpbi4gVGhlCnB1Ymxpc2hlZCBgZnJvemVuYCBpcyB0aGUgcmVzdWx0IG9mIHRoYXQgZnJlZXplIGNhbGwsIG5ldmVyIGFzc3VtZWQuAAAAAAtjbGFpbV9hcm1lZAAAAAAEAAAAAAAAAAVwYXllZQAAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAR3YXNtAAAADgAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAB9AAAAAHT3V0Y29tZQA=",
        "AAAAAAAAAJdTZWFsZWQgaW5saW5lIGNsYWltIG9uIGFuIHVuYXJtZWQgcG9vbC4gQW55b25lIG1heSBzdWJtaXQgaXQ7IHRoZSBib3VudHkgZ29lcyB0byB0aGUgY29tbWl0dGVkIGBwYXllZWAuCkZyZWV6ZXMgYWZ0ZXIgdGhlIHByb29mIChvciBvbiAiZm91bmQgYnJva2VuIikuAAAAAAxjbGFpbV9zZWFsZWQAAAAEAAAAAAAAAAVwYXllZQAAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAR3YXNtAAAADgAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAB9AAAAAHT3V0Y29tZQA=",
        "AAAAAAAAAEtUaGUgcmVnaXN0cmF0aW9uIG9mIGBwb29sYCwgaWYgYW55IChhbHNvIGFmdGVyIGEgcGF5b3V0LCB1bnRpbCBgd2l0aGRyYXdgKS4AAAAADHJlZ2lzdHJhdGlvbgAAAAEAAAAAAAAABHBvb2wAAAATAAAAAQAAA+gAAAfQAAAADFJlZ2lzdHJhdGlvbg==",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAACHByb3RvY29sAAAAEwAAAAAAAAAHc2FuZGJveAAAAAATAAAAAAAAAApndWFyZF93YXNtAAAAAAPuAAAAIAAAAAA=",
        "AAAAAAAAAAAAAAANY29tbWl0bWVudF9hdAAAAAAAAAQAAAAAAAAABXBheWVlAAAAAAAAEwAAAAAAAAAEcG9vbAAAABMAAAAAAAAAB2V4cGxvaXQAAAAAEwAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAA+4AAAAg",
        "AAAAAAAAAGRTZWFsZWQgY2xhaW0gd2l0aCBhbiBleHBsb2l0IGNvbnRyYWN0IHRoYXQgaXMgYWxyZWFkeSBkZXBsb3llZCAoZm9yIGV4cGxvaXRzIHRoYXQgbmVlZCBzZXR1cCBzdGF0ZSkuAAAAD2NsYWltX3NlYWxlZF9hdAAAAAAEAAAAAAAAAAVwYXllZQAAAAAAABMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAdleHBsb2l0AAAAABMAAAAAAAAABHNhbHQAAAPuAAAAIAAAAAEAAAfQAAAAB091dGNvbWUA",
        "AAAAAAAAAPZXaGVyZSBhbiBpbmxpbmUgZXhwbG9pdCB3aXRoIHRoaXMgV2FzbSBoYXNoIHJ1bnMgZHVyaW5nIGEgY2xhaW0gaGVyZTsgZnVuZCBpdCB3aXRoIHRoZSBleHBsb2l0J3MgY2FwaXRhbC4KVGhlIGNhcGl0YWwgaXMgbG9ja2VkIHRoZXJlIGZvciBnb29kIChubyBjbGFpbSBzcGVuZHMgaXQgYW5kIG5vdGhpbmcgY2FuIHdpdGhkcmF3IGl0KTsgbGF0ZXIgY2xhaW1zIHdpdGggdGhlCnNhbWUgV2FzbSBvbiB0aGlzIGtpdCByZXVzZSBpdC4AAAAAAA9leHBsb2l0X2FkZHJlc3MAAAAAAQAAAAAAAAAJd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAAEw==",
        "AAAAAAAAAHlTdGFydCB0aGUgbm90aWNlIHBlcmlvZDsgcmV0dXJucyB0aGUgZmlyc3QgbGVkZ2VyIGF0IHdoaWNoIGB3aXRoZHJhd2Agc3VjY2VlZHMuIENsYWltcyBrZWVwIHBheWluZyB1bnRpbApgd2l0aGRyYXdgIHJ1bnMuAAAAAAAAEHJlcXVlc3Rfd2l0aGRyYXcAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAAE",
        "AAAAAQAAAMBPbmUgY2FsbCBhIEd1YXJkIG1ha2VzIG9uIGl0cyB0YXJnZXQuIEFuIGFyZ3VtZW50IGVxdWFsIHRvIHRoZSBzeW1ib2wgYF9fc2VsZmAgaXMgcmVwbGFjZWQgYnkgdGhlIEd1YXJkJ3Mgb3duCmFkZHJlc3MgYXQgY2FsbCB0aW1lIChmb3IgaW50ZXJmYWNlcyBzdWNoIGFzIERlRmluZGV4IGByZXNjdWUoc3RyYXRlZ3ksIGNhbGxlcilgKS4AAAAAAAAABENhbGwAAAACAAAAAAAAAARhcmdzAAAD6gAAAAAAAAAAAAAABGZ1bmMAAAAR",
        "AAAAAQAAALdXaGF0IGEgcHJvdG9jb2wgb2ZmZXJzIGZvciBvbmUgcG9vbC4gTG9zcyBpcyBtZWFzdXJlZCBpbiB0aGUgdmVyaWZpZXIncyB1bml0IChmb3IgQ29tZXQ6IGJhc2lzIHBvaW50cyBvZiBMUAp2YWx1ZSBwZXIgc2hhcmUpLCBzbyBgZnVsbF9hdF9icHNgIGFuZCBgbWluX2xvc3NfYnBzYCBhcmUgc2V0IGluIHRoYXQgdW5pdC4AAAAAAAAAAAVUZXJtcwAAAAAAAAgAAAA2TGVkZ2VycyBhbiBhcm0gc3RheXMgb3Blbi4gMS4uPTE3LDI4MCB3aGVuIGBib25kYCA+IDAuAAAAAAAKYXJtX3dpbmRvdwAAAAAABAAAAD9Cb25kIGEgZmluZGVyIHBvc3RzIHRvIGBhcm1gIChmcmVlemUgZmlyc3QpLiAwIGRpc2FibGVzIGFybWluZy4AAAAABGJvbmQAAAALAAAAU0VzY3Jvd2VkIGF0IGByZWdpc3RlcmAsIGluIGEgU3RlbGxhciBBc3NldCBDb250cmFjdCB0b2tlbi4gTUlOX0JPVU5UWS4uPU1BWF9CT1VOVFkuAAAAAAZib3VudHkAAAAAAAsAAAAvc2hhMjU2IG9mIHRoZSBwcm90b2NvbCdzIGJvdW50eSB0ZXJtcyBkb2N1bWVudC4AAAAACGRvY19oYXNoAAAD7gAAACAAAAA0V2hlcmUgdGhhdCBkb2N1bWVudCBpcyBwdWJsaXNoZWQuIEF0IG1vc3QgMjU2IGJ5dGVzLgAAAAdkb2NfdXJsAAAAABAAAAAyTG9zcyBhdCB3aGljaCB0aGUgd2hvbGUgYm91bnR5IGlzIHBhaWQuIDEuLj0xMDAwMC4AAAAAAAtmdWxsX2F0X2JwcwAAAAAEAAAAP1NtYWxsZXN0IGxvc3MgdGhhdCBwYXlzLiBBdCBsZWFzdCAxMCBhbmQgYXQgbW9zdCBgZnVsbF9hdF9icHNgLgAAAAAMbWluX2xvc3NfYnBzAAAABAAAAD9MZWRnZXJzIGJldHdlZW4gYHJlcXVlc3Rfd2l0aGRyYXdgIGFuZCBgd2l0aGRyYXdgLiAyLi49NTM1LDY4MC4AAAAADm5vdGljZV9sZWRnZXJzAAAAAAAE",
        "AAAAAgAAANxXaGF0IGEgY2xhaW0gcmV0dXJucy4gYFBhaWQoYW1vdW50LCBsb3NzX2JwcywgZnJvemVuKWA6IGBmcm96ZW5gIGlzIGZhbHNlIG9ubHkgaWYgdGhlIGZyZWV6ZSBjYWxsIGZhaWxlZCAodGhlCnJvbGUgd2FzIHRha2VuIGJhY2sgYWZ0ZXIgYHJlZ2lzdGVyYCk7IHRoZSBib3VudHkgaXMgc3RpbGwgcGFpZC4gYE5vdFBhaWQoY29kZSlgIGNhcnJpZXMgdGhlIGNvZGUgdGFibGUgdmFsdWUuAAAAAAAAAAdPdXRjb21lAAAAAAIAAAABAAAAAAAAAARQYWlkAAAAAwAAAAsAAAAEAAAAAQAAAAEAAAAAAAAAB05vdFBhaWQAAAAAAQAAAAQ=" ]),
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
        is_guard: this.txFromJSON<boolean>,
        launcher: this.txFromJSON<string>,
        protocol: this.txFromJSON<string>,
        register: this.txFromJSON<null>,
        withdraw: this.txFromJSON<i128>,
        commit_of: this.txFromJSON<Option<CommitState>>,
        new_guard: this.txFromJSON<string>,
        commitment: this.txFromJSON<Buffer>,
        guard_wasm: this.txFromJSON<Buffer>,
        pool_count: this.txFromJSON<u32>,
        claim_armed: this.txFromJSON<Outcome>,
        claim_sealed: this.txFromJSON<Outcome>,
        registration: this.txFromJSON<Option<Registration>>,
        commitment_at: this.txFromJSON<Buffer>,
        claim_sealed_at: this.txFromJSON<Outcome>,
        exploit_address: this.txFromJSON<string>,
        request_withdraw: this.txFromJSON<u32>
  }
}