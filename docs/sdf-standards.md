# Break Glass against SDF's DeFi security standards

On 20 July 2026 the Stellar Development Foundation published
[Stellar DeFi Security Standards and Best Practices](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)
(Justin Rice). It lists what SDF expects of a protocol that holds user funds. This table says what Break Glass does
for a protocol that adopts it. The post was read on 25 December 2026; the items are summarised in our words.

**Covers** means Break Glass does the item for the part it adds. **Partly** means it does some of it, and the team
still has work. **Does not** means it is entirely the team's job. Break Glass is one narrow control, not a security
programme, and most of the list is outside it.

| SDF asks for | Break Glass | Why |
|---|---|---|
| **Audits:** a published third-party audit before user funds, deployed code matching it, re-review on change | Does not | Break Glass is itself unaudited and testnet only. Its code-hash pins stop claims after the pool, verifier or Guard changes, which is not a review |
| Where there is no audit, say so unmistakably | Covers, for itself | README, site and [threat model](threat-model.md) say: not audited, testnet only |
| **A published disclosure policy:** where to report, scope, what to expect, no action against good-faith reporters | Does not | A claim is not a private report: it publishes the attack. A team still needs a policy of its own. Ours ([SECURITY.md](../SECURITY.md)) covers this repository and makes no legal commitment to reporters |
| **A standing bug bounty**, large next to what an attacker could take | Partly | The reward sits in escrow and pays by a formula. The team chooses its size, and it follows the loss of the submitted attack. The demo's 50 XLM is a token amount. Only bugs provable in one transaction, with capital the finder brings |
| **Triage and remediation** with committed timelines | Partly | A proven loss needs no triage: contracts check it, freeze and pay. Fixing the bug is the team's job |
| **Written risk procedures**, vendor and partner risk policy | Does not | Break Glass is one more dependency to put in that policy |
| **Team security procedures:** key custody, multisig, code review, deployment controls | Does not | Outside a contract's reach |
| **Economic risk:** stress tests, concentration limits, liquidation simulations, oracle modelling, parameter review | Does not | It measures a loss an attack causes; it does not model markets |
| **A first-loss buffer** (about 5% of liabilities) and insurance | Does not | The escrow is a finder's reward, not money for users |
| **Oracle guards** and circuit breakers on price feeds | Does not | It cannot pay or stop an attack that moves an oracle over several ledgers |
| **Bridge assumptions** and a response plan | Does not | |
| **Admin keys:** multisig, hardware storage, rehearsed emergency procedures | Does not | The team's owner keys are the team's to protect |
| **Circuit breakers and emergency pauses:** build them, test them, know who can pull the lever | Partly | The pool must have the pause. Break Glass wires a second set of hands to it: a proven claim, or a finder who posts a deposit. The team can still freeze or unfreeze through its Guard, and only the team reopens a pool after a payout, a found-broken claim or a code change (`Guard.release`). After an arm that proves nothing or expires, the pool stays frozen for the team's grace (`grace_ledgers`, 720 ledgers or about an hour in the demo) before anyone may reopen it (`end_grace`) |
| **Public documentation of every privileged role** | Partly | Documented for the role Break Glass takes ([role table](integration-guide.md#role-table-per-protocol)), not for the protocol's other roles |
| **Timelocks** on non-urgent privileged changes | Does not | Only the withdrawal of the escrowed reward has a notice period |
| **Clearly scoped emergency powers:** narrow, documented, with who can invoke them | Partly | Narrow in what it can do: freeze, and lift only a freeze its own arm made. An arm is refused on a pool that is already frozen, and every other freeze (the team's, or one left by a payout, a found-broken claim, a code change or an unpaid loss under an arm) is a hold that only the team lifts. Broad in who can start it: anyone with the deposit. The deposit doubles after each slashed or expired arm, up to 64 times. An arm that proves nothing leaves the pool frozen for the **grace**, a window the team sets at `register` (0 to 17,280 ledgers) to look at the attack the slashed reveal made public; the team can release it at any time, anyone after it. The grace makes an unwatched pool cheaper to keep frozen: about 64 deposits an hour once the deposit is at its cap (320 XLM from a 5 XLM start) and about 1,200 a day; a team that releases each grace at once gets 2,751 deposits an hour (13,755 XLM) back ([cost table](threat-model.md#griefing-what-a-false-freeze-costs)). The Guard can hold either a getter-named role or an OpenZeppelin `AccessControl` role (`has_role`), and the role can only pause and unpause. On a protocol with no narrow role (Blend) the Guard would need full admin |
| **On-chain governance** quorum and attack mitigations | Does not | |
| **Real-time monitoring and alerting**, able to pause on an alert | Partly, for its own events | It does not watch the protocol for attacks: it acts on a proof or a deposit, not on an alert, so keep monitoring. It does let a team watch what Break Glass does to its pools: `cli/bg watch <pool>` (or `--all`) prints every `armed`, `claimed`, `disarmed`, `grace_held`, `pins_changed` and withdrawal event and the Guard's `freeze_held` as it lands, and POSTs each to a webhook with `--webhook URL`; [monitor/](monitor/) has an OpenZeppelin Monitor configuration for the same events (written from OZ Monitor v1.7.0's source, not yet run under the OZ Monitor binary). A team that hears of an arm can `expire` it on time or release a grace it judges harmless |
| Technical safeguards that do not depend on a person being on call (decentralised protocols) | Partly | A claim freezes with nobody on call, but only when a finder brings one |
| **Incident lead and escalation path**, 48-hour report, post-mortem, analytics and law enforcement, restitution plan | Does not | The contract events and transactions are a record to start from, no more |
| **A public risk page:** audits, known limits, roles, dependencies, backstops, incident history | Does not | A protocol builds its own. Break Glass's limits are in the [threat model](threat-model.md) |
