// Which failures mean that someone else used a spare pair first, so the page moves to a fresh one. Kept apart from
// main.ts so the offline tests can check it without a browser.

/**
 * Registry codes that mean the pair is no longer fresh: 3 already registered (or paid), 21 Armed (another arm is
 * open), 22 NotArmed, 23 ArmCooldown, 24 ArmExpired, 29 Frozen (`arm` on a pool frozen by anyone: an owner hold or a
 * grace hold after someone else's arm), 33 ArmBudget (other arms used up the pool's budget for the period).
 */
export const PAIR_TAKEN_CODES = [3, 21, 22, 23, 24, 29, 33] as const;

/** True when a failed transaction says that someone else used this pair first. */
export function pairTaken(r: { error?: string; errorCode?: number }): boolean {
  if ((PAIR_TAKEN_CODES as readonly number[]).includes(r.errorCode ?? -1)) return true;
  return /#(3|21|22|23|24|29|33)\b|ExistingValue|already exists/.test(r.error ?? "");
}

/** What a pick found: the first fresh candidate, and how many reads were made and how many of them threw. */
export type Pick<P, S> = { found?: { pair: P; state: S }; tried: number; failed: number; lastError?: string };

/**
 * Check candidates in order and return the first that `check` calls fresh. A read that throws counts as not fresh;
 * after `maxFailedInARow` reads in a row that threw, the RPC is taken as not answering and the pick stops, so a
 * dead RPC does not cost one timeout per spare pair.
 */
export async function pickFirst<P, S>(
  candidates: P[],
  check: (p: P) => Promise<{ ok: boolean; state: S }>,
  o: { onTry?: (p: P, ok: boolean) => void; maxFailedInARow?: number } = {},
): Promise<Pick<P, S>> {
  const out: Pick<P, S> = { tried: 0, failed: 0 };
  let inARow = 0;
  for (const p of candidates) {
    out.tried++;
    try {
      const r = await check(p);
      inARow = 0;
      o.onTry?.(p, r.ok);
      if (r.ok) return { ...out, found: { pair: p, state: r.state } };
    } catch (e: any) {
      out.failed++;
      out.lastError = String(e?.message ?? e);
      o.onTry?.(p, false);
      if (++inARow >= (o.maxFailedInARow ?? 2)) break;
    }
  }
  return out;
}

/** The plain reason a refused arm or attack gives for moving to another pair. */
export function takenReason(r: { error?: string; errorCode?: number }): string {
  const code = r.errorCode ?? Number(/#(\d+)\b/.exec(r.error ?? "")?.[1]);
  if (code === 33) return "That pool's arm budget for the day is used up (#33 ArmBudget), so it cannot be frozen again yet.";
  if (code === 29) return "That pool is already frozen (#29 Frozen).";
  if (code === 21) return "Someone else just froze that pool (#21 Armed).";
  if (code === 3) return "Someone else already used that pool.";
  return "Someone else just used that pool.";
}
