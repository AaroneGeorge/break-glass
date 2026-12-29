// Watch Break Glass events as they land: poll the RPC's getEvents and decode every Registry event and every Guard
// `freeze_held` for a set of pools (or for every pool of the deployment). Browser-safe: the RPC server, the clock
// and the output come from the caller; the webhook POST uses the global fetch.
//
// Registry events (contracts/registry/src/lib.rs, #[contractevent] names in snake_case; topic 1 is the pool, or the
// target for guard_deployed): armed, claimed, disarmed, grace_held, pins_changed, withdraw_requested, withdrawn,
// registered, guard_deployed. Guard event (contracts/guard/src/lib.rs): freeze_held, topic 1 the target (the pool),
// data `by` (FrozenBy: Nobody, Arm, Owner, FoundBroken, Proven, PinChanged, Grace). Events this file has never heard
// of are decoded generically (topic 0's symbol, the other topics, scValToNative of the data), so new ones print
// before the bindings know them.
//
// Filters: one per group of 5 Registries (an RPC allows 5 filters of 5 contract ids each). Guards are one per pool,
// too many for contract ids, so `freeze_held` is matched by its topic (by contract id only when every watched pool's
// Guard is known) and kept only when the emitting contract is the pool's Guard (known in advance, or checked once
// with `guardOf`): anyone can publish a `freeze_held` naming a pool it does not guard.
import { nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { describeCode } from "./codes.js";
import { nativeOf, parseRegistryEvent, type DecodedEvent } from "./events.js";
import { bytesToHex, sleep as defaultSleep } from "./util.js";

export const REGISTRY_EVENTS = ["armed", "claimed", "disarmed", "grace_held", "pins_changed", "withdraw_requested", "withdrawn", "registered", "guard_deployed"] as const;
export const GUARD_EVENTS = ["freeze_held"] as const;

/** Names of the topics after topic 0, per event; any other event's first topic is taken as the pool. */
const TOPIC_NAMES: Record<string, string[]> = {
  armed: ["pool", "finder"],
  claimed: ["pool", "payee"],
  guard_deployed: ["target"],
  freeze_held: ["target"],
};
/** i128 fields that are token amounts (stroops of the registration's token). */
export const AMOUNT_FIELDS = new Set(["bond", "paid", "amount", "escrow", "bounty"]);

export type WatchScope = {
  /** Registry contract ids to watch (every event they publish about a watched pool). */
  registries: string[];
  /** Pools to keep; undefined: every pool. */
  pools?: string[];
  /** Guards known in advance: guard id -> its pool. */
  guards?: Record<string, string>;
  /** The Guard of a pool's registration, to check a `freeze_held` from a Guard not known in advance. */
  guardOf?: (pool: string) => Promise<string | undefined>;
};

export type WatchedEvent = {
  /** Event name: topic 0's symbol, e.g. "armed", "freeze_held". */
  event: string;
  source: "registry" | "guard";
  /** The contract that published it (a Registry or a Guard). */
  contract: string;
  pool?: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  /** The RPC's event id (unique, ordered). */
  id: string;
  /** Explorer link to the transaction, if an explorer was given. */
  url?: string;
  /** Topics after topic 0 and the data's fields, JSON-safe: i128 as decimal strings, bytes as hex, unit enums as their name. */
  fields: Record<string, unknown>;
};

/** A unit enum decoded by scValToNative is `["Arm"]`: its name. Bytes as hex, bigints as strings, maps recursively. */
export function jsonSafe(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Uint8Array) return bytesToHex(v);
  if (Array.isArray(v)) return v.length === 1 && typeof v[0] === "string" ? v[0] : v.map(jsonSafe);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonSafe(x)]));
  return v;
}

const scv = (v: xdr.ScVal | string): xdr.ScVal => (typeof v === "string" ? xdr.ScVal.fromXDR(v, "base64") : v);

/** One getEvents entry (parsed by the SDK, or raw with base64 XDR) as the SDK's DecodedEvent. */
export function decodeRpcEvent(e: rpc.Api.EventResponse | rpc.Api.RawEventResponse): DecodedEvent {
  const topics = ((e.topic ?? []) as (xdr.ScVal | string)[]).map((t) => nativeOf(scv(t)));
  const cid: any = e.contractId;
  const contract = typeof cid === "string" ? cid : cid?.contractId?.() ?? String(cid ?? "");
  return { contract, name: String(topics[0] ?? ""), topics: topics.slice(1), data: nativeOf(scv(e.value as any)) };
}

/** Topics after topic 0 by name, and the data's fields (a map) or `data` (anything else). */
export function fieldsOf(d: DecodedEvent): Record<string, unknown> {
  const names = TOPIC_NAMES[d.name] ?? ["pool"];
  const f: Record<string, unknown> = {};
  d.topics.forEach((t, i) => (f[names[i] ?? `topic${i + 1}`] = jsonSafe(t)));
  const data = d.data;
  if (data && typeof data === "object" && !Array.isArray(data) && !(data instanceof Uint8Array)) Object.assign(f, jsonSafe(data) as object);
  else if (data !== undefined && data !== null) f.data = jsonSafe(data);
  // The SDK's typed decoder: a claimed event's code named from the code table.
  const typed = parseRegistryEvent(d);
  if (typed?.name === "claimed") f.result = describeCode(typed.code).name;
  return f;
}

/**
 * Keep an event if it is a Registry's (about a watched pool) or a watched pool's Guard's `freeze_held`; undefined
 * otherwise. `known` caches guard -> pool answers from `guardOf`.
 */
export async function classify(
  e: rpc.Api.EventResponse | rpc.Api.RawEventResponse,
  scope: WatchScope,
  o: { explorer?: string; known?: Map<string, string | null> } = {},
): Promise<WatchedEvent | undefined> {
  const d = decodeRpcEvent(e);
  const pools = scope.pools ? new Set(scope.pools) : undefined;
  const pool = typeof d.topics[0] === "string" ? d.topics[0] : undefined;
  let source: WatchedEvent["source"];
  if (scope.registries.includes(d.contract)) {
    if (pools && (!pool || !pools.has(pool))) return undefined;
    source = "registry";
  } else if ((GUARD_EVENTS as readonly string[]).includes(d.name)) {
    if (!pool || (pools && !pools.has(pool))) return undefined;
    if (!(await isGuardOf(d.contract, pool, scope, o.known))) return undefined;
    source = "guard";
  } else return undefined;
  return {
    event: d.name,
    source,
    contract: d.contract,
    pool,
    ledger: e.ledger,
    ledgerClosedAt: e.ledgerClosedAt,
    txHash: e.txHash,
    id: e.id,
    url: o.explorer ? `${o.explorer.replace(/\/$/, "")}/tx/${e.txHash}` : undefined,
    fields: fieldsOf(d),
  };
}

async function isGuardOf(guard: string, pool: string, scope: WatchScope, known = new Map<string, string | null>()): Promise<boolean> {
  if (scope.guards?.[guard] !== undefined) return scope.guards[guard] === pool;
  const k = `${guard}:${pool}`;
  if (!known.has(k)) {
    let g: string | undefined;
    try {
      g = await scope.guardOf?.(pool);
    } catch {
      return false; // not cached: asked again on the next event
    }
    known.set(k, g ?? null);
  }
  return known.get(k) === guard;
}

const symXdr = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
const addrXdr = (a: string) => nativeToScVal(a, { type: "address" }).toXDR("base64");

/** The getEvents filters for a scope: at most 5 filters of at most 5 contract ids. */
export function eventFilters(scope: WatchScope): rpc.Api.EventFilter[] {
  const regs = [...new Set(scope.registries)];
  const filters: rpc.Api.EventFilter[] = [];
  for (let i = 0; i < regs.length; i += 5) filters.push({ type: "contract", contractIds: regs.slice(i, i + 5) });
  const freeze = symXdr("freeze_held");
  const guards = scope.pools && scope.guards ? Object.entries(scope.guards).filter(([, p]) => scope.pools!.includes(p)).map(([g]) => g) : [];
  const allGuardsKnown = !!scope.pools && scope.pools.every((p) => guards.some((g) => scope.guards![g] === p));
  if (allGuardsKnown && guards.length <= 5 * (5 - filters.length)) {
    for (let i = 0; i < guards.length; i += 5) filters.push({ type: "contract", contractIds: guards.slice(i, i + 5), topics: [[freeze, "*"]] });
  } else if (scope.pools && scope.pools.length <= 5 - filters.length) {
    // Few pools, Guards unknown: match the pool in topic 1, from any contract (checked against the Guard client-side).
    for (const p of scope.pools) filters.push({ type: "contract", topics: [[freeze, addrXdr(p)]] });
  } else filters.push({ type: "contract", topics: [[freeze, "*"]] });
  if (filters.length > 5) throw new Error(`watch: ${regs.length} registries need ${filters.length} RPC filters; the RPC allows 5`);
  return filters;
}

/** The ledger a getEvents cursor points at (its TOID's high 32 bits), if it parses. */
export function cursorLedger(cursor: string | undefined): number | undefined {
  const m = /^(\d+)-\d+$/.exec(cursor ?? "");
  return m ? Number(BigInt(m[1]) >> 32n) : undefined;
}

/** "startLedger must be within the ledger range: 6320644 - 6441603" -> the range the RPC keeps. */
export function retentionRange(e: unknown): { oldest: number; latest: number } | undefined {
  const msg = String((e as any)?.message ?? (e as any)?.response?.data?.error?.message ?? e ?? "");
  const m = /ledger range:?\s*(\d+)\s*-\s*(\d+)/i.exec(msg);
  return m ? { oldest: Number(m[1]), latest: Number(m[2]) } : undefined;
}

export type WatchOptions = {
  server: Pick<rpc.Server, "getEvents" | "getLatestLedger">;
  scope: WatchScope;
  /** First ledger to read; default: the latest minus `backfill`. */
  from?: number;
  /** Ledgers before the latest to start from when `from` is not given (default 60, about 5 minutes). */
  backfill?: number;
  /** Poll interval once caught up, ms (default 5000). */
  intervalMs?: number;
  /** Read up to the latest ledger once, then return. */
  once?: boolean;
  /** Events per getEvents page (default 100). */
  limit?: number;
  explorer?: string;
  onEvent: (e: WatchedEvent) => void | Promise<void>;
  /** Progress and problems (retention, RPC errors), one line each. */
  onNote?: (msg: string) => void;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Poll getEvents until `signal` aborts (or, with `once`, until caught up with the latest ledger). Pages through
 * with the RPC's cursor (a page may scan only part of the range and come back empty: keep going while the cursor is
 * behind the latest ledger). A start before what the RPC keeps moves to its oldest ledger, with a note; transient
 * RPC errors are retried with backoff, never fatal. Returns the cursor and how many events were passed on.
 */
export async function watchEvents(o: WatchOptions): Promise<{ cursor?: string; events: number; lastLedger?: number }> {
  const sleep = o.sleep ?? defaultSleep;
  const note = o.onNote ?? (() => {});
  const limit = o.limit ?? 100;
  const filters = eventFilters(o.scope);
  const known = new Map<string, string | null>();
  const seen = new Set<string>();
  let start = o.from;
  let cursor: string | undefined;
  let count = 0;
  let errors = 0;
  let lastLedger: number | undefined;
  const stopped = () => o.signal?.aborted === true;
  while (!stopped()) {
    let page: rpc.Api.GetEventsResponse;
    try {
      if (start === undefined) start = Math.max(1, (await o.server.getLatestLedger()).sequence - (o.backfill ?? 60));
      page = cursor ? await o.server.getEvents({ cursor, filters, limit }) : await o.server.getEvents({ startLedger: start, filters, limit });
      errors = 0;
    } catch (e: any) {
      const r = retentionRange(e);
      if (r && !cursor && start !== undefined && start < r.oldest) {
        note(`events before ledger ${r.oldest} are no longer kept by this RPC (it keeps ledgers ${r.oldest} to ${r.latest}); starting at ${r.oldest}`);
        start = r.oldest;
        continue;
      }
      if (r && !cursor && start !== undefined && start > r.latest) {
        if (o.once) {
          note(`ledger ${start} is not closed yet (latest ${r.latest}); nothing to read`);
          break;
        }
        await sleep(o.intervalMs ?? 5000);
        continue;
      }
      if (r && cursor) {
        // The cursor fell out of the RPC's window (a long pause): go on from the oldest ledger it keeps.
        note(`the cursor is older than this RPC keeps (ledgers ${r.oldest} to ${r.latest}); going on from ${r.oldest}`);
        cursor = undefined;
        start = r.oldest;
        continue;
      }
      errors++;
      const wait = Math.min(60_000, 1000 * 2 ** Math.min(errors - 1, 6));
      note(`RPC error (${String(e?.message ?? e).split("\n")[0].slice(0, 160)}); retrying in ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      continue;
    }
    for (const ev of page.events) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      if (seen.size > 10_000) seen.delete(seen.values().next().value!);
      const w = await classify(ev, o.scope, { explorer: o.explorer, known });
      if (w) {
        count++;
        await o.onEvent(w);
      }
    }
    if (page.cursor) cursor = page.cursor;
    lastLedger = page.latestLedger;
    const at = cursorLedger(cursor);
    const caughtUp = page.events.length < limit && (at === undefined || at >= page.latestLedger);
    if (!caughtUp) continue;
    if (o.once) break;
    await sleep(o.intervalMs ?? 5000);
  }
  return { cursor, events: count, lastLedger };
}

/** One line for people: "ledger 123 armed pool C...: finder G..., until 130, bond 5 (tx abc...)". */
export function formatEvent(e: WatchedEvent, opts: { decimals?: number } = {}): string {
  const dec = opts.decimals ?? 7;
  const show = (k: string, v: unknown) => {
    if (AMOUNT_FIELDS.has(k) && typeof v === "string" && /^-?\d+$/.test(v)) {
      const n = BigInt(v);
      const neg = n < 0n;
      const a = neg ? -n : n;
      const s = `${a / 10n ** BigInt(dec)}.${(a % 10n ** BigInt(dec)).toString().padStart(dec, "0")}`.replace(/\.?0+$/, "");
      return `${neg ? "-" : ""}${s}`;
    }
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  };
  const rest = Object.entries(e.fields)
    .filter(([k]) => k !== "pool" && k !== "target")
    .map(([k, v]) => `${k} ${show(k, v)}`)
    .join(", ");
  return `ledger ${e.ledger} ${e.event}${e.source === "guard" ? " (guard)" : ""} ${e.pool ?? "?"}${rest ? `: ${rest}` : ""} (tx ${e.txHash}${e.url ? ` ${e.url}` : ""})`;
}

/** What the webhook receives: the event as JSON. */
export const webhookBody = (e: WatchedEvent) => ({ event: e.event, pool: e.pool, ledger: e.ledger, ledgerClosedAt: e.ledgerClosedAt, txHash: e.txHash, explorer: e.url, contract: e.contract, source: e.source, id: e.id, fields: e.fields });

/** POST the event to `url` as JSON, retried 3 times; returns the error text instead of throwing. */
export async function postWebhook(url: string, e: WatchedEvent, o: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; tries?: number } = {}): Promise<string | undefined> {
  const f = o.fetch ?? fetch;
  const sleep = o.sleep ?? defaultSleep;
  let err = "";
  for (let i = 0; i < (o.tries ?? 3); i++) {
    try {
      const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(webhookBody(e)) });
      if (r.ok) return undefined;
      err = `HTTP ${r.status}`;
    } catch (x: any) {
      err = String(x?.message ?? x);
    }
    await sleep(500 * 2 ** i);
  }
  return err;
}
