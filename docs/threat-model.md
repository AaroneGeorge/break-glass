# Break Glass threat model

What Break Glass protects, who might attack it, where the trust boundaries are, and what it can never do. The
attack suite (`attack/`, results in `docs/attack-report.md`) tests every attack named here; the row numbers below
point to the tests.

## What Break Glass is, in one paragraph

A protocol escrows a bounty in a Registry and gives a Guard the role that can freeze its pool. A finder proves an
exploit by running it inside a frame the Sandbox always rolls back: the pool is measured before and after by a
verifier the protocol chose, the Sandbox fails with one code that encodes the loss, and the Registry pays the
bounty by that loss and freezes the pool in the same transaction. Nothing the exploit did survives, so the proof
costs the pool nothing. With freeze first, the finder arms the pool (a bond, an immediate freeze) and reveals the
exploit a ledger later; the thaw happens only inside the rolled-back frame.

## Assets

| Asset | Owner | What must hold |
|---|---|---|
| The escrowed bounty | the protocol, until a payout | Paid only for a proven loss, at most once per registration, at most the bounty, by the published formula; otherwise it stays until a withdraw after the full notice (rows 1, 7, 8; state machine) |
| The finder's bond | the finder | Back to the finder on a proven claim, on found-broken, on a pin change and when the protocol takes the Guard's role away; to the protocol only when the finder fails to prove or never reveals (rows 19, 20) |
| The protected pool's funds | the pool's users | A claim never moves them: the exploit runs only in the erased frame (rows 2, 3, 4) |
| The pool's liveness | the pool's users | It is frozen only by a payout, a found-broken report or an arm (which costs a bond; the freeze lasts until the reveal or an `expire` call), never by a scrap loss (rows 9, 18, 19) |
| The terms and pins | the protocol and the finders | The code a claim runs against (pool, verifier, Guard) is the code that was registered; a change pays nothing and starts a full notice before the escrow can leave (row 6) |
| The commitment | the finder | Binds payee, pool, exploit and salt; nobody can redirect, replay or delete it (rows 4, 14) |

## Actors

| Actor | Can | Wants |
|---|---|---|
| Protocol team (owner) | register, withdraw after the notice, unfreeze through the Guard, take the role back, upgrade its own code | protection; might also want to avoid paying |
| Finder | commit, arm (with a bond), reveal | the bounty |
| Copier / front-runner | see every transaction a finder sends, send his own first | the finder's bounty |
| Thief | run the exploit for real | the pool's funds |
| Griefer | spam commits, arms, found-broken reports, scrap losses | to freeze pools or block finders at low cost |
| Squatter | register pools or deploy Guards he does not control, forge role getters | to collect fees, or to make a kit look protected |
| Token issuer | a SAC issuer can claw back or revoke; a Wasm token's admin can do anything | to move escrow or fake losses |
| Verifier author | the protocol picks or writes the verifier | an honest measurement (or a lenient one) |
| Client / RPC | simulate, assemble and send | (a bad client under-counts resources; a bad RPC lies about state) |
| Network | ledger order, archival, a testnet reset | |

## Trust boundaries

1. **Exploit Wasm to Sandbox.** The exploit is untrusted code. It runs inside a frame that always fails, so its
   effects are rolled back. It can fail with any code it likes; only the Sandbox's own code is read, and
   `bg_iface::decode_loss` is the only parser (rows 1, 2). It can try to exhaust the budget: the claim then fails
   whole (row 3). It can re-enter the Registry, the Guard or the pool from inside the frame: every state change in
   there is erased with the frame (row 2).
2. **Sandbox to Registry.** The Registry trusts only its own kit's Sandbox (deployed together by the KitFactory)
   and reads one u32 code. Another kit's Sandbox cannot thaw this kit's Guards (row 16).
3. **Registry to verifier.** The protocol chooses the verifier; the Registry pins its code hash at `register`, so
   a swap (also through a Protocol 28 executable reference) is detected and pays nothing (row 6). The verifier's
   correctness is the protocol's choice and the largest residual risk: findings F2 and F6 were in the template
   verifier, not the Registry. The Sandbox measures the loss from `v0`, the verifier's reading taken in the claim's
   own frame just before the exploit (after the verifier's optional `prepare`), so value that accrued since
   deployment cannot hide a loss (finding F7, critical, fixed; row 21). The template's rules and conformance test
   are in `docs/verifier-template.md`.
4. **Guard to target.** The Guard holds a role the target grants. The Registry asks the target's own getter who
   holds the role; a forged getter fools only a kit that registered it (row 17), and boolean getters never count
   as armed. If the protocol takes the role back, claims stop paying and the finder's bond comes back (row 20). The
   freeze calls must succeed in the state they meet: the Registry pauses again after a proven armed claim, so a
   target whose pause fails when already paused (OpenZeppelin's `pausable::pause` called directly) reports a paused
   pool as not frozen. The OZ vault's `pause` is a no-op when paused (row 22, `docs/integration-guide.md`).
5. **Tokens.** The bounty token must be a Stellar Asset Contract (`NotSac`); the template verifier also refuses
   non-SAC pool tokens (row 13). SAC issuer powers remain (below).
6. **Client to network.** Simulation under-counts the bytes a rolled-back frame writes; the SDK pads them (row
   11). No claim needs a signature inside the frame (row 10).
7. **Time.** Commitments age out after `MAX_COMMIT_AGE`; an arm stops accepting its reveal after `arm_window`, and
   its freeze then lasts until someone calls `expire` (it never ends on its own); entries archive unless bumped
   (row 12).

## Attacks and where they are tested

| Attack | Defence | Row |
|---|---|---|
| Spoofed verdict (a paying code from anything but the Sandbox's measurement) | one parser of the Sandbox's own code; the exploit's and the verifier's failures are not verdicts | 1 |
| Re-entry from inside the frame | the frame is always rolled back; settlement happens after it | 2 |
| Budget or resource burn | the claim fails whole; only the sender pays fees | 3 |
| Copier redirects, replays or races a claim | the commitment binds the payee and salt; freeze first stops a thief who sees the arm | 4, 14 |
| Squatting a pool or a Guard | the target's own role getter, the owner's signature, call-list caps | 5, 17 |
| Verifier, pool or Guard code swapped | code-hash pins; a full notice after a change before the escrow can leave | 6 |
| Leaving early (withdraw before paying) | a notice period during which claims still pay | 7 |
| Overflow in terms or payout | bounds on every term; `MAX_BOUNTY` so `bounty × 10000` fits; overflow checks trap | 8 |
| Scrap losses and freeze spam | a loss floor (at least 10 bp) with no freeze under it; an arm costs a bond and a cooldown | 9, 19 |
| Signature replay | claims carry no signature; every signed call binds its arguments | 10 |
| Archival and testnet reset | `bump` keep-alive, the health check, restore before use | 12 |
| Hostile tokens | SAC-only bounty and pool tokens | 13 |
| Donation and ratchet games | held balance = min(balance, the pool's record); the ratchet only raises the floor | 15 |
| Calling the Sandbox directly, or from another kit | a direct call changes nothing; a Guard answers only its own kit's Sandbox | 16 |
| Free found-broken freezes | 1003 only when the pool really reads broken before the exploit runs | 18 |
| Slashing honest finders | the bond comes back when the role was taken or the pins changed | 20 |
| Hiding a real loss under an arm: donations booked with `gulp`, a `ratchet`, or fees from normal use lift the value above the deploy-time floor, so the reveal reads not proven and the finder is slashed (F7) | proven = a fall of more than 1 bp from `v0`, read in the claim's own frame; the floor marks only 1003; the verifier's `prepare` books an unbooked donation before `v0` | 21 |

Properties over whole lifecycles (the state machine in `attack/src/sm.rs`, with swap, donate and gulp steps): never
pays above the bounty; never pays when not proven; the pool is frozen after any paid claim; the bond is conserved;
the escrow is conserved; and (liveness, added with F7) a real exploit on a pool that reads healthy in the claim's
frame is paid, and an armed finder is never slashed for it.

## Griefing: what a false freeze costs

Anyone who posts the bond B can freeze a registered pool. The freeze lasts until the reveal, or until someone calls
`expire`; it never ends on its own. The team can lift it through its Guard at any time
(`forward("set_freeze_status", [false])` on Comet).

The numbers below use `arm_window` = 12 ledgers and B = 5 XLM from
[deployments/testnet.json](../deployments/testnet.json), the cooldown of 2 ledgers fixed in the Registry, and 5-second
ledgers (testnet's average over 100 ledgers on 25 December 2026). `expire` is accepted from the 13th ledger after the
arm, and the next arm 2 ledgers after that. So with someone calling `expire` at once, one bond buys 13 ledgers (about
65 s) of freeze in every 15, and keeping it up takes 48 bonds an hour, 1,152 a day.

| What the team does | Pool frozen | Griefer's bonds, 1 hour | 1 day | B = 5 XLM (hour / day) | B = 500 XLM (hour / day) |
|---|---|---|---|---|---|
| Nothing, and nobody calls `expire` | all the time | 1 | 1 | 5 / 5 XLM | 500 / 500 XLM |
| `expire` is called as soon as the window ends; the griefer arms again after the cooldown | 13 ledgers of 15 | 48 | 1,152 | 240 / 5,760 XLM | 24,000 / 576,000 XLM |
| The same, and the team lifts each freeze through its Guard k ledgers after the arm (k at most 13) | k ledgers of 15 | 48 | 1,152 | 240 / 5,760 XLM | 24,000 / 576,000 XLM |

Network fees come on top and are small: one `arm` was charged 0.016 XLM on 25 December
([tx dc6cb594...](https://stellar.expert/explorer/testnet/tx/dc6cb5944628e92014d643dac84c64e5831f32c4c7d7e2495fb3a74357cfb854)).
A bond is paid to the protocol only when `expire` (or a reveal that proves nothing) ends the arm. While an arm is open,
even with the freeze lifted, nobody else can arm or make a sealed claim on that pool.

**What a team should do.**

- Watch the `armed` event and call `expire` when the window ends (`cli/bg expire <pool>`). We have not built a watcher
  that does this.
- Set B at set-up (it is fixed at `register`) to at least what the pool loses in the time your team takes to notice and
  lift a freeze, and at least a 48th of what an hour of stopped trading costs you. On a pool with real volume that is far
  above the demo's 5 XLM. An honest finder gets B back on a proven claim.
- Keep `arm_window` short: with a window of W ledgers each cycle is W + 3 ledgers, so a longer window gives a griefer
  more frozen time per bond. It still has to leave the finder room to send the reveal.

## Limits: what Break Glass can never pay or stop

These are design limits, not bugs. A protocol should read them before it relies on Break Glass.

1. **It does not stop attackers who do not use it.** It is a bounty with an emergency brake, not a firewall. A
   thief who strikes before any finder arms the pool takes the funds, and Break Glass pays nothing (row 4 shows
   the race without freeze first: a thief who lands first wins). It cannot recover stolen funds.
2. **It pays only for what the verifier measures.** A loss the verifier does not see is not paid (a missed bug),
   and a verifier bug can pay for normal use (F2, F6 in the template, both fixed). Measuring against the wrong
   reference can also miss a real loss (F7, in the Sandbox: fixed by measuring from the claim's own `v0`). Losses
   to other protocols, oracle manipulation that hurts someone else, governance capture, stolen keys, front-end
   attacks and anything off-chain are outside it.
3. **It proves only what fits in one transaction.** The exploit, the measurement and the settlement share one
   transaction's budget (400M instructions on testnet per `stellar network settings`, 25 Dec 2026; a proven Comet claim costs about 50M). Exploits that
   need several transactions, several ledgers, time to pass, or another party's later action cannot be proven.
4. **It needs the attack's capital, and that capital is locked for good.** An inline exploit runs at its own
   contract address (`exploit_address(sha256(wasm))`), funded beforehand; the funding stands in for a flash loan.
   No claim spends it, because the run is rolled back, but nothing can ever withdraw it either: the Launcher
   deploys at that address only with the Sandbox's authorization, and the Sandbox asks only inside frames that
   always fail, so no contract ever exists there outside a claim. The finder gives the capital up when sending it.
   Any later claim with the same Wasm on that kit (any pool, any finder) can reuse it. The demo's 2,000 TUSDC per
   exploit address are test tokens we issue. A claim by address (`claim_sealed_at`) runs an exploit the finder
   deployed, whose own code decides whether its capital can be withdrawn.

   *Design note (not built): returning the capital.* A later version could hold finders' capital in a vault
   instead of at the exploit address: `deposit(finder, token, amount)`, `withdraw(finder)`, and
   `lend(exploit, token, amount)` callable only by the kit's Sandbox. The Sandbox would launch the exploit, `lend`
   it the capital, run it and fail as now, so the loan is rolled back with the frame and the vault never loses
   it; the finder withdraws whenever they like. It rests on the same rule as everything else here (the Sandbox
   never returns `Ok`), so a hostile outer caller still changes nothing. The cost is one more contract in the
   claim's code pins and one more `try_` call in the frame. A second route, also not built or tried, is a flash loan
   that the exploit takes and repays inside the frame.
5. **It pays at most the escrow,** scaled by the loss up to `full_at_bps`, and nothing under the floor.
6. **A freeze stops only what the target's freeze stops.** On Comet a freeze blocks swaps and joins; LPs can
   still exit. A protocol whose role cannot halt the bug path is not protected by the freeze.
7. **The protocol stays in control of its own code.** It can unfreeze, take the Guard's role back, change code or
   leave after the notice. Finders are protected by the notice period and the pins (a change pays nothing but the
   bond comes back), not by any power over the protocol. A protocol that leaves ends its bounty.
8. **Token issuers keep their powers.** A SAC issuer with clawback can take the escrow back (the next claim then
   fails whole, never half; row 13), and one with authorization control can freeze balances. The board should show
   these flags for the bounty and pool tokens.
9. **A successful claim publishes the exploit.** The Wasm is in the claim transaction. With freeze first the pool
   is already frozen when it becomes public; with a plain sealed claim the freeze lands in the same transaction.
   Pools that share the bug but are not registered are not protected.
10. **Liveness depends on keep-alive.** Entries archive without `bump` (or a restore); a testnet reset wipes
    everything. The health check reports both.
11. **The network and the client are trusted for ordering and resources.** A client that does not pad write bytes
    sends claims that fail on-chain (row 11); a lying RPC can make a client believe a claim would pay.
