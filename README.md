# Break Glass

Freeze-first bug bounties for Soroban pools, on Stellar testnet.

## Freeze first

**HoneyPause-style claims race the thief; Break Glass freezes first.**

A claim that pays for an exploit has to carry the exploit, and whoever sees it first can try it for real.
[HoneyPause](https://github.com/merklejerk/honeypause)'s README says that on Ethereum mainnet a whitehat must therefore
send the claim through a private mempool. Break Glass stops the pool before the exploit is shown: the finder posts a
deposit and freezes the pool with only a hash public, then reveals the attack at least one ledger later. The freeze is
lifted only inside the throwaway run, which is always undone.

On testnet the thief's run, signed before the freeze and sent together with the reveal, failed on the frozen pool 16 of
16 times ([attack report](docs/attack-report.md), row 4). With a plain sealed claim (no freeze first) the thief won 8 of
16 ([spike, E5](docs/spike/RESULTS.md)). Freeze first wins by design, not by luck: the pool is already frozen when the
attack becomes public. It does not stop a thief who strikes before anyone has frozen the pool.

This is the one mechanism we add to the HoneyPause design. The replay against Comet's own code and the code-hash pins
are evidence and hardening ([prior art](#prior-art-and-what-is-new)).

## Why care

In 2026 Stellar pools were hit at Comet (25 August, about $717k), Aquarius (6 December) and YieldBlox (February), and
a person who finds such a bug still sends a message and hopes. Sources and limits: [docs/incidents.md](docs/incidents.md).

Stellar has a network-level freeze, CAP-77 Quorum Freeze, decided by validators, and monitoring tools such as Blockaid.
Break Glass is the app-level, permissionless brake: a runnable proof is checked by contracts, so there is no report to
triage ([how they fit](docs/incidents.md#next-to-stellars-2026-security-work)).

## What it does

A protocol locks a reward and lets a small contract freeze its pool. Someone who can break the pool freezes it first,
by putting down a deposit, then hands over the attack. The attack runs against the live pool in a sandbox that always
undoes everything, and the pool is measured just before and just after the attack, inside that same run. If the value
of one pool share fell by more than 1 basis point from that first reading, and by at least the pool's minimum loss
(0.1% in the demo), the finder is paid and the pool stays frozen. Otherwise nothing is paid, and a finder who froze
the pool with an attack that proves nothing loses the deposit (it comes back if the pool was already broken or the
team changed the pool's code or took the freeze role back; [code table](docs/API.md#the-code-table-sandbox-codes-and-registry-codes)).
The proof and the payment happen in one transaction.

The payout is sized by the loss the submitted exploit causes in that erased run, up to the bounty:
`bounty × min(loss, full_at_bps) / full_at_bps`, so the full bounty at `full_at_bps` (a 10% loss in the demo). It is
not a measure of the most a thief could take. A bigger exploit of the same bug pays more, which is a reason to submit
the full exploit.

The demo runs the same attack on two pools with the same balances:

| | Unprotected pool | Protected pool |
|---|---|---|
| Test USDC before | 1,000 | 1,000 |
| Test USDC after | 885.44 | 1,000 |
| State | still trading | frozen (liquidity providers can still leave) |
| Finder | nothing | paid 12.05 of a 50 XLM reward, for a measured 2.41% loss per pool share |

Why 11.5% of the test USDC is a 2.41% loss: the first is one token's balance, the second is what one LP share of the
pool is worth across both tokens (test USDC is 20% of this pool by weight, and no TBLND is taken).

The pool code is Comet's own, built at the commit that was exploited. The pools, tokens and attack contract are ours.

## Proof on testnet

Deployment of 25 December 2026, from commit `11b17f1` (ids in [deployments/testnet.json](deployments/testnet.json)),
and one live run of the web page on it ([site/smoke-runs/live-2026-12-25T16-41-05-931Z.json](site/smoke-runs/live-2026-12-25T16-41-05-931Z.json)).
In that run "Freeze and claim" took 13.8 s to the result.

| Step of the live run | On testnet |
|---|---|
| The attack run for real on the unprotected pool `CDEHTXUK...`: 1,000 -> 885.44 | [tx 2da4d5b4...](https://stellar.expert/explorer/testnet/tx/2da4d5b4709383a14efc8ee0ff02e919c8bb452877af5ded3cfa95aca2d58732) |
| The claim on the protected pool `CBUQYSSQ...`: paid 12.05 XLM, 241 basis points, frozen | [tx 5da39e47...](https://stellar.expert/explorer/testnet/tx/5da39e47874e2c02fcd5abc8d49bd573a719795b342870746227973366c0c223) |
| A thief sends the same attack, prepared before the freeze and sent after the claim: fails with Comet's own `Error(Contract, #14)` (`./run.sh` signs the thief's run before the arm) | [tx dfcf4a6e...](https://stellar.expert/explorer/testnet/tx/dfcf4a6e833a8f23ab1ef1bfff3a00f0fc537687a7766b90f19cc9135fde5b80) |

| Pool or contract | Id |
|---|---|
| Unprotected pool of that run | [CDEHTXUKWKP2D2NHURPTYZXEDL7DLLFVKY4OGK2K2OIBX4ZZEHDOBNDU](https://stellar.expert/explorer/testnet/contract/CDEHTXUKWKP2D2NHURPTYZXEDL7DLLFVKY4OGK2K2OIBX4ZZEHDOBNDU) |
| Protected pool of that run | [CBUQYSSQKO73XPKBZYLXEVYSCDOVOWQM2YLAFJRFBL4DXWWEVWCSQ37S](https://stellar.expert/explorer/testnet/contract/CBUQYSSQKO73XPKBZYLXEVYSCDOVOWQM2YLAFJRFBL4DXWWEVWCSQ37S) |
| Registry | [CDBWCUDNSTCXJ7QQ3WQSD6ZBQJK4ZVJE32NQ5KYDMS4D7H6O7ISSC3UZ](https://stellar.expert/explorer/testnet/contract/CDBWCUDNSTCXJ7QQ3WQSD6ZBQJK4ZVJE32NQ5KYDMS4D7H6O7ISSC3UZ) |
| Sandbox | [CAC46VOHG4OMH3QSNDA25X5U2FZU4DDDG4E2K4OS7QZP442YJDEDUQOH](https://stellar.expert/explorer/testnet/contract/CAC46VOHG4OMH3QSNDA25X5U2FZU4DDDG4E2K4OS7QZP442YJDEDUQOH) |
| Launcher | [CBA2XGKWKYPPM22G7UNVLGM55EW7RSNL6QX3M7SRRZXQPYLOXCDIAZ5D](https://stellar.expert/explorer/testnet/contract/CBA2XGKWKYPPM22G7UNVLGM55EW7RSNL6QX3M7SRRZXQPYLOXCDIAZ5D) |
| KitFactory | [CCK62WQQL4FSKAXRKSL5TJUL46UVRA7LBDM2ANTT7WNW4D3WQLZ4UI32](https://stellar.expert/explorer/testnet/contract/CCK62WQQL4FSKAXRKSL5TJUL46UVRA7LBDM2ANTT7WNW4D3WQLZ4UI32) |
| CometKit (makes the demo pools) | [CAPEXWF4UC54EAQJGSNRXVYEZXNCRIKTR7PXPH5F6NGIH5JTFIPDYYTY](https://stellar.expert/explorer/testnet/contract/CAPEXWF4UC54EAQJGSNRXVYEZXNCRIKTR7PXPH5F6NGIH5JTFIPDYYTY) |

Deploy transactions:
[Launcher](https://stellar.expert/explorer/testnet/tx/7acc26b90b4a1f9f1ba3a46b3ea309fc5040f3cd08e381c30f42d6db66b328df),
[KitFactory](https://stellar.expert/explorer/testnet/tx/bb1ddf1db38118cfb6264a9478aa78b238af338550cbc555bde79c09410d3ff8),
[Registry and Sandbox kit](https://stellar.expert/explorer/testnet/tx/d53bd90d6d5bba0f9e528f7552cca65c2b0c80f3d1fb1864a8392ce49de0d207),
[CometKit](https://stellar.expert/explorer/testnet/tx/77c790dfead5b76f40f8e81831d2866d465d8a11834724c5db22f05d9c36b59a),
[Runner](https://stellar.expert/explorer/testnet/tx/b277804b4e87dbd4581c08d1230610a5c6721e3552d00a4eab531afa0074b25d).
The deployment lists 30 spare pairs for site visitors, every entry extended to the maximum TTL (live until
ledger 9548558, about 180 days), and cost 1815.06 testnet XLM over 124 transactions
(135.06 in fees, of which 108.52 TTL rent; 1570 in escrow; and 110 in DeFindex deposits). Two pairs are used:
pair-30 by a rehearsal of the canonical run, and pair-27 by the live run above. The site and `cli/bg list --pairs`
check each pair on-chain (registered, not paid, not armed, twin not attacked) and skip used ones.

The DeFindex drill from `./run.sh --full` on commit `540fc01` (same Wasm as this deployment) paid 0.95 XLM for a
4.77% loss and paused the vault's strategy through its own EmergencyManager role
([claim tx 3efa19bd...](https://stellar.expert/explorer/testnet/tx/3efa19bd4bdc1d26a3bcc4d53c626918dfd79b5b00e006d53938f5e598845b01);
evidence in [deployments/evidence/defindex-2026-12-25.json](deployments/evidence/defindex-2026-12-25.json)).

One "Make my own pair" run on the same deployment is in [site/smoke-runs/](site/smoke-runs/)
(`own-2026-12-25T16-42-05-997Z.json`: the visitor's keys made a pair in 15.3 s for 0.48 XLM in fees); the older files
there are from earlier deployments. The arm transaction is not recorded in these files.

### Canonical run

> **PLACEHOLDER. Not recorded yet.** The final recorded run, `deployments/canonical.json`, will be added when the
> code is frozen: every transaction of one run of the final code, including the arm. Until then, the hashes above
> are from test runs.
>
> TODO: table of arm, claim, twin and thief transactions from `deployments/canonical.json`.

## Who it is for

The target is new deployments that keep a freeze role, and protocols whose emergency role is a single address that
someone can still hand over.

- **Protocol teams with a narrow emergency role.** A Comet-style pool controller is shown here, on pools we deployed. A
  DeFindex vault manager is shown in a drill (the vault has no bug). Aquarius does not work with the current Guard.
  Blend is not tried and would mean handing over full admin. See the [integration guide](docs/integration-guide.md).
- **Finders**, who get an automatic reward, by a published formula, for a bug they can run and can fund themselves.

**The real Comet pools cannot adopt this.** On mainnet the controller of the exploited BLND-USDC pool, and the
controller of its v1.1 replacement, are accounts whose only signer has weight 0 (checked 25 December 2026), so nobody
can hand the role to a Guard ([accounts](docs/integration-guide.md#comet-style-pool)). We replay Comet to test the
mechanism against real exploited code.

**No protocol team has been contacted.** Nobody has asked for this or agreed to use it.

## Limits

- **One transaction only.** A claim proves what fits in one transaction from the pool's current state, with capital
  the finder brings. Attacks that move an oracle price over several ledgers, as at YieldBlox, can never be paid or
  stopped by it.
- **The finder's attack capital is locked for good.** It is sent in advance to the address where the inline
  exploit runs. No claim spends it (the run is rolled back), but nothing can withdraw it either, since no contract
  ever exists at that address outside a claim. Later claims with the same Wasm on that kit can reuse it. This weakens
  the finder's case on a real pool: one round of the August attack borrowed 530,000 USDC. Future work, not built: a
  vault that lends finders' capital only inside the throwaway run, or a flash loan taken inside it
  ([design note](docs/threat-model.md#limits-what-break-glass-can-never-pay-or-stop)).
- **A freeze does not end on its own.** It lasts until the reveal, or until someone calls `expire` after the arm window;
  the team can lift it through its Guard at any time. Anyone with the deposit can cause one
  ([what that costs](docs/threat-model.md#griefing-what-a-false-freeze-costs)).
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

What we add, and did not find in HoneyPause or ProofOfHack (our search was not exhaustive), is one mechanism:
**freeze first** ([above](#freeze-first)). The finder freezes the pool before showing the attack, and the freeze is
lifted only inside the sandbox frame.

The rest is evidence and hardening:

- **Evidence: a replay of a real exploit** (Comet, 25 August) against Comet's own code.
- **Hardening: code-hash pins that hold under shared references.** The pin reads `executable()` (added in Protocol 23).
  Protocol 28 executable references let a contract's code change with no call on the contract; the pins are there to
  catch that.
- **Pricing: the payout follows the loss** the submitted exploit causes, up to the bounty. The finder chooses how big
  that exploit is.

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
| `./run.sh --full` | Also the DeFindex drill (23 checks in all) |
| `./run.sh --tests` | Also the contract tests (`cargo test`) first |

**Time:** `run.sh` takes about two minutes with a warm cache or `--prebuilt`: on 25 Dec 2026, on commit `540fc01`
with a warm cache, 122 s, of which the story took 110.5 s and "freeze and claim" to result 15.3 s; `--full` took
196 s. Earlier the same day `--prebuilt` from a clean clone took 144 s, and a run that compiles everything about
four minutes (228 s). A first run also compiles Comet and our contracts, so allow a few minutes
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
| A one-round attack is paid less than the two-round one | The reward follows the loss the submitted exploit causes; it is not fixed |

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

We attacked the contracts ourselves: 21 rows of attacks, a state machine and fuzzers. The suite **found six real bugs
during the build (F1 to F6)**, and an outside code review found a seventh, critical one (F7) that the suite had
missed. **All seven are fixed** and each has a test that guards it. The last recorded run (run 3, commit `385ed05`,
25 Dec 2026, report commit `93370ac`) passed all 21 rows, 80 of 80 tests and 5 of 5 testnet rows, and in its 16
freeze-first trials the thief's pre-signed run failed on the frozen pool every time:
[docs/attack-report.md](docs/attack-report.md). It is our own testing, not an audit.

| Bug | In short |
|---|---|
| F1 | A team taking the role back during an arm took the finder's bond |
| F2 | A donation and a ratchet made normal swaps read as a paid loss |
| F3 | A copier could delete the finder's commitment |
| F4 | A code change nobody had noticed did not delay withdrawal |
| F5 | A claim could report "frozen" when the owner had unfrozen |
| F6 | The verifier accepted any token, so fees or lies could read as a loss |
| F7 | Critical: a loss was judged against the floor set at deployment, so value added since (a donation and `gulp`, or swap fees) made a real exploit under an arm read "not proven" (1002), slashed the finder and unfroze the pool. Now the loss is measured from the reading taken in the claim's own run, just before the exploit, after the verifier's `prepare` books any donation (row 21) |

```sh
attack/run.sh              # unit rows, state machine, fuzzers
attack/run.sh --testnet    # also the testnet rows
```

`cargo test --workspace` runs 148 tests (68 contract tests and the suite's 80) after `./scripts/fetch-comet.sh` and
`stellar contract build`; `cd sdk && npm test` runs the SDK's 37.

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
