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




export const CometVerifierError = {
  1: {message:"BadWeights"},
  2: {message:"WrongPool"},
  /**
   * A pool token is not a Stellar Asset Contract.
   */
  3: {message:"NotSac"},
  /**
   * No canary: this contract's address holds no LP shares of the pool.
   */
  4: {message:"NoCanary"}
}


/**
 * What a verifier returns: is the protocol's invariant intact, and the value it protects (for a pool: value per
 * LP share). The Sandbox compares `value` before and after the exploit, in one frame: a fall of more than
 * `code::TOLERANCE_BPS` is a proven loss, whatever `ok` says afterwards. So `value` must be a quantity normal use
 * never lowers (per share, not a raw balance); `ok == false` before the exploit means "already broken".
 */
export interface Reading {
  ok: boolean;
  value: i128;
}

export interface Client {
  /**
   * Construct and simulate a pool transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  pool: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a floor transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  floor: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a canary transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `R`: the canary, the LP shares this contract held at construction. Its shares now are `pool.balance(this)`.
   */
  canary: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a tokens transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  tokens: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a prepare transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Book every token the pool holds above its own record with Comet's open `gulp` (only those, so a healthy
   * pool with nothing donated sees no write). Open to anyone, like `gulp` itself. The Sandbox calls it inside
   * its frame just before the first reading, so a donation counts in `v0` and an exploit cannot book it later to
   * cover a loss. Booking only raises V: records rise to what the pool really holds.
   */
  prepare: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a ratchet transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Raise the floor to the current value. Open to anyone: the value never falls in normal use.
   */
  ratchet: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a reading transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `value` (V times the canary's share of `R`) and `ok` (value at least the floor less 1 bp). Every other LP
   * may exit: the canary keeps a share in the pool, so the value per share stays defined and an emptied pool is
   * not broken (finding F9).
   */
  reading: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<Reading>>

  /**
   * Construct and simulate a weights transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  weights: (options?: MethodOptions) => Promise<AssembledTransaction<Array<u32>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {pool, tokens, weights}: {pool: string, tokens: Array<string>, weights: Array<u32>},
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
    return ContractClient.deploy({pool, tokens, weights}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAAEkNvbWV0VmVyaWZpZXJFcnJvcgAAAAAABAAAAAAAAAAKQmFkV2VpZ2h0cwAAAAAAAQAAAAAAAAAJV3JvbmdQb29sAAAAAAAAAgAAAC1BIHBvb2wgdG9rZW4gaXMgbm90IGEgU3RlbGxhciBBc3NldCBDb250cmFjdC4AAAAAAAAGTm90U2FjAAAAAAADAAAAQk5vIGNhbmFyeTogdGhpcyBjb250cmFjdCdzIGFkZHJlc3MgaG9sZHMgbm8gTFAgc2hhcmVzIG9mIHRoZSBwb29sLgAAAAAACE5vQ2FuYXJ5AAAABA==",
        "AAAAAAAAAAAAAAAEcG9vbAAAAAAAAAABAAAAEw==",
        "AAAAAAAAAAAAAAAFZmxvb3IAAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAGtgUmA6IHRoZSBjYW5hcnksIHRoZSBMUCBzaGFyZXMgdGhpcyBjb250cmFjdCBoZWxkIGF0IGNvbnN0cnVjdGlvbi4gSXRzIHNoYXJlcyBub3cgYXJlIGBwb29sLmJhbGFuY2UodGhpcylgLgAAAAAGY2FuYXJ5AAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAAAAAAAGdG9rZW5zAAAAAAAAAAAAAQAAA+oAAAAT",
        "AAAAAAAAAY9Cb29rIGV2ZXJ5IHRva2VuIHRoZSBwb29sIGhvbGRzIGFib3ZlIGl0cyBvd24gcmVjb3JkIHdpdGggQ29tZXQncyBvcGVuIGBndWxwYCAob25seSB0aG9zZSwgc28gYSBoZWFsdGh5CnBvb2wgd2l0aCBub3RoaW5nIGRvbmF0ZWQgc2VlcyBubyB3cml0ZSkuIE9wZW4gdG8gYW55b25lLCBsaWtlIGBndWxwYCBpdHNlbGYuIFRoZSBTYW5kYm94IGNhbGxzIGl0IGluc2lkZQppdHMgZnJhbWUganVzdCBiZWZvcmUgdGhlIGZpcnN0IHJlYWRpbmcsIHNvIGEgZG9uYXRpb24gY291bnRzIGluIGB2MGAgYW5kIGFuIGV4cGxvaXQgY2Fubm90IGJvb2sgaXQgbGF0ZXIgdG8KY292ZXIgYSBsb3NzLiBCb29raW5nIG9ubHkgcmFpc2VzIFY6IHJlY29yZHMgcmlzZSB0byB3aGF0IHRoZSBwb29sIHJlYWxseSBob2xkcy4AAAAAB3ByZXBhcmUAAAAAAQAAAAAAAAAEcG9vbAAAABMAAAAA",
        "AAAAAAAAAFpSYWlzZSB0aGUgZmxvb3IgdG8gdGhlIGN1cnJlbnQgdmFsdWUuIE9wZW4gdG8gYW55b25lOiB0aGUgdmFsdWUgbmV2ZXIgZmFsbHMgaW4gbm9ybWFsIHVzZS4AAAAAAAdyYXRjaGV0AAAAAAAAAAABAAAACw==",
        "AAAAAAAAAO5gdmFsdWVgIChWIHRpbWVzIHRoZSBjYW5hcnkncyBzaGFyZSBvZiBgUmApIGFuZCBgb2tgICh2YWx1ZSBhdCBsZWFzdCB0aGUgZmxvb3IgbGVzcyAxIGJwKS4gRXZlcnkgb3RoZXIgTFAKbWF5IGV4aXQ6IHRoZSBjYW5hcnkga2VlcHMgYSBzaGFyZSBpbiB0aGUgcG9vbCwgc28gdGhlIHZhbHVlIHBlciBzaGFyZSBzdGF5cyBkZWZpbmVkIGFuZCBhbiBlbXB0aWVkIHBvb2wgaXMKbm90IGJyb2tlbiAoZmluZGluZyBGOSkuAAAAAAAHcmVhZGluZwAAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAfQAAAAB1JlYWRpbmcA",
        "AAAAAAAAAAAAAAAHd2VpZ2h0cwAAAAAAAAAAAQAAA+oAAAAE",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAZ0b2tlbnMAAAAAA+oAAAATAAAAAAAAAAd3ZWlnaHRzAAAAA+oAAAAEAAAAAA==",
        "AAAAAQAAAatXaGF0IGEgdmVyaWZpZXIgcmV0dXJuczogaXMgdGhlIHByb3RvY29sJ3MgaW52YXJpYW50IGludGFjdCwgYW5kIHRoZSB2YWx1ZSBpdCBwcm90ZWN0cyAoZm9yIGEgcG9vbDogdmFsdWUgcGVyCkxQIHNoYXJlKS4gVGhlIFNhbmRib3ggY29tcGFyZXMgYHZhbHVlYCBiZWZvcmUgYW5kIGFmdGVyIHRoZSBleHBsb2l0LCBpbiBvbmUgZnJhbWU6IGEgZmFsbCBvZiBtb3JlIHRoYW4KYGNvZGU6OlRPTEVSQU5DRV9CUFNgIGlzIGEgcHJvdmVuIGxvc3MsIHdoYXRldmVyIGBva2Agc2F5cyBhZnRlcndhcmRzLiBTbyBgdmFsdWVgIG11c3QgYmUgYSBxdWFudGl0eSBub3JtYWwgdXNlCm5ldmVyIGxvd2VycyAocGVyIHNoYXJlLCBub3QgYSByYXcgYmFsYW5jZSk7IGBvayA9PSBmYWxzZWAgYmVmb3JlIHRoZSBleHBsb2l0IG1lYW5zICJhbHJlYWR5IGJyb2tlbiIuAAAAAAAAAAAHUmVhZGluZwAAAAACAAAAAAAAAAJvawAAAAAAAQAAAAAAAAAFdmFsdWUAAAAAAAAL" ]),
      options
    )
  }
  public readonly fromJSON = {
    pool: this.txFromJSON<string>,
        floor: this.txFromJSON<i128>,
        canary: this.txFromJSON<i128>,
        tokens: this.txFromJSON<Array<string>>,
        prepare: this.txFromJSON<null>,
        ratchet: this.txFromJSON<i128>,
        reading: this.txFromJSON<Reading>,
        weights: this.txFromJSON<Array<u32>>
  }
}