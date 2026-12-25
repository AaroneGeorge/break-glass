// The write-byte pad (docs/API.md "Client rules found on testnet", rule 1; attack row 11).
//
// Simulation under-counts write bytes after a rolled-back frame. The host charges a write for EVERY read-write
// footprint entry that exists when the transaction ends, changed or not. In recording mode the rollback drops
// entries first loaded inside the failed frame, so simulation counts 0 bytes for them; on-chain the storage map
// is pre-filled from the footprint and they are counted. A claim built straight from simulation therefore passes
// simulation and fails on-chain ("operation byte-write resources exceeds amount specified").
//
// Fix: add the XDR size of every existing read-write entry, plus 8 bytes per entry (the LedgerEntry wrapper:
// last-modified ledger and extension), to `writeBytes`, and a small fee margin. Unused refundable fee is not
// charged, so the margin costs nothing when it is not needed.
import type { rpc, xdr } from "@stellar/stellar-sdk";
import { get } from "./util.js";

/** Per-entry overhead of a LedgerEntry over its data: lastModifiedLedgerSeq (4) + ext (4). */
export const ENTRY_OVERHEAD = 8;
/** Extra resource fee added with the pad, in stroops. */
export const PAD_FEE_MARGIN = 20_000n;

/** Bytes to add for these existing read-write entries (each `val` is the entry's LedgerEntryData). */
export function writePadFor(entries: { val: { toXDR(): Uint8Array | ArrayLike<number> } }[]): number {
  return entries.reduce((n, e) => n + e.val.toXDR().length + ENTRY_OVERHEAD, 0);
}

export type PadResult = {
  /** Write bytes the simulation declared. */
  simWriteBytes: number;
  /** Bytes added. 0 when the footprint has no existing read-write entry. */
  pad: number;
  /** Write bytes now declared. */
  writeBytes: number;
  /** Resource fee now declared (stroops). */
  resourceFee: bigint;
};

/** Anything with `getLedgerEntries` (an `rpc.Server`, or a test double). */
export type EntryReader = { getLedgerEntries(...keys: xdr.LedgerKey[]): Promise<{ entries: { val: any }[] }> };

/**
 * Pad a successful simulation in place, before `rpc.assembleTransaction`. Reads the read-write footprint's
 * entries from the network (one `getLedgerEntries` call). Returns what it changed.
 */
export async function padWriteBytes(sim: rpc.Api.SimulateTransactionSuccessResponse, reader: EntryReader, feeMargin = PAD_FEE_MARGIN): Promise<PadResult> {
  const data = sim.transactionData.build();
  const res = get(data, "resources");
  const simWriteBytes = Number(get(res, "writeBytes"));
  const rw: xdr.LedgerKey[] = get(get(res, "footprint"), "readWrite") ?? [];
  const unchanged = { simWriteBytes, pad: 0, writeBytes: simWriteBytes, resourceFee: BigInt(sim.minResourceFee) };
  if (!rw.length) return unchanged;
  const found = await reader.getLedgerEntries(...rw);
  const pad = writePadFor(found.entries);
  if (!pad) return unchanged;
  return applyPad(sim, pad, feeMargin);
}

/** Add `pad` write bytes and `feeMargin` stroops to a simulation (the pure half of padWriteBytes). */
export function applyPad(sim: rpc.Api.SimulateTransactionSuccessResponse, pad: number, feeMargin = PAD_FEE_MARGIN): PadResult {
  const res = get(sim.transactionData.build(), "resources");
  const simWriteBytes = Number(get(res, "writeBytes"));
  const writeBytes = simWriteBytes + pad;
  const resourceFee = BigInt(sim.minResourceFee) + feeMargin;
  sim.transactionData.setResources(Number(get(res, "instructions")), Number(get(res, "diskReadBytes")), writeBytes);
  sim.transactionData.setResourceFee(resourceFee);
  sim.minResourceFee = resourceFee.toString();
  return { simWriteBytes, pad, writeBytes, resourceFee };
}
