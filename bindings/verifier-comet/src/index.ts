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
 * LP share). The Sandbox compares `value` before and after the exploit.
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
   * Construct and simulate a ratchet transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Raise the floor to the current value. Open to anyone: V never falls in normal use.
   */
  ratchet: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a reading transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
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
        "AAAAAAAAAFJSYWlzZSB0aGUgZmxvb3IgdG8gdGhlIGN1cnJlbnQgdmFsdWUuIE9wZW4gdG8gYW55b25lOiBWIG5ldmVyIGZhbGxzIGluIG5vcm1hbCB1c2UuAAAAAAAHcmF0Y2hldAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAAAAAAAHcmVhZGluZwAAAAABAAAAAAAAAARwb29sAAAAEwAAAAEAAAfQAAAAB1JlYWRpbmcA",
        "AAAAAAAAAAAAAAAHd2VpZ2h0cwAAAAAAAAAAAQAAA+oAAAAE",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABHBvb2wAAAATAAAAAAAAAAZ0b2tlbnMAAAAAA+oAAAATAAAAAAAAAAd3ZWlnaHRzAAAAA+oAAAAEAAAAAA==",
        "AAAAAQAAALNXaGF0IGEgdmVyaWZpZXIgcmV0dXJuczogaXMgdGhlIHByb3RvY29sJ3MgaW52YXJpYW50IGludGFjdCwgYW5kIHRoZSB2YWx1ZSBpdCBwcm90ZWN0cyAoZm9yIGEgcG9vbDogdmFsdWUgcGVyCkxQIHNoYXJlKS4gVGhlIFNhbmRib3ggY29tcGFyZXMgYHZhbHVlYCBiZWZvcmUgYW5kIGFmdGVyIHRoZSBleHBsb2l0LgAAAAAAAAAAB1JlYWRpbmcAAAAAAgAAAAAAAAACb2sAAAAAAAEAAAAAAAAABXZhbHVlAAAAAAAACw==" ]),
      options
    )
  }
  public readonly fromJSON = {
    pool: this.txFromJSON<string>,
        floor: this.txFromJSON<i128>,
        tokens: this.txFromJSON<Array<string>>,
        ratchet: this.txFromJSON<i128>,
        reading: this.txFromJSON<Reading>,
        weights: this.txFromJSON<Array<u32>>
  }
}