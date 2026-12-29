# Incidents on Stellar in 2026, and who Break Glass is for

Sources were checked on 25 December 2026. Anything we could not confirm is marked **unverified**. Break Glass was
not running for any of these pools, and we make no claim about what would have happened if it had been.

## Incident ledger

| Date (2026) | What was hit | Loss | Cause | Break Glass |
|---|---|---|---|---|
| 22 February | YieldBlox DAO pool on Blend V2 | about $10M | An oracle price was pushed up through a thin market, then borrowed against | **Cannot pay or stop it** |
| 25 August | Comet BLND-USDC pool (the backstop token of Blend) | 717,518.92 USDC | A swap with the same token in and out corrupted the pool's recorded reserve | **Replayed here** on testnet against Comet's own code |
| 6 December | Six Aquarius pools holding Ultra Token yield assets | about $119,600, about $59,900 of it frozen afterwards | Two bugs together: a missing input check in the pool, and tokens that accepted a negative transfer as a no-op | **Not shown, not tried** |

### 22 February: YieldBlox

- One trade on a thin market moved the price of the collateral token (USTRY) from about $1.06 to about $106.74. The
  oracle reported it, and two borrows followed a few minutes later.
- The source gives $10.97M; it also quotes the operator's own figure of about $10M.
- Validators froze about 48M XLM of the stolen funds, by configuration changes, after Blockaid identified the attacker's
  accounts ([Blockaid's report](https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack)).
- Source: <https://rekt.news/yieldblox-rekt>.
- Why Break Glass does not cover it: the attack needs a market trade, then time for the oracle to read it, then the
  borrow. A claim is one transaction from the pool's current state.

### 25 August: Comet

- Comet's swap functions accepted the same token as input and output. Two copies of one reserve record were updated
  and the second was saved over the first, so the recorded USDC reserve fell below what the pool held.
- **Unverified, one source, now offline:** a write-up by Olympix gave 36 calls between 03:51 and 04:44 UTC,
  and one round at 04:08 that borrowed 530,000 USDC from a Blend pool and repaid it in the same transaction.
  No live source repeats these figures (see Sources), and we use them nowhere else.
- A fix, "reject same-token swaps", was opened on 26 August at 03:39 UTC and merged on 2 September
  ([pull request #12](https://github.com/CometDEX/comet-contracts-v1/pull/12)).
- Community white hats used the same method to secure roughly 190,022 USDC and 23,169,807 BLND that were still in the
  pool, for return (Lumen Loop's summary of Script3's post-mortem). **Unverified:** whether any of the 717,518.92 USDC
  taken came back; the sources do not say, and an earlier source disagreed.
- Sources: [Lumen Loop's summary of Script3's post-mortem](https://lumenloop.com/news/comet-blnd-usdc-lp-incident-post-mortem)
  (28 August; it gives 717,518.92 USDC and links the post-mortem on x.com, which we did not open);
  [a curated note on Lumen Loop](https://lumenloop.com/knowledge/token-swap-bug-let-attacker-drain-usdc-comet-blnd-usdc-pool-AaIuJWZIf125HxuiaoMoGg)
  ("about 718,000 USDC" in its text, 717,518.92 in its entry for the post-mortem); both pages were live on 26
  December. Olympix's write-up (`olympix.security/exploits/cometdexs-718k-loss-and-how-olympix-would-have-prevented-it`)
  returned "not found" when fetched on 25, 26 and 29 December; the call count and the times come from the copy of it
  still held by a search index, and no live source we found repeats them.
- What we replay: Comet built from its own repository at the commit that was exploited (`ef4cbfad`). The pool, its
  size, its test tokens and the attack contract are ours. See [API.md](API.md) and the
  [README](../README.md#proof-on-testnet).
- The pool that was attacked, and its v1.1 replacement, could not adopt Break Glass: on 25 December their controller
  accounts had their only signer at weight 0 ([accounts](integration-guide.md#comet-style-pool)).

### 6 December: Aquarius and Ultra Token

- The pool's exact-output swap accepted an oversized maximum input, which turned negative when converted. Stellar
  asset contracts reject a negative transfer; the yield tokens treated it as a no-op and reported success.
- According to the source, the token issuer covered the losses and users lost nothing.
- Sources: [summary](https://lumenloop.com/news/ultra-token-aquarius-post-mortem-december-6-incident) and
  [note](https://lumenloop.com/knowledge/december-6-2026-aquarius-drain-combined-missing-pool-input-AaJhbl-Gd56zV2vs_NI-5g)
  of the issuer's post-mortem. We did not read the original post-mortem.
- Why it says "not shown": we have not built a replay, a verifier or a Guard for these pools. We read the role an
  Aquarius pool could hand to a Guard ([integration-guide.md](integration-guide.md)), and no more.

## Next to Stellar's 2026 security work

| Layer | What it does | Who acts |
|---|---|---|
| Network: CAP-77 Quorum Freeze (Protocol 26) | Makes chosen ledger entries (contract data and code, accounts, trustlines) unreachable: transactions that touch them are rejected. Validators can let specific recovery transactions through | A quorum of validators, by a network configuration vote |
| Monitoring, for example Blockaid | Watches activity on-chain, raises alerts and traces funds | The service, and the teams and validators it informs |
| Application: Break Glass | Freezes one registered pool through the pool's own role, when a finder arms it or in the transaction that proves a loss | Any finder with a runnable proof |

Break Glass is the app-level, permissionless brake. The protocol opts in once; after that no vote and no reply is
needed, and there is no report to triage, because contracts run the proof and pay by a formula. It is also much
narrower than the other two: one pool, only a loss that can be proven in one transaction, and only before the money
is taken. It cannot freeze stolen funds.

Sources, read on 25 December 2026:
[CAP-0077](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0077.md) (status Final, Protocol 26);
[the Stellar Development Foundation's post on Quorum Freeze](https://stellar.org/blog/foundation-news/quorum-freeze-cap-77-governed-onchain-incident-response)
(5 May 2026);
[Blockaid's report on the February exploit](https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack).

## Buyer page

### The problem

A person who finds a live bug in a pool today sends a message and waits. Someone has to read it, believe it, decide
what it is worth and, if the bug is being used, press a freeze button. For example, Blend's documentation describes a
personal bounty from the chief executive of Script3 whose amounts are at his discretion
(<https://docs.blend.capital/audits-and-bug-bounties>).

Freezing is often slow even where a freeze exists. A study of DeFi attacks on Ethereum and BNB Chain from 2018 to
2022 found that of 87 victim protocols with an emergency pause, 51 paused within 48 hours and one within the first
hour ([Zhou and others, arXiv 2208.13035](https://arxiv.org/abs/2208.13035)).

### Who it is for

| User | What they do | State |
|---|---|---|
| A protocol team whose pool has a narrow emergency role | Lock a reward, give a Guard the freeze role, write or reuse a verifier | Shown for a Comet pool controller, on our own pools. The mainnet Comet BLND-USDC pools cannot adopt it |
| A new vault or pool on OpenZeppelin `Pausable` | Add a `pauser` role that may only pause and unpause, give it to a Guard. Withdrawals the pause covers are blocked while frozen | Shown on our own example vault with a planted bug |
| A vault manager (DeFindex) | Give a Guard the Emergency Manager role | Freeze path shown in a drill; DeFindex had no bug |
| A pool admin on Aquarius | Give a Guard an emergency pause role | Role read in source; **not tried** |
| A finder | Send an attack as a Wasm contract and get paid if it loses the pool value | Shown with our own demo attack |
| Depositors in a protected pool | Nothing to do; their pool is frozen when a loss is proven | A guess: we have asked nobody |

**No protocol team has been contacted.** None has asked for this, agreed to use it, or signed anything. We have no
evidence of demand beyond the incidents above.

### What a team takes on

| Question | Answer |
|---|---|
| Who decides the payout? | The protocol's verifier and the published formula: `bounty * min(loss, full_at) / full_at` |
| Who presses the freeze? | The same transaction that proves the loss, or a finder's bond when they arm |
| What do we hand over? | The role that freezes (on Comet, the pool controller). The team keeps it in its own Guard and can take it back |
| What does it cost while nothing happens? | The reward stays locked in escrow. It can be withdrawn after a notice period the team chose. Break Glass takes no fee. Network rent applies: in the round-3 spike, spawning a Comet pool with its Guard and registration in one transaction cost about 1.22 XLM, mostly rent (about 0.34 XLM for the simpler round-2 demo pool; [spike/RESULTS.md](spike/RESULTS.md)) |
| What can a false alarm cost? | A finder's arm freezes the pool until the reveal, or until anyone calls `expire` once `arm_window` ledgers (12 in the demo) have passed: the freeze does not end on its own, so the team (or anyone) calls `expire`, and the team can also lift it through its Guard at any time. If nothing is proven the finder loses the bond (5 XLM in the demo) to the protocol. The team sets both |
| What assurance is there? | None from outside. The code is not audited. See the [attack report](attack-report.md) and [threat model](threat-model.md) |
| Does it cover attacks that take several transactions? | No |

### Compared with what a team has today

| | Private report to the team | A monitoring service holding a pause key | Break Glass |
|---|---|---|---|
| Who can raise the alarm | Anyone | The service | Anyone |
| What must be trusted | The team's triage | The service's judgement and key | The verifier and these contracts |
| Time from proof to freeze | As fast as people act | As fast as the service acts | The same transaction |
| Reward to a finder | Decided afterwards | None | Published formula, paid at once |
| Handles attacks no program can measure | Yes | Sometimes | No |

Break Glass does not replace a disclosure process. It handles one case: a bug that can be proven by running it.
More: [bug bounty programmes and automatic-pause monitoring](why-not-in-contract.md#next-to-bug-bounty-programmes-and-automatic-pause-monitoring),
and [SDF's DeFi security standards](sdf-standards.md).
