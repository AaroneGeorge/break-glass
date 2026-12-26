// The record scripts/bg-canonical.ts writes to deployments/canonical.json, built from what the run measured.
//
// The site bundles that file and reads it with site/src/recorded.ts (`normalizeCanonical` -> `RecordedRun`), so the
// fields the page shows have the RecordedRun names and these units:
//   - every token amount and the payout: a 7-decimal integer string (stroops), e.g. paid "120500000" = 12.05 XLM.
//     recorded.ts reads amounts with `amount()` (every integer string is stroops) and main.ts divides
//     claim.paid by 1e7;
//   - loss in basis points (number), waits in milliseconds (number), date as an ISO time, time as "HH:MM UTC".
// `simulated` is what the attack would have done to the protected pool (the thief's run simulated before the
// freeze, nothing sent): the page's "1,000 -> 885.44" explanation. Display copies (paidXlm and friends) are for
// people reading the file and the README; the page does not use them.
import { units } from "../util.js";

export type CanonicalInputs = {
  date: Date;
  commit?: string;
  network: string;
  explorer: string;
  registry: string;
  deploymentDate?: string;
  pair: { protected: string; twin: string; guard?: string; verifier?: string };
  wasm: { exploit?: string; sha256?: string; comet?: string };
  terms: { bountyXlm: number; bondXlm: number; fullAtBps: number; minLossBps?: number; armWindow?: number };
  /** Twin TUSDC before and after the real attack, TBLND after, and the thief's TUSDC gain. */
  twin: { before: bigint; after: bigint; tblnd: bigint; thiefProfit: bigint; tx: string };
  /** The thief's run on the protected pool, simulated before the freeze: its TUSDC before and after. `source` is
   *  "simulation", or "twin" when the RPC gave no state changes (the twin is the same pool, attacked for real). */
  simulated?: { before: bigint; after: bigint; source: "simulation" | "twin" };
  probe: { raw: number | string; lossBps: number };
  protected: { before: bigint; after: bigint; afterThief: bigint; tblndBefore: bigint; tblndAfter: bigint; frozen: boolean };
  /** `freezeBlocks`: the claim's freeze check (the same attack against the frozen pool took nothing). */
  claim: { armTx: string; armLedger?: number; tx: string; ledger?: number; lossBps: number; paid: bigint; code?: number; frozen: boolean; freezeBlocks?: boolean; text: string; writeBytes?: unknown; fees: bigint; event?: unknown };
  /** The thief's held run as sent; `resigned`: its time bound had passed, so the same run was signed again. */
  steal: { tx?: string; ledger?: number; error?: string; detail?: string; resigned?: boolean };
  events?: unknown;
  waits: { freezeToResultMs: number };
  checks: Record<string, boolean>;
};

const s = (v: bigint) => v.toString();
const hhmm = (d: Date) => `${d.toISOString().slice(11, 16)} UTC`;

export function canonicalRecord(i: CanonicalInputs) {
  const url = (h?: string) => (h ? `${i.explorer}/tx/${h}` : undefined);
  return {
    about:
      "The canonical Break Glass run on Stellar testnet: the August Comet attack drains an unprotected twin, and the same attack on the protected pool is frozen first and paid by the size of its loss. Token amounts and the payout are 7-decimal integer strings (stroops; *Xlm and *Display fields repeat them in display units); every hash links to stellar.expert.",
    date: i.date.toISOString(),
    time: hhmm(i.date),
    commit: i.commit,
    network: i.network,
    explorer: i.explorer,
    registry: i.registry,
    deploymentDate: i.deploymentDate,
    pair: i.pair,
    wasm: i.wasm,
    terms: i.terms,
    twin: {
      pool: i.pair.twin,
      before: s(i.twin.before),
      after: s(i.twin.after),
      thiefProfit: s(i.twin.thiefProfit),
      tblnd: s(i.twin.tblnd),
      tx: i.twin.tx,
      url: url(i.twin.tx),
      display: { before: units(i.twin.before), after: units(i.twin.after), thiefProfit: units(i.twin.thiefProfit) },
    },
    simulated: i.simulated ? { before: s(i.simulated.before), after: s(i.simulated.after), source: i.simulated.source, display: { before: units(i.simulated.before), after: units(i.simulated.after) } } : undefined,
    probe: i.probe,
    protected: {
      pool: i.pair.protected,
      before: s(i.protected.before),
      after: s(i.protected.after),
      afterThief: s(i.protected.afterThief),
      tblndBefore: s(i.protected.tblndBefore),
      tblndAfter: s(i.protected.tblndAfter),
      frozen: i.protected.frozen,
      display: { before: units(i.protected.before), after: units(i.protected.after) },
    },
    claim: {
      armTx: i.claim.armTx,
      armUrl: url(i.claim.armTx),
      armLedger: i.claim.armLedger,
      tx: i.claim.tx,
      url: url(i.claim.tx),
      ledger: i.claim.ledger,
      lossBps: i.claim.lossBps,
      paid: s(i.claim.paid),
      paidXlm: units(i.claim.paid),
      code: i.claim.code,
      frozen: i.claim.frozen,
      freezeBlocks: i.claim.freezeBlocks,
      text: i.claim.text,
      writeBytes: i.claim.writeBytes,
      feeXlm: units(i.claim.fees),
      event: i.claim.event,
    },
    steal: { tx: i.steal.tx, url: url(i.steal.tx), ledger: i.steal.ledger, error: i.steal.error, detail: i.steal.detail, resigned: i.steal.resigned ?? false },
    events: i.events,
    hashes: { twin: i.twin.tx, arm: i.claim.armTx, claim: i.claim.tx, steal: i.steal.tx },
    waits: i.waits,
    checks: i.checks,
  };
}

export type CanonicalRecord = ReturnType<typeof canonicalRecord>;

/**
 * What the site needs from the record, checked the way site/src/recorded.ts reads it. Returns the problems; empty
 * means every field the first screen shows is there and in the unit the page expects.
 */
export function recordedShapeProblems(r: any): string[] {
  const bad: string[] = [];
  const stroops = (path: string) => {
    const v = path.split(".").reduce((o, k) => o?.[k], r);
    // recorded.ts treats every integer string as stroops; a decimal string or a number would be read as XLM.
    if (typeof v !== "string" || !/^\d+$/.test(v)) bad.push(`${path} must be a stroops integer string (got ${JSON.stringify(v)})`);
  };
  for (const p of ["claim.paid", "twin.before", "twin.after", "twin.thiefProfit", "protected.before", "protected.after", "simulated.before", "simulated.after"]) stroops(p);
  if (!Number.isInteger(r?.claim?.lossBps) || r.claim.lossBps <= 0) bad.push("claim.lossBps must be a positive integer");
  if (!(r?.waits?.freezeToResultMs > 0)) bad.push("waits.freezeToResultMs must be a positive number of ms");
  for (const p of ["claim.tx", "claim.armTx", "twin.tx", "steal.tx", "pair.protected", "pair.twin", "date", "commit"]) {
    if (typeof p.split(".").reduce((o: any, k) => o?.[k], r) !== "string") bad.push(`${p} missing`);
  }
  for (const p of ["terms.bountyXlm", "terms.bondXlm", "terms.fullAtBps"]) if (typeof p.split(".").reduce((o: any, k) => o?.[k], r) !== "number") bad.push(`${p} missing`);
  if (r?.claim?.frozen !== true || r?.protected?.frozen !== true) bad.push("claim.frozen and protected.frozen must be true");
  return bad;
}
