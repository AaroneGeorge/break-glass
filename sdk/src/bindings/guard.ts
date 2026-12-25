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





export const GuardError = {
  1: {message:"EmptyFreeze"},
  2: {message:"TooManyCalls"},
  3: {message:"TooManyArgs"},
  4: {message:"NoUnfreeze"},
  /**
   * `pause` (an arm) on a pool that is already frozen, by anyone.
   */
  5: {message:"Frozen"},
  /**
   * `lock` with `Nobody`, `Arm` or `Grace`.
   */
  6: {message:"BadHold"}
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
 * Who holds a pool's freeze, as its Guard records it. Only an arm (the Registry's `pause`) sets `Arm`, and the
 * Registry may lift only that one (`unpause`, when the arm ends slashed with no grace) or keep it as `Grace` (when
 * it ends slashed with `terms.grace_ledgers > 0`), which anyone may end after its last ledger (`end_grace`). Every
 * other freeze is a hold: only the owner lifts it (`Guard.release`, which also lifts `Grace`, or a `forward` of
 * the call of a one-call unfreeze list), and `arm` is refused while any freeze is recorded.
 */
export type FrozenBy = {tag: "Nobody", values: void} | {tag: "Arm", values: void} | {tag: "Owner", values: void} | {tag: "FoundBroken", values: void} | {tag: "Proven", values: void} | {tag: "PinChanged", values: void} | {tag: "Grace", values: void};

export interface Client {
  /**
   * Construct and simulate a hold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Owner only: freeze the pool and hold it (`Owner`). An open arm's freeze becomes the owner's: its end will not
   * lift it.
   */
  hold: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a lock transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only: freeze (unless the target reports it is paused already) and record a hold that only the
   * owner lifts: `FoundBroken`, `Proven` or `PinChanged`.
   */
  lock: ({why}: {why: FrozenBy}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The role getter (`new_guard`) or the OZ `AccessControl` role name (`new_role_guard`, see `has_role_check`).
   */
  role: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a thaw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sandbox only: lift the freeze for the Sandbox's frame. The Sandbox never returns Ok, so this never persists.
   */
  thaw: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a armed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * True while the target's role getter names this Guard.
   */
  armed: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a grace transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only, when an arm ends with its bond slashed: keep the freeze if it is still the arm's own, as a
   * grace hold until ledger `until` (`Grace`). If the owner took the role back during the arm, the freeze is
   * the owner's now (`Owner`). Anything else is left as it is. True if the grace hold was set.
   */
  grace: ({until}: {until: u32}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a owner transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  owner: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only, for an arm: freeze an open pool and record `Arm`. Refused (`Frozen`) if any freeze is
   * recorded or the target reports itself paused: an arm never takes over a freeze it did not make.
   */
  pause: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a pauser transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  pauser: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a target transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  target: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a forward transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Owner only: any call the role allows, for example `set_controller(owner)` to take the role back (then
   * `armed()` is false and claims stop). A call equal to one in the freeze list records an owner hold, as `hold`
   * does. A call equal to a one-call unfreeze list lifts the record, as `release` does; with a longer unfreeze
   * list one call may leave the rest holding the freeze, so the record stays until `release` runs them all.
   */
  forward: ({func, args}: {func: string, args: Array<any>}, options?: MethodOptions) => Promise<AssembledTransaction<any>>

  /**
   * Construct and simulate a release transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Owner only: lift any freeze (a hold, a lock, a grace hold or an open arm's) and record `Nobody`.
   */
  release: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a sandbox transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  sandbox: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a unpause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only, when an arm ends without a proven loss: lift the freeze only if it is still the arm's own
   * (`Arm`). Anything else (the owner's hold, a lock, nothing) is left as it is. If the owner took the role back
   * during the arm, the freeze is the owner's now (`Owner`) and nothing runs. True if the freeze was lifted.
   */
  unpause: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a refreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sandbox only: freeze again at the end of its frame.
   */
  refreeze: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a registry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  registry: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a unfrozen transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * No freeze recorded, and the target does not report itself paused.
   */
  unfrozen: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a end_grace transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only (its `end_grace`, open to anyone): lift a grace hold once its last ledger has passed. If the
   * owner took the role back meanwhile, the freeze is the owner's now and nothing runs. True if it lifted it.
   */
  end_grace: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a frozen_by transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Who holds the freeze, by this Guard's record.
   */
  frozen_by: (options?: MethodOptions) => Promise<AssembledTransaction<FrozenBy>>

  /**
   * Construct and simulate a grace_until transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The last ledger of the current (or last) grace hold; 0 if there never was one.
   */
  grace_until: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a can_unfreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  can_unfreeze: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a freeze_calls transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  freeze_calls: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Call>>>

  /**
   * Construct and simulate a reports_pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * True if the target answered `paused()` at deployment (the Guard then asks it before each list).
   */
  reports_pause: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a has_role_check transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * True for a Guard made by `new_role_guard`: `armed()` asks the target's `has_role(this, role)`.
   */
  has_role_check: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a unfreeze_calls transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  unfreeze_calls: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Call>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {owner, target, registry, sandbox, freeze, unfreeze, role, has_role}: {owner: string, target: string, registry: string, sandbox: string, freeze: Array<Call>, unfreeze: Array<Call>, role: string, has_role: boolean},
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
    return ContractClient.deploy({owner, target, registry, sandbox, freeze, unfreeze, role, has_role}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABQAAAF5UaGUgb3duZXIgdXNlZCBpdHMgcm9sZSB0aHJvdWdoIHRoZSBHdWFyZCAoZm9yIGV4YW1wbGUgdG8gdW5mcmVlemUsIG9yIHRvIHRha2UgdGhlIHJvbGUgYmFjaykuAAAAAAAAAAAACUZvcndhcmRlZAAAAAAAAAEAAAAJZm9yd2FyZGVkAAAAAAAAAgAAAAAAAAAGdGFyZ2V0AAAAAAATAAAAAQAAAAAAAAAEZnVuYwAAABEAAAAAAAAAAg==",
        "AAAABAAAAAAAAAAAAAAACkd1YXJkRXJyb3IAAAAAAAYAAAAAAAAAC0VtcHR5RnJlZXplAAAAAAEAAAAAAAAADFRvb01hbnlDYWxscwAAAAIAAAAAAAAAC1Rvb01hbnlBcmdzAAAAAAMAAAAAAAAACk5vVW5mcmVlemUAAAAAAAQAAAA9YHBhdXNlYCAoYW4gYXJtKSBvbiBhIHBvb2wgdGhhdCBpcyBhbHJlYWR5IGZyb3plbiwgYnkgYW55b25lLgAAAAAAAAZGcm96ZW4AAAAAAAUAAAAnYGxvY2tgIHdpdGggYE5vYm9keWAsIGBBcm1gIG9yIGBHcmFjZWAuAAAAAAdCYWRIb2xkAAAAAAY=",
        "AAAABQAAACtUaGUgcmVjb3JkIG9mIHdobyBob2xkcyB0aGUgZnJlZXplIGNoYW5nZWQuAAAAAAAAAAAKRnJlZXplSGVsZAAAAAAAAQAAAAtmcmVlemVfaGVsZAAAAAACAAAAAAAAAAZ0YXJnZXQAAAAAABMAAAABAAAAAAAAAAJieQAAAAAH0AAAAAhGcm96ZW5CeQAAAAAAAAAC",
        "AAAAAAAAAHZPd25lciBvbmx5OiBmcmVlemUgdGhlIHBvb2wgYW5kIGhvbGQgaXQgKGBPd25lcmApLiBBbiBvcGVuIGFybSdzIGZyZWV6ZSBiZWNvbWVzIHRoZSBvd25lcidzOiBpdHMgZW5kIHdpbGwgbm90CmxpZnQgaXQuAAAAAAAEaG9sZAAAAAAAAAAA",
        "AAAAAAAAAJxSZWdpc3RyeSBvbmx5OiBmcmVlemUgKHVubGVzcyB0aGUgdGFyZ2V0IHJlcG9ydHMgaXQgaXMgcGF1c2VkIGFscmVhZHkpIGFuZCByZWNvcmQgYSBob2xkIHRoYXQgb25seSB0aGUKb3duZXIgbGlmdHM6IGBGb3VuZEJyb2tlbmAsIGBQcm92ZW5gIG9yIGBQaW5DaGFuZ2VkYC4AAAAEbG9jawAAAAEAAAAAAAAAA3doeQAAAAfQAAAACEZyb3plbkJ5AAAAAA==",
        "AAAAAAAAAGtUaGUgcm9sZSBnZXR0ZXIgKGBuZXdfZ3VhcmRgKSBvciB0aGUgT1ogYEFjY2Vzc0NvbnRyb2xgIHJvbGUgbmFtZSAoYG5ld19yb2xlX2d1YXJkYCwgc2VlIGBoYXNfcm9sZV9jaGVja2ApLgAAAAAEcm9sZQAAAAAAAAABAAAAEQ==",
        "AAAAAAAAAGxTYW5kYm94IG9ubHk6IGxpZnQgdGhlIGZyZWV6ZSBmb3IgdGhlIFNhbmRib3gncyBmcmFtZS4gVGhlIFNhbmRib3ggbmV2ZXIgcmV0dXJucyBPaywgc28gdGhpcyBuZXZlciBwZXJzaXN0cy4AAAAEdGhhdwAAAAAAAAAA",
        "AAAAAAAAADVUcnVlIHdoaWxlIHRoZSB0YXJnZXQncyByb2xlIGdldHRlciBuYW1lcyB0aGlzIEd1YXJkLgAAAAAAAAVhcm1lZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAS1SZWdpc3RyeSBvbmx5LCB3aGVuIGFuIGFybSBlbmRzIHdpdGggaXRzIGJvbmQgc2xhc2hlZDoga2VlcCB0aGUgZnJlZXplIGlmIGl0IGlzIHN0aWxsIHRoZSBhcm0ncyBvd24sIGFzIGEKZ3JhY2UgaG9sZCB1bnRpbCBsZWRnZXIgYHVudGlsYCAoYEdyYWNlYCkuIElmIHRoZSBvd25lciB0b29rIHRoZSByb2xlIGJhY2sgZHVyaW5nIHRoZSBhcm0sIHRoZSBmcmVlemUgaXMKdGhlIG93bmVyJ3Mgbm93IChgT3duZXJgKS4gQW55dGhpbmcgZWxzZSBpcyBsZWZ0IGFzIGl0IGlzLiBUcnVlIGlmIHRoZSBncmFjZSBob2xkIHdhcyBzZXQuAAAAAAAABWdyYWNlAAAAAAAAAQAAAAAAAAAFdW50aWwAAAAAAAAEAAAAAQAAAAE=",
        "AAAAAAAAAAAAAAAFb3duZXIAAAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAMRSZWdpc3RyeSBvbmx5LCBmb3IgYW4gYXJtOiBmcmVlemUgYW4gb3BlbiBwb29sIGFuZCByZWNvcmQgYEFybWAuIFJlZnVzZWQgKGBGcm96ZW5gKSBpZiBhbnkgZnJlZXplIGlzCnJlY29yZGVkIG9yIHRoZSB0YXJnZXQgcmVwb3J0cyBpdHNlbGYgcGF1c2VkOiBhbiBhcm0gbmV2ZXIgdGFrZXMgb3ZlciBhIGZyZWV6ZSBpdCBkaWQgbm90IG1ha2UuAAAABXBhdXNlAAAAAAAAAAAAAAA=",
        "AAAAAAAAAAAAAAAGcGF1c2VyAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAAAAAAAGdGFyZ2V0AAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAaVPd25lciBvbmx5OiBhbnkgY2FsbCB0aGUgcm9sZSBhbGxvd3MsIGZvciBleGFtcGxlIGBzZXRfY29udHJvbGxlcihvd25lcilgIHRvIHRha2UgdGhlIHJvbGUgYmFjayAodGhlbgpgYXJtZWQoKWAgaXMgZmFsc2UgYW5kIGNsYWltcyBzdG9wKS4gQSBjYWxsIGVxdWFsIHRvIG9uZSBpbiB0aGUgZnJlZXplIGxpc3QgcmVjb3JkcyBhbiBvd25lciBob2xkLCBhcyBgaG9sZGAKZG9lcy4gQSBjYWxsIGVxdWFsIHRvIGEgb25lLWNhbGwgdW5mcmVlemUgbGlzdCBsaWZ0cyB0aGUgcmVjb3JkLCBhcyBgcmVsZWFzZWAgZG9lczsgd2l0aCBhIGxvbmdlciB1bmZyZWV6ZQpsaXN0IG9uZSBjYWxsIG1heSBsZWF2ZSB0aGUgcmVzdCBob2xkaW5nIHRoZSBmcmVlemUsIHNvIHRoZSByZWNvcmQgc3RheXMgdW50aWwgYHJlbGVhc2VgIHJ1bnMgdGhlbSBhbGwuAAAAAAAAB2ZvcndhcmQAAAAAAgAAAAAAAAAEZnVuYwAAABEAAAAAAAAABGFyZ3MAAAPqAAAAAAAAAAEAAAAA",
        "AAAAAAAAAGBPd25lciBvbmx5OiBsaWZ0IGFueSBmcmVlemUgKGEgaG9sZCwgYSBsb2NrLCBhIGdyYWNlIGhvbGQgb3IgYW4gb3BlbiBhcm0ncykgYW5kIHJlY29yZCBgTm9ib2R5YC4AAAAHcmVsZWFzZQAAAAAAAAAAAA==",
        "AAAAAAAAAAAAAAAHc2FuZGJveAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAT5SZWdpc3RyeSBvbmx5LCB3aGVuIGFuIGFybSBlbmRzIHdpdGhvdXQgYSBwcm92ZW4gbG9zczogbGlmdCB0aGUgZnJlZXplIG9ubHkgaWYgaXQgaXMgc3RpbGwgdGhlIGFybSdzIG93bgooYEFybWApLiBBbnl0aGluZyBlbHNlICh0aGUgb3duZXIncyBob2xkLCBhIGxvY2ssIG5vdGhpbmcpIGlzIGxlZnQgYXMgaXQgaXMuIElmIHRoZSBvd25lciB0b29rIHRoZSByb2xlIGJhY2sKZHVyaW5nIHRoZSBhcm0sIHRoZSBmcmVlemUgaXMgdGhlIG93bmVyJ3Mgbm93IChgT3duZXJgKSBhbmQgbm90aGluZyBydW5zLiBUcnVlIGlmIHRoZSBmcmVlemUgd2FzIGxpZnRlZC4AAAAAAAd1bnBhdXNlAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAADNTYW5kYm94IG9ubHk6IGZyZWV6ZSBhZ2FpbiBhdCB0aGUgZW5kIG9mIGl0cyBmcmFtZS4AAAAACHJlZnJlZXplAAAAAAAAAAA=",
        "AAAAAAAAAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=",
        "AAAAAAAAAEFObyBmcmVlemUgcmVjb3JkZWQsIGFuZCB0aGUgdGFyZ2V0IGRvZXMgbm90IHJlcG9ydCBpdHNlbGYgcGF1c2VkLgAAAAAAAAh1bmZyb3plbgAAAAAAAAABAAAAAQ==",
        "AAAAAAAAANRSZWdpc3RyeSBvbmx5IChpdHMgYGVuZF9ncmFjZWAsIG9wZW4gdG8gYW55b25lKTogbGlmdCBhIGdyYWNlIGhvbGQgb25jZSBpdHMgbGFzdCBsZWRnZXIgaGFzIHBhc3NlZC4gSWYgdGhlCm93bmVyIHRvb2sgdGhlIHJvbGUgYmFjayBtZWFud2hpbGUsIHRoZSBmcmVlemUgaXMgdGhlIG93bmVyJ3Mgbm93IGFuZCBub3RoaW5nIHJ1bnMuIFRydWUgaWYgaXQgbGlmdGVkIGl0LgAAAAllbmRfZ3JhY2UAAAAAAAAAAAAAAQAAAAE=",
        "AAAAAAAAAC1XaG8gaG9sZHMgdGhlIGZyZWV6ZSwgYnkgdGhpcyBHdWFyZCdzIHJlY29yZC4AAAAAAAAJZnJvemVuX2J5AAAAAAAAAAAAAAEAAAfQAAAACEZyb3plbkJ5",
        "AAAAAAAAAE5UaGUgbGFzdCBsZWRnZXIgb2YgdGhlIGN1cnJlbnQgKG9yIGxhc3QpIGdyYWNlIGhvbGQ7IDAgaWYgdGhlcmUgbmV2ZXIgd2FzIG9uZS4AAAAAAAtncmFjZV91bnRpbAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAAAAAAAMY2FuX3VuZnJlZXplAAAAAAAAAAEAAAAB",
        "AAAAAAAAAAAAAAAMZnJlZXplX2NhbGxzAAAAAAAAAAEAAAPqAAAH0AAAAARDYWxs",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAgAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAGdGFyZ2V0AAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAAB3NhbmRib3gAAAAAEwAAAAAAAAAGZnJlZXplAAAAAAPqAAAH0AAAAARDYWxsAAAAAAAAAAh1bmZyZWV6ZQAAA+oAAAfQAAAABENhbGwAAAAAAAAABHJvbGUAAAARAAAAAAAAAAhoYXNfcm9sZQAAAAEAAAAA",
        "AAAAAAAAAF9UcnVlIGlmIHRoZSB0YXJnZXQgYW5zd2VyZWQgYHBhdXNlZCgpYCBhdCBkZXBsb3ltZW50ICh0aGUgR3VhcmQgdGhlbiBhc2tzIGl0IGJlZm9yZSBlYWNoIGxpc3QpLgAAAAANcmVwb3J0c19wYXVzZQAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAF5UcnVlIGZvciBhIEd1YXJkIG1hZGUgYnkgYG5ld19yb2xlX2d1YXJkYDogYGFybWVkKClgIGFza3MgdGhlIHRhcmdldCdzIGBoYXNfcm9sZSh0aGlzLCByb2xlKWAuAAAAAAAOaGFzX3JvbGVfY2hlY2sAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAAAAAAAOdW5mcmVlemVfY2FsbHMAAAAAAAAAAAABAAAD6gAAB9AAAAAEQ2FsbA==",
        "AAAAAQAAAMBPbmUgY2FsbCBhIEd1YXJkIG1ha2VzIG9uIGl0cyB0YXJnZXQuIEFuIGFyZ3VtZW50IGVxdWFsIHRvIHRoZSBzeW1ib2wgYF9fc2VsZmAgaXMgcmVwbGFjZWQgYnkgdGhlIEd1YXJkJ3Mgb3duCmFkZHJlc3MgYXQgY2FsbCB0aW1lIChmb3IgaW50ZXJmYWNlcyBzdWNoIGFzIERlRmluZGV4IGByZXNjdWUoc3RyYXRlZ3ksIGNhbGxlcilgKS4AAAAAAAAABENhbGwAAAACAAAAAAAAAARhcmdzAAAD6gAAAAAAAAAAAAAABGZ1bmMAAAAR",
        "AAAAAgAAAhZXaG8gaG9sZHMgYSBwb29sJ3MgZnJlZXplLCBhcyBpdHMgR3VhcmQgcmVjb3JkcyBpdC4gT25seSBhbiBhcm0gKHRoZSBSZWdpc3RyeSdzIGBwYXVzZWApIHNldHMgYEFybWAsIGFuZCB0aGUKUmVnaXN0cnkgbWF5IGxpZnQgb25seSB0aGF0IG9uZSAoYHVucGF1c2VgLCB3aGVuIHRoZSBhcm0gZW5kcyBzbGFzaGVkIHdpdGggbm8gZ3JhY2UpIG9yIGtlZXAgaXQgYXMgYEdyYWNlYCAod2hlbgppdCBlbmRzIHNsYXNoZWQgd2l0aCBgdGVybXMuZ3JhY2VfbGVkZ2VycyA+IDBgKSwgd2hpY2ggYW55b25lIG1heSBlbmQgYWZ0ZXIgaXRzIGxhc3QgbGVkZ2VyIChgZW5kX2dyYWNlYCkuIEV2ZXJ5Cm90aGVyIGZyZWV6ZSBpcyBhIGhvbGQ6IG9ubHkgdGhlIG93bmVyIGxpZnRzIGl0IChgR3VhcmQucmVsZWFzZWAsIHdoaWNoIGFsc28gbGlmdHMgYEdyYWNlYCwgb3IgYSBgZm9yd2FyZGAgb2YKdGhlIGNhbGwgb2YgYSBvbmUtY2FsbCB1bmZyZWV6ZSBsaXN0KSwgYW5kIGBhcm1gIGlzIHJlZnVzZWQgd2hpbGUgYW55IGZyZWV6ZSBpcyByZWNvcmRlZC4AAAAAAAAAAAAIRnJvemVuQnkAAAAHAAAAAAAAADpObyBmcmVlemUgdGhyb3VnaCB0aGlzIEd1YXJkIChvciB0aGUgbGFzdCBvbmUgd2FzIGxpZnRlZCkuAAAAAAAGTm9ib2R5AAAAAAAAAAAAG0FuIG9wZW4gYXJtIGZyb3plIHRoZSBwb29sLgAAAAADQXJtAAAAAAAAAABrVGhlIG93bmVyIGZyb3plIGl0IChgaG9sZGAsIG9yIGBmb3J3YXJkYCBvZiBhIGNhbGwgaW4gdGhlIGZyZWV6ZSBsaXN0KSwgb3IgdG9vayB0aGUgcm9sZSBiYWNrIHVuZGVyIGFuIGFybS4AAAAABU93bmVyAAAAAAAAAAAAACVBIGZvdW5kLWJyb2tlbiBjbGFpbSBmcm96ZSBpdCAoMTAwMykuAAAAAAAAC0ZvdW5kQnJva2VuAAAAAAAAAABbQSBwcm92ZW4gbG9zcyBmcm96ZSBpdDogYSBwYWlkIGNsYWltLCBvciB1bmRlciBhbiBhcm0gYSBsb3NzIHRoYXQgZGlkIG5vdCBwYXkgKDEwMDYsIDEwMDcpLgAAAAAGUHJvdmVuAAAAAAAAAAAAKEEgcGlubmVkIGNvZGUgaGFzaCBjaGFuZ2VkIHVuZGVyIGFuIGFybS4AAAAKUGluQ2hhbmdlZAAAAAAAAAAAAKVBbiBhcm0gZW5kZWQgd2l0aCBpdHMgYm9uZCBzbGFzaGVkIGFuZCB0aGUgYXJtJ3MgZnJlZXplIGJlY2FtZSBhIGdyYWNlIGhvbGQ6IHRoZSBvd25lciBsaWZ0cyBpdCBhdCBhbnkgdGltZSwKYW55b25lIGFmdGVyIGBncmFjZV91bnRpbGAgKHRoZSBSZWdpc3RyeSdzIGBlbmRfZ3JhY2VgKS4AAAAAAAAFR3JhY2UAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    hold: this.txFromJSON<null>,
        lock: this.txFromJSON<null>,
        role: this.txFromJSON<string>,
        thaw: this.txFromJSON<null>,
        armed: this.txFromJSON<boolean>,
        grace: this.txFromJSON<boolean>,
        owner: this.txFromJSON<string>,
        pause: this.txFromJSON<null>,
        pauser: this.txFromJSON<Option<string>>,
        target: this.txFromJSON<string>,
        forward: this.txFromJSON<any>,
        release: this.txFromJSON<null>,
        sandbox: this.txFromJSON<string>,
        unpause: this.txFromJSON<boolean>,
        refreeze: this.txFromJSON<null>,
        registry: this.txFromJSON<string>,
        unfrozen: this.txFromJSON<boolean>,
        end_grace: this.txFromJSON<boolean>,
        frozen_by: this.txFromJSON<FrozenBy>,
        grace_until: this.txFromJSON<u32>,
        can_unfreeze: this.txFromJSON<boolean>,
        freeze_calls: this.txFromJSON<Array<Call>>,
        reports_pause: this.txFromJSON<boolean>,
        has_role_check: this.txFromJSON<boolean>,
        unfreeze_calls: this.txFromJSON<Array<Call>>
  }
}