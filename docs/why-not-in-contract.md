# Why not just put the check inside the protocol?

Often you should. If your code can change and you can write the property that must hold, assert it in the contract.
A bug that cannot happen needs no bounty. Break Glass is for what is left over.

## Where a check inside the contract does not reach

**Code that cannot be changed.** The Comet pool at the exploited commit has no upgrade function. Its controller can do
two things: freeze or unfreeze the pool, and hand the controller role to someone else. So a deployed pool of this kind
cannot be patched; at most whoever holds the controller can stop it. The fix for the August bug was opened the day after
the attack ([pull request #12](https://github.com/CometDEX/comet-contracts-v1/pull/12)). Our inference: a fix like that
reaches only pools deployed after it.

The freeze switch is only a lever while someone can sign for it. On the two mainnet Comet BLND-USDC pools (the exploited
one and its v1.1 replacement) the controller accounts have their only signer at weight 0 (checked 25 December 2026), so
there is no lever left there and Break Glass cannot be added to them
([accounts](integration-guide.md#comet-style-pool)). The case for Break Glass is a new deployment that will not change
its code but keeps a freeze role it can hand to a Guard.

**A property over a whole transaction.** A contract can check itself at the end of each of its calls. It cannot check
at the end of someone else's transaction, after all the calls in it. A verifier measures the pool before and after the
whole attack, whatever mix of calls it made.

**Cost and risk on the normal path.** A check inside the contract runs on every swap, and every user pays for it. If it
is wrong, it blocks honest users. A verifier runs only when someone claims.

**Code that has passed an audit and shipped.** Adding a check means changing the contract, reviewing it again and moving users.
Where the contract already has a role that fits (Comet's controller, or an OpenZeppelin `AccessControl` role that gates
`pause` and `unpause`, which a `has_role` Guard can hold), adding a Guard uses it and no line of the protocol changes.
Where it does not (a vault on OpenZeppelin `Pausable` with no role for pausing), the team has to add one before
deployment ([recipe](integration-guide.md#openzeppelin-pausable)).

## Why a freeze alone is not enough

A freeze button helps only if someone presses it in time. That needs a person who knows about the bug, a reason to tell
you, and someone awake to act. A bounty gives an outsider the reason. The claim is the press of the button: the same
transaction that proves the loss freezes the pool and pays.

## Why the freeze comes first

Freeze first: finder 16, thief 0. Without it: finder 8, thief 8. A claim carries the attack, and anyone who sees it
could run the attack for real before the freeze lands. On the final contracts (26 Dec 2026), with a plain sealed claim
and no arm, a thief whose real run was signed in advance and sent in the same moment as the reveal drained the pool 8
of 16 times: both landed in the same ledger in 15 of 16 trials, and transactions in one ledger are applied in the
order of their hashes; when the thief's came first, the claim found the pool already broken (1003) and paid nothing
([attack-report.md](attack-report.md#race-baseline-two-ready-transactions-in-the-same-ledger),
`deployments/evidence/race-2026-12-26.json`; the run of 25 Dec, `race-2026-12-25.json`, had 11 of 16). Read that as
an upper bound for a copier who reacts with one transaction: testnet has no public mempool, so a real copier would
first have to see the reveal. The early prototype lost 8 of 16 the same way on 18 Dec
([spike/RESULTS.md](spike/RESULTS.md)).

So with freeze first the finder posts a bond and freezes the pool before showing anything. The freeze is lifted only
inside the sandbox frame, which is always undone. In the attack run the thief's run, simulated and signed before the
arm and sent together with the reveal, failed on the frozen pool 16 of 16 times ([attack-report.md](attack-report.md),
row 4). That holds by design when the reveal succeeds, not by luck: the arm had landed and a ledger had passed before
either transaction was sent, so the thief met a frozen pool.

This does not help against a thief who strikes before the finder freezes the pool.

## Next to bug bounty programmes and automatic-pause monitoring

Both exist, and a team would run Break Glass beside them, not instead.

| | A bug bounty programme | Monitoring with automatic pause | Break Glass |
|---|---|---|---|
| What starts it | A private report | A rule or a service noticing activity on-chain | A finder's deposit, or a proven loss |
| Who decides | The team or the platform, after triage | Whoever wrote the rule or runs the service | The verifier's measurement and a formula |
| Stops the pool | When the team does | As soon as the rule fires, if the pause is wired to it | At the deposit, or in the proving transaction |
| Catches | Any bug a person can describe | What the rule looks for, once activity shows | Only a loss provable in one transaction |
| Is the bug public | No, until the team says | Only what is already on-chain | **Yes, once a claim reveals it** |

- **Bounty programmes** (on platforms such as Immunefi or HackerOne, or run by the team) cover far more kinds of bug.
  For example, [Aquarius's programme](https://docs.aqua.network/security/bug-bounties) (read 25 December 2026) takes
  reports by email or private message, sets rewards at its discretion, and forbids disclosing the bug to anyone else
  before a fix is deployed. A Break Glass claim publishes the attack, which terms like these do not allow, and pools with
  the same bug that are not registered stay exposed.
- **Monitoring.** [OpenZeppelin Monitor](https://docs.openzeppelin.com/monitor) is open source, supports Stellar and can
  send alerts, call webhooks or run scripts; a team could script a pause from it (our reading; we have not built it).
  Services such as Blockaid watch and alert too. These can react to an attacker who never sends a claim, which Break
  Glass cannot. They act on activity that has started; Break Glass can act before the first theft, if a finder gets
  there first.

## Why the reward follows the damage

A fixed reward pays the same for a scratch and for a drain. A reward decided afterwards is a negotiation. Here the
verifier measures the value lost inside the frame and the reward is `bounty * min(loss, full_at) / full_at`. Below a
floor the team sets (at least 0.1%), nothing is paid. A sealed claim under the floor freezes nothing; under an arm the
pool stays frozen and the finder's bond comes back, because the reveal has made the exploit public.

## What you give up

- You have to write a verifier, and a wrong one is dangerous. Our own template had two such bugs during the build
  (F2 and F6 in the [attack report](attack-report.md)): one paid for normal use, one let anyone freeze a healthy pool;
  the vault verifier paid a normal redemption on a vault that deploys capital (F14). All are fixed. See
  [verifier-template.md](verifier-template.md) and the conformance check in `crates/verifier-conformance`.
- A verifier sees what it measures: the value of one pool share and its own canary position. A theft of another
  holder's position that leaves both alone is not paid.
- A finder who posts a bond can freeze your pool until the reveal, or until anyone calls `expire` after the arm window, and then for your grace (`grace_ledgers`, about an hour in the demo) if nothing was proven; you can lift it through your Guard at any time. The bond doubles after each slashed or expired arm (up to 64 times). With the grace, a griefer who arms again after every grace keeps an unwatched pool frozen almost all the time for about 64 bonds an hour at the cap (320 XLM from a 5 XLM start) and about 1,200 bonds a day; if you release each grace at once it costs 13,755 XLM an hour ([cost table](threat-model.md#griefing-what-a-false-freeze-costs)). `cli/bg watch` tells you when an arm lands.
- After a payout, a found-broken claim or a code change, the pool stays frozen until you release it (`Guard.release`). Nobody else can reopen it, and no arm can start on it meanwhile.
- Attacks that need several transactions, several ledgers or someone else's later action cannot be proven.
- The reward sits in escrow while nothing happens.
- A thief who does not wait for a finder is not stopped. This is a bounty with an emergency brake, not a firewall.

In short: assert what you can in your code, keep a team that can freeze, and add Break Glass for the bug you did not
think of in code you cannot quickly change.
