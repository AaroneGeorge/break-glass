// Friendbot (testnet funding) with retry and exponential backoff. Browser-safe: uses `fetch`.
import { sleep } from "./util.js";

export class FriendbotBusyError extends Error {
  constructor(msg: string, public readonly status?: number) {
    super(msg);
  }
}

export type FriendbotOptions = {
  /** Attempts before giving up (default 6). */
  tries?: number;
  /** First wait, ms (default 1,500); doubles each retry up to `maxWaitMs`. */
  firstWaitMs?: number;
  maxWaitMs?: number;
  /** Called before each wait, so a page can say "Friendbot is busy". */
  onBusy?: (attempt: number, waitMs: number, why: string) => void;
  /** Injected fetch (tests). */
  fetch?: typeof fetch;
};

/**
 * Fund `pub` with Friendbot. An account that is already funded counts as success. Throws FriendbotBusyError
 * (with the last HTTP status, e.g. 429) after the last attempt.
 */
export async function friendbot(url: string, pub: string, o: FriendbotOptions = {}): Promise<{ attempts: number; alreadyFunded: boolean }> {
  const f = o.fetch ?? globalThis.fetch;
  const tries = o.tries ?? 6;
  let wait = o.firstWaitMs ?? 1500;
  let status: number | undefined;
  for (let attempt = 1; attempt <= tries; attempt++) {
    let why = "";
    try {
      const r = await f(`${url.replace(/\/$/, "")}/?addr=${encodeURIComponent(pub)}`);
      status = r.status;
      if (r.ok) return { attempts: attempt, alreadyFunded: false };
      const body = await r.text();
      if (r.status === 400 && /already|exist|createAccountAlreadyExist/i.test(body)) return { attempts: attempt, alreadyFunded: true };
      why = r.status === 429 ? "HTTP 429 (rate limited)" : `HTTP ${r.status}`;
    } catch (e: any) {
      why = String(e?.message ?? e);
    }
    if (attempt === tries) throw new FriendbotBusyError(`Friendbot is busy (${why}) after ${tries} tries`, status);
    o.onBusy?.(attempt, wait, why);
    await sleep(wait);
    wait = Math.min(wait * 2, o.maxWaitMs ?? 20_000);
  }
  throw new FriendbotBusyError("unreachable");
}
