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





export interface Kit {
  protocol: string;
  registry: string;
  sandbox: string;
}


/**
 * The Wasm hashes every kit from this factory runs.
 */
export interface Code {
  guard: Buffer;
  launcher: string;
  registry: Buffer;
  sandbox: Buffer;
}


export interface Client {
  /**
   * Construct and simulate a kit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The kit a Registry belongs to, if this factory deployed it.
   */
  kit: ({registry}: {registry: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Kit>>>

  /**
   * Construct and simulate a code transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  code: (options?: MethodOptions) => Promise<AssembledTransaction<Code>>

  /**
   * Construct and simulate a kits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Every kit, in deployment order. At most 50 per page.
   */
  kits: ({start, limit}: {start: u32, limit: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Array<Kit>>>

  /**
   * Construct and simulate a kit_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  kit_count: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a deploy_kit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deploy a kit for `protocol` (its signature is required, so nobody makes a kit in a protocol's name).
   * Salts are derived from the protocol and `salt`, so two protocols never collide.
   */
  deploy_kit: ({protocol, salt}: {protocol: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Kit>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {sandbox_wasm, registry_wasm, guard_wasm, launcher}: {sandbox_wasm: Buffer, registry_wasm: Buffer, guard_wasm: Buffer, launcher: string},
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
    return ContractClient.deploy({sandbox_wasm, registry_wasm, guard_wasm, launcher}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAAA0tpdAAAAAADAAAAAAAAAAhwcm90b2NvbAAAABMAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAHc2FuZGJveAAAAAAT",
        "AAAAAQAAADFUaGUgV2FzbSBoYXNoZXMgZXZlcnkga2l0IGZyb20gdGhpcyBmYWN0b3J5IHJ1bnMuAAAAAAAAAAAAAARDb2RlAAAABAAAAAAAAAAFZ3VhcmQAAAAAAAPuAAAAIAAAAAAAAAAIbGF1bmNoZXIAAAATAAAAAAAAAAhyZWdpc3RyeQAAA+4AAAAgAAAAAAAAAAdzYW5kYm94AAAAA+4AAAAg",
        "AAAABQAAAAAAAAAAAAAAC0tpdERlcGxveWVkAAAAAAEAAAAMa2l0X2RlcGxveWVkAAAAAwAAAAAAAAAIcHJvdG9jb2wAAAATAAAAAQAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAAAAAAAHc2FuZGJveAAAAAATAAAAAAAAAAI=",
        "AAAAAAAAADtUaGUga2l0IGEgUmVnaXN0cnkgYmVsb25ncyB0bywgaWYgdGhpcyBmYWN0b3J5IGRlcGxveWVkIGl0LgAAAAADa2l0AAAAAAEAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAEAAAPoAAAH0AAAAANLaXQA",
        "AAAAAAAAAAAAAAAEY29kZQAAAAAAAAABAAAH0AAAAARDb2Rl",
        "AAAAAAAAADRFdmVyeSBraXQsIGluIGRlcGxveW1lbnQgb3JkZXIuIEF0IG1vc3QgNTAgcGVyIHBhZ2UuAAAABGtpdHMAAAACAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAANLaXQA",
        "AAAAAAAAAAAAAAAJa2l0X2NvdW50AAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAALREZXBsb3kgYSBraXQgZm9yIGBwcm90b2NvbGAgKGl0cyBzaWduYXR1cmUgaXMgcmVxdWlyZWQsIHNvIG5vYm9keSBtYWtlcyBhIGtpdCBpbiBhIHByb3RvY29sJ3MgbmFtZSkuClNhbHRzIGFyZSBkZXJpdmVkIGZyb20gdGhlIHByb3RvY29sIGFuZCBgc2FsdGAsIHNvIHR3byBwcm90b2NvbHMgbmV2ZXIgY29sbGlkZS4AAAAKZGVwbG95X2tpdAAAAAAAAgAAAAAAAAAIcHJvdG9jb2wAAAATAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAH0AAAAANLaXQA",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAQAAAAAAAAADHNhbmRib3hfd2FzbQAAA+4AAAAgAAAAAAAAAA1yZWdpc3RyeV93YXNtAAAAAAAD7gAAACAAAAAAAAAACmd1YXJkX3dhc20AAAAAA+4AAAAgAAAAAAAAAAhsYXVuY2hlcgAAABMAAAAA" ]),
      options
    )
  }
  public readonly fromJSON = {
    kit: this.txFromJSON<Option<Kit>>,
        code: this.txFromJSON<Code>,
        kits: this.txFromJSON<Array<Kit>>,
        kit_count: this.txFromJSON<u32>,
        deploy_kit: this.txFromJSON<Kit>
  }
}