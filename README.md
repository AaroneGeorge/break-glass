# Break Glass

Freeze-first bug bounties for Soroban pools, on Stellar testnet.

## Why care

In 2026 Stellar pools were hit at Comet (25 August, about $717k), Aquarius (6 December) and YieldBlox (February), and
a person who finds such a bug still sends a message and hopes. Sources and limits: [docs/incidents.md](docs/incidents.md).

## What it does

A protocol locks a reward and lets a small contract freeze its pool. Someone who can break the pool freezes it first,
by putting down a deposit, then hands over the attack. The attack runs against the live pool in a sandbox that always
undoes everything, and the pool is measured before and after. If value was lost, the finder is paid by the size of
the damage and the pool stays frozen. The proof and the payment happen in one transaction.

The demo runs the same attack on two pools with the same balances:

| | Unprotected pool | Protected pool |
|---|---|---|
| Test USDC before | 1,000 | 1,000 |
| Test USDC after | 885.44 | 1,000 |
| State | still trading | frozen (liquidity providers can still leave) |
| Finder | nothing | paid 12.05 of a 50 XLM reward, for a measured 2.41% loss per pool share |

The pool code is Comet's own, built at the commit that was exploited. The pools, tokens and attack contract are ours.

## Proof on testnet

Deployment of 25 December 2026 (ids in [deployments/testnet.json](deployments/testnet.json)) and one live run of the
web page on it ([site/smoke-runs/live-2026-12-25T13-21-15-867Z.json](site/smoke-runs/live-2026-12-25T13-21-15-867Z.json)).

| Step of the live run | On testnet |
|---|---|
| The attack run for real on the unprotected pool `CAOHNTSK...`: 1,000 -> 885.44 | [tx 5d599e2e...](https://stellar.expert/explorer/testnet/tx/5d599e2ead5fca725e25b3d0abc4175432862abc25803e6bb03c31f5ed4cb3e7) |
| The claim on the protected pool `CCJKDBWV...`: paid 12.05 XLM, 241 basis points, frozen | [tx 5fa3848b...](https://stellar.expert/explorer/testnet/tx/5fa3848b186dfddc5a314c90e3d82ab0916a9fbf9f78f0c6701af271ffcbc03f) |
| A thief sends the same attack, signed before the freeze: fails with Comet's own `Error(Contract, #14)` | [tx 542949a3...](https://stellar.expert/explorer/testnet/tx/542949a31454284ee11e4f2be3d18a77f7aae1d3dfc18166bfc6ea63f804e3e6) |

| Pool or contract | Id |
|---|---|
| Unprotected pool of that run | [CAOHNTSK4RDFB6VIQHQEHHHVZQTDKPZAUGUDJOXHI6XSK5EE2ZGFM67Z](https://stellar.expert/explorer/testnet/contract/CAOHNTSK4RDFB6VIQHQEHHHVZQTDKPZAUGUDJOXHI6XSK5EE2ZGFM67Z) |
| Protected pool of that run | [CCJKDBWVTT64G3WZMEVEMIZ7MQICUSDCELLNR5TLTNKFBZ3H74DFRK3V](https://stellar.expert/explorer/testnet/contract/CCJKDBWVTT64G3WZMEVEMIZ7MQICUSDCELLNR5TLTNKFBZ3H74DFRK3V) |
| Registry | [CAIWGDV2MHLHUH6HGRA7BJVRA5EQGX6SRDUDLT2HNBH6JVI2VY5LJSEX](https://stellar.expert/explorer/testnet/contract/CAIWGDV2MHLHUH6HGRA7BJVRA5EQGX6SRDUDLT2HNBH6JVI2VY5LJSEX) |
| Sandbox | [CADNT33TXPPLFJSAN5X4ZUCIUJ43SQXS7HMXKDCF7UCDMWVBVYHJIUGC](https://stellar.expert/explorer/testnet/contract/CADNT33TXPPLFJSAN5X4ZUCIUJ43SQXS7HMXKDCF7UCDMWVBVYHJIUGC) |
| Launcher | [CA57BVKAUURXTS5OIQWHCUCRW25W2OYUQHOQGG34OKUIKWC7KRJDVP5S](https://stellar.expert/explorer/testnet/contract/CA57BVKAUURXTS5OIQWHCUCRW25W2OYUQHOQGG34OKUIKWC7KRJDVP5S) |
| KitFactory | [CCAZA26ZOQMASVBQXPY4TTA2J6HMHM7AFH32QSG444H7EP56AEGHRUFG](https://stellar.expert/explorer/testnet/contract/CCAZA26ZOQMASVBQXPY4TTA2J6HMHM7AFH32QSG444H7EP56AEGHRUFG) |
| CometKit (makes the demo pools) | [CCRHEY6C3QLB2F2KT2OTQE2PS3PGVC6TBFI5ESDH5FCPZOF6RXXAAJPW](https://stellar.expert/explorer/testnet/contract/CCRHEY6C3QLB2F2KT2OTQE2PS3PGVC6TBFI5ESDH5FCPZOF6RXXAAJPW) |

Deploy transactions:
[Launcher](https://stellar.expert/explorer/testnet/tx/7a778aee846c4552b05549145fcb5e2875f5fbb1cdb0b9c98a7fb68f7f43542e),
[KitFactory](https://stellar.expert/explorer/testnet/tx/87a2e0756bc1552b1f7f0975dffa7cb5ec7f35b97d96cc840b5e65bd449f8491),
[Registry and Sandbox kit](https://stellar.expert/explorer/testnet/tx/dc0f8c200658ce1bacc7f935cae476958b0322779aa01b6cda2bb89a35aa666a),
[CometKit](https://stellar.expert/explorer/testnet/tx/212993ba41b3639faf9033c18331331280f97c7c3cb4ff8eef0e881a343ee7b4),
[Runner](https://stellar.expert/explorer/testnet/tx/761566cf51a8e7a53190078052e7ae99dee6b0758155fd13ef154a7bac829577).

Three more live runs on the same deployment are in [site/smoke-runs/](site/smoke-runs/) (the files dated 13-17,
13-19-06 and 13-19-50). The arm transaction is not recorded in these files.

### Canonical run

> **PLACEHOLDER. Not recorded yet.** The final recorded run, `deployments/canonical.json`, will be added when the
> code is frozen: every transaction of one run of the final code, including the arm. Until then, the hashes above
> are from test runs.
>
> TODO: table of arm, claim, twin and thief transactions from `deployments/canonical.json`.

## Who it is for

- **Protocol teams with a narrow emergency role.** A Comet-style pool controller is shown here. A DeFindex vault
  manager is shown in a drill (the vault has no bug). Aquarius does not work with the current Guard. Blend is not
  tried and would mean handing over full admin. See the [integration guide](docs/integration-guide.md).
- **Finders**, who get an automatic reward, by a published formula, for a bug they can run.

**No protocol team has been contacted.** Nobody has asked for this or agreed to use it.

## Limits

- **One transaction only.** A claim proves what fits in one transaction from the pool's current state, with capital
  the finder brings. Attacks that move an oracle price over several ledgers, as at YieldBlox, can never be paid or
  stopped by it.
- **The finder's attack capital is locked for good.** It is sent in advance to the address where the inline
  exploit runs. No claim spends it (the run is rolled back), but nothing can withdraw it either, since no contract
  ever exists at that address outside a claim. Later claims with the same Wasm on that kit can reuse it.
- **A thief who does not wait** and strikes before anyone freezes the pool is not stopped. Nothing is recovered.
- **It pays only for what the verifier measures.** The verifier is written per pool, and a wrong one can miss a loss
  or pay for normal use.
- **A freeze stops only what the pool's own freeze stops.**
- A successful claim publishes the attack. Pools with the same bug that are not registered stay exposed.
- Testnet only. Not audited. The contracts have no upgrade function.

The full list is in [docs/threat-model.md](docs/threat-model.md). To report a bug, see [SECURITY.md](SECURITY.md).

## Prior art, and what is new

The base idea is not ours. [HoneyPause](https://github.com/merklejerk/honeypause) (Ethereum, ETHDenver 2024) runs a
whitehat's exploit in a reverted frame, then pauses and pays.
[ProofOfHack](https://github.com/gzeoneth/ProofOfHack) (ETHGlobal Paris 2023) did the same earlier, and
[OpenZeppelin's `Bounty.sol`](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/v1.12.0/contracts/Bounty.sol)
paid a researcher for breaking an invariant on a copy of a contract. On Stellar,
[Veil](https://dorahacks.io/buidl/46240) and [Validus](https://github.com/ola196/validus-protocol) pay when a
zero-knowledge proof of an exploit verifies; going by their pages, nothing runs against the live contract and nothing
is frozen (we did not run them).

What we add, and did not find in HoneyPause or ProofOfHack (our search was not exhaustive):

1. **Freeze first.** The finder freezes the pool before showing the attack, and the freeze is lifted only inside the
   sandbox frame. On testnet the thief's run, signed before the arm and sent together with the reveal, failed on
   the frozen pool 16 of 16 times ([attack report](docs/attack-report.md), row 4); with a plain sealed claim (no
   freeze first) the thief won 8 of 16 ([spike, E5](docs/spike/RESULTS.md)). Freeze first wins by design, not by
   luck: the arm has landed a ledger before the attack is public, so the thief always meets a frozen pool.
2. **A reward sized by the measured loss**, not a fixed amount.
3. **A replay of a real exploit** (Comet, 25 August) against Comet's own code.
4. **Code-hash pins that hold under shared references.** The pin reads `executable()` (added in Protocol 23).
   Protocol 28 executable references let a contract's code change with no call on the contract; the pins are there
   to catch that.

## Run it

```sh
./run.sh
```

It builds everything, deploys a fresh stack on testnet and plays the story. It needs no key or funds from you: test
accounts are funded by Friendbot.

### Prerequisites

| Tool | Version |
|---|---|
| Node.js and npm | 22.18 or newer (`.nvmrc` says 22.24.0) |
| Rust, through rustup | 1.100.1 with target `wasm32v1-none` (from `rust-toolchain.toml`) |
| Rust for Comet only | 1.77.2 with target `wasm32-unknown-unknown` (the script installs it through rustup) |
| Stellar CLI | 30.0.1 |
| git, curl | any recent version |

Installed by npm: `@stellar/stellar-sdk` 17.4.0.

### Modes

| Command | What it does |
|---|---|
| `./run.sh` | Build, deploy a fresh stack, play the story, assert the 18 checks below |
| `./run.sh --prebuilt` | **No Rust and no Stellar CLI needed, only Node and npm (and curl).** Fetches every Wasm from testnet by its recorded hash |
| `./run.sh --race` | Also 16 freeze-first trials: the thief's run, signed before the arm, is sent together with the reveal. Prints the outcome; never fails on it |
| `./run.sh --full` | Also the DeFindex drill |
| `./run.sh --tests` | Also the contract tests (`cargo test`) first |

**Time:** `run.sh` takes about two minutes with a warm cache or `--prebuilt` (144 s measured from a clean clone) and about four minutes when it compiles everything (228 s). A first run also compiles Comet and our contracts, so allow a few minutes
more. `--race` takes longer. Friendbot limits requests; if you see HTTP 429, wait a few minutes and run again.

Each run writes `target/runs/run-<time>.json` and `.md` with every transaction, fee and explorer link. Keys are
`bg-*` identities in the Stellar CLI, or throwaway keys in memory with `BG_KEYS=ephemeral`. `RPC_URL` overrides the
RPC.

### What each check proves

| Checks | What they show |
|---|---|
| The unprotected pool is drained; the thief is ahead | The attack is real: run for real, it takes money |
| A simulation proves the loss before anything is sent | A finder can see what a claim would pay at no cost |
| Before the freeze the thief's own run would succeed | The thief in this test had a working transaction |
| `arm` freezes the pool at once and takes the bond | The freeze is Comet's own switch, and it is not free to use |
| Paid by the formula; same loss as the simulation; `claimed` and `disarmed` events | The reward follows the measured loss and is recorded on-chain |
| The payee gets exactly the payout; the finder gets the bond back | Money moves as stated |
| The protected pool's balances are unchanged, and it stays frozen | The attack ran only in the undone frame |
| The claim needed the write-byte pad | See [Soroban facts](docs/soroban-facts.md) |
| The thief is refused with Comet's error; the pool is still unchanged | The freeze held |
| A one-round attack is paid less than the two-round one | The reward is sized by damage, not fixed |

## Live site

**Will be listed here.**

To run the page locally: `cd site && npm ci && npm run dev`, then open `http://127.0.0.1:5173/`. It shows a recorded
run (from the early prototype until the canonical run is added, and labelled so) and can run the three steps live
with keys made in your browser. See [site/README.md](site/README.md).

## Command line

`cli/bg` talks to the deployment in `deployments/testnet.json`. It builds the SDK on first use.

```sh
cli/bg health                  # are all entries alive?
cli/bg list --pairs            # the spare pool pairs
cli/bg status <pool>           # escrow, pins, freeze, balances
cli/bg probe <pool> --wasm exploit_comet    # would a claim pay? nothing is sent (needs a build first)
cli/bg outcomes                # every result code in plain words
```

To claim, make a funded identity (`stellar keys generate bg-alice --network testnet --fund`), then
`cli/bg arm <pool> --wasm exploit_comet` and `cli/bg claim <pool> --wasm exploit_comet`. This uses up a spare pair.
`cli/bg --help` lists the rest: `fund-exploit`, `expire`, `report`, `register`, `keepalive`.

## SDK

The package is in `sdk/` and is not published to npm. The site imports it from source under the name
`@break-glass/sdk`.

```ts
import { BreakGlass, explainOutcome } from "@break-glass/sdk";

const bg = new BreakGlass({ deployment });                 // deployments/testnet.json, parsed

// Simulation only: nothing is sent.
const probe = await bg.probe(pool, wasm);
console.log(explainOutcome(probe.outcome));                // "Paid 12.05 XLM for a 2.41% loss; ..."

const armed = await bg.arm(finder, { pool, payee, wasm }); // freeze first; keep armed.salt
const r = await bg.claimArmed(finder, { pool, payee, wasm, salt: armed.salt });
console.log(explainOutcome(r.outcome!));
```

## Repository layout

| Path | What |
|---|---|
| `contracts/` | Registry, Sandbox, Guard, Launcher, KitFactory, CometKit, verifiers |
| `crates/iface` | Shared types, the code table, payout maths |
| `crates/testkit`, `crates/tests` | Test world (enforcing auth) and contract tests |
| `test-fixtures/` | Exploits, spoofs and pools used by tests and the demo |
| `attack/` | The attack suite |
| `sdk/`, `cli/`, `bindings/` | TypeScript client, command line, contract bindings |
| `site/` | The web page |
| `scripts/`, `deployments/` | The drivers behind `run.sh` and `deploy.sh` (`bg-*.ts`), the Comet build, the recorded deployment |
| `docs/` | Documentation |
| `SECURITY.md` | How to report a bug |

Documentation: [architecture](docs/architecture.md), [API](docs/API.md), [integration guide](docs/integration-guide.md),
[verifier template](docs/verifier-template.md), [why not in the contract](docs/why-not-in-contract.md),
[threat model](docs/threat-model.md), [attack report](docs/attack-report.md), [Soroban facts](docs/soroban-facts.md),
[incidents and buyers](docs/incidents.md), [demo bounty terms](docs/bounty-terms.md),
[prototype log](docs/spike/RESULTS.md).

## Attack suite

We attacked the contracts ourselves: 20 rows of attacks, a state machine and fuzzers. The suite **found six real bugs
during the build (F1 to F6); all are fixed** and each has a test that guards it. The last recorded run passed all 20
rows, 75 of 75 tests and 5 of 5 testnet rows: [docs/attack-report.md](docs/attack-report.md). It is our own testing,
not an audit.

| Bug | In short |
|---|---|
| F1 | A team taking the role back during an arm took the finder's bond |
| F2 | A donation and a ratchet made normal swaps read as a paid loss |
| F3 | A copier could delete the finder's commitment |
| F4 | A code change nobody had noticed did not delay withdrawal |
| F5 | A claim could report "frozen" when the owner had unfrozen |
| F6 | The verifier accepted any token, so fees or lies could read as a loss |

```sh
attack/run.sh              # unit rows, state machine, fuzzers
attack/run.sh --testnet    # also the testnet rows
```

`cargo test` runs the contract tests after `./scripts/fetch-comet.sh` and `stellar contract build`.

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

## If the ids do not resolve

Testnet is reset from time to time, and unused entries are archived. Then the ids above stop resolving.

```sh
cli/bg health                 # OK, EXPIRING, ARCHIVED, RESET or RPC_DOWN
cli/bg keepalive --restore    # restore and extend archived entries
./deploy.sh                   # deploy a new public stack; rewrites deployments/testnet.json
```

`./deploy.sh` needs the Stellar CLI. Rebuild the site afterwards. `./run.sh` deploys its own stack and does not depend
on the ids above (`--prebuilt` does need the recorded Wasm to still be on testnet, so use a normal build after a
reset).

## Licence

MIT, see [LICENSE](LICENSE).

Comet is [CometDEX/comet-contracts-v1](https://github.com/CometDEX/comet-contracts-v1), licensed under the
[GNU Affero General Public License v3.0](https://github.com/CometDEX/comet-contracts-v1/blob/ef4cbfad0a35202ad267c14d163d2f362995a8d3/LICENSE)
(AGPL-3.0). We use it unmodified, at commit
[`ef4cbfad0a35202ad267c14d163d2f362995a8d3`](https://github.com/CometDEX/comet-contracts-v1/commit/ef4cbfad0a35202ad267c14d163d2f362995a8d3)
("prep wasm release", 2 May 2024), the code exploited on 25 Aug 2026. `scripts/fetch-comet.sh` fetches that commit
into `.cache/` (git-ignored) and builds it; no Comet source or Wasm is copied into this repository, and Comet's
licence applies to it, not ours.
