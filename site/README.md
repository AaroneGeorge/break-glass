# Break Glass site

One static page: no server, no stored secret, no wallet. The recorded run is on screen at 0 s and needs no network.
"Try it live" runs the same three steps on Stellar testnet with throwaway keys made in the visitor's browser.

## Run it locally

```
cd site
npm ci
npm run dev          # http://127.0.0.1:5173/ (live dev server)
npm run build        # static files in dist/
npm run preview      # serves dist/ at http://127.0.0.1:4173/ with the production headers
```

Node 22.18 or newer. The first test run needs `npx playwright install chromium-headless-shell`.

## Tests

```
npx playwright test tests/offline.spec.ts   # recorded page with every external request blocked (about 1 s)
npx playwright test tests/live.spec.ts      # the live path on public testnet: 3 clicks, freeze-and-claim ≤ 30 s
npx playwright test tests/e0.spec.ts        # E0: the raw browser path with per-step timings (E0-RESULT.md)
```

The live and E0 tests each use up one spare pool pair. Both tests build first and run against `vite preview`, so
they run under the same Content-Security-Policy as production (`public/_headers`). A CSP violation or page error
fails the test. Live results are saved to `smoke-runs/`, E0 results to `e0/runs/`.

## Where the ids come from

- `src/chain.ts`: the thin chain adapter. All RPC, Friendbot, simulate, write-byte pad, arm, claim and event
  decoding goes through it. Swap it for the browser SDK in `../sdk` when that ships.
- `src/config.ts`: bundles `../deployments/testnet.json` at build time if it exists and has spare pairs. Otherwise
  it uses the spike's round-3 contracts and `src/data/e0-pairs.json`. The banner says which source is in use.
- `src/recorded.ts`: bundles `../deployments/canonical.json` if it exists and can be read. Otherwise it uses
  `src/data/recorded-e0.json`, an E0 browser run labelled "spike code".
- Each spare pair needs:
  - `protected` and `twin`, two Comet pools with the same balances;
  - `twinSalt`, a Runner salt whose deploy address holds 2,000 TUSDC for the real attack;
  - `stealSalt`, a second funded Runner salt for the thief's attempt on the frozen pool.

  The page picks a pair at random and checks on-chain that it is untouched. If someone else takes the pair at the
  same moment (`#21 Armed` and the like), it moves to the next pair.
- `tools/e0-pairs.ts` (E0 only) makes more spare pairs on the spike's contracts with the spike's `bg-owner` key:
  `node tools/e0-pairs.ts 10 --no-ttl`.

## Hosting (Cloudflare Pages)

`./deploy-pages.sh` installs, builds and runs the offline test, then stops. It publishes to
`break-glass.pages.dev` only with `CONFIRM_PUBLIC=1`, and it needs `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` in the environment. They are never written to a file.
