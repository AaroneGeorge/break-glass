# Break Glass

In case of exploit, break glass: freeze first, prove the bug, get paid.

**[Demo video (1:22)](https://youtu.be/XqFqp_2s3Jc) · [Live site and docs](https://aaronegeorge.github.io/break-glass/) ·
[Playground](https://aaronegeorge.github.io/break-glass/demo/)**

On 25 August 2026 an attack on Comet's BLND-USDC pool on Stellar took **$717,518.92 USDC**
([sources](docs/incidents.md)). Break Glass is an SDK and CLI for freeze-first bug bounties on Soroban pools, on Stellar
testnet: a whitehat posts a small deposit and the pool freezes at once; then they prove the exploit in one transaction
and are paid; a thief who copies it finds the pool frozen.

The same attack, our copy of the August one, on two test pools with the same balances:

| | Unprotected pool | Protected pool |
|---|---|---|
| Test USDC before | 1,000 | 1,000 |
| Test USDC after | 885.44 | 1,000, frozen |
| Finder | nothing | paid 12.05 XLM |

[![The Break Glass docs site](docs/img/site-home.png)](https://aaronegeorge.github.io/break-glass/)

## How it works

1. **The pool hands over one narrow role.** The team gives its freeze role to a *Guard* contract, registers the pool
   with a *verifier* and locks a reward in the *Registry*. The Guard can only freeze the pool and lift its own freeze.
2. **Arm: deposit and freeze at once.** The finder sends a hash of the attack and a bond (5 XLM in the demo). The pool
   freezes in that transaction; nothing about the attack is public yet.
3. **Claim, at least one ledger later.** The *Sandbox* runs the revealed attack on the live pool inside a call that
   always fails, so it is rolled back. Only the failure code survives, carrying the measured loss.
4. **Paid by the measured loss:** `bounty × min(loss, full_at) / full_at` (here 241 bps against 1,000: 12.05 of 50 XLM).
   The bond comes back and the pool stays frozen until the team releases it.
5. **A thief who copies the attack hits a frozen pool.** Comet refuses with its own error #14.

**Measured on testnet:** finder 16, thief 0 with the arm; finder 8, thief 8 without it
([race evidence](deployments/evidence/race-2026-12-26.json)). Every rule, and who it fits:
[docs/details.md](docs/details.md#how-it-works).

## Proof on testnet

The run in the demo video (1 Jan 2027, 19 of 19 checks):

| Step | Transaction |
|---|---|
| The attack, for real, on the unprotected twin: 1,000 -> 885.44 TUSDC | [aa6fa986...](https://stellar.expert/explorer/testnet/tx/aa6fa986e75360a9e6ed7f57c91d1e8cb41fddf067c53d7b9289e6f0df4c971e) |
| Arm: 5 XLM bond, `set_freeze_status(true)` | [4ace2d55...](https://stellar.expert/explorer/testnet/tx/4ace2d5524bb0412dee5812f6d2331b761b26f549cd0238d8c5d3e62f03167dc) |
| Claim: code 100241, loss 241 bps, 12.05 XLM paid | [250f1cc6...](https://stellar.expert/explorer/testnet/tx/250f1cc68b0815cc19640688a39443a84eea1f9c71bcfaa95a0ea19d9a3c5b7d) |
| The thief's copy, signed before the freeze: **Failed**, Comet error 14 | [4a9bdadd...](https://stellar.expert/explorer/testnet/tx/4a9bdadd398b2c7a2ae7c038ae2f25e58eb33d17f4231617a97d0dc815463769) |

![The thief's transaction on stellar.expert: Failed](docs/img/tx-thief-failed.png)

Deployed contracts: [deployments/testnet.json](deployments/testnet.json). Earlier recorded runs, the OpenZeppelin vaults
and the DeFindex drill: [docs/testnet-evidence.md](docs/testnet-evidence.md). Testnet is reset from time to time; the
links stop resolving then.

## Run it

```sh
git clone https://github.com/AaroneGeorge/break-glass && cd break-glass
./run.sh --prebuilt    # only Node.js 22.18+, npm and curl: about 2.5 minutes
./run.sh               # builds the contracts first: also Rust and the Stellar CLI 30.0.1
```

It makes throwaway accounts, deploys a fresh stack, plays the story above and checks every step. Or press "Run live on
testnet" in the [playground](https://aaronegeorge.github.io/break-glass/demo/):

[![The playground](docs/img/playground.png)](https://aaronegeorge.github.io/break-glass/demo/)

**Install the SDK and the CLI** (one package):

```sh
npm install https://github.com/AaroneGeorge/break-glass/releases/download/v0.1.0/break-glass-0.1.0.tgz
npx break-glass protect <vault|pool> --source <identity|env:VAR> --bounty 50 --bond 5 --dry-run
```

`protect` sets a pool up in one command. [CLI](docs/cli.md) · [SDK](sdk/README.md) ·
[integration guide](docs/integration-guide.md) · [try your own exploit](docs/try-your-own-exploit.md)

## Attack suite

We attacked the contracts ourselves. Attack run 9 (commit `3372c4c`, 31 Dec 2026) passed 34 of 34 rows, 139 of 139 tests
and 5 of 5 testnet rows; every finding (F1 to F22) and its fix is in [docs/attack-report.md](docs/attack-report.md). It is
our own testing, not an audit. To report a bug, see [SECURITY.md](SECURITY.md).

## Limits

- **Testnet only. Not audited.** Tokens are test assets with no value.
- **No protocol team has been contacted**, no team uses it yet, and no live Stellar vault or pool we checked qualifies
  today: the target is new deployments built with one narrow freeze role.
- **One transaction only.** Attacks that span several ledgers are not covered, and a thief who strikes before anyone
  freezes the pool is not stopped.
- **Anyone with the deposit can freeze a pool**, within an arm budget and at a rising price.
- It pays only for what the pool's verifier measures.

All of them: [docs/details.md](docs/details.md#limits) and the [threat model](docs/threat-model.md).

## Prior art

Running a finder's exploit in a rolled-back frame, then pausing and paying, is
[HoneyPause](https://github.com/merklejerk/honeypause)'s idea. We add the order: the finder's arm freezes the pool with a
bond and a hash before any part of the attack is public. Others, and a comparison with Decoy, Peira and Breachproof:
[docs/details.md](docs/details.md#how-it-compares), [docs/prior-art.md](docs/prior-art.md).

## Repository layout

`contracts/` (Registry, Sandbox, Guard, kits, verifiers, example vaults) · `crates/` (shared types, tests) · `sdk/` ·
`cli/` · `site/` · `attack/` (attack suite) · `scripts/`, `deployments/` (run drivers, recorded evidence) · `docs/`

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
