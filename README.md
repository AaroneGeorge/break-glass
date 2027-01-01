# Break Glass

In case of exploit, break glass: freeze first, prove the bug, get paid.

Found a bug that can drain a pool? Today you send a message and hope.

On 25 August 2026 an attack on Comet's BLND-USDC pool on Stellar took **$717,518.92 USDC**
([sources](docs/incidents.md)). Break Glass is a freeze-first bug bounty for Soroban pools, on Stellar testnet: a
whitehat posts a small deposit and the pool freezes at once; then they prove the exploit in one transaction and are
paid; a thief who copies it finds the pool frozen.

The same attack, our copy of the August one, on two test pools with the same balances:

| | Unprotected pool | Protected pool |
|---|---|---|
| Test USDC before | 1,000 | 1,000 |
| Test USDC after | 885.44 | 1,000, frozen |
| Finder | nothing | paid 12.05 XLM |

![The offline replay: the unprotected pool drops to 885.44; the protected pool freezes in ledger 6446013 with the attack still secret, is proven and paid 12.05 XLM in ledger 6446015, and the thief is refused](docs/img/replay.gif)

*The recorded [canonical run](#canonical-run) of 26 Dec 2026, replayed offline by the site's playground (no
network); the three steps light up in turn: ledger 6446013 frozen, attack still secret; 6446015 proven and paid; thief
refused. Test tokens.
[Still of the docs site's first screen](docs/img/first-screen.png).*

## What is new

- **Freeze first.** The base idea, running a finder's exploit in a rolled-back frame and then pausing and paying, is
  [HoneyPause](https://github.com/merklejerk/honeypause)'s. We add the order: the finder's arm freezes the pool with a
  bond and a hash before any part of the attack is public, and the freeze is lifted only inside the frame that is
  always rolled back.
- **Measured on testnet:** finder 16, thief 0 with the arm; finder 8, thief 8 without it
  ([race evidence](deployments/evidence/race-2026-12-26.json), [how it works](#how-it-works)).
- **One Protocol-era feature, used modestly:** the code-hash pins read `executable()`, which resolves a Protocol 28
  executable reference, so a code swap behind a shared reference shows as a changed hash and pays nothing (test
  `row06_pool_code_change_is_refused`). It is hardening; the freeze-first mechanism itself needs no 2026 feature.

How it sits next to Decoy, Peira, Breachproof and HoneyPause: [how it compares](#how-it-compares).

## See it in 2 minutes

- **Live site: [https://aaronegeorge.github.io/break-glass/](https://aaronegeorge.github.io/break-glass/) (docs) ·
  [/demo/](https://aaronegeorge.github.io/break-glass/demo/) (playground)** (GitHub Pages, built from `site/` by
  `.github/workflows/pages.yml`): the docs for the SDK and the CLI (quick start, install, protect a pool, report a
  bug, SDK and CLI reference, contracts, security), and the playground. The playground opens on a recorded run; "Run
  live on testnet" and "Freeze and claim, live" on the two cards repeat it with throwaway keys made in your browser.
- **Install the SDK and the CLI** (one package, `break-glass` 0.1.0): from the GitHub Release,
  `npm install https://github.com/AaroneGeorge/break-glass/releases/download/v0.1.0/break-glass-0.1.0.tgz`; or
  `npm install break-glass` (once published to npm); or build it from the repository
  ([install options](docs/cli.md)).
- **Offline replay:** press "Watch the 15 s recorded replay" in the playground: no network, no keys. Locally:
  `cd site && npm ci && npm run dev`, then open `http://127.0.0.1:5173/break-glass/demo/` (the docs are at
  `/break-glass/`).
- **The whole story on testnet:** `./run.sh` builds, deploys a fresh stack and plays it (19 checks, about two
  minutes). It needs no key or funds from you: Friendbot funds the test accounts.

## SDF asks, Break Glass does, partly

On 20 July 2026 SDF published
[Stellar DeFi Security Standards and Best Practices](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices).
Three of its items, in its own words, next to what Break Glass does for a pool that adopts it:

| SDF asks | Break Glass does, partly |
|---|---|
| A standing bug bounty program | Partly: the reward sits in escrow and pays by a published formula. The team sets its size, and only bugs provable in one transaction count |
| For circuit breakers and emergency pauses: build them, test them, and know who can pull the lever | Partly: the pool must have the pause. Anyone with the deposit can pull it; only the team reopens a pool after a payout |
| Clearly scoped emergency powers | Partly: narrow in what it can do (freeze, and lift only a freeze its own arm made); broad in who can start it |

Most of SDF's list (audits, a disclosure policy, key custody, monitoring) is outside Break Glass. Every item:
[docs/sdf-standards.md](docs/sdf-standards.md).

## Who it is for

**How many mainnet contracts have the switch a Guard holds?** At mainnet ledger 66,293,439 (31 Dec 2026, 23:12
UTC), read from SDF's public history archive, 602 of the 73,833 live Wasm contracts have a pause switch and 63 expose
exactly the interface our shipped Guards read (19 Comet-style pools and 44 contracts with OpenZeppelin's `has_role`
next to `pause` and `unpause`; none has a `pauser()` getter); that is an interface count, not users: none of the 63
is a vault our verifiers measure today, and no team has been asked ([market count](docs/market-count.md)).

A team sets it up in one command: `break-glass protect <vault|pool> --source <identity|env:VAR> --bounty 50 --bond 5`
(`--dry-run` lists the steps and sends nothing; a failed run resumes when run again). Recorded on testnet on three
contracts a throwaway key deployed itself, an OzVault, an OzRoleVault and a Comet pool
([evidence](deployments/evidence/protect-2026-12-26.json); [integration guide](docs/integration-guide.md#the-one-command-protect)).

**Built for vaults launching with a narrow pause role; the live pools we checked (Comet, Blend, Aquarius, Upshift)
cannot adopt it as they are, and we say why.** The team sets the reward; the demo's 50 XLM is a token amount.

What fits, on testnet, with our own deployments:

- **Vaults on OpenZeppelin `Pausable`** with a `pauser()` getter or an OZ `AccessControl` role, if the vault counts
  exactly its own balance (OpenZeppelin's default). Both shapes are shown with OZ's own `FungibleVault`. **While
  frozen, withdrawals are blocked.** A stock `Pausable` vault whose pause is gated by its Owner is refused.
- **Comet-style pools whose controller can still sign.**
- **Finders**, paid automatically by a published formula ([try your own exploit](docs/try-your-own-exploit.md)).

Why the live ones cannot adopt it as they are:

- **Upshift's OpenZeppelin-based vaults** (Gami Earn USDC `CCL3WITW...` and Gami Earn XLM `CC6TRAPQ...`, read on
  mainnet by simulation, 26 Dec 2026) deploy their capital: `total_assets` about 37.2M and 39.9M against own balances
  of about 1.49M and 2.07M. Our vault verifier refuses such a vault (`NotIdle`). Their interfaces have no `pauser()`
  getter and no `has_role`: `pause` sits with the admin, who can also `upgrade`.
- **The live Comet BLND-USDC pools**: their controllers can no longer sign (checked 25 Dec 2026).
- **Aquarius**: its emergency role cannot restart a pool. **Blend**: it would mean handing over full admin.
- **DeFindex**: a vault manager is one address that can be handed over, shown in a drill on a real DeFindex vault,
  but its rescue leaves withdrawals open (no freeze first; `freeze_blocks` false).

**What a false freeze costs, on the demo terms:** about 25 XLM a day (five arms at the 5 XLM bond) buys about 5.1 hours
of freeze a day, every day, unless the team releases each grace hold; on the OZ vaults that is 5.1 hours of blocked
withdrawals. `bond = 0` at registration turns arming off: only sealed claims, no freeze before a proof
([cost table](docs/threat-model.md#griefing-what-a-false-freeze-costs)).

## How it works

1. **The pool hands over one narrow role.** The team gives its freeze role to a *Guard* contract, registers the pool
   with a per-pool *verifier* and locks a reward in the *Registry*. The Guard can only freeze the pool and lift its own
   freeze; the team keeps every other power, including taking the role back.
2. **Arm: deposit and freeze at once.** The finder sends a hash of the attack and a bond (5 XLM in the demo, at least 1%
   of the reward). The pool freezes in that transaction; nothing about the attack is public yet.
3. **Claim, at least one ledger later.** The *Sandbox* lifts the freeze inside a throwaway run, measures the live pool,
   runs the revealed attack, measures again, and always fails, so the attack is rolled back. Only the failure code
   survives, carrying the measured loss.
4. **Paid by the measured loss.** If the value of one pool share (or of the verifier's own small *canary* position)
   fell by more than 1 basis point, and by at least the pool's minimum (0.1% in the demo), the finder is paid
   `bounty × min(loss, full_at) / full_at` (here 241 bps against 1,000: 12.05 of 50 XLM), the bond comes back, and the
   pool stays frozen until the team releases it, all in one transaction.
5. **The freeze check.** After a proven loss the same claim runs the exploit once more against the frozen pool and
   records `freeze_blocks`: whether the freeze stops it. True for Comet and the OZ vaults; false for the DeFindex drill,
   whose rescue leaves withdrawals open.
6. **A thief who copies the attack hits a frozen pool.** Comet refuses with its own error #14, "frozen: only
   withdrawals".

**Freeze first: finder 16, thief 0. Without it: finder 8, thief 8.** On the final contracts (`./run.sh --race`, 26 Dec
2026) a thief's real run, signed before anything else, was sent with the finder's reveal 16 times with the arm and 16
times without. With the arm the pool was already frozen, and the thief failed every time, by design. Without it (a
plain sealed claim) the thief drained the pool 8 of 16 times: an upper bound for a copier who reacts with one
transaction, since this thief was signed in advance, testnet has no public mempool, and transactions in a ledger are
ordered by hash. The 25 Dec run had 11 of 16 ([evidence](docs/testnet-evidence.md#the-races-runsh---race)). Freeze
first does not stop a thief who strikes before anyone freezes the pool.

**When nothing is proven,** the reveal has just made its attack public: the finder loses the bond, the next arm costs
twice as much (at most 64 times), and the pool stays frozen for its *grace* (about an hour in the demo) unless the team
releases it; after the grace anyone can end it. Some results return the bond instead
([code table](docs/API.md#the-code-table-sandbox-codes-and-registry-codes)).

**An armed finder is safe only if the pool does not change before the reveal.** Comet's freeze blocks swaps and
joins, not transfers to the pool or `gulp`. A donation of 3,000 TUSDC to the demo pool after the arm makes the shipped
exploit prove nothing (1002): the bond goes to the protocol. The SDK, `cli/bg claim` and the site simulate the reveal
first and do not send one that would neither pay nor return the bond (`--force` overrides), so the attack stays
private, but the bond is lost when the arm expires. A contract change would return the bond when the reserves
changed since the arm; it is not made, because the core contracts are frozen for this submission
([threat model](docs/threat-model.md#changes-between-arm-and-reveal)).

**Bounds on a false freeze.** An arm is refused on a frozen pool, and an arm budget allows at most 4,320 ledgers of
arm-held freeze (about six hours) in each 17,280-ledger period (about a day): on the demo terms, five arms for 25 to
155 XLM ([cost table](docs/threat-model.md#griefing-what-a-false-freeze-costs)).

**Copiers and bonds.** A sealed claim with a commitment older than an open arm still settles, and the arm ends
Superseded, so a copier who arms with a pending reveal's attack gets nothing. A bond its recipient cannot receive goes
to the pool's escrow, so it cannot make a claim fail.

Why 11.5% of the test USDC is a 2.41% loss: test USDC is 20% of this pool by weight, and the verifier measures what one
LP share is worth across both tokens. Detail: [architecture](docs/architecture.md), [API](docs/API.md),
[why not in the contract](docs/why-not-in-contract.md).

## Proof on testnet

Deployment of 26 December 2026 from commit `882d526` (recorded in `f372827`); every id is in
[deployments/testnet.json](deployments/testnet.json). It cost about 2,009 testnet XLM, most of it escrow (1,770). All
transactions, the vault runs and the DeFindex drill: [docs/testnet-evidence.md](docs/testnet-evidence.md).

| Contract | Id |
|---|---|
| Registry | [CDIAT6Q2C6JIN3CJSKOWIXQWJSN5BZAQR7E653WMQBTCVARAXNDCLDW5](https://stellar.expert/explorer/testnet/contract/CDIAT6Q2C6JIN3CJSKOWIXQWJSN5BZAQR7E653WMQBTCVARAXNDCLDW5) |
| Sandbox | [CBGDMMHEIHRWOCNBWHF7NYY4JMDPZ47UM4I7Y2QIAMODYBPUYYMOV5QU](https://stellar.expert/explorer/testnet/contract/CBGDMMHEIHRWOCNBWHF7NYY4JMDPZ47UM4I7Y2QIAMODYBPUYYMOV5QU) |
| Launcher | [CA4ADA5H6AWUTX4SKUZTMW4TVKR3JS44G3ELJFX4BUETUDWAT2IHPPBU](https://stellar.expert/explorer/testnet/contract/CA4ADA5H6AWUTX4SKUZTMW4TVKR3JS44G3ELJFX4BUETUDWAT2IHPPBU) |
| KitFactory | [CBVCQ4AGELNQUGE2OW5LIIFSKH37UB3FEN54BWQ6BHO2G5DY2RCPJA3F](https://stellar.expert/explorer/testnet/contract/CBVCQ4AGELNQUGE2OW5LIIFSKH37UB3FEN54BWQ6BHO2G5DY2RCPJA3F) |
| CometKit (makes the demo pools) | [CCLWBKWM4T5YCQ3XY2KHK5Y6QIEW7BU6HO7A3WXSA5D7UAPK3576IRZU](https://stellar.expert/explorer/testnet/contract/CCLWBKWM4T5YCQ3XY2KHK5Y6QIEW7BU6HO7A3WXSA5D7UAPK3576IRZU) |
| Runner (runs the attack for real on a twin) | [CD6DD6CV27OR4EVUNVZKJTTHGFBTM2N5G2OO4JAAXVYZV6NK26YEXJVP](https://stellar.expert/explorer/testnet/contract/CD6DD6CV27OR4EVUNVZKJTTHGFBTM2N5G2OO4JAAXVYZV6NK26YEXJVP) |
| OZ vault kit Registry | [CCN62V7DWMG57P47RHBN7UPKY7HRLEWHWHZP4UGO6JDDJWRADL64LGWF](https://stellar.expert/explorer/testnet/contract/CCN62V7DWMG57P47RHBN7UPKY7HRLEWHWHZP4UGO6JDDJWRADL64LGWF) |
| DeFindex kit Registry | [CCVRFZKKDQYYKO6V72KKGO6ZOVDBNIZ26OC7QRYCLKBQXLOPAJJDEUTJ](https://stellar.expert/explorer/testnet/contract/CCVRFZKKDQYYKO6V72KKGO6ZOVDBNIZ26OC7QRYCLKBQXLOPAJJDEUTJ) |

One live run of the web page on this deployment (pair-15, 26 Dec 2026; "Freeze and claim" took 18.6 s to the result):

| Step | On testnet |
|---|---|
| The attack run for real on the unprotected pool: 1,000 -> 885.44 | [tx 0a028669...](https://stellar.expert/explorer/testnet/tx/0a02866963e01d27ae183488898dd37a1a28d81e644c193d94517b61ba023d6c) |
| The arm on the protected pool: 5 XLM bond, frozen at once | [tx f5467d84...](https://stellar.expert/explorer/testnet/tx/f5467d8461abe7b2b6195d772db0a6441f8811fe2b4f7068ccb5278420903b4d) |
| The claim: paid 12.05 XLM for 241 bps, bond back, frozen, the freeze blocks the attack | [tx 9956431f...](https://stellar.expert/explorer/testnet/tx/9956431f729b1faa17af41eeaf0e8a06d1ef0e8e06c1d5ca72f904441f3062ca) |
| The thief's run, prepared before the freeze: Comet's own `Error(Contract, #14)` | [tx f1da6f51...](https://stellar.expert/explorer/testnet/tx/f1da6f51bbd99bf35504de65281ac0a89f96a8d282aa7e020d9dd993f1ff48b8) |

On the OZ pairs, both planted vault bugs drained their twins; the protected vaults were paused first and paid 50 XLM,
and the thief met OpenZeppelin's `EnforcedPause` ([oz-1](deployments/evidence/oz-vault-2026-12-26.json),
[role-1](deployments/evidence/oz-role-2026-12-26.json)). When the pause does not stop the attack, the claim says so: on
a test vault whose withdraw stays open during a pause, the armed claim paid 50 XLM with `freeze_blocks` **false**, and
the thief's copy then went through on the paused vault
([exit-vault evidence](deployments/evidence/exit-vault-2026-12-26.json), claim
[tx 1db07176...](https://stellar.expert/explorer/testnet/tx/1db07176248a530a3e388112f868c175ef94d0fd6f5e02510ef3c948a543ae7d)).

### Canonical run

The dated record of one run of the final code, every transaction included, in
[`deployments/canonical.json`](deployments/canonical.json) (written by `scripts/bg-canonical.ts` only when all 9 of its
checks pass; this run passed 9 of 9).

| | |
|---|---|
| Date | 2026-12-26 02:55 UTC (2026-12-26T02:55:03.169Z) |
| Commit | `b731b492d466c1d19f4849236362abe0b57ba903` (deployment from `882d526`, Registry [CDIAT6Q2...](https://stellar.expert/explorer/testnet/contract/CDIAT6Q2C6JIN3CJSKOWIXQWJSN5BZAQR7E653WMQBTCVARAXNDCLDW5)) |
| Protected pool | [CBOEOCWT...](https://stellar.expert/explorer/testnet/contract/CBOEOCWTOMXDAW3FPP6DDL4JBXJV2PBN3AH7ORNYT44WLG5UPP4ZEORP) (the deployment's canonical pair; Guard [CCRLS7MO...](https://stellar.expert/explorer/testnet/contract/CCRLS7MOGSHJRPQXGLITTHR5FLT2PS2HU2E3GQJLKPNLRJVMUMQVRBW5)) |
| Unprotected twin | [CCWKMU5T...](https://stellar.expert/explorer/testnet/contract/CCWKMU5TTSYUTSNLZNTZELXTBPH5FT7VHJA725QKU5H2V4UYR3QFILAI) |
| Paid | 12.05 XLM of the 50 XLM reward, for a 241 bps loss (2.41%); the 5 XLM bond back to the finder |
| `freeze_blocks` | `true`: the same attack, run again against the frozen pool in the same claim, took nothing |
| Freeze to result | 18.4 s from sending the arm to the claim's result (arm in ledger 6446013, claim in ledger 6446015) |

| Step | On testnet |
|---|---|
| The attack run for real on the unprotected twin: 1,000 -> 885.44 TUSDC (thief +114.56) | [tx aaf36932...](https://stellar.expert/explorer/testnet/tx/aaf3693288f9b3c121e33cb75ede5db08eda0454c381b81eea5e29a5e03fa300) |
| The arm on the protected pool: 5 XLM bond, frozen at once | [tx abb00c55...](https://stellar.expert/explorer/testnet/tx/abb00c5541bbb8538afa15f666c9bc4bf73a2b7da946ee50b6dd52e4b6817368) |
| The claim: paid 12.05 XLM for 241 bps, frozen, `freeze_blocks` true; the pool still holds 1,000 TUSDC | [tx 5f70bc6b...](https://stellar.expert/explorer/testnet/tx/5f70bc6b3ae4d2f981ba53ad11bac45c4ae25f16d2c3b40042987af80592c240) |
| The thief's run, signed before the freeze and sent after: Comet's own `Error(Contract, #14)` | [tx a221f5e4...](https://stellar.expert/explorer/testnet/tx/a221f5e49379546fa03b8a78be2074fd68207dd1903296205a6cd87a0017524f) |

## Run it

```sh
./run.sh
```

| Tool | Version |
|---|---|
| Node.js and npm | 22.18 or newer (`.nvmrc` says 22.24.0) |
| Rust, through rustup | 1.100.1 with target `wasm32v1-none` (from `rust-toolchain.toml`) |
| Rust for Comet only | 1.77.2 with target `wasm32-unknown-unknown` (the script installs it through rustup) |
| Stellar CLI | 30.0.1 |
| git, curl | any recent version |

| Command | What it does | 26 Dec 2026, warm cache |
|---|---|---|
| `./run.sh` | Build, deploy a fresh stack, play the story | 19 of 19 checks, about 2 min |
| `./run.sh --prebuilt` | **No Rust and no Stellar CLI**, only Node, npm and curl: fetches every Wasm from testnet by its recorded hash | 19 of 19, about 2 min; about 2.5 min from a fresh clone with an empty home folder (npm install included) |
| `./run.sh --oz` | Only the two OZ vaults, on a fresh stack | 30 of 30, about 4 min |
| `./run.sh --full` | The story, the DeFindex drill and both OZ vaults | 54 of 54, about 7 min |
| `./run.sh --race` | Also 16 freeze-first and 16 baseline races; writes `deployments/evidence/race-<date>.json` | about 16 min |
| `./run.sh --tests` | Also the contract tests (`cargo test`) first | |

A first run compiles Comet and our contracts too. On a Friendbot HTTP 429, wait a few minutes. Each run writes `target/runs/run-<time>.json` and `.md` with every transaction, fee and explorer
link. What each check proves: [testnet evidence](docs/testnet-evidence.md#the-fast-story-runsh).

Tests: `cargo test --workspace` runs 236 (97 contract tests and the attack suite's 139) after
`./scripts/fetch-comet.sh` and `stellar contract build`; `cd sdk && npm test` runs the SDK's 71;
`cd site && npm run test:offline` runs the page's offline tests.

**Tools.** `cli/bg` (installed from the SDK package as `break-glass`) probes, arms, claims, funds an exploit
(`fund-exploit --buy`), buys test tokens (`faucet`), protects a pool (`protect`) and watches events
([docs/cli.md](docs/cli.md)); the SDK is in `sdk/`. Your own verifier: [examples/own-verifier/](examples/own-verifier/).
Monitoring: [docs/monitor/](docs/monitor/README.md), an OpenZeppelin Monitor v1.7.0 config run on testnet on 26 Dec
2026 against three recorded ledgers, through a small RPC shim (v1.7.0 still requires a `getEvents` field today's RPC
no longer sends); not left running as a poller.

## Live site

[aaronegeorge.github.io/break-glass](https://aaronegeorge.github.io/break-glass/), the static build of `site/` on
GitHub Pages: the docs site for the SDK and the CLI at `/break-glass/`, and the playground (the recorded run, its replay
and the live run on testnet) at [/break-glass/demo/](https://aaronegeorge.github.io/break-glass/demo/). Without it, the same pages run locally
(`cd site && npm ci && npm run dev`) and the replay needs no network.

## Attack suite

We attacked the contracts ourselves: 34 rows of attacks, a state machine with 8 invariants, and fuzzers. Twenty bugs
in the contracts were found and fixed (F1 to F20): the suite found six during the build, and our own review found the
rest, including the critical F7, F8 and F17. Two more, F21 and F22, were in the SDK and the CLI, found and fixed in
run 9. Each fix has a test that guards it. Attack run 9 (commit `3372c4c`, 31 Dec 2026) passed 34
of 34 rows, 139 of 139 tests and 5 of 5 testnet rows: [docs/attack-report.md](docs/attack-report.md), which lists every
finding and its fix. It is our own testing, not an audit. To report a bug, see [SECURITY.md](SECURITY.md).

## Limits

- **No live Stellar vault or pool we checked qualifies today.** The target is new deployments built with one narrow
  freeze role ([who it is for](#who-it-is-for)).
- **No protocol team has been contacted.** Nobody has asked for this or agreed to use it: no team uses it yet.
- **One transaction only.** A claim proves what fits in one transaction from the pool's current state, with capital
  the finder brings. Attacks that move an oracle price over several ledgers, as at YieldBlox, can never be paid or
  stopped by it.
- **The finder's attack capital is locked for good** at the address where the exploit runs (the August attacker
  borrowed its capital with Blend flash loans). Lending it inside the throwaway run is future work.
- **Anyone with the deposit can freeze a pool**, within the arm budget and at a rising price; the team can lift any
  freeze at any time. After a payout the pool stays frozen until the team releases it.
- **An armed reveal that proves a loss below the floor (1007), or with the verifier reading broken after (1006),
  holds the pool frozen with no time limit** until the team lifts it. The bond comes back, so it costs only fees, and
  it can be repeated after every release within the arm budget
  ([threat model](docs/threat-model.md#an-unpaid-proof-under-an-arm-an-open-ended-hold)).
- **A change to the pool between arm and reveal**, such as a donation, can cost an armed finder the bond (above).
- **A finder still trusts the protocol for some things**, such as not taking its role back before a reveal
  ([threat model](docs/threat-model.md#what-a-finder-must-still-trust-finding-f10)).
- **A thief who does not wait** and strikes before anyone freezes the pool is not stopped. Nothing is recovered.
- **It pays only for what the per-pool verifier measures.** Ours watch the value of one pool share and their own
  canary: the theft of another holder's position that leaves both alone is not paid.
- **A freeze stops only what the pool's own freeze stops**; the freeze check says so per claim.
- A successful claim publishes the attack. Pools with the same bug that are not registered stay exposed.
- Testnet only. Not audited. The contracts have no upgrade function.

The full list: [docs/threat-model.md](docs/threat-model.md). Next to SDF's July 2026 DeFi security standards:
[docs/sdf-standards.md](docs/sdf-standards.md).

## Prior art

The base idea is not ours. [HoneyPause](https://github.com/merklejerk/honeypause) (Ethereum, 2024) runs a whitehat's
exploit in a reverted frame, then pauses and pays; its README says a whitehat must send the claim through a private
mempool. [ProofOfHack](https://github.com/gzeoneth/ProofOfHack) (2023) did the same earlier, and
[OpenZeppelin's `Bounty.sol`](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/v1.12.0/contracts/Bounty.sol)
paid for breaking an invariant on a copy of a contract.
[Hydra](https://www.usenix.org/conference/usenixsecurity18/presentation/breindenbach) (USENIX Security 2018) pays a
bounty and halts a contract when independently written versions disagree. MakerDAO's Emergency Shutdown Module and
[Drosera](https://github.com/drosera-network) stop a protocol on a stake or a trap. On Stellar,
[Veil](https://dorahacks.io/buidl/46240) and [Validus](https://github.com/ola196/validus-protocol) pay on a
zero-knowledge proof of an exploit.

What we add, and did not find in those (our search was not exhaustive), is one mechanism, freeze first: see
[what is new](#what-is-new). Stellar's CAP-77 Quorum Freeze and monitoring such as Blockaid work at other layers
([how they fit](docs/incidents.md#next-to-stellars-2026-security-work)). More: [docs/prior-art.md](docs/prior-art.md).

## How it compares

Three entries in this hackathon also pay for a proven exploit on Stellar; HoneyPause and ProofOfHack did it earlier,
outside Stellar. Each row says only what that project's own README says (follow the link); the Break Glass row cites
our evidence.

| | When the pool freezes | How the exploit is proven | Copiers and front-running | Payout | Testnet evidence |
|---|---|---|---|---|---|
| **Break Glass** | At the arm, before the reveal: a bond and a hash freeze one pool through its own pause role | The revealed exploit runs against the live pool inside a Sandbox frame that always fails, so it is rolled back; only the measured loss survives | The pool is frozen before the attack is public. Measured: finder 16, thief 0 with the arm; 8 and 8 without ([race evidence](deployments/evidence/race-2026-12-26.json)) | `bounty × min(loss, full_at) / full_at` from escrow; the bond comes back | [Canonical run](#canonical-run), [attack report](docs/attack-report.md) |
| **[Decoy](https://github.com/capinhoooo/decoy)** | On a paid claim: the shared CAP-85 tag is repointed to a frozen build, so every pool in the fleet stops swaps and deposits while withdrawals stay open. A permissionless keeper also freezes the fleet after a drain with no claim | The exploit runs for real against a funded decoy pool in the claim; the decoy must fall and no production pool may move. Anonymous claims by a zero-knowledge proof, on a separate fleet | Commit and reveal, first committer per Wasm hash. Its README adds: "A copier who rewrites the Wasm bytes and wins the apply order inside one ledger can still race." | The bounty the protocol sets, paid in the claim transaction | Claim, freeze, patch and refusals on testnet, every transaction in its `proofs/testnet.json` |
| **[Peira](https://github.com/pextacy/peira)** | No freeze step in its README | The arena runs the revealed attack on a fresh copy of the contract, with play money, and checks the sponsor's rule | Seal a fingerprint, strike in a later ledger; once an attack is paid, that bounty closes. Its limits add that a failed strike shows the attack too | The posted reward, in the same transaction, if the rule breaks | Paid strikes on testnet, each linked in its README |
| **[Breachproof](https://github.com/ETIM-PAUL/BreachProof)** | On a paying claim, if the target names the bounty contract as its guardian | A RISC Zero zkVM proof (Groth16) of the exploit, run against a snapshot of the target's ledger state, verified on Soroban | The exploit runs privately and the claim does not publish it (the hunter may publish once the fix is proven or the deadline passes); the payout goes to the hunter named in the proof; duplicate claims are blocked | Scaled by the proven damage, in tiers; the rest returns to the protocol | A real proof verified, the hunter paid, the vault paused (its v1); its README says `main` now carries a v2 built after the hackathon deadline |
| **[HoneyPause](https://github.com/merklejerk/honeypause)** (Ethereum) | In the claim, once the exploit is proven | The exploit runs in a call frame that is reverted, between two checks by the project's verifier | Its README tells the whitehat to send the claim through a private mempool on Ethereum mainnet | The registered bounty, paid by the project's payer contract | A Sepolia deployment; the mainnet address is "TBD" |
| **[ProofOfHack](https://github.com/gzeoneth/ProofOfHack)** (2023) | An emergency action, such as a pause, when the hack condition is met | The payload runs on chain and reverts with "success" or "fail" by the protocol's hack condition | Not discussed as a risk; its README lists a searcher who front-runs a hacker to secure a protocol as a use case | Can include a payout to the whitehat | Goerli transactions, linked in its README |

Where others are ahead: Decoy stops a whole fleet with one call and offers anonymous claims, and it builds on more of
Stellar's 2026 features; Break Glass freezes one pool through that pool's own pause role. A Breachproof claim does
not publish the exploit; a paid Break Glass claim does. Decoy, Peira and Breachproof freeze, if at all, only on a proven claim
(Decoy also after a drain); on Break Glass anyone with the deposit can freeze a pool, within the arm budget, which is
the cost of freezing first ([limits](#limits)). Older designs: [prior art](#prior-art); more detail:
[docs/prior-art.md](docs/prior-art.md#how-it-compares).

## What is mocked

- **Tokens.** TUSDC and TBLND are test assets we issue. They have no value.
- **Pools.** Comet's code, but our deployments with our sizes and weights.
- **The attack** is our own contract that repeats the August technique. Its capital is funded beforehand instead of
  borrowed.
- **Keys** in the browser are throwaway keys made on the spot and funded by Friendbot.
- **Comet** is built from its own AGPL-3.0 source at the exploited commit,
  `ef4cbfad0a35202ad267c14d163d2f362995a8d3` (see [Licence](#licence)). It is fetched at build time and never stored
  in this repository.
- **The DeFindex drill** uses a real DeFindex vault with no bug, a tripwire verifier and an "attack" that withdraws
  its own deposit.
- **The OZ vaults** are our own examples on OpenZeppelin's `FungibleVault` and `Pausable`, each with one planted bug.
  No team runs them.

## Repository layout

`contracts/` (Registry, Sandbox, Guard, kits, verifiers, the example OZ vaults), `crates/` (shared types, the verifier
conformance check, contract tests), `attack/`, `sdk/`, `cli/`, `site/`, `scripts/` and `deployments/` (the drivers of
`run.sh` and `deploy.sh`, the recorded deployment and evidence), `docs/` (including the
[demo bounty terms](docs/bounty-terms.md) and the [prototype log](docs/spike/RESULTS.md)).

Demo video script and shot list: [docs/video/](docs/video/README.md).

## Licence

MIT, see [LICENSE](LICENSE).

Comet is [CometDEX/comet-contracts-v1](https://github.com/CometDEX/comet-contracts-v1), licensed under the
[GNU Affero General Public License v3.0](https://github.com/CometDEX/comet-contracts-v1/blob/ef4cbfad0a35202ad267c14d163d2f362995a8d3/LICENSE)
(AGPL-3.0). We use it unmodified, at commit
[`ef4cbfad0a35202ad267c14d163d2f362995a8d3`](https://github.com/CometDEX/comet-contracts-v1/commit/ef4cbfad0a35202ad267c14d163d2f362995a8d3)
("prep wasm release", 2 May 2024), the code exploited on 25 Aug 2026. `scripts/fetch-comet.sh` fetches that commit
into `.cache/` (git-ignored) and builds it; no Comet source or Wasm is copied into this repository, and Comet's
licence applies to it, not ours.

The OZ vault example builds on [OpenZeppelin Stellar Contracts](https://github.com/OpenZeppelin/stellar-contracts)
(`stellar-tokens`, `stellar-contract-utils`, `stellar-access`, `stellar-macros`), MIT, Copyright (c) 2024 OpenZeppelin.
Cargo fetches it at commit [`bb10b0a`](https://github.com/OpenZeppelin/stellar-contracts/commit/bb10b0a51dd331e6cacb6adf7bf87b706e413a12)
of `main`, because the crates.io release 0.8.0 needs soroban-sdk 28 and this repository uses 30; at that commit the
`Pausable`, `Ownable` and macro source is the 0.8.0 release's. None of its source is copied into this repository.
