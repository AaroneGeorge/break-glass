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
  3: {message:"NotSac"}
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
   * Raise the floor to the current value. Open to anyone: V never falls in normal use. A pool with no LP share
   * keeps its floor.
   */
  ratchet: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a reading transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `value` V and `ok` (V at least the floor less 1 bp). A pool with no LP share reads `ok` with value
   * `i128::MAX`: nobody holds a share, so nobody can lose, and Comet cannot be joined again (its joins divide by
   * the supply), so the reading never comes back down. An exit of the last share inside a claim's frame is then a
   * rise, never a loss, and an emptied pool is not broken (finding F9: it used to read broken, a free freeze).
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
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAAEkNvbWV0VmVyaWZpZXJFcnJvcgAAAAAAAwAAAAAAAAAKQmFkV2VpZ2h0cwAAAAAAAQAAAAAAAAAJV3JvbmdQb29sAAAAAAAAAgAAAC1BIHBvb2wgdG9rZW4gaXMgbm90IGEgU3RlbGxhciBBc3NldCBDb250cmFjdC4AAAAAAAAGTm90U2FjAAAAAAAD",
        "AAAAAAAAAAAAAAAEcG9vbAAAAAAAAAABAAAAEw==",
        "AAAAAAAAAAAAAAAFZmxvb3IAAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAAAAAAAGdG9rZW5zAAAAAAAAAAAAAQAAA+oAAAAT",
        "AAAAAAAAAY9Cb29rIGV2ZXJ5IHRva2VuIHRoZSBwb29sIGhvbGRzIGFib3ZlIGl0cyBvd24gcmVjb3JkIHdpdGggQ29tZXQncyBvcGVuIGBndWxwYCAob25seSB0aG9zZSwgc28gYSBoZWFsdGh5CnBvb2wgd2l0aCBub3RoaW5nIGRvbmF0ZWQgc2VlcyBubyB3cml0ZSkuIE9wZW4gdG8gYW55b25lLCBsaWtlIGBndWxwYCBpdHNlbGYuIFRoZSBTYW5kYm94IGNhbGxzIGl0IGluc2lkZQppdHMgZnJhbWUganVzdCBiZWZvcmUgdGhlIGZpcnN0IHJlYWRpbmcsIHNvIGEgZG9uYXRpb24gY291bnRzIGluIGB2MGAgYW5kIGFuIGV4cGxvaXQgY2Fubm90IGJvb2sgaXQgbGF0ZXIgdG8KY292ZXIgYSBsb3NzLiBCb29raW5nIG9ubHkgcmFpc2VzIFY6IHJlY29yZHMgcmlzZSB0byB3aGF0IHRoZSBwb29sIHJlYWxseSBob2xkcy4AAAAAB3ByZXBhcmUAAAAAAQAAAAAAAAAEcG9vbAAAABMAAAAA",
        "AAAAAAAAAHtSYWlzZSB0aGUgZmxvb3IgdG8gdGhlIGN1cnJlbnQgdmFsdWUuIE9wZW4gdG8gYW55b25lOiBWIG5ldmVyIGZhbGxzIGluIG5vcm1hbCB1c2UuIEEgcG9vbCB3aXRoIG5vIExQIHNoYXJlCmtlZXBzIGl0cyBmbG9vci4AAAAAB3JhdGNoZXQAAAAAAAAAAAEAAAAL",
        "AAAAAAAAAahgdmFsdWVgIFYgYW5kIGBva2AgKFYgYXQgbGVhc3QgdGhlIGZsb29yIGxlc3MgMSBicCkuIEEgcG9vbCB3aXRoIG5vIExQIHNoYXJlIHJlYWRzIGBva2Agd2l0aCB2YWx1ZQpgaTEyODo6TUFYYDogbm9ib2R5IGhvbGRzIGEgc2hhcmUsIHNvIG5vYm9keSBjYW4gbG9zZSwgYW5kIENvbWV0IGNhbm5vdCBiZSBqb2luZWQgYWdhaW4gKGl0cyBqb2lucyBkaXZpZGUgYnkKdGhlIHN1cHBseSksIHNvIHRoZSByZWFkaW5nIG5ldmVyIGNvbWVzIGJhY2sgZG93bi4gQW4gZXhpdCBvZiB0aGUgbGFzdCBzaGFyZSBpbnNpZGUgYSBjbGFpbSdzIGZyYW1lIGlzIHRoZW4gYQpyaXNlLCBuZXZlciBhIGxvc3MsIGFuZCBhbiBlbXB0aWVkIHBvb2wgaXMgbm90IGJyb2tlbiAoZmluZGluZyBGOTogaXQgdXNlZCB0byByZWFkIGJyb2tlbiwgYSBmcmVlIGZyZWV6ZSkuAAAAB3JlYWRpbmcAAAAAAQAAAAAAAAAEcG9vbAAAABMAAAABAAAH0AAAAAdSZWFkaW5nAA==",
        "AAAAAAAAAAAAAAAHd2VpZ2h0cwAAAAAAAAAAAQAAA+oAAAAE",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAZ0b2tlbnMAAAAAA+oAAAATAAAAAAAAAAd3ZWlnaHRzAAAAA+oAAAAEAAAAAA==",
        "AAAAAQAAAatXaGF0IGEgdmVyaWZpZXIgcmV0dXJuczogaXMgdGhlIHByb3RvY29sJ3MgaW52YXJpYW50IGludGFjdCwgYW5kIHRoZSB2YWx1ZSBpdCBwcm90ZWN0cyAoZm9yIGEgcG9vbDogdmFsdWUgcGVyCkxQIHNoYXJlKS4gVGhlIFNhbmRib3ggY29tcGFyZXMgYHZhbHVlYCBiZWZvcmUgYW5kIGFmdGVyIHRoZSBleHBsb2l0LCBpbiBvbmUgZnJhbWU6IGEgZmFsbCBvZiBtb3JlIHRoYW4KYGNvZGU6OlRPTEVSQU5DRV9CUFNgIGlzIGEgcHJvdmVuIGxvc3MsIHdoYXRldmVyIGBva2Agc2F5cyBhZnRlcndhcmRzLiBTbyBgdmFsdWVgIG11c3QgYmUgYSBxdWFudGl0eSBub3JtYWwgdXNlCm5ldmVyIGxvd2VycyAocGVyIHNoYXJlLCBub3QgYSByYXcgYmFsYW5jZSk7IGBvayA9PSBmYWxzZWAgYmVmb3JlIHRoZSBleHBsb2l0IG1lYW5zICJhbHJlYWR5IGJyb2tlbiIuAAAAAAAAAAAHUmVhZGluZwAAAAACAAAAAAAAAAJvawAAAAAAAQAAAAAAAAAFdmFsdWUAAAAAAAAL" ]),
      options
    )
  }
  public readonly fromJSON = {
    pool: this.txFromJSON<string>,
        floor: this.txFromJSON<i128>,
        tokens: this.txFromJSON<Array<string>>,
        prepare: this.txFromJSON<null>,
        ratchet: this.txFromJSON<i128>,
        reading: this.txFromJSON<Reading>,
        weights: this.txFromJSON<Array<u32>>
  }
}