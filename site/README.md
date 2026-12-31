# Break Glass site

Static pages: no server, no stored secret, no wallet.

- **The docs** (`index.html` at the root, and one folder per page: `quick-start/`, `install/`, `protect/`, `report/`,
  `sdk/`, `cli/`, `contracts/`, `security/`): how to use the SDK and the CLI. Plain HTML; `tools/docs-layout.ts` (a
  Vite plugin) adds the shared top bar, sidebar, "On this page" list and previous/next links at build time, and
  `src/docs/docs.ts` adds the copy buttons and the mobile menu. System fonts; the logo uses Space Grotesk.
- **The playground** (`demo/index.html`, served at `/demo/`): the live demo described below.

The playground's recorded run is on screen at 0 s and needs no network;
"Watch the 15 s recorded replay", the black button under the headline, animates it again in about 15 s, still with
no network call. The buttons on the two cards ("Run live on testnet", "Freeze and claim, live", "Now try to steal
it") run the same three steps live; "Run it live on testnet →" goes to the panel that makes the throwaway keys.
Fonts: Space Grotesk and JetBrains Mono (both SIL OFL 1.1, from @fontsource), served from the page's own origin.
"Try it live" runs the same three steps on Stellar testnet with throwaway keys made in the visitor's browser.

## Run it locally

```
cd site
npm ci
npm run dev          # http://127.0.0.1:5173/break-glass/ (the docs; the playground is /break-glass/demo/)
npm run build        # static files in dist/
npm run preview      # serves dist/ at http://127.0.0.1:4173/break-glass/, as GitHub Pages does (playground: demo/)
```

Node 22.18 or newer. `../sdk` and `../bindings` are compiled from source by Vite, so they need no build step. The first test run needs `npx playwright install chromium-headless-shell`.

## Tests

```
npx playwright test tests/offline.spec.ts   # recorded page and its replay with every external request blocked (about 20 s)
npx playwright test tests/live.spec.ts      # the live path on public testnet: 3 clicks, freeze-and-claim ≤ 30 s
npx playwright test tests/own.spec.ts       # "Make my own pair", and the fallback when no spare pair is fresh
```

Each `live.spec.ts` run uses up one spare pool pair; `own.spec.ts` uses none (it makes its own pairs, see
`E1-O2-RESULT.md`). Both tests build first and run against `vite preview`, so
they run under the same Content-Security-Policy as production (the `<meta>` of each page, from `csp.txt`). A CSP violation or page error
fails the test. Live results are saved to `smoke-runs/`. E0 (history, spike contracts) is in `E0-RESULT.md` and
`e0/`.

## Where the ids come from

- `src/chain.ts`: a thin adapter over the browser-safe SDK (`../sdk`, imported as `@break-glass/sdk`). The SDK
  does the retrying RPC, simulation, write-byte pad, arm, claim, event and outcome decoding, and the health check.
  The adapter adds three things: picking an untouched spare pair, making a fresh pair from the visitor's own
  throwaway keys (`makeOwnPair`), and the thief's attempt, prepared before the freeze and sent after it.
- `src/config.ts`: bundles `../deployments/testnet.json` (written by `deploy.sh`) at build time. Without that file
  the page shows only the recorded run.
- `src/recorded.ts`: bundles `../deployments/canonical.json` (the final code's canonical run: 26 Dec 2026 02:55
  UTC, commit `b731b492`) if it exists and can be read. Without it, it falls back to `src/data/recorded-e0.json`, the
  E0 browser run of 25 Dec on the spike's contracts, labelled "spike code" (kept as history). The swap needs only a
  rebuild.
- Each spare pair needs:
  - `protected` and `twin`, two Comet pools with the same balances;
  - `twinSalt`, a Runner salt whose deploy address holds 2,000 TUSDC for the real attack;
  - `stealSalt`, a second funded salt for the thief's attempt on the frozen pool.

  The page picks a pair at random and checks on-chain that it is untouched and not frozen. If someone else takes
  the pair at the same moment (`#21 Armed`, `#29 Frozen`, `#33 ArmBudget` and the like; `src/pairs.ts`), it moves
  to the next pair. When none is fresh, or the visitor presses
  "Make my own pair", the visitor's keys make one through the deployed KitFactory and CometKit (`E1-O2-RESULT.md`).
  `?pairs=none` behaves as if every spare pair were used.
- The "Works with OpenZeppelin Pausable and AccessControl" section of `demo/index.html`: static links copied from
  `../deployments/evidence/oz-vault-2026-12-26.json` (pair oz-1) and `oz-role-2026-12-26.json` (pair role-1). The
  offline test compares them with those files.
- `src/races.ts`: the recorded trials for the "Why freeze first" panel, on the final contracts, both from
  `../deployments/evidence/race-2026-12-26.json`: the baseline (a plain sealed claim with no arm, a true race; thief
  8 of 16, labelled as an upper bound for a copier who reacts with one transaction) and freeze first (the thief meets
  a frozen pool; finder 16 of 16). The 25 Dec file's 11 of 16 is named in the panel's note.
- The result card's "Freeze check" line: the claim's `freeze_blocks` (the same attack run again against the frozen
  pool), from the claim's outcome live, or from `claim.freezeBlocks` in a canonical record.

## Hosting (GitHub Pages)

`.github/workflows/pages.yml` builds `site/` and deploys `dist/` to GitHub Pages on every push to `main` (or by hand,
from the Actions tab): https://aaronegeorge.github.io/break-glass/, the playground at `/break-glass/demo/`. Vite's
`base` is `/break-glass/`, so every page, asset and fetch (the exploit Wasm included) resolves under it.

GitHub Pages sends no custom headers, so the security policy travels in the pages (`tools/page-policy.ts` puts it at
the top of each built page's `<head>`, before any script or stylesheet):

- `<meta http-equiv="Content-Security-Policy">` with the policy in `csp.txt`: scripts, styles and fonts from the
  page's own origin only, no inline script or style, images from the origin or `data:`, connections to the origin or
  any `https:` host (the testnet RPC, Friendbot, or the RPC the visitor sets), `base-uri 'self'`, `form-action 'none'`.
- `<meta name="referrer" content="no-referrer">`, in place of the Referrer-Policy header.
- `frame-guard.js` (from `public/`), which blanks the page when another site frames it.

What a meta policy cannot carry, against the headers the site had before: `frame-ancestors 'none'` (the frame guard
stands in; it needs JavaScript, and a framing site that sandboxes the frame without scripts sees the page), the
`X-Content-Type-Options: nosniff` and `Permissions-Policy` headers (no meta exists for them; the pages request no
camera, microphone, location or payment anyway), CSP reporting (`report-uri`, `report-to`), and the year-long
immutable cache on `assets/` (GitHub Pages caches every file for 10 minutes). `'self'` is the whole
`aaronegeorge.github.io` origin, which other repositories' Pages share.
