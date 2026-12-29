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
| The finder's bond | the finder | Back to the finder on a proven claim (paid, or under the floor: 1006, 1007), on found-broken, on a pin change, when the protocol takes the Guard's role away, and when an older sealed claim is paid under the arm (`Superseded`); to the protocol only when the reveal proves nothing or never comes (rows 19, 20, 26, 32). "Proves nothing" includes a reveal that would have proved at arm time but no longer does because someone changed the pool's reserves after the arm (see [Changes between arm and reveal](#changes-between-arm-and-reveal)) |
| The protected pool's funds | the pool's users | A claim never moves them: the exploit runs only in the erased frame (rows 2, 3, 4) |
| The pool's liveness | the pool's users | It is frozen only by a payout, a found-broken report, the owner, or an arm (which costs a bond of at least 1% of the bounty that doubles after each slashed or expired arm; anyone can lift an arm's freeze with one call `arm_window + grace_ledgers + 1` ledgers after the arm, and arms may hold a pool for at most 4,320 ledgers a day), never by a sealed scrap loss (rows 9, 18, 19, 27, 30, 34). One exception has no deadline: an armed reveal that proves a loss but is not paid (1006, 1007) leaves a hold only the owner lifts ([below](#an-unpaid-proof-under-an-arm-an-open-ended-hold)) |
| Who holds a freeze | whoever made it | An arm starts only on an open pool and its end lifts only its own freeze; every other freeze (the owner's, found-broken, a proven loss, a pin change) is a hold only the owner lifts (row 23, invariant 7) |
| The terms and pins | the protocol and the finders | The code a claim runs against (pool, verifier, Guard) is the code that was registered; a change pays nothing and starts a full notice before the escrow can leave (row 6) |
| The commitment | the finder | Binds payee, pool, exploit and salt; nobody can redirect, replay or delete it, and an arm made after it cannot block it: the first to commit is paid (rows 4, 14, 32) |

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
| Copier redirects, replays or races a claim | the commitment binds the payee and salt; freeze first stops a thief who sees the arm (16 of 16 on testnet). Without an arm, a thief whose run was signed in advance and sent in the same moment as the reveal drained the pool 8 of 16 (`deployments/evidence/race-2026-12-26.json`; 11 of 16 in `race-2026-12-25.json`): two ready transactions in the same ledger, an upper bound for a copier who must react with one copy (one with a node of his own sending many copies can do better: a ledger's transactions are ordered by hash, not fee), so the defence is freeze first, not winning the order | 4, 14 |
| A copier reads the Wasm of a pending sealed reveal and arms with it first, with his own payee: the reveal was refused (`Armed`) and his own reveal a ledger later took the bounty (F17, found in review; the copier tests had used no bond) | a sealed claim whose commitment is no newer than the open arm settles under it and pays its payee; the arm ends `Superseded` (bond back, nothing gained). A commitment made after an arm is refused while the arm is open, so an honest arm keeps its priority | 32 |
| A freeze that does not stop the attack: the pause leaves the exploited path open (a vault whose exits stay open during a pause), and the bounty pays for a freeze that protects nothing (F18) | the freeze check: after the proof the claim runs the same exploit against the frozen pool and publishes `freeze_blocks`; false on such a pool, true on Comet and the OZ vault. The payout is unchanged either way | 33 |
| A copier who arms first and then makes his account unable to receive (removes the bond token's trustline; for an XLM bond, merges the account when the bond is too small to create it again): returning his bond failed, so the sealed claim that ended his arm failed whole and its Wasm went public; a finder who could not receive made `expire` fail for good (F20) | a bond whose recipient cannot receive it joins the pool's escrow, so nothing that ends an arm can be made to fail by the account it pays | 32 |
| An unbounded permissionless freeze: a griefer re-arms after every grace and keeps a pool frozen almost all day (about 6,000 XLM a day on the demo terms), and an `expire` sent late started a full grace of its own (F19) | the arm budget (4,320 ledgers of arm-held freeze per 17,280-ledger period, `ArmBudget`), the expiry's grace counted from the window's end, and a bond of at least 1% of the bounty | 34 |
| Squatting a pool or a Guard | the target's own role getter, the owner's signature, call-list caps | 5, 17 |
| Verifier, pool or Guard code swapped | code-hash pins; a full notice after a change before the escrow can leave | 6 |
| Leaving early (withdraw before paying) | a notice period during which claims still pay | 7 |
| Overflow in terms or payout | bounds on every term; `MAX_BOUNTY` so `bounty × 10000` fits; overflow checks trap | 8 |
| Scrap losses and freeze spam | a loss floor (at least 10 bp) with no freeze under it; an arm costs a bond and a cooldown, and the arm budget caps the time arms can freeze a pool | 9, 19, 34 |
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
frame is paid, frozen or not, and an armed finder is never slashed for it, **provided the pool's reserves do not
change between the arm and the reveal**: the state machine checks this only while the exploit's capital still covers
the reserve it attacks (`attack/src/sm.rs`, `pre`) and caps each donation at 10% of a reserve, so the larger change
described in [Changes between arm and reveal](#changes-between-arm-and-reveal) is outside it; and (added with F8) no step but the
owner's lifts a freeze its caller did not make, no arm starts on a frozen pool, and the Guard's record always
matches the pool; and (added with F17) a copier who arms with the Wasm of a pending sealed reveal never gets it
refused, and gets back exactly his bond.

## Griefing: what a false freeze costs

Anyone who posts the arm bond can freeze a registered pool that is not frozen already. The freeze lasts until the
reveal, or until someone calls `expire`; it never ends on its own. After a reveal that proves nothing the arm's
freeze is kept as a **grace hold** for `terms.grace_ledgers` (G; finding F16), because the slashed reveal has just
made its Wasm public; after an expiry, until G ledgers after the window's last ledger, so an `expire` sent late adds
no hold of its own (F19). The owner may release a grace hold at any time (`cli/bg release <pool>`), and anyone may end
it after its last ledger (`cli/bg end-grace <pool>`). No arm starts while it holds. The team can lift any freeze
through its Guard at any time (`cli/bg release <pool>`, or `forward("set_freeze_status", [false])` on Comet). An arm
cannot start on a pool the team (or a claim) froze, and its end never lifts such a freeze (row 23).

**Every arm-made freeze has a public deadline** (F19). From `arm_window + grace_ledgers + 1` ledgers after the arm
(733 on the demo terms, about an hour), anyone can lift it with one call: `expire` on the open arm (it lifts at once
by then), or `end_grace` on its grace hold. The pool stays frozen past that only if nobody at all sends that call,
not the team, not a watcher, not a finder who wants to arm. A team's watcher can send it (`cli/bg watch <pool>` shows
the deadline in the `armed` event's `until`, and `cli/bg expire` / `cli/bg end-grace` send the call).

**The arm budget** (F19). Arms may hold one pool frozen for at most 4,320 ledgers (about six hours) in each period
of 17,280 ledgers (about a day). Each arm reserves `arm_window + grace_ledgers + 1` when it starts (733 on the demo
terms, so five arms a period); one that does not fit is refused (`ArmBudget`, 33) until the period ends. The budget
refills on its own: an absent team cannot leave freeze first switched off, and a present one has nothing to reset.
While it is spent, finders still have sealed claims, which need no budget. `cli/bg status` and the `arm_budget(pool)`
view show what is left.

**The bond rises** (finding F12), and has a floor. The next arm costs `arm_bond(pool)` = B x 2^strikes, where B is
the registered bond, at least 1% of the bounty (`BadBond` below that): each slashed or expired arm adds a strike, at
most 6 (64 B), and one strike decays every 720 ledgers (about an hour) after the last arm's grace hold's last ledger
(even if the team released it earlier). An arm that ends with the bond returned (a proof, found broken, a pin
change, the role taken back, a loss under the floor, a superseded arm) adds none, and a new registration starts at B.

The numbers below use `arm_window` = 12 ledgers, B = 5 XLM (10% of the 50 XLM bounty) and G = 720 ledgers from
[deployments/testnet.json](../deployments/testnet.json), the cooldown of 2 ledgers fixed in the Registry, and 5-second
ledgers (testnet's average over 100 ledgers on 25 December 2026). `expire` is accepted from the 13th ledger after the
arm; with the grace the pool stays frozen until ledger 732 after the arm and `end_grace` is accepted on the next, in
which the next arm can follow. So one arm buys at most 733 ledgers (61 minutes) of freeze, and five fit a period.
Attack row 34 replays the "as fast as allowed" line: five arms for 31 B, then `ArmBudget`.

| What the griefer does (demo terms unless noted) | Pool frozen in a day | Bonds a day | B = 5 XLM | B = 500 XLM |
|---|---|---|---|---|
| Arms once, and nobody ever sends `expire` | until someone sends it (anyone may, from ledger 733 after the arm, and it lifts at once) | 1 B | 5 XLM | 500 XLM |
| Arms five times as fast as allowed, ending each grace himself | 5 x 733 = 3,665 ledgers (5.1 hours) | 31 B (1, 2, 4, 8, 16) | 155 XLM | 15,500 XLM |
| Arms five times at the base bond, waiting 720 ledgers for each strike to decay (cheapest) | 3,665 ledgers (5.1 hours) | 5 B | 25 XLM | 2,500 XLM |
| Either, and the team releases each grace hold at once | about 5 x 14 = 70 ledgers (6 minutes) | 5 to 31 B | 25 to 155 XLM | 2,500 to 15,500 XLM |
| Terms with G = 0: 332 arms of 13 ledgers fit, one every 15 ledgers | 4,316 ledgers (6 hours) over 6.9 hours | about 20,900 B (63 B for the first six, then 64 B each) | about 104,600 XLM | about 10.5 million XLM |

Before the budget (57032af), the second line ran all day: 23 to 24 arms kept the pool frozen for about 733 ledgers
of every 734, for about 1,200 B (about 6,000 XLM) a day. The budget trades a lower daily cost for a bound: at most a
quarter of the day, whatever the griefer spends. A team that wants arms to cost more raises B (fixed at `register`);
one that wants fewer frozen hours per arm lowers G or releases grace holds it judges harmless. The first line needs
everyone to leave the pool alone; anyone who wants it open can end it for a fee.

**What it costs on the demo terms, and how to opt out.** About 25 XLM a day (five arms at the 5 XLM base bond)
buys about 5.1 hours of freeze a day (3,665 ledgers), every day, unless the team releases each grace hold. On the
OZ vaults that is 5.1 hours of blocked withdrawals. A team that does not accept that sets `bond = 0` at `register`:
arming is then off (`ArmingDisabled` for every arm), only sealed claims settle, and no one can freeze the pool
before a proof.

Network fees come on top and are small: one `arm` was charged 0.016 XLM on 25 December
([tx dc6cb594...](https://stellar.expert/explorer/testnet/tx/dc6cb5944628e92014d643dac84c64e5831f32c4c7d7e2495fb3a74357cfb854)).
A bond is paid to the protocol only when `expire` (or a reveal that proves nothing) ends the arm. While an arm is open,
even with the freeze lifted, nobody else can arm the pool; a sealed claim committed before the arm still settles,
one committed after it waits for the arm to end.

**What a team should do.**

- Watch its pools: `cli/bg watch <pool>` (or `--all`, with `--webhook URL`) prints every `armed`, `claimed`,
  `disarmed` and `grace_held` event as it lands, and `docs/monitor/` has an OpenZeppelin Monitor configuration for
  the same events. Call `expire` when an arm's window ends (`cli/bg expire <pool>`), and release a grace hold you
  judge harmless (`cli/bg release <pool>`).
- Set B at set-up (it is fixed at `register`; at least 1% of the bounty) to at least what the pool loses in the time
  your team takes to notice and lift a freeze. An honest finder gets the bond back on a proven claim.
- Choose G for your team's reaction time: long enough to patch or check the revealed Wasm, short enough that an
  absent team is not frozen for long by one bond. With a bond, `arm_window + G + 1` must fit the budget (4,320).
- Keep `arm_window` short: each arm reserves W + G + 1 ledgers, so a longer window gives a griefer more frozen time
  per bond. It still has to leave the finder room to send the reveal.
- Read `freeze_blocks` on every paid claim (`claimed` event): false means the freeze did not stop that attack, so
  the pool needs more than a pause.

### An unpaid proof under an arm: an open-ended hold

The table above prices arms that end slashed or expired. An armed reveal that proves a loss but is not paid ends
differently (row 26, finding F11): under the floor (1007) or with the verifier reading broken after the run (1006),
the bond goes back, no strike is added, and the pool stays frozen under a `Proven` hold that **only the owner
lifts, with no time limit**: neither `expire` nor `end_grace` applies, because the exploit is public by then.

- **Price.** Network fees only (0.031 XLM for the arm and the claim of the canonical run). The bond comes back, and the next arm
  costs B again.
- **What it needs.** A real loss the verifier measures but the terms do not pay: for example a rounding leak of
  2 to 9 bps against the demo's 10 bp floor, repeated with the same Wasm.
- **How often.** Again after every release, within the arm budget: each arm still reserves
  `arm_window + grace_ledgers + 1` ledgers (733 on the demo terms), so up to five a period. Each one holds the
  pool until the team acts, so the budget limits how often it happens, not how long the pool stays frozen.
- **What a team can do.** Fix the leak, since the reveal has published it. Set the floor (`min_loss_bps`) to the
  smallest loss it would rather pay than be frozen for, or set `bond = 0` to turn arming off.
- **What would change it** (a contract change, not made: the core contracts are frozen for this submission). Keep
  the bond or add a strike on 1007, or give that hold an expiry.

### Changes between arm and reveal

An arm fixes the exploit (its hash commits the Wasm), but it does not fix the pool. Comet's freeze blocks swaps and
joins. It does not block token transfers to the pool or `gulp`, and LP exits stay open. So anyone can change the
reserves after the arm, and the same exploit, sized for the reserves at arm time, can then prove nothing.

- **The demo case.** On the 1,000 TUSDC pool, a donation of 3,000 TUSDC between arm and reveal turns the shipped
  exploit (2,000 TUSDC of capital) into `NotPaid(1002)`: the finder loses the bond, the protocol receives it, and the
  arm's freeze becomes a grace hold (on terms with a grace period). A donation of 1,000 TUSDC still pays. Pinned by the contract test
  `flows::a_donation_between_arm_and_reveal_can_slash_an_armed_finder`. Only these two sizes are pinned by tests;
  larger donations were not re-run here.
- **What it costs whoever does it.** A stranger gives the donation away to the pool's LPs: somewhere between one
  and three times the reserve the exploit drains on the demo (1,000 TUSDC still paid, 3,000 slashed), so on a pool
  holding $1M of USDC, $1M to $3M. An LP who holds nearly all the shares (the
  team itself, often) gets it back. It releases the hold and exits, losing about the canary's share (CometKit gives the
  verifier 1/1000 of the LP shares): in the review's repro it got 3,996 of 4,000 TUSDC back and also received the
  bond.
- **What the finder can do.** Probe again right before revealing (`cli/bg probe`). A finder who sees the change can
  add capital at the exploit's address before revealing (the review topped up and was paid), but that capital is
  locked for good, and the donor can raise the amount again. If the reveal would not pay, the clients do not send it.
  The SDK (`claimVerdict`), `cli/bg claim` and the site simulate the reveal first and refuse to send a claim that
  would neither pay nor return the bond (1002, 1004, 1005; `--force` overrides). Not sending still loses the bond when
  the arm expires, but the exploit stays private.
  The check is made once, on the simulation: a change that lands between the simulation and the ledger that includes
  the reveal is not caught, and the reveal is then sent and slashed. On testnet that gap was measured once at 3 ledgers
  (about 15 seconds).
- **Future contract change** (not made: the core contracts are frozen for this submission). Record the verifier's
  reading, or the pool's reserves, at `arm`. Return the bond on 1002 when they changed since the arm, as is already
  done for a pin change or a role taken back.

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
- **Under an arm, 1002 is the finder's**: a reveal that proves nothing is slashed, and the arm's own freeze is kept
  for the grace and then lifted. The arm made that freeze, so lifting it frees nothing the finder did not lock;
  returning the bond would make arm spam free.
- **The pool's state between arm and reveal is not fixed.** A donation (a transfer to the pool, or `gulp`) or
  another change of reserves after the arm can turn a proof into 1002 and cost the bond
  ([Changes between arm and reveal](#changes-between-arm-and-reveal)). Probe right before revealing; the clients
  refuse to send a reveal whose simulation would be slashed, which keeps the exploit private but not the bond. The
  same holds for 1004: the verifier is the protocol's code, and a reading that traps slashes the finder.
- **A sealed reveal waits one ledger at most** (F17). A copier who sees a pending sealed reveal can no longer block
  it by arming, and his own commitment would be too young. But a reveal that waits in the queue for more than a
  ledger lets him commit and reveal first, the window any commit-reveal has. Send the reveal with a fee that lands it
  in the next ledger; for a claim by address, commit before deploying the exploit.
- **`freeze_blocks` is about the exploit sent** (F18). The finder writes the exploit, so a `true` says only that
  this exploit took nothing while the pool was frozen; a `false` proves the freeze leaves the exploited path open. A sealed claim under the floor (1007) still freezes nothing (row 9): the floor is the protocol's own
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
   transaction's budget (400M instructions on testnet per `stellar network settings`, 25 Dec 2026). A proven claim
   runs the exploit twice, the second time against the frozen pool for the freeze check, so the exploit must fit
   twice: a proven Comet claim measured 71.9M instructions and 17.0 MB with the check, and the claim's simulation
   shows the whole cost. Exploits that need several transactions, several ledgers, time to pass, or
   another party's later action cannot be proven.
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
