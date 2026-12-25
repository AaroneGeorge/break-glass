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
  4: {message:"NoUnfreeze"}
}


/**
 * One call a Guard makes on its target. An argument equal to the symbol `__self` is replaced by the Guard's own
 * address at call time (for interfaces such as DeFindex `rescue(strategy, caller)`).
 */
export interface Call {
  args: Array<any>;
  func: string;
}

export interface Client {
  /**
   * Construct and simulate a role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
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
   * Construct and simulate a owner transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  owner: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only: run the freeze list.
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
   * Owner only: any call the role allows, for example `set_freeze_status(false)` after a payout, or
   * `set_controller(owner)` to take the role back (then `armed()` is false and claims stop).
   */
  forward: ({func, args}: {func: string, args: Array<any>}, options?: MethodOptions) => Promise<AssembledTransaction<any>>

  /**
   * Construct and simulate a sandbox transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  sandbox: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a unpause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registry only: run the unfreeze list (an armed claim failed or expired).
   */
  unpause: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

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
   * Construct and simulate a can_unfreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  can_unfreeze: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a freeze_calls transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  freeze_calls: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Call>>>

  /**
   * Construct and simulate a unfreeze_calls transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  unfreeze_calls: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Call>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {owner, target, registry, sandbox, freeze, unfreeze, role}: {owner: string, target: string, registry: string, sandbox: string, freeze: Array<Call>, unfreeze: Array<Call>, role: string},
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
    return ContractClient.deploy({owner, target, registry, sandbox, freeze, unfreeze, role}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABQAAAF5UaGUgb3duZXIgdXNlZCBpdHMgcm9sZSB0aHJvdWdoIHRoZSBHdWFyZCAoZm9yIGV4YW1wbGUgdG8gdW5mcmVlemUsIG9yIHRvIHRha2UgdGhlIHJvbGUgYmFjaykuAAAAAAAAAAAACUZvcndhcmRlZAAAAAAAAAEAAAAJZm9yd2FyZGVkAAAAAAAAAgAAAAAAAAAGdGFyZ2V0AAAAAAATAAAAAQAAAAAAAAAEZnVuYwAAABEAAAAAAAAAAg==",
        "AAAABAAAAAAAAAAAAAAACkd1YXJkRXJyb3IAAAAAAAQAAAAAAAAAC0VtcHR5RnJlZXplAAAAAAEAAAAAAAAADFRvb01hbnlDYWxscwAAAAIAAAAAAAAAC1Rvb01hbnlBcmdzAAAAAAMAAAAAAAAACk5vVW5mcmVlemUAAAAAAAQ=",
        "AAAAAAAAAAAAAAAEcm9sZQAAAAAAAAABAAAAEQ==",
        "AAAAAAAAAGxTYW5kYm94IG9ubHk6IGxpZnQgdGhlIGZyZWV6ZSBmb3IgdGhlIFNhbmRib3gncyBmcmFtZS4gVGhlIFNhbmRib3ggbmV2ZXIgcmV0dXJucyBPaywgc28gdGhpcyBuZXZlciBwZXJzaXN0cy4AAAAEdGhhdwAAAAAAAAAA",
        "AAAAAAAAADVUcnVlIHdoaWxlIHRoZSB0YXJnZXQncyByb2xlIGdldHRlciBuYW1lcyB0aGlzIEd1YXJkLgAAAAAAAAVhcm1lZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAAAAAAAFb3duZXIAAAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAACNSZWdpc3RyeSBvbmx5OiBydW4gdGhlIGZyZWV6ZSBsaXN0LgAAAAAFcGF1c2UAAAAAAAAAAAAAAA==",
        "AAAAAAAAAAAAAAAGcGF1c2VyAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAAAAAAAGdGFyZ2V0AAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAALhPd25lciBvbmx5OiBhbnkgY2FsbCB0aGUgcm9sZSBhbGxvd3MsIGZvciBleGFtcGxlIGBzZXRfZnJlZXplX3N0YXR1cyhmYWxzZSlgIGFmdGVyIGEgcGF5b3V0LCBvcgpgc2V0X2NvbnRyb2xsZXIob3duZXIpYCB0byB0YWtlIHRoZSByb2xlIGJhY2sgKHRoZW4gYGFybWVkKClgIGlzIGZhbHNlIGFuZCBjbGFpbXMgc3RvcCkuAAAAB2ZvcndhcmQAAAAAAgAAAAAAAAAEZnVuYwAAABEAAAAAAAAABGFyZ3MAAAPqAAAAAAAAAAEAAAAA",
        "AAAAAAAAAAAAAAAHc2FuZGJveAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAEhSZWdpc3RyeSBvbmx5OiBydW4gdGhlIHVuZnJlZXplIGxpc3QgKGFuIGFybWVkIGNsYWltIGZhaWxlZCBvciBleHBpcmVkKS4AAAAHdW5wYXVzZQAAAAAAAAAAAA==",
        "AAAAAAAAADNTYW5kYm94IG9ubHk6IGZyZWV6ZSBhZ2FpbiBhdCB0aGUgZW5kIG9mIGl0cyBmcmFtZS4AAAAACHJlZnJlZXplAAAAAAAAAAA=",
        "AAAAAAAAAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=",
        "AAAAAAAAAAAAAAAMY2FuX3VuZnJlZXplAAAAAAAAAAEAAAAB",
        "AAAAAAAAAAAAAAAMZnJlZXplX2NhbGxzAAAAAAAAAAEAAAPqAAAH0AAAAARDYWxs",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAcAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAGdGFyZ2V0AAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAAB3NhbmRib3gAAAAAEwAAAAAAAAAGZnJlZXplAAAAAAPqAAAH0AAAAARDYWxsAAAAAAAAAAh1bmZyZWV6ZQAAA+oAAAfQAAAABENhbGwAAAAAAAAABHJvbGUAAAARAAAAAA==",
        "AAAAAAAAAAAAAAAOdW5mcmVlemVfY2FsbHMAAAAAAAAAAAABAAAD6gAAB9AAAAAEQ2FsbA==",
        "AAAAAQAAAMBPbmUgY2FsbCBhIEd1YXJkIG1ha2VzIG9uIGl0cyB0YXJnZXQuIEFuIGFyZ3VtZW50IGVxdWFsIHRvIHRoZSBzeW1ib2wgYF9fc2VsZmAgaXMgcmVwbGFjZWQgYnkgdGhlIEd1YXJkJ3Mgb3duCmFkZHJlc3MgYXQgY2FsbCB0aW1lIChmb3IgaW50ZXJmYWNlcyBzdWNoIGFzIERlRmluZGV4IGByZXNjdWUoc3RyYXRlZ3ksIGNhbGxlcilgKS4AAAAAAAAABENhbGwAAAACAAAAAAAAAARhcmdzAAAD6gAAAAAAAAAAAAAABGZ1bmMAAAAR" ]),
      options
    )
  }
  public readonly fromJSON = {
    role: this.txFromJSON<string>,
        thaw: this.txFromJSON<null>,
        armed: this.txFromJSON<boolean>,
        owner: this.txFromJSON<string>,
        pause: this.txFromJSON<null>,
        pauser: this.txFromJSON<Option<string>>,
        target: this.txFromJSON<string>,
        forward: this.txFromJSON<any>,
        sandbox: this.txFromJSON<string>,
        unpause: this.txFromJSON<null>,
        refreeze: this.txFromJSON<null>,
        registry: this.txFromJSON<string>,
        can_unfreeze: this.txFromJSON<boolean>,
        freeze_calls: this.txFromJSON<Array<Call>>,
        unfreeze_calls: this.txFromJSON<Array<Call>>
  }
}