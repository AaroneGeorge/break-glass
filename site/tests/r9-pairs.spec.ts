// Row 41a (run 9): the pure logic behind "a used pair is never offered". pairTaken decides when a refused arm or
// attack moves the page to another pair; pickFirst is the loop Chain.pickPair runs over the shuffled spare pairs
// (Chain.pickPair = shuffle, then pickFirst with readPair + untouched + not frozen as the check).
import { test, expect } from "@playwright/test";
import { pairTaken, pickFirst, takenReason } from "../src/pairs";
import { failLines, r9 } from "./r9-emit";

failLines(41, "site/tests/r9-pairs.spec.ts");

const TAKEN = [3, 21, 22, 23, 24, 29, 33];
const NOT_TAKEN = [14, 1002];

test("41a pairTaken: taken for 3, 21, 22, 23, 24, 29, 33 as code and as text; not for 14, 1002, a network error", () => {
  for (const c of TAKEN) {
    expect(pairTaken({ errorCode: c }), `code ${c}`).toBe(true);
    expect(pairTaken({ error: `HostError: Error(Contract, #${c})` }), `text #${c}`).toBe(true);
  }
  for (const c of NOT_TAKEN) {
    expect(pairTaken({ errorCode: c }), `code ${c}`).toBe(false);
    expect(pairTaken({ error: `HostError: Error(Contract, #${c})` }), `text #${c}`).toBe(false);
  }
  for (const e of ["Network Error", "Request failed with status code 503", "the testnet RPC did not answer within 30 s (simulateTransaction)", "timeout of 0ms exceeded"])
    expect(pairTaken({ error: e }), e).toBe(false);
  // The line the page shows for a refused arm says what happened, in plain words.
  expect(takenReason({ errorCode: 33 })).toMatch(/arm budget .* used up/);
  expect(takenReason({ error: "Error(Contract, #29)" })).toMatch(/already frozen/);
  r9(41, "41a-pairTaken", "PASS", "site/tests/r9-pairs.spec.ts", `${TAKEN.length} codes taken as code and text; 14, 1002, 4 network errors not`);
});

type P = { id: string };
const pairs: P[] = Array.from({ length: 30 }, (_, i) => ({ id: `pair-${i + 1}` }));

test("41a pickPair: nothing, in under 2 s, when every pair is used, every pair is frozen, or every read throws", async () => {
  const cases: [string, (p: P) => Promise<{ ok: boolean; state: string }>][] = [
    ["every pair used", async () => ({ ok: false, state: "used" })],
    ["every pair frozen", async () => ({ ok: false, state: "frozen" })],
    ["every read throws", async () => Promise.reject(new Error("Network Error"))],
  ];
  const notes: string[] = [];
  for (const [name, check] of cases) {
    const t0 = performance.now();
    const tried: string[] = [];
    const r = await pickFirst(pairs.slice(0, 12), check, { onTry: (p, ok) => (expect(ok).toBe(false), tried.push(p.id)) });
    const ms = performance.now() - t0;
    expect(r.found, name).toBeUndefined();
    expect(ms, name).toBeLessThan(2_000);
    if (name === "every read throws") {
      // A dead RPC: the pick stops after two reads that threw, and says so (the page then names the RPC, not "every pair used").
      expect(r.failed).toBe(r.tried);
      expect(r.tried).toBeLessThanOrEqual(2);
    } else expect(r.tried).toBe(12);
    notes.push(`${name}: none in ${ms.toFixed(1)} ms, ${r.tried} tried`);
  }
  // And the fresh one is found among used ones; a read that threw before it does not stop the pick.
  let n = 0;
  const r = await pickFirst(pairs, async (p) => {
    n++;
    if (n === 1) throw new Error("status code 503");
    return { ok: p.id === "pair-5", state: p.id };
  });
  expect(r.found?.pair.id).toBe("pair-5");
  r9(41, "41a-pickPair", "PASS", "site/tests/r9-pairs.spec.ts", notes.join("; "));
});
