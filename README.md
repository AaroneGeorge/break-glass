# Break Glass

Freeze-first bug bounties for Soroban pools, on Stellar testnet.

A whitehat posts a small deposit and the pool freezes at once; then they prove the exploit in one transaction and are
paid; a thief who copies it finds the pool frozen.

![The site's first screen: the same attack on two pools. The unprotected pool falls from 1,000 to 885.44 test USDC; the protected pool keeps 1,000, is frozen, and the thief is refused.](docs/img/first-screen.png)

*The web page's recorded run, on test tokens (screenshot taken with the network blocked).*

## Freeze first

**Without freeze first, a thief won 8 of 16 races.** A claim that pays for an exploit has to carry the exploit, and
whoever sees it first can try it for real. In our early prototype a plain sealed claim (commit a hash, wait, reveal; no
freeze) lost 8 of 16 same-ledger races to a thief who ran the same attack ([spike, E5](docs/spike/RESULTS.md)).
[HoneyPause](https://github.com/merklejerk/honeypause)'s README says that on Ethereum mainnet a whitehat must therefore
send the claim through a private mempool.

HoneyPause-style claims race the thief; Break Glass freezes first. The finder posts a deposit and freezes the pool with
only a hash public, then reveals the attack at least one ledger later. The freeze is lifted only inside the throwaway
run, which is always undone.

With freeze first, the thief's run, signed before the freeze and sent together with the reveal, failed on the frozen
pool 16 of 16 times ([attack report](docs/attack-report.md), row 4). That holds by design when the reveal succeeds: the
pool is already frozen when the attack becomes public, and a paid claim leaves it frozen. It does not stop a thief who
strikes before anyone has frozen the pool.

This order is the one mechanism we add to the HoneyPause design (a stake-gated stop on its own is older:
[prior art](#prior-art-and-what-is-new)). The replay against Comet's own code and the code-hash pins are evidence and
hardening.

## Why care

On 25 August 2026 an attack on Comet's BLND-USDC pool took $717,518.92 USDC. Stellar pools were also hit at Aquarius
(6 December) and YieldBlox (February). A person who finds such a bug still sends a message and hopes. Sources and
limits: [docs/incidents.md](docs/incidents.md).

Where Break Glass meets SDF's July 2026 DeFi security standards, and where it does not:
[docs/sdf-standards.md](docs/sdf-standards.md). Next to bug bounty programmes and automatic-pause monitoring:
[the comparison](docs/why-not-in-contract.md#next-to-bug-bounty-programmes-and-automatic-pause-monitoring).

Stellar has a network-level freeze, CAP-77 Quorum Freeze, decided by validators, and monitoring tools such as Blockaid.
Break Glass is the app-level, permissionless brake: a runnable proof is checked by contracts, so there is no report to
triage ([how they fit](docs/incidents.md#next-to-stellars-2026-security-work)).

## What it does

A protocol locks a reward and lets a small contract freeze its pool. Someone who can break the pool freezes it first,
by putting down a deposit, then hands over the attack. The attack runs against the live pool in a sandbox that always
undoes everything, and the pool is measured just before and just after the attack, inside that same run. If the value
of one pool share fell by more than 1 basis point from that first reading, and by at least the pool's minimum loss
(0.1% in the demo), the finder is paid and the pool stays frozen. Otherwise nothing is paid, and a finder who froze
the pool with an attack that proves nothing loses the deposit (it comes back if the pool was already broken, the loss
was under the pool's minimum, or the team changed the pool's code or took the freeze role back;
[code table](docs/API.md#the-code-table-sandbox-codes-and-registry-codes)). The proof and the payment happen in one
transaction.

**Holds and a rising deposit.** A finder can only freeze an open pool, and a failed or expired attempt lifts only the
freeze it made. After a payout, or when the deposit comes back for any of the reasons above, the pool stays frozen
until its team releases it (`cli/bg release`). The deposit doubles after every attempt that proves nothing or runs out
of time, up to 64 times (320 XLM in the demo), and comes down one step an hour; so keeping a pool frozen from a 5 XLM
start costs 13,755 XLM an hour, not 240 ([cost table](docs/threat-model.md#griefing-what-a-false-freeze-costs)).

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

Deployment of 25 December 2026, from commit `af84890` (recorded in `f9dfad0`; ids in
[deployments/testnet.json](deployments/testnet.json)), and one live run of the web page on it
([site/smoke-runs/live-2026-12-25T20-12-30-805Z.json](site/smoke-runs/live-2026-12-25T20-12-30-805Z.json), pair-18).
In that run "Freeze and claim" took 23.8 s to the result, and the arm took and returned a 5 XLM bond.

| Step of the live run | On testnet |
|---|---|
| The attack run for real on the unprotected pool `CDLEZN6T...`: 1,000 -> 885.44 | [tx d915cb5c...](https://stellar.expert/explorer/testnet/tx/d915cb5ca852b79fb7e8da38618e4ffb4f9e8e0af866351a79bc6c4480e5edb3) |
| The arm on the protected pool `CASYGKY7...`: 5 XLM bond, frozen at once | [tx 0e1ade9c...](https://stellar.expert/explorer/testnet/tx/0e1ade9cf2593cbddf0059f156d7cdb849575f47da4d71d91ec6f9b2d08ab7ee) |
| The claim: paid 12.05 XLM, 241 basis points, bond back, frozen | [tx e6144602...](https://stellar.expert/explorer/testnet/tx/e61446025ebf4982738ca47f35b12b1247f1d8221981ff213e61575caea40eb6) |
| A thief sends the same attack, prepared before the freeze and sent after the claim: fails with Comet's own `Error(Contract, #14)` (`./run.sh` signs the thief's run before the arm) | [tx fc071b84...](https://stellar.expert/explorer/testnet/tx/fc071b84e7fa956b0fc747274f11dee4249b2a1fbe4272f168636b1a7e4f0c6d) |

| Pool or contract | Id |
|---|---|
| Unprotected pool of that run | [CDLEZN6TKFKBAYWLOMXYZRXZWAN7REICDDYFBTYVYA4JHRS6ZY6TITNY](https://stellar.expert/explorer/testnet/contract/CDLEZN6TKFKBAYWLOMXYZRXZWAN7REICDDYFBTYVYA4JHRS6ZY6TITNY) |
| Protected pool of that run | [CASYGKY7QKCRKMOHMIRFDOLXRXGAGMGG4P4YXOWQ65CROKXRXCNIDBZ7](https://stellar.expert/explorer/testnet/contract/CASYGKY7QKCRKMOHMIRFDOLXRXGAGMGG4P4YXOWQ65CROKXRXCNIDBZ7) |
| Registry | [CCOIXE5EVAVOEOIALBF6HYVRGYTPGTWUJPWLE5OCX2TE2LGG66RRO7U7](https://stellar.expert/explorer/testnet/contract/CCOIXE5EVAVOEOIALBF6HYVRGYTPGTWUJPWLE5OCX2TE2LGG66RRO7U7) |
| Sandbox | [CD6VXT4PVI52E2QMKIAASVYA7CNHQQSRWGJHBANODBURU25ESZN6C4WN](https://stellar.expert/explorer/testnet/contract/CD6VXT4PVI52E2QMKIAASVYA7CNHQQSRWGJHBANODBURU25ESZN6C4WN) |
| Launcher | [CBSIYFZT6BMLEZEAONDE6VRJD3KX6OZOFL4UETYMAZHL46TO66KHJVOJ](https://stellar.expert/explorer/testnet/contract/CBSIYFZT6BMLEZEAONDE6VRJD3KX6OZOFL4UETYMAZHL46TO66KHJVOJ) |
| KitFactory | [CAAOJJKYZDLPLGUK4JQL2IRMX2W4OS35742LLMJDTSJSLXEESKMDTOFO](https://stellar.expert/explorer/testnet/contract/CAAOJJKYZDLPLGUK4JQL2IRMX2W4OS35742LLMJDTSJSLXEESKMDTOFO) |
| CometKit (makes the demo pools) | [CAZVLGA7B5IJOD3AFX3LE74GTMIRTN3EW76O3AO76ZXRVVURRBBRORTL](https://stellar.expert/explorer/testnet/contract/CAZVLGA7B5IJOD3AFX3LE74GTMIRTN3EW76O3AO76ZXRVVURRBBRORTL) |
| Runner (runs the attack for real on a twin) | [CDJ6EH527LKMMG52YNRHFKK3FLBKCWKXEZXSZNB7UQSBENTHF5CFD2LJ](https://stellar.expert/explorer/testnet/contract/CDJ6EH527LKMMG52YNRHFKK3FLBKCWKXEZXSZNB7UQSBENTHF5CFD2LJ) |

Deploy transactions:
[Launcher](https://stellar.expert/explorer/testnet/tx/e16d57d94a274fe3fb1e88fde7489d9a9098a68ba75bf1e1eb5c171640faf60a),
[KitFactory](https://stellar.expert/explorer/testnet/tx/16771ab2e29b0242edcd09a5b57576a894bc4fdd899cc29e9949f028900d2c93),
[Registry and Sandbox kit](https://stellar.expert/explorer/testnet/tx/64c8c333829dba8ff9c0521b8096059fb4ab06311db59e4e7cd668793af63246),
[CometKit](https://stellar.expert/explorer/testnet/tx/86058c358a0c9fde2bc81c0beca35e159a318e9ec0f2cb6f37e7c892cd8f515a),
[Runner](https://stellar.expert/explorer/testnet/tx/2d7bbb5f3ca193259e13fa556bd7d2d357864f8e29611b90fc253b33f8b4a52b).
The deployment lists 30 spare Comet pairs for site visitors and 3 OZ vault pairs
([below](#second-pool-shape-a-vault-on-openzeppelin-pausable)), every entry extended to the maximum TTL (live until
ledger 9551068, about 180 days), and cost 1,983.59 testnet XLM over 160 transactions
(153.59 in fees, of which 123.86 TTL rent; 1,720 in escrow; and 110 in DeFindex deposits). Used so far: pair-18 by the
live run above, pair-30 by an earlier live run on this deployment
([live-2026-12-25T19-39-51-709Z.json](site/smoke-runs/live-2026-12-25T19-39-51-709Z.json)), pair-29 by a rehearsal of
the canonical run, and OZ pair oz-1 by the vault run below: 27 Comet pairs and 2 OZ pairs (oz-2, oz-3) are spare.
The site and `cli/bg list --pairs` check each pair on-chain (registered, not paid, not armed, twin not attacked) and
skip used ones.

The DeFindex drill from `./run.sh --full` on commit `61ff659` (same Wasm as this deployment) paid 0.95 XLM for a
4.77% loss and paused the vault's strategy through its own EmergencyManager role
([claim tx 0689f315...](https://stellar.expert/explorer/testnet/tx/0689f315cdf6fd0025920bf277ec42995aa83805d247032e5f4e6b2e6129f73e);
evidence in [deployments/evidence/defindex-2026-12-25.json](deployments/evidence/defindex-2026-12-25.json)).

One "Make my own pair" run on this deployment is in [site/smoke-runs/](site/smoke-runs/)
(`own-2026-12-25T20-13-25-937Z.json`: the visitor's keys made a pair in 15.4 s for 0.49 XLM in fees, and "Freeze and
claim" took 13.6 s to the result), with its fallback run when no spare pair is fresh (`own-fallback-2026-12-25T20-14-20-869Z.json`).
The files from 19:39 UTC on are on this deployment, and those from 20:12 UTC on also record the arm transaction and
the bond the arm took and returned; the older files there are from earlier deployments.

### Second pool shape: a vault on OpenZeppelin `Pausable`

The same Registry, Sandbox and Guard code protect OpenZeppelin Stellar Contracts' own share vault, `FungibleVault`,
with OZ `Pausable` and `Ownable` ([`contracts/examples/oz-vault`](contracts/examples/oz-vault/src/lib.rs)), the Guard
holding a narrow `pauser` role ([recipe](docs/integration-guide.md#openzeppelin-pausable)). The vault is our example
with one bug we planted: `withdraw` clamps the shares it burns to what the caller holds instead of refusing, so one
share withdraws everything. Run on published pair `oz-1` on 2026-12-25, 14 of 14 checks
([deployments/evidence/oz-vault-2026-12-25.json](deployments/evidence/oz-vault-2026-12-25.json)); arm to result took
18.3 s.

| Step | On testnet |
|---|---|
| The bug run for real on the unprotected twin `CAJ3N4PJ...`: a 1 TUSDC deposit takes the vault, 1,000 -> 0 | [tx 0a8c3eaa...](https://stellar.expert/explorer/testnet/tx/0a8c3eaa20cee0f16e1a4059f8663636c040a4848cfdf3fb7fca9a50313ca9fc) |
| Arm on the protected vault `CB3PJDVN...`: bond posted, paused at once through OZ `Pausable` | [tx 1cb2a004...](https://stellar.expert/explorer/testnet/tx/1cb2a004f57eb475df06d97b865d99770d7019891dbb169b473d97347773f15d) |
| The claim: paid the full 50 XLM for a 100% loss; the vault keeps its 1,000 TUSDC and stays paused | [tx b5e5fe32...](https://stellar.expert/explorer/testnet/tx/b5e5fe322fe742fcb6980084de337c084f73ffbae0a0249c185a0901096dc039) |
| The thief's run, signed before the arm: fails with OpenZeppelin's `EnforcedPause`, `Error(Contract, #1000)` | [tx d176c732...](https://stellar.expert/explorer/testnet/tx/d176c732cdc05bc9f78e4a3b07b60a815da57ffe4e426fc559f1f449c350a6e9) |

OZ vault kit: Registry [CDYD44WGZ6KQZBENOD5FOQBN6HJGADQHMPXNA7REWJMUTWPWIVVJZFOS](https://stellar.expert/explorer/testnet/contract/CDYD44WGZ6KQZBENOD5FOQBN6HJGADQHMPXNA7REWJMUTWPWIVVJZFOS), Sandbox [CCFLB2ETX4AHNZ7D7PUWC54HVCRUDFZGO7LFHOETCJ7Q7OK3X3UBBGRF](https://stellar.expert/explorer/testnet/contract/CCFLB2ETX4AHNZ7D7PUWC54HVCRUDFZGO7LFHOETCJ7Q7OK3X3UBBGRF). The deployment has three such pairs
(`oz-1` to `oz-3`, 50 XLM bounty each); `oz-1` is used by the run above, so two are spare. `./run.sh --oz` plays the
same story on a fresh stack.

### Canonical run

> **PLACEHOLDER. Not recorded yet.** The final recorded run, `deployments/canonical.json`, will be added when the
> code is frozen: every transaction of one run of the final code, including the arm. Until then, the hashes above
> are from test runs.
>
> TODO: table of arm, claim, twin and thief transactions from `deployments/canonical.json`.

## Who it is for

The target is new deployments that keep a freeze role, and protocols whose emergency role is a single address that
someone can still hand over.

- **New vaults and pools on OpenZeppelin Stellar Contracts' `Pausable`.**
  **While frozen, withdrawals are blocked** (in our example vault, as are deposits): depositors cannot take money out
  until the pause is lifted. The protocol must add a `pauser()` getter that names one address, and `pause` and
  `unpause` callable by that address; OZ's own functions are fine, because the Guard asks `paused()` first. The team
  sets that address to its Guard. Our vault verifier reads any OZ `FungibleVault` as it is
  ([recipe and limits](docs/integration-guide.md#openzeppelin-pausable)). A list of role members, checked with
  `has_role`, does not fit. Shown end to end on testnet with OZ's own `FungibleVault` on OZ `Pausable` and `Ownable`,
  with one planted bug: the unprotected twin is drained for real, the protected vault is
  paused first and the finder paid, and the thief meets OZ's own `EnforcedPause`
  ([proof above](#second-pool-shape-a-vault-on-openzeppelin-pausable)).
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
  the team can lift it through its Guard at any time. Anyone with the deposit can cause one, at a rising price
  ([what that costs](docs/threat-model.md#griefing-what-a-false-freeze-costs)). After a payout the pool stays frozen
  until the team releases it.
- **A finder still trusts the protocol for some things**, such as not taking its role back before a reveal
  ([what a finder must still trust](docs/threat-model.md#what-a-finder-must-still-trust-finding-f10)).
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

Stopping a protocol by putting up a stake is older too. MakerDAO's
[Emergency Shutdown Module](https://developers.skyeco.com/archive/shutdown/emergency-shutdown/) (now deprecated) let MKR
holders who together deposited a set threshold of MKR shut down the whole protocol; the deposit could not be taken back.
[Drosera](https://github.com/drosera-network) (Ethereum) lets developers write "traps", contracts that watch on-chain
data and trigger on-chain responses through a network of operators. Break Glass differs in what triggers it: a small
deposit from anyone freezes one pool, is tied to a sealed attack with a deadline, and comes back when the attack is
proven.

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
| `./run.sh --full` | Also the DeFindex drill and the OZ vault (37 checks in all) |
| `./run.sh --oz` | Only the OZ vault, on a fresh stack: its bug drains the twin, the protected vault is armed, paid and stays paused, the thief gets OZ's `EnforcedPause` (14 checks) |
| `./run.sh --tests` | Also the contract tests (`cargo test`) first |

**Time:** `run.sh` takes about two minutes with a warm cache or `--prebuilt`: on 25 Dec 2026, on commit `61ff659`
with a warm cache, 127 s, of which the story took 111.1 s and "freeze and claim" to result 15.3 s; `--full` took
284 s and `--oz` 146 s. Earlier the same day `--prebuilt` from a clean clone took 144 s, and a run that compiles everything about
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
`arm` probes first and refuses an exploit whose reveal would be slashed (`--no-probe` skips that), and is refused on a
pool that is already frozen. `--source <identity | env:VAR>` picks the signing key; `keepalive` and `fund-exploit`
pay from a throwaway Friendbot key unless given one. For the protocol, `cli/bg hold <pool>` freezes and holds a pool
and `cli/bg release <pool>` lifts any freeze (the only way after a payout). `cli/bg --help` lists the rest:
`fund-exploit`, `expire`, `report`, `register`, `keepalive`.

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
| `contracts/` | Registry, Sandbox, Guard, Launcher, KitFactory, CometKit, verifiers; `contracts/examples/oz-vault`, the example target on OpenZeppelin `Pausable` |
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
[incidents and buyers](docs/incidents.md), [SDF's DeFi security standards](docs/sdf-standards.md),
[demo bounty terms](docs/bounty-terms.md),
[prototype log](docs/spike/RESULTS.md).

## Attack suite

We attacked the contracts ourselves: 27 rows of attacks, a state machine with 7 invariants, and fuzzers. The suite
**found six real bugs during the build (F1 to F6)**; an outside code review found a seventh, critical one (F7) that
the suite had missed, and a second review round found six more (F8 to F13). **All thirteen are fixed** and each has a
test that guards it. The last recorded run (run 5, commit `a9cbe7e`, 25 Dec 2026, report commit `bc08cc1`) passed all
27 rows (row 22 is the OZ `FungibleVault`), 104 of 104 tests and 5 of 5 testnet rows, and in its 16 freeze-first
trials the thief's pre-signed run failed on the frozen pool every time:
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
| F8 | Critical: anyone with one bond could lift a freeze he did not make (arm a pool the team froze, then reveal junk or let it expire). Now `arm` is refused on a frozen pool, an arm's end lifts only its own freeze, and every other freeze is a hold only the owner releases (row 23) |
| F9 | High: after every holder left a vault, its ratcheted floor made a do-nothing claim read "already broken" and pause it for free; an empty pool read broken too. Now the vault verifier's floor is fixed, empty pools read healthy, and an exploit holding every share is not paid (row 24) |
| F10 | High: an owner freezing the pool just before a sealed reveal turned a real exploit into "not proven". Now every claim lifts the freeze inside its own run (row 25) |
| F11 | Medium: under an arm, a loss under the minimum (1007) or a broken reading without a fall (1006) slashed the finder and unfroze the pool. Now the bond comes back and the pool stays held (row 26) |
| F12 | Medium: a griefer kept a pool frozen 13 ledgers in 15 for the same bond each time. Now the bond doubles after each slashed or expired arm, up to 64 times (row 27) |
| F13 | Low: the vault verifier spoke a custom interface and could not read a stock OpenZeppelin vault. Now it calls only OZ's `FungibleVault`, and the example vault is OZ's own |

```sh
attack/run.sh              # unit rows, state machine, fuzzers
attack/run.sh --testnet    # also the testnet rows
```

`cargo test --workspace` runs 185 tests (81 contract tests and the suite's 104) after `./scripts/fetch-comet.sh` and
`stellar contract build`; `cd sdk && npm test` runs the SDK's 39.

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
- **The OZ vault** (`contracts/examples/oz-vault`) is our own example: OpenZeppelin's own `FungibleVault` with the
  real OpenZeppelin `Pausable` and `Ownable`, and one bug we planted on purpose (`withdraw` clamps the shares it burns
  to what the caller holds). It is not a deployed protocol; no team runs it.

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

The OZ vault example builds on [OpenZeppelin Stellar Contracts](https://github.com/OpenZeppelin/stellar-contracts)
(`stellar-tokens`, `stellar-contract-utils`, `stellar-access`, `stellar-macros`), MIT, Copyright (c) 2024 OpenZeppelin.
Cargo fetches it at commit [`bb10b0a`](https://github.com/OpenZeppelin/stellar-contracts/commit/bb10b0a51dd331e6cacb6adf7bf87b706e413a12)
of `main`, because the crates.io release 0.8.0 needs soroban-sdk 28 and this repository uses 30; at that commit the
`Pausable`, `Ownable` and macro source is the 0.8.0 release's. None of its source is copied into this repository.
