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
| The finder's bond | the finder | Back to the finder on a proven claim (paid, or under the floor: 1006, 1007), on found-broken, on a pin change and when the protocol takes the Guard's role away; to the protocol only when the finder fails to prove or never reveals (rows 19, 20, 26) |
| The protected pool's funds | the pool's users | A claim never moves them: the exploit runs only in the erased frame (rows 2, 3, 4) |
| The pool's liveness | the pool's users | It is frozen only by a payout, a found-broken report, the owner, or an arm (which costs a bond that doubles after each slashed or expired arm; the freeze lasts until the reveal or an `expire` call, and after a slash or an expiry for the grace, `terms.grace_ledgers`, unless the owner releases it), never by a sealed scrap loss (rows 9, 18, 19, 27, 30) |
| Who holds a freeze | whoever made it | An arm starts only on an open pool and its end lifts only its own freeze; every other freeze (the owner's, found-broken, a proven loss, a pin change) is a hold only the owner lifts (row 23, invariant 7) |
| The terms and pins | the protocol and the finders | The code a claim runs against (pool, verifier, Guard) is the code that was registered; a change pays nothing and starts a full notice before the escrow can leave (row 6) |
| The commitment | the finder | Binds payee, pool, exploit and salt; nobody can redirect, replay or delete it (rows 4, 14) |

## Actors

| Actor | Can | Wants |
|---|---|---|
| Protocol team (owner) | register, withdraw after the notice, hold or release a freeze through the Guard, take the role back, upgrade its own code | protection; might also want to avoid paying |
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
   are in `docs/verifier-template.md`. Each shipped verifier also holds a **canary** position of its own (vault
   shares, or Comet LP shares that CometKit places) and reads the loss as the larger of the per-share drop and the
   canary's drop, so a bug that takes a holder's position at an unchanged price (an authorization bug) is paid when
   it takes the canary (finding F15, row 29). **Which vaults the vault verifier supports:** only those whose
   `total_assets` is backed by their own balance of the asset (an idle OZ `FungibleVault`); its constructor refuses a
   vault that deploys capital elsewhere (`NotIdle`), one that starts doing so later reads broken and pays nothing,
   and capital moved out inside a claim's frame reads no fall (finding F14, row 28). Failing closed means anyone's
   claim can freeze such a vault, so it should not be registered.
4. **Guard to target.** The Guard holds a role the target grants. The Registry asks the target's own getter who
   holds the role; a forged getter fools only a kit that registered it (row 17), and boolean getters never count
   as armed. If the protocol takes the role back, claims stop paying and the finder's bond comes back (row 20). On a
   target that reports `paused()` (OpenZeppelin `Pausable`), the Guard asks it before each list and runs a list only
   when it changes something, because OZ's own `pause` fails on a paused contract and `unpause` on an open one; so
   a stock OZ `Pausable` works as it is (row 22). The Guard also records who holds the freeze (finding F8): an arm
   is refused unless the pool is open, the Registry's `unpause` lifts only an arm's own freeze, and every other
   freeze is a hold only the owner lifts (row 23).
   A Guard reads its role in one of two shapes, fixed when it is made: a no-argument getter that names the holder
   (`pauser()`, Comet's `get_controller`; `Registry.new_guard`), or OpenZeppelin `AccessControl`'s
   `has_role(account, role) -> Option<u32>` (`Registry.new_role_guard`): armed when `has_role(guard, role)` is
   `Some` and `has_role(sandbox, role)` is `None`, so a `has_role` that ignores its account never reads armed (row
   31). Aquarius (read-only check of its pool contracts, 26 Dec 2026) fits neither: its role check is internal and its
   only public role view is `get_privileged_addrs() -> Map<Symbol, Vec<Address>>`; more to the point, its emergency
   pause admin may `kill_*` but not `unkill_*`, so a Guard holding that role could freeze but never thaw inside a
   claim's frame. Freeze first needs a role that does both.
5. **Tokens.** The bounty token must be a Stellar Asset Contract (`NotSac`); the template verifier also refuses
   non-SAC pool tokens (row 13). SAC issuer powers remain (below).
6. **Client to network.** Simulation under-counts the bytes a rolled-back frame writes; the SDK pads them (row
   11). No claim needs a signature inside the frame (row 10).
7. **Time.** Commitments age out after `MAX_COMMIT_AGE`; an arm stops accepting its reveal after `arm_window`, and
   its freeze then lasts until someone calls `expire` (it never ends on its own); after a slashed reveal or an
   expiry the freeze is kept as a grace hold for `terms.grace_ledgers` (the owner may release it at once; anyone may
   end it after, `end_grace`); entries archive unless bumped (row 12).

## Attacks and where they are tested

| Attack | Defence | Row |
|---|---|---|
| Spoofed verdict (a paying code from anything but the Sandbox's measurement) | one parser of the Sandbox's own code; the exploit's and the verifier's failures are not verdicts | 1 |
| Re-entry from inside the frame | the frame is always rolled back; settlement happens after it | 2 |
| Budget or resource burn | the claim fails whole; only the sender pays fees | 3 |
| Copier redirects, replays or races a claim | the commitment binds the payee and salt; freeze first stops a thief who sees the arm (16 of 16 on testnet; the same thief against a plain sealed claim with no arm drained the pool 11 of 16, `deployments/evidence/race-2026-12-25.json`) | 4, 14 |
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
| Lifting someone else's freeze for one bond: a stranger arms a pool the team froze (or a found-broken pool) and reveals junk or lets it expire; the slash used to unfreeze it (F8) | `arm` refused on a frozen pool (`Frozen`, 29); the Guard records who froze the pool and the Registry's `unpause` lifts only an arm's own freeze; an owner's freeze during an arm survives its end | 23 |
| A free pause of a healthy vault or pool: every holder leaves, a new deposit restarts the share price under a ratcheted floor, and a do-nothing claim reads 1003 (F9) | the vault verifier's floor is fixed at the empty-vault price (OZ's virtual offset); no share reads `ok`; the Comet verifier reads a pool with no LP share as `ok` | 24 |
| The whole bounty for an exit: an exploit that holds every share of an otherwise empty vault (or every LP share of a Comet pool) and exits them all, read as a 100% loss because zero supply read value 0 (found in review of the F9 fix) | first fixed by reading zero supply as OZ's price for the next share (vault) or `i128::MAX` (Comet); since F15 the verifiers' canary keeps the supply above zero, so no exploit holds every share, and an exit of all its own shares leaves the price where it was | 24 |
| Lifting a payout's freeze by re-registering: the owner withdraws and registers the frozen pool again with a new Guard, which records no freeze; a stranger arms and the slash lifts it | `register` refuses a new Guard (`Frozen`) while the last registration's Guard records a hold, until the owner holds through the new one | 23 |
| Dodging payment: the owner freezes just before a sealed reveal, so the real exploit reads 1002 and is public (F10) | every claim lifts the freeze inside its own frame (the Sandbox's `thaw`), so it still proves and pays; the pool stays frozen after | 25 |
| A proven loss under the floor under an arm lifts the freeze after the exploit is public (F11) | under an arm, 1006 and 1007 keep the pool frozen under a hold and return the bond (`Unpaid`) | 26 |
| Cheap repeated freezes (F12) | the arm bond doubles after each slashed or expired arm, up to 64 times, one step back per 720 ledgers | 27, 9 |
| A normal redemption paid as a loss on a vault that deploys capital: the verifier counted `min(balance, total_assets)`, so assets paid out of the idle balance read as lost (F14) | the vault verifier supports only vaults whose `total_assets` is backed by their own balance: refused at construction (`NotIdle`); one that starts deploying later reads broken (1003) and pays nothing | 28 |
| An authorization bug: the exploit takes one holder's position at an unchanged share price, so the reveal read 1002, the finder was slashed and the pool reopened with the exploit public (F15) | the verifier's canary position: loss = the larger of the per-share drop and the canary's drop; a finder aims the exploit at the canary. Only the canary is watched (Limits, 2) | 29 |
| The exploit public on an open pool after a slash: a slashed or expired arm unpaused at once (F16) | the arm's freeze is kept as a grace hold for `terms.grace_ledgers`; the owner may release it, anyone may end it after | 30 |
| A role check that lies, on an `AccessControl` target: `has_role` answering `Some` for any account | the `has_role` Guard also asks for the kit's Sandbox and must get `None`; registration needs the Guard armed | 31 |

Properties over whole lifecycles (the state machine in `attack/src/sm.rs`, with swap, donate and gulp steps): never
pays above the bounty; never pays when not proven; the pool is frozen after any paid claim; the bond is conserved;
the escrow is conserved; (liveness, added with F7) a real exploit on a pool that reads healthy in the claim's
frame is paid, frozen or not, and an armed finder is never slashed for it; and (added with F8) no step but the
owner's lifts a freeze its caller did not make, no arm starts on a frozen pool, and the Guard's record always
matches the pool.

## Griefing: what a false freeze costs

Anyone who posts the arm bond can freeze a registered pool that is not frozen already. The freeze lasts until the
reveal, or until someone calls `expire`; it never ends on its own. After a reveal that proves nothing or an expiry,
the arm's freeze is kept as a **grace hold** for `terms.grace_ledgers` (G; finding F16), because a slashed reveal
has just made its Wasm public: the owner may release it at any time (`cli/bg release <pool>`), and anyone may end it
after its last ledger (`cli/bg end-grace <pool>`). No arm starts while it holds. The team can lift any freeze through
its Guard at any time (`cli/bg release <pool>`, or `forward("set_freeze_status", [false])` on Comet). An arm cannot
start on a pool the team (or a claim) froze, and its end never lifts such a freeze (row 23).

**The bond rises** (finding F12). The next arm costs `arm_bond(pool)` = B x 2^strikes, where B is the registered
bond: each slashed or expired arm adds a strike, at most 6 (64 B), and one strike decays every 720 ledgers (about an
hour) after the last; with a grace the decay starts at the grace's last ledger (even if the team released it earlier). An arm that ends with the bond returned (a
proof, found broken, a pin change, the role taken back, a loss under the floor) adds none, and a new registration
starts at B.

The numbers below use `arm_window` = 12 ledgers, B = 5 XLM and G = 720 ledgers from
[deployments/testnet.json](../deployments/testnet.json), the cooldown of 2 ledgers fixed in the Registry, and 5-second
ledgers (testnet's average over 100 ledgers on 25 December 2026). `expire` is accepted from the 13th ledger after the
arm. Without a grace (G = 0, or a team that releases each grace hold at once) the next arm comes 2 ledgers later, so
one arm buys 13 ledgers of freeze in every 15: 48 arms an hour. With the grace the pool stays frozen for G more
ledgers, `end_grace` is accepted on the ledger after, and the next arm can follow in that ledger: one arm buys about
734 ledgers (61 minutes) of freeze, and the strike has not decayed, so every arm doubles until the cap. Each arm costs
B, 2B, 4B, 8B, 16B, 32B, then 64B.

| What the griefer does | Pool frozen | Bonds in 1 hour | 1 day | B = 5 XLM (hour / day) | B = 500 XLM (hour / day) |
|---|---|---|---|---|---|
| Arms once and nobody calls `expire` | all the time | 1 B | 1 B | 5 / 5 XLM | 500 / 500 XLM |
| Arms again after every grace (the team lifts nothing; G = 720) | about 733 ledgers of 734 | 64 B once at the cap (the first hours: 1, 2, 4 ... B) | about 1,200 B (23 to 24 arms: 63 B for the first six, then 64 B each) | 320 / about 6,000 XLM | 32,000 / about 600,000 XLM |
| Arms again after every `expire`, and the team releases each grace at once (or G = 0) | 13 ledgers of 15 | 2,751 B | 73,407 B | 13,755 / 367,035 XLM | 1,375,500 / 36,703,500 XLM |
| Arms only at the base bond, waiting for the strike to decay | 13 + G ledgers of 735 + G | 1 B | about 12 B (G = 720) | 5 / 60 XLM | 500 / 6,000 XLM |

The grace makes the absent team's case cheaper for a griefer than in round 5 (64 B an hour at the cap, against
2,751 B, for a freeze that is now almost continuous); that is the price of not reopening a pool whose exploit a slash
just published. A team that watches its pools gets the round-5 costs back by releasing each grace hold at once,
and chooses G at `register` (0 to 17,280 ledgers, `BadGrace` above). The first row needs a team that never calls
`expire` (anyone can, for a fee) and never lifts the freeze through its Guard. Lifting the freeze during an arm costs
the griefer nothing more, but it ends the downtime: while an arm is open nobody else can arm the pool, and its end
does not freeze it again.

Network fees come on top and are small: one `arm` was charged 0.016 XLM on 25 December
([tx dc6cb594...](https://stellar.expert/explorer/testnet/tx/dc6cb5944628e92014d643dac84c64e5831f32c4c7d7e2495fb3a74357cfb854)).
A bond is paid to the protocol only when `expire` (or a reveal that proves nothing) ends the arm. While an arm is open,
even with the freeze lifted, nobody else can arm or make a sealed claim on that pool.

**What a team should do.**

- Watch its pools: `cli/bg watch <pool>` (or `--all`, with `--webhook URL`) prints every `armed`, `claimed`,
  `disarmed` and `grace_held` event as it lands, and `docs/monitor/` has an OpenZeppelin Monitor configuration for
  the same events. Call `expire` when an arm's window ends (`cli/bg expire <pool>`), and release a grace hold you
  judge harmless (`cli/bg release <pool>`).
- Set B at set-up (it is fixed at `register`) to at least what the pool loses in the time your team takes to notice and
  lift a freeze. An honest finder gets the bond back on a proven claim.
- Choose G for your team's reaction time: long enough to patch or check the revealed Wasm, short enough that an
  absent team is not frozen for long by one bond.
- Keep `arm_window` short: with a window of W ledgers each cycle is W + 3 ledgers without a grace, so a longer
  window gives a griefer more frozen time per bond. It still has to leave the finder room to send the reveal.

## What a finder must still trust (finding F10)

- **The protocol can stop paying by taking its role back** (`set_controller`, `set_pauser`). Under an arm the reveal
  then reads 1008 and the bond comes back (`RoleLost`), and `expire` returns it too; a finder who sees the role gone
  (`cli/bg status`, the probe) can let the arm expire without revealing, so the exploit stays private. A sealed
  claim has no such window: the Wasm is public in the claim transaction whatever it returns. Prefer freeze first,
  and probe right before revealing.
- **A freeze the protocol makes after taking the role back** is outside the Guard: no claim can lift it, and a sealed
  claim on such a pool reads 1002 (the probe shows it). On an OZ-style target the Guard sees it (`paused()`) and
  `arm` is refused. While the Guard holds the role, a freeze (`hold`, `forward`) no longer blocks a claim: every
  claim lifts it inside its frame (row 25).
- **The verifier, the pool code and the Guard** are the protocol's; the pins make a change pay nothing and return the
  bond, and the notice period keeps the escrow in place meanwhile.
- **Under an arm, 1002 is the finder's**: a reveal that proves nothing is slashed and the arm's own freeze lifted, as
  before. The arm made that freeze, so lifting it frees nothing the finder did not lock; returning the bond would make
  arm spam free. A sealed claim under the floor (1007) still freezes nothing (row 9): the floor is the protocol's own
  line for scraps, and nothing was locked.

## Limits: what Break Glass can never pay or stop

These are design limits, not bugs. A protocol should read them before it relies on Break Glass.

1. **It does not stop attackers who do not use it.** It is a bounty with an emergency brake, not a firewall. A
   thief who strikes before any finder arms the pool takes the funds, and Break Glass pays nothing (row 4 shows
   the race without freeze first: a thief who lands first wins). It cannot recover stolen funds.
2. **It pays only for what the verifier measures.** A loss the verifier does not see is not paid (a missed bug),
   and a verifier bug can pay for normal use (F2, F6 in the template, F14 in the vault verifier, all fixed). The
   shipped verifiers read the value per share and their own canary position: a bug that takes some other holder's
   position at an unchanged price is not paid unless the finder aims it at the canary (row 29); a bug that moves
   value without lowering either is not seen at all. The vault verifier supports only vaults whose `total_assets`
   is their own idle balance (F14). Measuring against the wrong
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
7. **The protocol stays in control of its own code.** It can unfreeze (it alone lifts a hold), take the Guard's role back, change code or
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
