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
