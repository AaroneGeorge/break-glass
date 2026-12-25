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





export interface Pair {
  protected: Spawned;
  twin: string;
}


export interface Spawned {
  guard: string;
  pool: string;
  verifier: string;
}


export interface PoolSpec {
  balances: Array<i128>;
  swap_fee: i128;
  tokens: Array<string>;
  /**
 * The same weights as small integers for the verifier (20/80 = [1, 4] in token order).
 */
vweights: Array<u32>;
  /**
 * Comet weights (7 decimals), e.g. [2_000_000, 8_000_000] for 20/80.
 */
weights: Array<i128>;
}


export interface AttackRun {
  after: i128;
  /**
 * The pool's balance of its first token before and after the run.
 */
before: i128;
  exploit: string;
  /**
 * True if the kit gave the attack its capital (twins only).
 */
funded: boolean;
}



export const CometKitError = {
  1: {message:"NotAnAttack"},
  2: {message:"NoRunsLeft"},
  3: {message:"BadSpec"}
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

export interface Client {
  /**
   * Construct and simulate a pairs transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  pairs: ({start, limit}: {start: u32, limit: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Array<Pair>>>

  /**
   * Construct and simulate a spawn transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A protected pool, registered in `registry` (the owner's kit) with `terms`.
   */
  spawn: ({owner, registry, spec, bounty_token, terms, salt}: {owner: string, registry: string, spec: PoolSpec, bounty_token: string, terms: Terms, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Spawned>>

  /**
   * Construct and simulate a attack transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Run the approved attack `attack` (a Wasm hash) for real against `pool`. Open to anyone.
   */
  attack: ({pool, attack}: {pool: string, attack: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<AttackRun>>

  /**
   * Construct and simulate a attacks transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  attacks: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Buffer>>>

  /**
   * Construct and simulate a capital transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  capital: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a runs_of transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Runs so far on a twin of this kit; `None` for any other pool.
   */
  runs_of: ({pool}: {pool: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<u32>>>

  /**
   * Construct and simulate a pair_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  pair_count: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a spawn_pair transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A protected pool and its twin, added to the pair list. The owner pays both pools' balances.
   */
  spawn_pair: ({owner, registry, spec, bounty_token, terms, salt}: {owner: string, registry: string, spec: PoolSpec, bounty_token: string, terms: Terms, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Pair>>

  /**
   * Construct and simulate a spawn_twin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * An unprotected twin: same code and spec, the owner is its controller, nothing registered.
   */
  spawn_twin: ({owner, spec, salt}: {owner: string, spec: PoolSpec, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {comet_wasm, verifier_wasm, attacks, capital}: {comet_wasm: Buffer, verifier_wasm: Buffer, attacks: Array<Buffer>, capital: i128},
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
    return ContractClient.deploy({comet_wasm, verifier_wasm, attacks, capital}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAABFBhaXIAAAACAAAAAAAAAAlwcm90ZWN0ZWQAAAAAAAfQAAAAB1NwYXduZWQAAAAAAAAAAAR0d2luAAAAEw==",
        "AAAAAQAAAAAAAAAAAAAAB1NwYXduZWQAAAAAAwAAAAAAAAAFZ3VhcmQAAAAAAAATAAAAAAAAAARwb29sAAAAEwAAAAAAAAAIdmVyaWZpZXIAAAAT",
        "AAAAAQAAAAAAAAAAAAAACFBvb2xTcGVjAAAABQAAAAAAAAAIYmFsYW5jZXMAAAPqAAAACwAAAAAAAAAIc3dhcF9mZWUAAAALAAAAAAAAAAZ0b2tlbnMAAAAAA+oAAAATAAAAVFRoZSBzYW1lIHdlaWdodHMgYXMgc21hbGwgaW50ZWdlcnMgZm9yIHRoZSB2ZXJpZmllciAoMjAvODAgPSBbMSwgNF0gaW4gdG9rZW4gb3JkZXIpLgAAAAh2d2VpZ2h0cwAAA+oAAAAEAAAAQkNvbWV0IHdlaWdodHMgKDcgZGVjaW1hbHMpLCBlLmcuIFsyXzAwMF8wMDAsIDhfMDAwXzAwMF0gZm9yIDIwLzgwLgAAAAAAB3dlaWdodHMAAAAD6gAAAAs=",
        "AAAAAQAAAAAAAAAAAAAACUF0dGFja1J1bgAAAAAAAAQAAAAAAAAABWFmdGVyAAAAAAAACwAAAD9UaGUgcG9vbCdzIGJhbGFuY2Ugb2YgaXRzIGZpcnN0IHRva2VuIGJlZm9yZSBhbmQgYWZ0ZXIgdGhlIHJ1bi4AAAAABmJlZm9yZQAAAAAACwAAAAAAAAAHZXhwbG9pdAAAAAATAAAAOVRydWUgaWYgdGhlIGtpdCBnYXZlIHRoZSBhdHRhY2sgaXRzIGNhcGl0YWwgKHR3aW5zIG9ubHkpLgAAAAAAAAZmdW5kZWQAAAAAAAE=",
        "AAAABQAAAAAAAAAAAAAACUF0dGFja1JhbgAAAAAAAAEAAAAKYXR0YWNrX3JhbgAAAAAABQAAAAAAAAAEcG9vbAAAABMAAAABAAAAAAAAAAdleHBsb2l0AAAAABMAAAAAAAAAAAAAAAZmdW5kZWQAAAAAAAEAAAAAAAAAAAAAAAZiZWZvcmUAAAAAAAsAAAAAAAAAAAAAAAVhZnRlcgAAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAC1BhaXJTcGF3bmVkAAAAAAEAAAAMcGFpcl9zcGF3bmVkAAAAAwAAAAAAAAAJcHJvdGVjdGVkAAAAAAAAEwAAAAEAAAAAAAAABHR3aW4AAAATAAAAAAAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAAAAAAI=",
        "AAAABAAAAAAAAAAAAAAADUNvbWV0S2l0RXJyb3IAAAAAAAADAAAAAAAAAAtOb3RBbkF0dGFjawAAAAABAAAAAAAAAApOb1J1bnNMZWZ0AAAAAAACAAAAAAAAAAdCYWRTcGVjAAAAAAM=",
        "AAAAAAAAAAAAAAAFcGFpcnMAAAAAAAACAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAARQYWly",
        "AAAAAAAAAEpBIHByb3RlY3RlZCBwb29sLCByZWdpc3RlcmVkIGluIGByZWdpc3RyeWAgKHRoZSBvd25lcidzIGtpdCkgd2l0aCBgdGVybXNgLgAAAAAABXNwYXduAAAAAAAABgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAABHNwZWMAAAfQAAAACFBvb2xTcGVjAAAAAAAAAAxib3VudHlfdG9rZW4AAAATAAAAAAAAAAV0ZXJtcwAAAAAAB9AAAAAFVGVybXMAAAAAAAAAAAAABHNhbHQAAAPuAAAAIAAAAAEAAAfQAAAAB1NwYXduZWQA",
        "AAAAAAAAAFdSdW4gdGhlIGFwcHJvdmVkIGF0dGFjayBgYXR0YWNrYCAoYSBXYXNtIGhhc2gpIGZvciByZWFsIGFnYWluc3QgYHBvb2xgLiBPcGVuIHRvIGFueW9uZS4AAAAABmF0dGFjawAAAAAAAgAAAAAAAAAEcG9vbAAAABMAAAAAAAAABmF0dGFjawAAAAAD7gAAACAAAAABAAAH0AAAAAlBdHRhY2tSdW4AAAA=",
        "AAAAAAAAAAAAAAAHYXR0YWNrcwAAAAAAAAAAAQAAA+oAAAPuAAAAIA==",
        "AAAAAAAAAAAAAAAHY2FwaXRhbAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAD1SdW5zIHNvIGZhciBvbiBhIHR3aW4gb2YgdGhpcyBraXQ7IGBOb25lYCBmb3IgYW55IG90aGVyIHBvb2wuAAAAAAAAB3J1bnNfb2YAAAAAAQAAAAAAAAAEcG9vbAAAABMAAAABAAAD6AAAAAQ=",
        "AAAAAAAAAAAAAAAKcGFpcl9jb3VudAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAAFtBIHByb3RlY3RlZCBwb29sIGFuZCBpdHMgdHdpbiwgYWRkZWQgdG8gdGhlIHBhaXIgbGlzdC4gVGhlIG93bmVyIHBheXMgYm90aCBwb29scycgYmFsYW5jZXMuAAAAAApzcGF3bl9wYWlyAAAAAAAGAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAEc3BlYwAAB9AAAAAIUG9vbFNwZWMAAAAAAAAADGJvdW50eV90b2tlbgAAABMAAAAAAAAABXRlcm1zAAAAAAAH0AAAAAVUZXJtcwAAAAAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAB9AAAAAEUGFpcg==",
        "AAAAAAAAAFlBbiB1bnByb3RlY3RlZCB0d2luOiBzYW1lIGNvZGUgYW5kIHNwZWMsIHRoZSBvd25lciBpcyBpdHMgY29udHJvbGxlciwgbm90aGluZyByZWdpc3RlcmVkLgAAAAAAAApzcGF3bl90d2luAAAAAAADAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAABHNwZWMAAAfQAAAACFBvb2xTcGVjAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAAEw==",
        "AAAAAAAAAGFgYXR0YWNrc2A6IFdhc20gaGFzaGVzIChhbHJlYWR5IHVwbG9hZGVkKSB0aGF0IGBhdHRhY2tgIG1heSBydW4uIGBjYXBpdGFsYDogd2hhdCBhIHR3aW4gcnVuIGdldHMuAAAAAAAADV9fY29uc3RydWN0b3IAAAAAAAAEAAAAAAAAAApjb21ldF93YXNtAAAAAAPuAAAAIAAAAAAAAAANdmVyaWZpZXJfd2FzbQAAAAAAA+4AAAAgAAAAAAAAAAdhdHRhY2tzAAAAA+oAAAPuAAAAIAAAAAAAAAAHY2FwaXRhbAAAAAALAAAAAA==",
        "AAAAAQAAALdXaGF0IGEgcHJvdG9jb2wgb2ZmZXJzIGZvciBvbmUgcG9vbC4gTG9zcyBpcyBtZWFzdXJlZCBpbiB0aGUgdmVyaWZpZXIncyB1bml0IChmb3IgQ29tZXQ6IGJhc2lzIHBvaW50cyBvZiBMUAp2YWx1ZSBwZXIgc2hhcmUpLCBzbyBgZnVsbF9hdF9icHNgIGFuZCBgbWluX2xvc3NfYnBzYCBhcmUgc2V0IGluIHRoYXQgdW5pdC4AAAAAAAAAAAVUZXJtcwAAAAAAAAkAAAA2TGVkZ2VycyBhbiBhcm0gc3RheXMgb3Blbi4gMS4uPTE3LDI4MCB3aGVuIGBib25kYCA+IDAuAAAAAAAKYXJtX3dpbmRvdwAAAAAABAAAAD9Cb25kIGEgZmluZGVyIHBvc3RzIHRvIGBhcm1gIChmcmVlemUgZmlyc3QpLiAwIGRpc2FibGVzIGFybWluZy4AAAAABGJvbmQAAAALAAAAU0VzY3Jvd2VkIGF0IGByZWdpc3RlcmAsIGluIGEgU3RlbGxhciBBc3NldCBDb250cmFjdCB0b2tlbi4gTUlOX0JPVU5UWS4uPU1BWF9CT1VOVFkuAAAAAAZib3VudHkAAAAAAAsAAAAvc2hhMjU2IG9mIHRoZSBwcm90b2NvbCdzIGJvdW50eSB0ZXJtcyBkb2N1bWVudC4AAAAACGRvY19oYXNoAAAD7gAAACAAAAA0V2hlcmUgdGhhdCBkb2N1bWVudCBpcyBwdWJsaXNoZWQuIEF0IG1vc3QgMjU2IGJ5dGVzLgAAAAdkb2NfdXJsAAAAABAAAAAyTG9zcyBhdCB3aGljaCB0aGUgd2hvbGUgYm91bnR5IGlzIHBhaWQuIDEuLj0xMDAwMC4AAAAAAAtmdWxsX2F0X2JwcwAAAAAEAAABLExlZGdlcnMgdGhlIHBvb2wgc3RheXMgZnJvemVuIGFmdGVyIGFuIGFybSBlbmRzIHdpdGggdGhlIGJvbmQgc2xhc2hlZCAoYSBjbGFpbSB0aGF0IHByb3ZlZCBub3RoaW5nLCBvciBubwpjbGFpbSBiZWZvcmUgdGhlIHdpbmRvdyBjbG9zZWQpOiB0aGUgcmV2ZWFsZWQgV2FzbSBtYXkgYmUgcHVibGljLiAwLi49MTcsMjgwOyAwIGxpZnRzIHRoZSBhcm0ncyBmcmVlemUgYXQKb25jZS4gVGhlIG93bmVyIG1heSByZWxlYXNlIHRoZSBob2xkIGF0IGFueSB0aW1lOyBhbnlvbmUgbWF5IGVuZCBpdCBhZnRlciB0aGVzZSBsZWRnZXJzLgAAAA1ncmFjZV9sZWRnZXJzAAAAAAAABAAAAD9TbWFsbGVzdCBsb3NzIHRoYXQgcGF5cy4gQXQgbGVhc3QgMTAgYW5kIGF0IG1vc3QgYGZ1bGxfYXRfYnBzYC4AAAAADG1pbl9sb3NzX2JwcwAAAAQAAAA/TGVkZ2VycyBiZXR3ZWVuIGByZXF1ZXN0X3dpdGhkcmF3YCBhbmQgYHdpdGhkcmF3YC4gMi4uPTUzNSw2ODAuAAAAAA5ub3RpY2VfbGVkZ2VycwAAAAAABA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    pairs: this.txFromJSON<Array<Pair>>,
        spawn: this.txFromJSON<Spawned>,
        attack: this.txFromJSON<AttackRun>,
        attacks: this.txFromJSON<Array<Buffer>>,
        capital: this.txFromJSON<i128>,
        runs_of: this.txFromJSON<Option<u32>>,
        pair_count: this.txFromJSON<u32>,
        spawn_pair: this.txFromJSON<Pair>,
        spawn_twin: this.txFromJSON<string>
  }
}