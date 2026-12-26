// The recorded run shown at 0 s. It is bundled into the page at build time, so it needs no network call.
// Source, in order: the repo's deployments/canonical.json (track D3: the final code's dated canonical run), else
// src/data/recorded-e0.json (an E0 browser run on the spike's contracts, labelled as spike code).
import e0Recorded from "./data/recorded-e0.json";

export type RecordedRun = {
  code: string;
  codeNote: string;
  date: string;
  time?: string;
  explorer: string;
  pair: { protected: string; twin: string };
  twin: { before: number; after: number; thiefProfit: number; tx?: string };
  simulated?: { before: number; after: number };
  protected: { before: number; after: number; frozen: boolean };
  /** freezeBlocks: the freeze check (the same exploit run again against the frozen pool took nothing); absent on
   * records from before the check. bond: what the arm took and the claim gave back (stroops), from the claim's `disarmed` event. */
  /** armLedger: the ledger the arm (bond and freeze) landed in; ledger: the claim's. Absent on the E0 recording. */
  claim: { tx?: string; armTx?: string; armLedger?: number; ledger?: number; lossBps: number; paid: string; code?: number; frozen?: boolean; event?: any; bond?: string; freezeBlocks?: boolean };
  terms: { bountyXlm: number; bondXlm: number; fullAtBps: number };
  steal?: { tx?: string; error?: string; ledger?: number };
  waits?: { freezeToResultMs?: number };
};

// "@bg-canonical" is ../deployments (vite.config.ts), or the offline test's fixture folder in its own build.
const bundled = import.meta.glob("@bg-canonical/canonical.json", { eager: true, import: "default" }) as Record<string, any>;

const num = (v: any) => (v === undefined || v === null ? undefined : Number(v));
const pick = (o: any, ...names: string[]) => names.map((n) => n.split(".").reduce((v, k) => v?.[k], o)).find((v) => v !== undefined && v !== null);
/** Token amounts are 7-decimal integer strings (stroops; every integer string is read so), or display numbers. */
const amount = (v: any) => {
  const n = num(v);
  if (n === undefined) return undefined;
  return typeof v === "string" && /^-?\d+$/.test(v) ? n / 1e7 : n;
};

/**
 * Map track D3's canonical.json onto the page's shape. Its field names are not frozen yet; anything this cannot
 * read makes it fall back to the E0 recording rather than show a half-filled panel.
 */
export function normalizeCanonical(raw: any): RecordedRun | undefined {
  if (!raw) return undefined;
  const lossBps = num(pick(raw, "claim.lossBps", "claim.loss_bps", "claimed.loss_bps", "events.claimed.loss_bps"));
  const paid = pick(raw, "claim.paid", "claimed.paid", "events.claimed.paid");
  const twinAfter = amount(pick(raw, "twin.after", "balances.twin.after", "balances.twinAfter"));
  const protAfter = amount(pick(raw, "protected.after", "balances.protected.after", "balances.protectedAfter"));
  if (lossBps === undefined || paid === undefined || twinAfter === undefined || protAfter === undefined) return undefined;
  return {
    code: "final",
    codeNote: `final code${pick(raw, "commit") ? `, commit ${String(pick(raw, "commit")).slice(0, 8)}` : ""}`,
    date: String(pick(raw, "date", "runDate", "ranAt") ?? "").slice(0, 10),
    time: pick(raw, "time"),
    explorer: "https://stellar.expert/explorer/testnet",
    pair: { protected: pick(raw, "protected.pool", "pair.protected", "pool"), twin: pick(raw, "twin.pool", "pair.twin", "twin") },
    twin: {
      before: amount(pick(raw, "twin.before", "balances.twin.before")) ?? 1000,
      after: twinAfter,
      thiefProfit: amount(pick(raw, "twin.thiefProfit", "thief.profit")) ?? Number(((amount(pick(raw, "twin.before")) ?? 1000) - twinAfter).toFixed(2)),
      tx: pick(raw, "twin.tx", "hashes.twinAttack", "hashes.twin"),
    },
    simulated: raw.simulated && amount(raw.simulated.after) !== undefined ? { before: amount(raw.simulated.before) ?? 1000, after: amount(raw.simulated.after)! } : undefined,
    protected: { before: amount(pick(raw, "protected.before", "balances.protected.before")) ?? 1000, after: protAfter, frozen: pick(raw, "protected.frozen", "claim.frozen") !== false },
    claim: {
      tx: pick(raw, "claim.tx", "hashes.claim", "hashes.claimArmed"),
      armTx: pick(raw, "claim.armTx", "hashes.arm"),
      armLedger: num(pick(raw, "claim.armLedger", "arm.ledger")),
      ledger: num(pick(raw, "claim.ledger")),
      lossBps,
      paid: String(paid),
      code: num(pick(raw, "claim.code", "claimed.code")),
      frozen: pick(raw, "claim.frozen", "claimed.frozen"),
      event: pick(raw, "claim.event", "events.claimed"),
      bond: ((b) => (b === undefined ? undefined : String(b)))(pick(raw, "events.disarmed.bond", "claim.bond")),
      freezeBlocks: ((v) => (v === undefined ? undefined : Boolean(v)))(pick(raw, "claim.freezeBlocks", "events.claimed.freezeBlocks", "claimed.freeze_blocks")),
    },
    terms: { bountyXlm: num(pick(raw, "terms.bountyXlm")) ?? 50, bondXlm: num(pick(raw, "terms.bondXlm")) ?? 5, fullAtBps: num(pick(raw, "terms.fullAtBps", "terms.full_at_bps")) ?? 1000 },
    waits: raw.waits,
    steal: { tx: pick(raw, "steal.tx", "hashes.thief", "hashes.steal"), error: pick(raw, "steal.error") ?? "Error(Contract, #14)", ledger: num(pick(raw, "steal.ledger")) },
  };
}

export function recordedRun(): RecordedRun {
  const canonical = normalizeCanonical(Object.values(bundled)[0]);
  return canonical ?? (e0Recorded as unknown as RecordedRun);
}
