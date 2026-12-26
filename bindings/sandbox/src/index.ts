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





export interface Client {
  /**
   * Construct and simulate a run transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claim by address: the exploit contract is already deployed. Thaws through `guard` if it can (rule 5).
   */
  run: ({pool, verifier, guard, exploit}: {pool: string, verifier: string, guard: string, exploit: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a launcher transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  launcher: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a run_armed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freeze-first proof on a pool already frozen by `arm`: prepare and read `v0`, thaw (in this frame only),
   * exploit, measure, refreeze, then fail with the code.
   */
  run_armed: ({pool, verifier, guard, wasm}: {pool: string, verifier: string, guard: string, wasm: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a run_frozen transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Rule 6, the freeze check of an inline or armed claim: freeze (in this frame only), prepare and read `v0`,
   * run the same exploit, measure, then fail with the code. A loss code: the freeze does not stop it.
   */
  run_frozen: ({pool, verifier, guard, wasm}: {pool: string, verifier: string, guard: string, wasm: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a run_inline transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Inline claim: the exploit Wasm rides in the transaction and is deployed inside this frame. Thaws through
   * `guard` if it can (rule 5).
   */
  run_inline: ({pool, verifier, guard, wasm}: {pool: string, verifier: string, guard: string, wasm: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a run_frozen_at transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Rule 6 for a claim by address: `run_frozen` with the exploit contract already deployed.
   */
  run_frozen_at: ({pool, verifier, guard, exploit}: {pool: string, verifier: string, guard: string, exploit: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a exploit_address transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Where an inline exploit with this Wasm hash runs during a claim through this Sandbox. Fund it with the
   * exploit's capital before claiming. That capital is locked there for good: no claim spends it (the frame is
   * rolled back), and nothing can ever move it out, because only this Sandbox may `launch` at the address and it
   * does so only inside frames that fail. Any later claim with the same Wasm through this Sandbox reuses it.
   */
  exploit_address: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {launcher}: {launcher: string},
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
    return ContractClient.deploy({launcher}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAGVDbGFpbSBieSBhZGRyZXNzOiB0aGUgZXhwbG9pdCBjb250cmFjdCBpcyBhbHJlYWR5IGRlcGxveWVkLiBUaGF3cyB0aHJvdWdoIGBndWFyZGAgaWYgaXQgY2FuIChydWxlIDUpLgAAAAAAAANydW4AAAAABAAAAAAAAAAEcG9vbAAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAdleHBsb2l0AAAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAAAAAAAIbGF1bmNoZXIAAAAAAAAAAQAAABM=",
        "AAAAAAAAAJxGcmVlemUtZmlyc3QgcHJvb2Ygb24gYSBwb29sIGFscmVhZHkgZnJvemVuIGJ5IGBhcm1gOiBwcmVwYXJlIGFuZCByZWFkIGB2MGAsIHRoYXcgKGluIHRoaXMgZnJhbWUgb25seSksCmV4cGxvaXQsIG1lYXN1cmUsIHJlZnJlZXplLCB0aGVuIGZhaWwgd2l0aCB0aGUgY29kZS4AAAAJcnVuX2FybWVkAAAAAAAABAAAAAAAAAAEcG9vbAAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAR3YXNtAAAADgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAMtSdWxlIDYsIHRoZSBmcmVlemUgY2hlY2sgb2YgYW4gaW5saW5lIG9yIGFybWVkIGNsYWltOiBmcmVlemUgKGluIHRoaXMgZnJhbWUgb25seSksIHByZXBhcmUgYW5kIHJlYWQgYHYwYCwKcnVuIHRoZSBzYW1lIGV4cGxvaXQsIG1lYXN1cmUsIHRoZW4gZmFpbCB3aXRoIHRoZSBjb2RlLiBBIGxvc3MgY29kZTogdGhlIGZyZWV6ZSBkb2VzIG5vdCBzdG9wIGl0LgAAAAAKcnVuX2Zyb3plbgAAAAAABAAAAAAAAAAEcG9vbAAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAR3YXNtAAAADgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAIRJbmxpbmUgY2xhaW06IHRoZSBleHBsb2l0IFdhc20gcmlkZXMgaW4gdGhlIHRyYW5zYWN0aW9uIGFuZCBpcyBkZXBsb3llZCBpbnNpZGUgdGhpcyBmcmFtZS4gVGhhd3MgdGhyb3VnaApgZ3VhcmRgIGlmIGl0IGNhbiAocnVsZSA1KS4AAAAKcnVuX2lubGluZQAAAAAABAAAAAAAAAAEcG9vbAAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAAR3YXNtAAAADgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAACGxhdW5jaGVyAAAAEwAAAAA=",
        "AAAAAAAAAFdSdWxlIDYgZm9yIGEgY2xhaW0gYnkgYWRkcmVzczogYHJ1bl9mcm96ZW5gIHdpdGggdGhlIGV4cGxvaXQgY29udHJhY3QgYWxyZWFkeSBkZXBsb3llZC4AAAAADXJ1bl9mcm96ZW5fYXQAAAAAAAAEAAAAAAAAAARwb29sAAAAEwAAAAAAAAAIdmVyaWZpZXIAAAATAAAAAAAAAAVndWFyZAAAAAAAABMAAAAAAAAAB2V4cGxvaXQAAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAadXaGVyZSBhbiBpbmxpbmUgZXhwbG9pdCB3aXRoIHRoaXMgV2FzbSBoYXNoIHJ1bnMgZHVyaW5nIGEgY2xhaW0gdGhyb3VnaCB0aGlzIFNhbmRib3guIEZ1bmQgaXQgd2l0aCB0aGUKZXhwbG9pdCdzIGNhcGl0YWwgYmVmb3JlIGNsYWltaW5nLiBUaGF0IGNhcGl0YWwgaXMgbG9ja2VkIHRoZXJlIGZvciBnb29kOiBubyBjbGFpbSBzcGVuZHMgaXQgKHRoZSBmcmFtZSBpcwpyb2xsZWQgYmFjayksIGFuZCBub3RoaW5nIGNhbiBldmVyIG1vdmUgaXQgb3V0LCBiZWNhdXNlIG9ubHkgdGhpcyBTYW5kYm94IG1heSBgbGF1bmNoYCBhdCB0aGUgYWRkcmVzcyBhbmQgaXQKZG9lcyBzbyBvbmx5IGluc2lkZSBmcmFtZXMgdGhhdCBmYWlsLiBBbnkgbGF0ZXIgY2xhaW0gd2l0aCB0aGUgc2FtZSBXYXNtIHRocm91Z2ggdGhpcyBTYW5kYm94IHJldXNlcyBpdC4AAAAAD2V4cGxvaXRfYWRkcmVzcwAAAAABAAAAAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAEAAAAT" ]),
      options
    )
  }
  public readonly fromJSON = {
    run: this.txFromJSON<Result<void>>,
        launcher: this.txFromJSON<string>,
        run_armed: this.txFromJSON<Result<void>>,
        run_frozen: this.txFromJSON<Result<void>>,
        run_inline: this.txFromJSON<Result<void>>,
        run_frozen_at: this.txFromJSON<Result<void>>,
        exploit_address: this.txFromJSON<string>
  }
}