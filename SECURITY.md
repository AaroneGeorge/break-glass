# Security

Break Glass is a hackathon project on Stellar **testnet**. It is not audited, holds no real funds, and no protocol
team uses it. Still, we want to hear about every bug, and the bar for "bug" is low: a way to get paid for normal use,
to freeze a pool for free, to keep a finder's bond, to move escrow outside the formula, or to make a claim settle
half-way is exactly what we want reported.

## What we already know

Read these first; a report of something listed there is still welcome if you can go further than we did.

- [docs/threat-model.md](docs/threat-model.md): what Break Glass trusts, what it defends against, and its design
  limits (for example: it proves only single-transaction attacks, and a paid claim runs the exploit twice (the
  freeze check), so it must fit twice in one transaction's limits; exploit capital sent in advance is locked for
  good, a verifier pays only for what it measures (the value per share and its own canary position), the vault
  verifier supports only vaults that count exactly their own balance, the grace makes an unwatched pool cheaper
  to keep frozen, arms may still hold a pool frozen for up to 4,320 ledgers (about 6 hours) in each 17,280, a
  sealed reveal waits at least one ledger after its commitment, and `freeze_blocks` reports only whether the same
  single transaction would fail on the frozen pool, not whether every path to the funds is closed).
- [docs/attack-report.md](docs/attack-report.md): our own attack on the contracts, row by row, with the findings we
  fixed (F1 to F22; F21 and F22 are in the SDK and the CLI, not in the contracts) and the tests that hold them. The last run is run 8 on commit `b731b49` (34 of 34 rows,
  139 of 139 tests, 5 of 5 testnet rows).

## How to report

- **Preferred:** a private report through GitHub, on the repository's **Security** tab, **Report a vulnerability**
  (<https://github.com/AaroneGeorge/break-glass/security/advisories/new>).
- If that form is not available, open an issue that says only that you have a security report and how to reach you,
  and leave the details out of it; we will reply there.

Please include the contract and function, the steps or a failing test (the tests in `crates/tests` and `attack/`
run against the built Wasm and are the easiest place to show one), and what you expected to happen.

## What to expect

We will acknowledge a report within a few days and say whether we can reproduce it. A confirmed bug gets a fix, a
test that fails without it, and a line in the attack report naming you if you want that. There is no paid bounty
for this repository itself.

## Scope

In scope: the contracts in `contracts/`, the SDK in `sdk/`, the CLI in `cli/`, the scripts, and the site in `site/`.
Out of scope: Comet itself (report those to CometDEX), DeFindex, the Stellar network, and the testnet deployment's
availability (testnet is reset from time to time).

Only test against the testnet deployment or your own local stack. Never against mainnet contracts.
