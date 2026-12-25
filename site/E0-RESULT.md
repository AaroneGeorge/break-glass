# E0: the browser path on testnet. Result: PASS (2 of 2 runs, 25 Dec 2026)

> History. E0 ran on the spike's round-3 contracts, whose ids are now superseded. The E0 page (`e0.html`,
> `src/e0.ts`, `tests/e0.spec.ts`) and `tools/e0-pairs.ts` were removed when the site moved to the SDK and the
> final deployment. They are in git history at `dff4d04`. The live smoke test (`tests/live.spec.ts`) now covers
> the same path.

**Question (card-r3 open check 1):** can a static web page, with no server and no wallet, do the whole Break Glass
flow on the public testnet? That means Friendbot, simulate, pad write bytes, arm, wait a ledger, claim and decode
the result.

**Answer: yes.** Both runs passed in real headless Chromium. They ran on the spike's round-3 contracts, against
`https://soroban-testnet.stellar.org` and `https://friendbot.stellar.org`. Each run took 37 s, keys included. From
"Freeze and claim" to the decoded result took **14.5 s and 13.9 s**. The budget is 30 s.

## What ran

- **Page:** `e0.html` + `src/e0.ts`, built by Vite to static files and served by `vite preview`. It uses only
  `src/chain.ts`, the same adapter as the live site, and `@stellar/stellar-sdk` 17.4.0 in the browser. No
  polyfills were needed.
- **Browser:** Playwright 1.66.1 with its Chromium (headless shell, revision 1260). The test is
  `tests/e0.spec.ts`; run it with `npx playwright test tests/e0.spec.ts`.
- **Contracts:** the spike's round-3 contracts.
  - Registry3 `CBIXTIOM…2LHJO`, Sandbox3 `CBLVJPQD…FPWS`, Launcher `CDDKA72R…GOZV`, Runner `CA3WGB6D…4SRR`.
  - Spare pairs: protected pool plus unprotected twin, made by `tools/e0-pairs.ts` (bg-owner key, CometKit spawn).
- **Keys:** two throwaway keys made in the page. Friendbot funded the finder. The finder created the thief with a
  plain `createAccount`, so one Friendbot call serves both keys.

## Measured waits (ms, in the browser)

| Step | Run 1 (11:38 UTC) | Run 2 (11:42 UTC) |
|---|---|---|
| Health (latest ledger + 4 instance entries) | 2,172 | 1,609 |
| Friendbot, finder | 4,794 | 7,654 |
| Create thief account (classic tx) | 4,381 | 2,863 |
| Pick an untouched pair (one `getLedgerEntries`, 8 keys) | 302 | 314 |
| **Click 1:** the August attack, for real, on the twin | 5,050 | 5,139 |
| **Click 2:** simulate the thief on the protected pool (before the freeze) | 1,281 | 1,004 |
| arm (bond, freeze) | 2,819 | 3,161 |
| Frozen probe (simulated swap: `Error(Contract, #14)`) | 1,303 | 614 |
| Wait one ledger | 5,798 | 5,302 |
| claim_armed, padded (simulate + `getLedgerEntries` + send + poll) | 3,275 | 3,854 |
| **Freeze and claim to the result, total** | **14,478** | **13,938** |
| **Click 3:** the thief sends the same attack on the frozen pool | 4,217 (fails on-chain, as it should) | 3,967 (fails on-chain) |

Polling interval: 500 ms. In Node the spike measured arm at 2.8 to 8.0 s and claim at 4.5 to 8.3 s. The
browser is in the same range.

## Results on-chain (spike code; dated history, never final-code evidence)

| | Run 1 | Run 2 |
|---|---|---|
| Twin attack (TUSDC 1,000 → 885.44, thief +114.56) | `637ea5b1…` | `119184889…` |
| arm | `c4888e17…` | `00c2a47e…` |
| claim_armed: `Paid(12.05 XLM, 241 bps, frozen)` | `e293e95e…` | `0c17ebe3…` |
| Thief's attempt on the frozen pool: failed, `Error(Contract, #14)` | `fd7a58d4…` | `a7469873…` |

Full hashes, step data and decoded events are in `e0/runs/` (run 2). Run 1's hashes are in the table above; its
log was printed to the console and not saved to a file.

## Checks

- **Write-byte pad in the browser:** needed and works. The claim simulated 1,640 write bytes; the pad added
  3,104 (padded to 4,744). This is the same rule as the spike (RESULTS rule 9, attack row 11).
- **Event decoding in the page:** works. The page reads `events.contractEventsXdr` from `getTransaction` and
  decodes `claimed {armed, code 100241, frozen, loss_bps 241, paid 120500000}`, `disarmed` and the two XLM
  `transfer` events (reward and bond back).
- **Comet's error in a failed transaction:** the public RPC returns `diagnosticEventsXdr` for failed
  transactions. The page reads `Error(Contract, #14)` out of them and shows it as Comet's own refusal.
- **"What the attack would do", visible:** before the freeze, the page simulates the thief's run against the
  protected pool. The simulation's `stateChanges` show the pool's TUSDC going 1,000 → 885.44, and nothing is
  sent. The site shows this beside the real pool's unchanged 1,000 (demo-clarity objection 1).
- **Does stellar.expert decode our event fields? Yes, after opening the operation row.** The testnet tx page shows
  the claim folded into one line. Clicking the chevron shows:
  - `Contract CBIX…LHJO raised event ["claimed"sym, pool, payee] with data {"armed": true, "code": 100241u32,
    "frozen": true, "loss_bps": 241u32, "paid": 120500000i128}`.
  - The whole call tree of the erased run: thaw, the Launcher deploy, every swap of the attack, `gulp`, the
    verifier's `reading` before (`398107170553`) and after (`388536770834`, `ok: false`), and refreeze.

  So the "invisible" attack is visible on the explorer as a call trace, and the loss figure can be checked by
  hand: 388536770834 / 398107170553 = 0.97596, a 2.40% loss. Screenshot and page text:
  `e0/explorer-0c17ebe3.png`, `.txt` (`tools/explorer-check.ts`). The site tells visitors to "open the operation
  row".
- **RPC history:** `getHealth` reports `ledgerRetentionWindow` 120,960 (about 7 days). The site therefore never
  needs RPC history for the recorded run.
- **TTL (side finding):** the spike's Runner and Launcher code entries were about 1,140 ledgers (about 1.6 h) from
  archival when E0 started. One `extendFootprintTtl` on 17 entries (instances and code) to 200,000 ledgers cost
  about 4.2 XLM in resource fee (`c2bfff45…`). Track D2's `deploy.sh` must extend everything the site touches,
  including the Launcher and Runner code.

## What E0 did not cover

- Generated TypeScript bindings. The page uses hand-written calls in `src/chain.ts`.
- Restoring an archived entry from the browser.
- Two visitors racing for the same pair. Handled in code: a random pick, an on-chain "untouched" check, and a retry
  on `#21 Armed`. Not exercised live.
- A Friendbot 429. The retry and backoff code exists, but it did not trigger in either run.
