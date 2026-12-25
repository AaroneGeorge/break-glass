# Break Glass

Freeze-first bug bounties for Soroban pools, on Stellar testnet.

A whitehat posts a small deposit and the pool freezes at once; then they prove the exploit in one transaction and are
paid; a thief who copies it finds the pool frozen.

![The site's first screen: the same attack on two pools. The unprotected pool falls from 1,000 to 885.44 test USDC; the protected pool keeps 1,000, is frozen, and the thief is refused.](docs/img/first-screen.png)

*The web page's recorded run, on test tokens (screenshot taken with the network blocked).*

**Who can adopt it today:** vaults on OpenZeppelin `Pausable` that name one pauser with a `pauser()` getter or grant
an OpenZeppelin `AccessControl` role; Comet-style pools whose controller can still sign; and new deployments that
keep a freeze role. A vault must count exactly its own balance (OpenZeppelin's default). The live Comet BLND-USDC
pools cannot, because nobody can sign for their controller ([who it is for](#who-it-is-for)).

## Freeze first

**Freeze first: finder 16, thief 0. Without it: finder 5, thief 11.** A claim that pays for an exploit has to carry
the exploit, and whoever sees it first can try it for real. On the final contracts (`./run.sh --race`, 25 Dec 2026, on
commit `bf01d67`, whose contracts are the deployed ones) a thief's real run, signed before anything else, was sent in
the same moment as the finder's reveal, 16 times with the arm and 16 times without it ([evidence](deployments/evidence/race-2026-12-25.json),
[attack report](docs/attack-report.md#race-baseline-the-same-thief-without-an-arm)). Without the arm (a plain sealed
claim: commit a hash, wait, reveal) both transactions landed in the same ledger every time, so the order the network
applied them in decided: when the thief's run applied first, it drained the pool and the claim read 1003 (already
broken: frozen, nothing paid). With the arm, the pool had frozen a ledger before the reveal, and the thief's run failed
on it every time. (Dated history: the early prototype's plain sealed claim lost 8 of 16 the same way on 18 Dec;
[spike, E5](docs/spike/RESULTS.md).) [HoneyPause](https://github.com/merklejerk/honeypause)'s README says that on
Ethereum mainnet a whitehat must therefore send the claim through a private mempool.

HoneyPause-style claims race the thief; Break Glass freezes first. The finder posts a deposit and freezes the pool with
only a hash public, then reveals the attack at least one ledger later. The freeze is lifted only inside the throwaway
run, which is always undone.

With freeze first, the thief's run, signed before the freeze and sent together with the reveal, failed on the frozen
pool 16 of 16 times, both in `./run.sh --race` and in attack run 6 ([attack report](docs/attack-report.md), row 4).
That holds by design when the reveal succeeds: the pool is already frozen when the attack becomes public, and a paid
claim leaves it frozen. It does not stop a thief who strikes before anyone has frozen the pool.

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
of one pool share (or of the verifier's own canary position, below) fell by more than 1 basis point from that first reading, and by at least the pool's minimum loss
(0.1% in the demo), the finder is paid and the pool stays frozen. Otherwise nothing is paid, and a finder who froze
the pool with an attack that proves nothing loses the deposit (it comes back if the pool was already broken, the loss
was under the pool's minimum, or the team changed the pool's code or took the freeze role back;
[code table](docs/API.md#the-code-table-sandbox-codes-and-registry-codes)). The proof and the payment happen in one
transaction.

**Holds and a rising deposit.** A finder can only freeze an open pool. After a payout, or when the deposit comes back
for any of the reasons above, the pool stays frozen until its team releases it (`cli/bg release`). The deposit doubles
after every attempt that proves nothing or runs out of time, up to 64 times (320 XLM in the demo), and comes down one
step an hour, counted from the end of the last grace.

**Grace.** A reveal that proves nothing has just made its attack public. So after it, and after an arm that runs out
of time, the pool does not reopen at once: it stays frozen for the pool's grace, `grace_ledgers` (720 ledgers in the demo, about an
hour). The team can release it at any time; after the grace anyone can end it (`cli/bg end-grace <pool>`), and no one
can arm the pool meanwhile. The team picks the grace at `register` (0 to 17,280 ledgers). The price: a griefer who arms
again after every grace keeps an unwatched pool frozen almost all the time for about 64 deposits an hour once the
deposit is at its cap (320 XLM at the demo's 5 XLM) and about 1,200 deposits a day (about 6,000 XLM). A team that
releases each grace at once is back at 2,751 deposits an hour (13,755 XLM)
([cost table](docs/threat-model.md#griefing-what-a-false-freeze-costs)).

**Canaries.** Each verifier holds a small position of its own in the pool (1 TUSDC of vault shares; LP shares on
Comet), and the loss it reports is the larger of the fall in value per share and the fall in that position. So an
authorization bug that takes a holder's position without moving the share price still pays, if it takes the canary.
The theft of another holder's position alone is not paid ([limits](#limits)). A verifier without its canary is refused
at set-up.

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

Deployment of 25 December 2026, from commit `c9851d9` (recorded in `abbf2c6`; ids in
[deployments/testnet.json](deployments/testnet.json)), and one live run of the web page on it
([site/smoke-runs/live-2026-12-25T23-24-20-839Z.json](site/smoke-runs/live-2026-12-25T23-24-20-839Z.json), pair-16).
In that run "Freeze and claim" took 23.3 s to the result, and the arm took and returned a 5 XLM bond.

| Step of the live run | On testnet |
|---|---|
| The attack run for real on the unprotected pool `CBXWZXSF...`: 1,000 -> 885.44 | [tx 32140c8a...](https://stellar.expert/explorer/testnet/tx/32140c8adaa4e1887484917d01e916a02b5230c623a06ef583cb1cd41ccd1250) |
| The arm on the protected pool `CDCMO3QV...`: 5 XLM bond, frozen at once | [tx 90d8bb9f...](https://stellar.expert/explorer/testnet/tx/90d8bb9fc1768334d49acfbdca89ba9ca447e1fcd576c6fe5a65dd6e07b6e05f) |
| The claim: paid 12.05 XLM, 241 basis points, bond back, frozen | [tx 87852218...](https://stellar.expert/explorer/testnet/tx/87852218a1d92da60f0919eb7ea85ce6e0523f38b66a9ac791afbbfee7fa618f) |
| A thief sends the same attack, prepared before the freeze and sent after the claim: fails with Comet's own `Error(Contract, #14)` (`./run.sh` signs the thief's run before the arm) | [tx 9eeb1e62...](https://stellar.expert/explorer/testnet/tx/9eeb1e626f7b0ce2e4fcc6b8d776964aad42023124682509a110497553c8282b) |

| Pool or contract | Id |
|---|---|
| Unprotected pool of that run | [CBXWZXSFNJ5V75NRI6L7Q37WEBRHY6EFVIIKA33XKSXHKTVRZTWIVZIQ](https://stellar.expert/explorer/testnet/contract/CBXWZXSFNJ5V75NRI6L7Q37WEBRHY6EFVIIKA33XKSXHKTVRZTWIVZIQ) |
| Protected pool of that run | [CDCMO3QV2DJKWMD4U2WKYXFPFJKQCRVYAZNOHUD4UURY3SMNJIM4IJTW](https://stellar.expert/explorer/testnet/contract/CDCMO3QV2DJKWMD4U2WKYXFPFJKQCRVYAZNOHUD4UURY3SMNJIM4IJTW) |
| Registry | [CCHEIKB6OT5AKKQFMJFELCI7WV7JOOII53GA7BSTIH4GFQLPLCQSRETJ](https://stellar.expert/explorer/testnet/contract/CCHEIKB6OT5AKKQFMJFELCI7WV7JOOII53GA7BSTIH4GFQLPLCQSRETJ) |
| Sandbox | [CDCTDJGEY4M3FZRYB2HS6NG4EY4OL4N5EGW4CI57BX32Y2DYUDO6V4SW](https://stellar.expert/explorer/testnet/contract/CDCTDJGEY4M3FZRYB2HS6NG4EY4OL4N5EGW4CI57BX32Y2DYUDO6V4SW) |
| Launcher | [CD6LXA3KK5OYY3HI5D6G2GC73KHMVIY5RDVXQ54WJBRLC2HKOBJFNA23](https://stellar.expert/explorer/testnet/contract/CD6LXA3KK5OYY3HI5D6G2GC73KHMVIY5RDVXQ54WJBRLC2HKOBJFNA23) |
| KitFactory | [CASIIRH6C2FHTBXWKCTRCBG7KCDWJKF4GAQEPHMGZFNRNJOGQLT5U6GD](https://stellar.expert/explorer/testnet/contract/CASIIRH6C2FHTBXWKCTRCBG7KCDWJKF4GAQEPHMGZFNRNJOGQLT5U6GD) |
| CometKit (makes the demo pools) | [CD4OQ2XUXFBLCJHQ5BH7JYMOAAB6777U7QUZJEFC2CG2PTXYWB22Y3I3](https://stellar.expert/explorer/testnet/contract/CD4OQ2XUXFBLCJHQ5BH7JYMOAAB6777U7QUZJEFC2CG2PTXYWB22Y3I3) |
| Runner (runs the attack for real on a twin) | [CCLEBWMQZWEGDP5PPHCMLVO4GGZ4QXNSLPRIT7TP2WRFDNXAJ33XB3QD](https://stellar.expert/explorer/testnet/contract/CCLEBWMQZWEGDP5PPHCMLVO4GGZ4QXNSLPRIT7TP2WRFDNXAJ33XB3QD) |

Deploy transactions:
[Launcher](https://stellar.expert/explorer/testnet/tx/59d0fecf35d7948242caf96e3bcc73f51b2119e74fa171e4cce167f0388b8f7c),
[KitFactory](https://stellar.expert/explorer/testnet/tx/9e727ca19f12afce751f049bf1f4d5423363ca3555c171274ae1ed744544ff5a),
[Registry and Sandbox kit](https://stellar.expert/explorer/testnet/tx/ceb78c8498f4b481dd506d7cf904ee32cdb70adc7a09cfe6aed24fc53d19dc5a),
[CometKit](https://stellar.expert/explorer/testnet/tx/94ec7e0cf150f4ba24324fe7d8918ccc0a3bd5eda96add399a30f577f2a3bbac),
[Runner](https://stellar.expert/explorer/testnet/tx/e1f7c18cd2b99648a6ac67eff88528a0a39392eb1e9e16b127ea93f057361873).
The deployment lists 30 spare Comet pairs for site visitors, 3 OZ vault pairs and one OZ `AccessControl` pair
([below](#two-more-pool-shapes-vaults-on-openzeppelin-pausable)), and a DeFindex kit (Registry
[CCAEHVC5ARQ5HBLXYDEOCGOJFJPRDENULFTJLG4REWVBHV64JOG7KOPK](https://stellar.expert/explorer/testnet/contract/CCAEHVC5ARQ5HBLXYDEOCGOJFJPRDENULFTJLG4REWVBHV64JOG7KOPK)). Every entry is extended to the maximum TTL (live
until ledger 9552963, about 180 days). It cost 2,118.47 testnet XLM over 173 transactions: 238.47 in fees (of which
209.77 TTL rent), 1,770 in escrow and 110 in DeFindex deposits. Used so far: pair-16 by the live run above, pair-18 by
an earlier live run on this deployment
([live-2026-12-25T22-40-05-770Z.json](site/smoke-runs/live-2026-12-25T22-40-05-770Z.json), "freeze and claim" 18.5
s), pair-27 by a rehearsal of the canonical run, pair-28 by the SDK's recorded-events test, OZ pair oz-1 and the
`AccessControl` pair role-1 by the vault runs below. On 26 Dec 2026 `cli/bg list --pairs` read 26 Comet pairs and 2
OZ pairs (oz-2, oz-3) as spare. The site and `cli/bg list --pairs` check each pair on-chain (registered, not paid, not
armed, twin not attacked) and skip used ones.

The DeFindex drill from `./run.sh --full` (25 Dec, 22:24 UTC, commit `1a8dfed`, the same contracts as this
deployment) paid 0.95 XLM for a 4.77% loss and paused the vault's strategy through its own EmergencyManager role
([tx b94f8666...](https://stellar.expert/explorer/testnet/tx/b94f8666b551a2664d69bde7e6dadfef5efecc8b71de4b2365b3102c7aa1b2ab) is the claim; the run report stays in
`target/runs/`). The committed evidence, [deployments/evidence/defindex-2026-12-25.json](deployments/evidence/defindex-2026-12-25.json),
is the same drill from an earlier `--full` run (commit `61ff659`, before the grace and canary changes), with the same
result.

"Make my own pair" on this deployment, in [site/smoke-runs/](site/smoke-runs/):
`own-2026-12-25T23-25-21-026Z.json` (the visitor's keys made a pair in 16.2 s for 0.52 XLM in fees, and "Freeze and
claim" took 18.7 s to the result) and its fallback when no spare pair is fresh,
`own-fallback-2026-12-25T23-26-16-566Z.json` (16.1 s, 18.6 s). The files from 22:40 UTC on 25 Dec are on this
deployment; the older files there are from earlier deployments.

### Two more pool shapes: vaults on OpenZeppelin `Pausable`

The same Registry, Sandbox and Guard code protect OpenZeppelin Stellar Contracts' own share vault, `FungibleVault`,
with OZ `Pausable`, in two shapes ([recipe](docs/integration-guide.md#openzeppelin-pausable)). Both vaults are our
examples, each with one bug we planted, run on the published pairs on 25 Dec 2026.

**A `pauser()` getter, with OZ `Ownable`** ([`contracts/examples/oz-vault`](contracts/examples/oz-vault/src/lib.rs)):
the Guard holds a narrow `pauser` role. The bug: `withdraw` clamps the shares it burns to what the caller holds
instead of refusing, so one share withdraws everything. Pair `oz-1`, 14 of 14 checks
([deployments/evidence/oz-vault-2026-12-25.json](deployments/evidence/oz-vault-2026-12-25.json)); arm to result took
18 s.

| Step | On testnet |
|---|---|
| The bug run for real on the unprotected twin `CDDCMC3Y...`: a 1 TUSDC deposit takes the vault, 1,000 -> 0 | [tx 27faba65...](https://stellar.expert/explorer/testnet/tx/27faba655474acbc42b6f5acfc566d88f0248aef1937071699366b59d00ebee4) |
| Arm on the protected vault `CADHZNKY...`: bond posted, paused at once through OZ `Pausable` | [tx 7136fc18...](https://stellar.expert/explorer/testnet/tx/7136fc18efc57db74084cc3574017ad4ca1237844fea711c38bd2dc31a059168) |
| The claim: paid the full 50 XLM for a 100% loss; the vault keeps its 1,001 TUSDC (1,000 and the canary's 1) and stays paused | [tx 742461e5...](https://stellar.expert/explorer/testnet/tx/742461e5c5c0ce980b3cfb3b674e6b537a0cdf471673856400ba9c420ba72a71) |
| The thief's run, signed before the arm: fails with OpenZeppelin's `EnforcedPause`, `Error(Contract, #1000)` | [tx b80c71b4...](https://stellar.expert/explorer/testnet/tx/b80c71b42bd1346939d86ae2b41008bfe898e9143e3f06061c408d9a86952e16) |

**An OZ `AccessControl` role, checked with `has_role`** ([`contracts/examples/oz-role-vault`](contracts/examples/oz-role-vault/src/lib.rs)):
the Guard is made with `Registry.new_role_guard` and is granted the OZ role `pauser`, and the vault's `pause` and
`unpause` are `#[only_role(caller, "pauser")]`. The bug: `withdraw` never asks the holder to authorize, so anyone can
withdraw anyone's position. That leaves the share price unchanged; the claim is paid because the exploit takes the
verifier's canary position. Pair `role-1`, 14 of 14 checks
([deployments/evidence/oz-role-2026-12-25.json](deployments/evidence/oz-role-2026-12-25.json)); arm to result took
13.3 s.

| Step | On testnet |
|---|---|
| The bug run for real on the unprotected twin `CBULPUAN...`: the depositor's whole position taken without its signature, 1,000 -> 0 | [tx 5a19e80b...](https://stellar.expert/explorer/testnet/tx/5a19e80b268dde2077d680c00dba26698b5e77d955d729dbb18c0bc567c7c288) |
| Arm on the protected vault `CBVGSBRI...`: bond posted, paused at once through the Guard's OZ role | [tx 43d671b1...](https://stellar.expert/explorer/testnet/tx/43d671b12438e84238a06af1cc7247dd0a046f33b9841a0512f2a3ab03520d1e) |
| The claim: the canary's 100% loss, paid the full 50 XLM; the vault keeps its 1,001 TUSDC and stays paused | [tx da96d6c4...](https://stellar.expert/explorer/testnet/tx/da96d6c45589b8fd43851a400d3ca48d9da69334000898d128b5b0ba09779063) |
| The thief's run, signed before the arm: fails with `EnforcedPause`, `Error(Contract, #1000)` | [tx a9ff85ce...](https://stellar.expert/explorer/testnet/tx/a9ff85ceaa01474a73201d7103f43936bddc4d558a3e715b0c97b8e08747114a) |

OZ vault kit: Registry [CDNKBKF2ZEFJ6EKAABYZ7QAZ3YVU5ESRNKWV6U2XNVYJRSXDMXP6UMDA](https://stellar.expert/explorer/testnet/contract/CDNKBKF2ZEFJ6EKAABYZ7QAZ3YVU5ESRNKWV6U2XNVYJRSXDMXP6UMDA), Sandbox
[CDQMHCC4XSDWY44LNIRHSAOOP6WZ25ZAEQSQORQBUU5F3RCVGAPN6X2E](https://stellar.expert/explorer/testnet/contract/CDQMHCC4XSDWY44LNIRHSAOOP6WZ25ZAEQSQORQBUU5F3RCVGAPN6X2E). The deployment has three `pauser()` pairs (`oz-1` to
`oz-3`) and one `AccessControl` pair (`role-1`), 50 XLM bounty each; `oz-1` and `role-1` are used by the runs above, so
`oz-2` and `oz-3` are spare. `./run.sh --oz` plays both stories on a fresh stack (28 checks).

**What the vault verifier supports.** Only vaults whose `total_assets` is exactly their own balance, which is
OpenZeppelin's default. Its constructor refuses a vault that counts assets deployed elsewhere (`NotIdle`), a reading
that finds `total_assets` above the balance pays nothing (1003), and capital moved out inside a claim's frame reads
1006 (not paid). Capital-deploying vaults (DeFindex-style strategies) need a verifier of their own.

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
  **While frozen, withdrawals are blocked** (in our example vaults, as are deposits): depositors cannot take money out
  until the pause is lifted. Two shapes fit. Either a `pauser()` getter that names one address, with `pause` and
  `unpause` callable by it (the team sets that address to its Guard), or OZ `AccessControl` with a `pauser` role
  granted to a `has_role` Guard (`Registry.new_role_guard`); OZ's own functions are fine, because the Guard asks
  `paused()` first. Our vault verifier reads an OZ `FungibleVault` as it is, if the vault counts exactly its own
  balance (OZ's default); vaults that deploy capital elsewhere are refused
  ([recipe and limits](docs/integration-guide.md#openzeppelin-pausable)). Both shapes are shown end to end on testnet
  with OZ's own `FungibleVault`, each with one planted bug: the unprotected twin is drained for real, the protected
  vault is paused first and the finder paid, and the thief meets OZ's own `EnforcedPause`
  ([proof above](#two-more-pool-shapes-vaults-on-openzeppelin-pausable)).
- **Protocol teams with a narrow emergency role.** A Comet-style pool controller is shown here, on pools we deployed;
  it works where the controller can still sign. A DeFindex vault manager is shown in a drill (the vault has no bug).
  Aquarius is still not covered: its emergency role can stop a pool but not restart it, and it has no `has_role` view,
  so neither Guard mode can hold it. Blend is not tried and would mean handing over full admin. See the
  [integration guide](docs/integration-guide.md).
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
- **A freeze lasts at least until the reveal.** An arm's freeze lasts until the reveal, or until someone calls
  `expire` after the arm window, and then for the grace (about an hour in the demo) if nothing was proven; the team can
  lift it through its Guard at any time. Anyone with the deposit can cause one, at a rising price, and with the grace
  an absent team's pool can be kept frozen almost all the time for about 64 deposits an hour at the cap
  ([what that costs](docs/threat-model.md#griefing-what-a-false-freeze-costs)). After a payout the pool stays frozen
  until the team releases it.
- **A finder still trusts the protocol for some things**, such as not taking its role back before a reveal
  ([what a finder must still trust](docs/threat-model.md#what-a-finder-must-still-trust-finding-f10)).
- **A thief who does not wait** and strikes before anyone freezes the pool is not stopped. Nothing is recovered.
- **It pays only for what the verifier measures.** The verifier is written per pool, and a wrong one can miss a loss
  or pay for normal use. Ours watch the value of one pool share and their own canary position: the theft of another
  holder's position that leaves both alone is not paid. The vault verifier supports only vaults that count exactly
  their own balance.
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

Automatic bounties with an emergency halt are older still. [Hydra](https://www.usenix.org/conference/usenixsecurity18/presentation/breindenbach)
(Breidenbach, Daian, Tramèr and Juels, USENIX Security 2018) runs several independently written versions of a
contract side by side (N-of-N-version programming); when they disagree at runtime it pays the bounty automatically and
halts the contract, and its Submarine Commitments hide a bounty claim from those who would race it on-chain. Break Glass
differs in three ways: it needs one implementation and a per-pool verifier, not several versions; it pays by the loss
the submitted exploit causes in a rolled-back run of the live pool, not for any disagreement; and instead of hiding the
claim it freezes the pool first, so a copier sees the attack only once the pool is frozen.

Stopping a protocol by putting up a stake is older too. MakerDAO's
[Emergency Shutdown Module](https://developers.skyeco.com/archive/shutdown/emergency-shutdown/) (now deprecated) let MKR
holders who together deposited a set threshold of MKR shut down the whole protocol; the deposit could not be taken back.
[Drosera](https://github.com/drosera-network) (Ethereum) lets developers write "traps", contracts that watch on-chain
data and trigger on-chain responses through a network of operators. Break Glass differs in what triggers it: a small
deposit from anyone freezes one pool, is tied to a sealed attack with a deadline, and comes back when the attack is
proven.

What we add, and did not find in Hydra, HoneyPause or ProofOfHack (our search was not exhaustive), is one mechanism:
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
| `./run.sh --race` | Also 16 freeze-first trials (the thief's run, signed before the arm, is sent together with the reveal) and 16 baseline trials (the same thief against a plain sealed claim with no arm). Prints both tallies; never fails on them; writes `deployments/evidence/race-<date>.json` |
| `./run.sh --full` | Also the DeFindex drill and both OZ vaults (51 checks in all) |
| `./run.sh --oz` | Only the two OZ vaults, on a fresh stack: the `pauser()` vault and the `AccessControl` vault. Each bug drains its twin, the protected vault is armed, paid and stays paused, the thief gets OZ's `EnforcedPause` (28 checks) |
| `./run.sh --tests` | Also the contract tests (`cargo test`) first |

**Time:** `run.sh` takes about two minutes with a warm cache or `--prebuilt`. On 25 Dec 2026, on the deployed contracts
(commit `abbf2c6` and the evidence commits after it, which change no contract) with a warm cache, wall clock:
`./run.sh` 132 s for 18 of 18 checks (the story 108.7 s, "freeze and claim" to result 16 s); `--oz` 262 s for 28 of
28; `--full` 392 s for 51 of 51; `--race` 939 s (the story, 16 freeze-first and 16 baseline trials). On an earlier
commit the same day `--prebuilt` from a clean clone took 144 s, and a run that compiles everything about four minutes
(228 s). A first run also compiles Comet and our contracts, so allow a few minutes more. Friendbot limits requests; if you see HTTP 429, wait a few minutes and run again.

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
run (from the early prototype until the canonical run is added, and labelled so), can replay it in about 15 seconds
with no network ("Replay the recorded run"), and can run the three steps live with keys made in your browser. See
[site/README.md](site/README.md).

## Command line

`cli/bg` talks to the deployment in `deployments/testnet.json`. It builds the SDK on first use.

```sh
cli/bg health                  # are all entries alive?
cli/bg list --pairs            # the spare pool pairs
cli/bg status <pool>           # escrow, pins, freeze, balances
cli/bg probe <pool> --wasm exploit_comet    # would a claim pay? nothing is sent (needs a build first)
cli/bg outcomes                # every result code in plain words, for a sealed claim and under an arm
cli/bg watch <pool>            # follow a pool's events as they land (or --all; --webhook URL to POST each one)
```

To claim, make a funded identity (`stellar keys generate bg-alice --network testnet --fund`), then
`cli/bg arm <pool> --wasm exploit_comet` and `cli/bg claim <pool> --wasm exploit_comet`. This uses up a spare pair.
Without the Stellar CLI, give the key as `--source env:VAR`; otherwise `arm` and `claim` stop with a message that says
so.
`arm` probes first and refuses an exploit whose reveal would be slashed (`--no-probe` skips that), and is refused on a
pool that is already frozen. `--source <identity | env:VAR>` picks the signing key; `keepalive` and `fund-exploit`
pay from a throwaway Friendbot key unless given one. For the protocol, `cli/bg hold <pool>` freezes and holds a pool
and `cli/bg release <pool>` lifts any freeze (the only way after a payout, and the way to end a grace early);
`cli/bg register ... --grace <ledgers>` sets the grace. After a grace, anyone can call `cli/bg end-grace <pool>`.
`cli/bg --help` lists the rest: `fund-exploit`, `expire`, `report`, `keepalive`.

**Watching a pool.** `cli/bg watch <pool>` (or `--all`) prints every `armed`, `claimed`, `disarmed`, `grace_held`,
`pins_changed` and withdrawal event of the Registry, and the Guard's `freeze_held`, as it lands; with
`--webhook URL` it also POSTs each one as JSON, so a team hears about an arm within seconds and can call `expire` or
release a grace it judges harmless. [docs/monitor/](docs/monitor/) has an OpenZeppelin Monitor configuration for the
same events; it has not yet been run under the OpenZeppelin Monitor binary.

## SDK

The package is in `sdk/` and is not published to npm; `cd sdk && npm pack` builds a standalone tarball. The site
imports it from source under the name `@break-glass/sdk`.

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
| `contracts/` | Registry, Sandbox, Guard, Launcher, KitFactory, CometKit, verifiers; `contracts/examples/oz-vault` and `contracts/examples/oz-role-vault`, the example targets on OpenZeppelin `Pausable` (with `Ownable`, and with `AccessControl`) |
| `crates/iface` | Shared types, the code table, payout maths |
| `crates/verifier-conformance` | The conformance check a new verifier should pass before it is registered (healthy when fresh, normal use never lowers its value, bounded cost, read-only, a real attack reads as a fall) |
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

We attacked the contracts ourselves: 31 rows of attacks, a state machine with 7 invariants, and fuzzers. The suite
**found six real bugs during the build (F1 to F6)**; an outside code review found a seventh, critical one (F7) that
the suite had missed; a second review round found six more (F8 to F13), and a third round three more (F14 to F16).
**All sixteen are fixed** and each has a test that guards it. The last recorded run (run 6, commit `abbf2c6`, 25 Dec
2026) passed all 31 rows (row 22 is the OZ `FungibleVault`, row 31 the `has_role` Guard on OZ `AccessControl`), 118 of
118 tests and 5 of 5 testnet rows, and in its 16 freeze-first trials the thief's pre-signed run failed on the frozen
pool every time: [docs/attack-report.md](docs/attack-report.md). It is our own testing, not an audit.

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
| F14 | High: on a vault that deploys capital, a holder's ordinary redemption read as a loss and was paid. Now the vault verifier supports only vaults that count exactly their own balance (refused at set-up otherwise), and capital moved inside a claim's frame reads 1006, not paid (row 28) |
| F15 | High: an authorization bug that takes a holder's position at an unchanged share price read "not proven", slashed the finder and reopened the pool. Now each verifier holds a canary position and pays for its loss (row 29) |
| F16 | Medium: a slashed or expired arm reopened the pool at once, though the slashed reveal had just made its attack public. Now the pool stays frozen for the grace (row 30) |

```sh
attack/run.sh              # unit rows, state machine, fuzzers
attack/run.sh --testnet    # also the testnet rows
```

`cargo test --workspace` runs 214 tests (96 contract tests and the suite's 118) after `./scripts/fetch-comet.sh` and
`stellar contract build`; `cd sdk && npm test` runs the SDK's 56; `cd site && npx playwright test tests/offline.spec.ts`
runs the page's 2 offline tests.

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
- **The OZ vaults** are our own examples: OpenZeppelin's own `FungibleVault` with the real OpenZeppelin `Pausable`,
  one with `Ownable` (`contracts/examples/oz-vault`; planted bug: `withdraw` clamps the shares it burns to what the
  caller holds) and one with `AccessControl` (`contracts/examples/oz-role-vault`; planted bug: `withdraw` never asks
  the holder to authorize). They are not deployed protocols; no team runs them.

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
