// Contract events of a transaction, decoded, and the Registry's events as typed objects (docs/API.md
// "Registry events"). Topic 0 is the event name; the topic fields follow; the data is a map keyed by field name.
import { StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { get, hashBytes } from "./util.js";
import { describeCode, type CodeInfo } from "./codes.js";

export type DecodedEvent = { contract: string; name: string; topics: any[]; data: any };

/** scValToNative, but never throws (an unknown value becomes its type name). */
export function nativeOf(v: xdr.ScVal): any {
  try {
    return scValToNative(v);
  } catch {
    return get(v, "type") ?? get(v, "switch")?.name ?? "?";
  }
}

/** A contracttype unit enum decoded by scValToNative is `["Armed"]`; return its name. */
const variant = (v: any) => (Array.isArray(v) ? String(v[0]) : typeof v === "object" && v && "tag" in v ? String(v.tag) : String(v));

/** Decode one ContractEvent XDR object. */
export function decodeEvent(e: any): DecodedEvent {
  const body = get(get(e, "body"), "v0");
  const topics = ((get(body, "topics") ?? []) as xdr.ScVal[]).map(nativeOf);
  const cid = get(e, "contractId");
  const contract = cid ? StrKey.encodeContract(hashBytes(cid) as any) : "";
  return { contract, name: String(topics[0] ?? ""), topics: topics.slice(1), data: nativeOf(get(body, "data")) };
}

/**
 * Contract events of a `getTransaction` response: RPC `events.contractEventsXdr` if present, else the
 * transaction meta (v4 per-operation events, v3 soroban meta). Failed transactions have none.
 */
export function decodeEvents(r: any): DecodedEvent[] {
  let evs: any[] = [];
  const ce = r?.events?.contractEventsXdr;
  if (Array.isArray(ce) && ce.length) evs = ce.flat();
  else {
    try {
      const meta = r?.resultMetaXdr;
      const v4 = get(meta, "v4");
      const v3 = get(meta, "v3");
      if (v4) evs = (get(v4, "operations") ?? []).flatMap((o: any) => get(o, "events") ?? []);
      else if (v3) evs = get(get(v3, "sorobanMeta"), "events") ?? [];
    } catch {
      evs = [];
    }
  }
  return evs.map(decodeEvent);
}

export type DiagnosticError = { kind: string; code: number | string; text: string; message?: string };

/**
 * Every error event in a transaction's (or a failed simulation's) diagnostic events, in order. Errors inside a
 * `try_call` the contract handled appear too (a claim's Sandbox code always does), so the LAST one is the error
 * that ended the transaction.
 */
export function diagnosticErrors(r: any): DiagnosticError[] {
  const diag: any[] = r?.diagnosticEventsXdr ?? r?.events?.diagnosticEventsXdr ?? [];
  const out: DiagnosticError[] = [];
  for (const d of diag) {
    const body = get(get(get(d, "event"), "body"), "v0");
    const topics = ((get(body, "topics") ?? []) as xdr.ScVal[]).map(nativeOf);
    if (topics[0] !== "error" || !topics[1] || typeof topics[1] !== "object" || !("code" in topics[1] || "value" in topics[1])) continue;
    const t = topics[1];
    const kind = String(t.type ?? "");
    const K = kind.charAt(0).toUpperCase() + kind.slice(1);
    const code = t.code ?? t.value;
    const data = nativeOf(get(body, "data"));
    const message = typeof data === "string" ? data : Array.isArray(data) && typeof data[0] === "string" ? `${data[0]}${data.length > 1 ? ` (${data.slice(1).map((x: any) => (typeof x === "object" ? "..." : String(x))).join(", ")})` : ""}` : undefined;
    out.push({ kind: K, code, text: `Error(${K}, #${code})`, message });
  }
  return out;
}

/** The error that ended a failed transaction, e.g. "Error(Contract, #14)", with its message if it has one. */
export function firstDiagnosticError(r: any): string | undefined {
  const all = diagnosticErrors(r);
  const last = all.at(-1);
  if (!last) return undefined;
  return last.kind === "Contract" || !last.message ? last.text : `${last.text} ${last.message}`;
}

// ---------- typed Registry events ----------

export type ClaimKind = "Inline" | "ByAddress" | "Armed";
/** RoleLost: the protocol took the Guard's role back while armed; the bond goes back to the finder. */
export type DisarmReason = "Proven" | "FoundBroken" | "PinChanged" | "Slashed" | "Expired" | "RoleLost" | "Unpaid" | "Superseded";

export type RegistryEvent =
  | { name: "claimed"; contract: string; pool: string; payee: string; kind: ClaimKind; code: number; lossBps: number; paid: bigint; frozen: boolean; freezeBlocks?: boolean; info: CodeInfo }
  | { name: "armed"; contract: string; pool: string; finder: string; hash: Uint8Array; until: number; bond: bigint }
  | { name: "disarmed"; contract: string; pool: string; reason: DisarmReason; bondTo: string; bond: bigint; unfrozen: boolean }
  | { name: "registered"; contract: string; pool: string; guard: string; verifier: string; token: string; terms: any; pins: any }
  | { name: "guard_deployed"; contract: string; target: string; guard: string; owner: string }
  | { name: "grace_held"; contract: string; pool: string; until: number }
  | { name: "pins_changed"; contract: string; pool: string; atLedger: number }
  | { name: "withdraw_requested"; contract: string; pool: string; atLedger: number }
  | { name: "withdrawn"; contract: string; pool: string; amount: bigint };

/** Turn a decoded event into a typed Registry event, or undefined if it is not one (pass `registry` to filter). */
export function parseRegistryEvent(e: DecodedEvent, registry?: string): RegistryEvent | undefined {
  if (registry && e.contract !== registry) return undefined;
  const d = e.data ?? {};
  const c = e.contract;
  switch (e.name) {
    case "claimed": {
      const code = Number(d.code);
      const ev: Extract<RegistryEvent, { name: "claimed" }> = { name: "claimed", contract: c, pool: e.topics[0], payee: e.topics[1], kind: variant(d.kind) as ClaimKind, code, lossBps: Number(d.loss_bps), paid: BigInt(d.paid), frozen: Boolean(d.frozen), info: describeCode(code) };
      // freeze_blocks: the freeze check, meaningful with loss_bps > 0; absent on events from before the check.
      if ("freeze_blocks" in d) ev.freezeBlocks = Boolean(d.freeze_blocks);
      return ev;
    }
    case "armed":
      return { name: "armed", contract: c, pool: e.topics[0], finder: e.topics[1], hash: d.hash, until: Number(d.until), bond: BigInt(d.bond) };
    case "disarmed":
      return { name: "disarmed", contract: c, pool: e.topics[0], reason: variant(d.reason) as DisarmReason, bondTo: d.bond_to, bond: BigInt(d.bond), unfrozen: Boolean(d.unfrozen) };
    case "registered":
      return { name: "registered", contract: c, pool: e.topics[0], guard: d.guard, verifier: d.verifier, token: d.token, terms: d.terms, pins: d.pins };
    case "guard_deployed":
      return { name: "guard_deployed", contract: c, target: e.topics[0], guard: d.guard, owner: d.owner };
    case "grace_held":
      return { name: "grace_held", contract: c, pool: e.topics[0], until: Number(d.until ?? d) };
    case "pins_changed":
      return { name: "pins_changed", contract: c, pool: e.topics[0], atLedger: Number(d.at_ledger) };
    case "withdraw_requested":
      return { name: "withdraw_requested", contract: c, pool: e.topics[0], atLedger: Number(d.at_ledger) };
    case "withdrawn":
      return { name: "withdrawn", contract: c, pool: e.topics[0], amount: BigInt(d.amount) };
    default:
      return undefined;
  }
}

/** All Registry events among `events`. */
export const registryEvents = (events: DecodedEvent[], registry?: string) =>
  events.map((e) => parseRegistryEvent(e, registry)).filter((e): e is RegistryEvent => !!e);

/** A SAC `transfer` event: topics [from, to, asset name], data amount (or `{amount}` with muxed memo). */
export function parseTransfer(e: DecodedEvent): { token: string; from: string; to: string; amount: bigint } | undefined {
  if (e.name !== "transfer") return undefined;
  const amount = typeof e.data === "object" && e.data !== null && "amount" in e.data ? e.data.amount : e.data;
  try {
    return { token: e.contract, from: e.topics[0], to: e.topics[1], amount: BigInt(amount) };
  } catch {
    return undefined;
  }
}
