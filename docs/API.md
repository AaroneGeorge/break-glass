# Break Glass contract API (frozen 2026-12-25; amended the same day: `RoleLost`, commitments never deleted by others, verifier records cap and SAC-only tokens, `bump` records pin changes; amended 2026-12-25 evening: the loss is measured in the claim's frame, verifier `prepare`; amended 2026-12-26: the Guard records who holds a freeze and an arm lifts only its own (`Frozen`, holds), every claim thaws in its frame, `Unpaid`, a rising arm bond, the vault verifier on OpenZeppelin `FungibleVault`; amended 2026-12-26 night: the grace hold (`grace_ledgers`, `FrozenBy::Grace`, `end_grace`, errors 30 to 32, event `grace_held`), the `has_role` Guard (`new_role_guard`), the verifiers' canary (`NoCanary`) and the vault verifier's `NotIdle`; amended again 2026-12-26: a sealed claim committed no later than an open arm settles under it (`Superseded`), the freeze check (`freeze_blocks` in `Paid` and `claimed`, `Sandbox.run_frozen`, code 1010), the arm budget (`ArmBudget` 33, `arm_budget`, `Budget`), a minimum bond of 1% of the bounty, an expiry's grace counted from the window's end and held through its last ledger, and a bond its recipient cannot receive kept in the escrow)

This is the interface of the contracts in `contracts/`. The SDK (`sdk/`), CLI (`cli/`), site and attack suite are
written against it. Generated TypeScript bindings for every contract are in `bindings/` (see the end of this page).
Types shared between contracts live in `crates/iface` (`bg-iface`).

Versions: soroban-sdk 30.0.0, stellar CLI 30.0.1, `@stellar/stellar-sdk` 17.4.0, Protocol 30 testnet.
All amounts are i128 in the token's smallest unit (7 decimals for XLM and the test tokens). All ledger numbers are
u32 ledger sequence numbers.

## Contracts

| Contract | Crate | Wasm | One per | Role |
|---|---|---|---|---|
| Registry | `contracts/registry` | `bg_registry.wasm` | protocol (from the factory) | Escrow, terms, code pins, claims, arms, events |
| Sandbox | `contracts/sandbox` | `bg_sandbox.wasm` | protocol (from the factory) | Runs an exploit between two verifier readings; always fails with one code |
| Guard | `contracts/guard` | `bg_guard.wasm` | protected pool (from the Registry) | Holds the pool's emergency role; splits it between Registry, Sandbox and owner |
| Launcher | `contracts/launcher` | `bg_launcher.wasm` | network (shared) | Uploads and deploys an inline exploit for one Sandbox |
| KitFactory | `contracts/kit-factory` | `bg_kit_factory.wasm` | network | Deploys one Registry + Sandbox per protocol; lists kits |
| CometKit | `contracts/cometkit` | `bg_cometkit.wasm` | network (demo) | Protected Comet pools, unprotected twins, spare pairs, attack runner |
| Comet value-per-share verifier | `contracts/verifiers/comet-value-per-share` | `bg_verifier_comet.wasm` | pool | The verifier template's Comet instance |
| Vault assets-per-share verifier | `contracts/verifiers/vault-assets-per-share` | `bg_verifier_vault.wasm` | pool | Any OpenZeppelin `FungibleVault` (ERC-4626): speaks only OZ's interface |
| OZ vault (example target) | `contracts/examples/oz-vault` | `bg_oz_vault.wasm` | pool (demo) | OpenZeppelin's own `FungibleVault` with OZ `Pausable`, a `pauser` role and one planted bug; never for real money |

Demo and test Wasm (never part of the product): `test-fixtures/*`. The two demo attacks are
`bg_exploit_comet.wasm` (two rounds) and `bg_exploit_comet_one_round.wasm` (one round, a smaller loss); the OZ
vault's is `bg_exploit_oz_vault.wasm` (deposit 1 TUSDC, withdraw everything), with `bg_exploit_oz_normal.wasm` (normal
use only, never paid).
Comet itself is `target/comet/comet_ef4cbfad.wasm`, built by `scripts/fetch-comet.sh` (AGPL-3.0, never committed).

## Shared types (`bg-iface`)

```rust
struct Terms {
    bounty: i128,          // escrowed at register; MIN_BOUNTY (10_000_000) ..= MAX_BOUNTY (i128::MAX / 10_000)
    full_at_bps: u32,      // loss at which the whole bounty is paid; 1..=10_000
    min_loss_bps: u32,     // smallest loss that pays; 10..=full_at_bps
    notice_ledgers: u32,   // request_withdraw -> withdraw delay; 2..=535_680
    bond: i128,            // bond to arm (freeze first); 0 disables arming; 0..=MAX_BOUNTY, and if > 0 at least
                           // 1% of the bounty (MIN_BOND_BPS = 100)
    arm_window: u32,       // ledgers a reveal is accepted after arm; 1..=17_280 when bond > 0. The freeze lasts
                           // until the reveal or an `expire` call after the window: it never ends on its own
    grace_ledgers: u32,    // after a slashed reveal (from the reveal) or an expiry (from the window's end) the arm's
                           // freeze is kept this long as a grace hold (FrozenBy::Grace); 0..=17_280; 0 lifts it at
                           // once. With bond > 0: arm_window + grace_ledgers + 1 <= 4_320 (one arm fits the budget)
    doc_hash: BytesN<32>,  // sha256 of the bounty terms document
    doc_url: String,       // where it is published; at most 256 bytes
}
struct Reading { ok: bool, value: i128 }               // what a verifier returns; `value` must never fall in normal use
// A verifier: `reading(pool) -> Reading`, and optionally `prepare(pool)` (book what anyone could book, e.g. gulp)
enum Outcome { Paid(i128 amount, u32 loss_bps, bool frozen, bool freeze_blocks), NotPaid(u32 code) }
struct Call { func: Symbol, args: Vec<Val> }            // one Guard call; the symbol `__self` in args = the Guard
```

`freeze_blocks` is the freeze check (below, "The freeze check"): true if the same exploit, run again against the
pool frozen, proved no loss. It never changes the payout.

Loss is measured in the verifier's unit. For Comet that is basis points of **LP value per share**: an 11.5% drain
of one side of a 20/80 pool reads as about 241 bps. Payout = `bounty * min(loss, full_at_bps) / full_at_bps`.

## The code table (Sandbox codes and Registry codes)

The Sandbox fails with exactly one u32 contract error code. `bg_iface::decode_loss` is the only parser.

**What "proven" means.** Inside one frame the Sandbox calls the verifier's `prepare(pool)` (optional, a `try_`
call), reads `v0`, lifts the freeze through the Guard (armed: it must, or 1008; sealed: if it can), runs the exploit
and reads `v1`. Proven = `loss_bps(v0, v1) > TOLERANCE_BPS` (1 bp): the value
fell by more than 1 bp from the reading taken just before the exploit. The verifier's `ok` decides only two things:
`ok == false` at `v0` is "already broken" (1003), and after the exploit it tells 1002 from 1006. Until 25 Dec
evening (finding F7) the Sandbox paid only when `ok` turned false, and `ok` compares with the floor set when the
verifier was deployed. Value that accrued since (swap fees, or anyone's donation booked with Comet's open `gulp`,
which works while the pool is frozen) then hid a real loss: a reveal under an arm read 1002, the finder was
slashed and the pool unfrozen with the exploit public. Regression tests: `crates/tests/src/flows.rs` (`f7_*`, the
repro of finding F7) and `attack/src/rows_d.rs` (row 21).

"Slashed" below: the bond goes to the protocol, a strike doubles the next arm's bond, and the Guard lifts the
freeze only if it is still the arm's own (an owner's hold made during the arm stays). "Hold": the pool stays
frozen and only the owner lifts it (`Guard.release`).

| Code | Meaning | Paid | Frozen |
|---|---|---|---|
| 1002 | Not proven: the value did not fall more than 1 bp below `v0` | no | no (armed: slashed) |
| 1003 | Already broken before the exploit ran ("found broken") | no | **yes, a hold** (armed: the same, bond back) |
| 1004 | The verifier failed | no | no (armed: slashed) |
| 1005 | Inline Wasm could not be uploaded or deployed | no | no (armed: slashed) |
| 1006 | The verifier reads broken after the exploit, but its value did not fall more than 1 bp | no | no (armed: **a hold, bond back**, `Unpaid`) |
| 1007 | Registry only: proven, but under `min_loss_bps`. Nothing used up | no | no (armed: **a hold, bond back**, `Unpaid`: the exploit is public now) |
| 1008 | Armed claim only: the Guard could not lift the freeze inside the frame (the protocol took its role back) | no | no (armed: bond back to the finder, `RoleLost`; the freeze is the protocol's) |
| 1009 | Registry only: a pinned code hash changed since `register` | no | no (armed: a hold, bond back) |
| 1010 | Freeze check only (`run_frozen`, `run_frozen_at`): the Guard could not freeze the pool in the frame. Never a claim's code; it reads as `freeze_blocks = false` | - | - |
| 100_001..=110_000 | Proven, loss = code - 100_000 bps | **yes** | **yes, a hold** (armed: bond back; `frozen` is false if the Guard no longer holds the role) |
| anything else (incl. 0) | Unknown, Ok, or a non-contract error | no | no (armed: slashed) |

`NotPaid(code)` returns this code. `Claimed` events carry it.

### The freeze check (finding F18)

After a claim proves a loss (a code 100_001..=110_000), the Registry calls the Sandbox a second time, from the
same state: `run_frozen(pool, verifier, guard, wasm)` (`run_frozen_at` for a claim by address) freezes the pool in
its own frame (`Guard.refreeze`), reads `v0`, runs the same exploit, measures and fails with the code, so nothing of
it stays. `freeze_blocks` = that code is 1002 or 1006 (no loss while frozen). A loss code means the freeze does not
stop this attack (for example a vault whose pause leaves withdrawals open: `test-fixtures/oz-exit-vault`); 1010
means the pool could not be frozen. Both read `false`, and the bounty is paid all the same. A finder writes the
exploit, so `true` says only that this exploit took nothing while frozen; `false` is a proof that the freeze leaves
the exploited path open. It runs only after a proven loss: a claim that proves nothing costs one frame, and its
`claimed` event has `freeze_blocks = false`; a check whose run fails in any other way (1003 to 1005) also reads
`false`. Its answer never changes the payout, but both runs share the transaction's limits: an exploit is paid
only if it fits twice, and the claim's simulation shows the cost of both. Measured on the Soroban test host: a Comet sealed claim with the check
used 71.9M instructions and 17.0 MB of memory, an armed one 73.3M, an OZ vault sealed claim 35.9M; a claim that
proves nothing 17.5M (limits: 400M instructions, 40 MB per transaction).

### Why a reveal that proves nothing slashes the bond

An arm freezes a live pool for up to `arm_window` ledgers on the strength of a hash. If a reveal that proves nothing
(1002, 1004 to 1007, unknown) returned the bond, anyone could freeze any registered pool again and again for the
price of a fee: arm with junk, reveal a do-nothing Wasm, get the bond back, arm again after the 2-ledger cooldown.
The bond is the only price of that downtime, so it goes to the protocol whose pool was frozen. The rule is kept,
because after F7 nothing outside the finder's control can turn a real exploit into a slash:

- **Value accrued before or during the arm** (fees, donations booked with `gulp`, `ratchet`): the loss is measured
  from `v0`, read in the claim's own frame, so it cannot hide a loss (`row21_*`).
- **A donation left without `gulp`** (it does not count in a reading) that the exploit's own `gulp` would book
  inside the frame: the verifier's `prepare` books it before `v0` (`row21_a_donation_left_unbooked_*`; without
  `prepare` that test reads 1002).
- **The protocol taking the Guard's role back**: the thaw fails (1008) and the bond goes back (`RoleLost`); the same
  at `expire` when the Guard no longer holds the role.
- **The protocol swapping the verifier, pool or Guard code**: 1009, bond back, the pool stays frozen.
- **The protocol lifting the freeze during the arm**: allowed; the reveal still pays and freezes again.
- **The protocol freezing the pool itself** (F10): every claim, sealed or armed, lifts the freeze inside its own
  rolled-back frame first (the Sandbox's `thaw`), so a freeze made just before a sealed reveal no longer turns a real
  exploit into 1002; after a proof the pool stays frozen under a hold.
- **A loss under the floor, or a verifier that reads broken without a fall** (1007, 1006, F11): under an arm the
  exploit is public after the reveal, so the bond goes back and the pool stays frozen under a hold.
- **LPs withdrawing while frozen** (Comet's freeze allows only withdrawals): value per share does not change, and
  an exploit sized from the pool's live records (as the demo attack is) still runs on the smaller pool.

What stays with the finder: an exploit that does not work on the pool as it is, too little capital at
`exploit_address`, or no reveal in time. These can be checked before
arming by simulating the claim (the probe), and again before the reveal. The state machine's liveness invariant
(`attack/src/sm.rs`, `real_exploit_on_a_healthy_pool_is_paid`) checks across random sequences of fees, donations,
`gulp`, `ratchet`, owner unfreezes and thief runs that a real exploit on a pool that reads healthy is paid and its
finder is never slashed.

### Who holds a freeze (finding F8)

An arm may only ever undo a freeze it created. The Guard records who froze the pool through it (`FrozenBy`):

| Record | Set by | Lifted by |
|---|---|---|
| `Nobody` | the start; `release`; a `forward` of the call of a one-call unfreeze list | - |
| `Arm` | the Registry's `arm` (`Guard.pause`), only on an open pool | the end of that arm without a proven loss (`Guard.unpause`: Slashed, Expired), or the owner |
| `Owner` | the owner's `Guard.hold`, or a `forward` of a call in the freeze list; an `Arm` whose Guard lost the role | the owner only |
| `FoundBroken`, `Proven`, `PinChanged` | the Registry (`Guard.lock`) after 1003, a proven loss (paid, or `Unpaid` under an arm), a pin change under an arm | the owner only |
| `Grace` | the Registry (`Guard.grace(until)`) when an arm ends slashed (a reveal that proves nothing, or `expire`) and `terms.grace_ledgers > 0`: the arm's own freeze is kept until ledger `until` | the owner at any time (`release`), or anyone after `until` (`Registry.end_grace`); a sealed claim during it may still prove a loss, which locks the pool (`Proven`) |

`arm` is refused with `Frozen` (29) unless the record is `Nobody` (so also during a grace hold) and the target does not report itself paused
(`paused() == true` on an OZ-style target). So no third party can lift a freeze it did not make: a stranger's arm
on a frozen pool is refused, and the end of an arm lifts nothing but that arm's own freeze. A freeze the owner makes
around the Guard (after taking the role back) is not recorded; on a target with a `paused()` getter the Guard still
sees it, on Comet the owner should `hold` through the Guard instead (or after handing the role back). Tests: rows
23 (`attack/src/rows_f.rs`), invariant 7 of the state machine. A pool registered again with a new Guard (after `withdraw`) while
the Guard of its last registration still records a hold is refused with `Frozen` too, until the owner holds it
through the new Guard (`hold`; then `register`, and `release` once the pool is safe) or releases it through the old
Guard while that one still has the role: a new Guard starts at `Nobody`.

### Sealed claims under an open arm (finding F17)

`arm` needs no earlier commitment, so anyone who reads the Wasm of a pending sealed reveal could arm with it first.
A sealed claim (`claim_sealed`, `claim_sealed_at`) therefore settles while an arm is open if its commitment is no
newer than the arm (`CommitState.at <= ArmState.at`): the commitment was fixed before anything of the arm's exploit
was public. If it is paid, the open arm ends with `DisarmReason::Superseded`: the bond back to its finder, no
strike, no grace, the pool locked `Proven` by the payout. If it is not paid, the arm stays open with its freeze. A
sealed claim committed after the arm is refused with `Armed` (21) while the arm is open. What remains is the window
any commit-reveal has: a reveal that waits in the queue for more than a ledger lets someone who saw it commit (or
arm) and reveal first. Send the reveal with a fee that gets it into the next ledger. A claim by address publishes
its Wasm when the exploit is deployed, so commit before deploying it.

### The arm budget (finding F19)

Arming is permissionless, so the freeze arms can make is bounded per pool: at most `ARM_BUDGET_LEDGERS` (4,320,
about six hours) in each budget period of `ARM_BUDGET_PERIOD` (17,280 ledgers, about a day), which starts at the
first arm after the last period ended (or after `register`). Each arm reserves the most it can hold the pool,
`arm_window + grace_ledgers + 1` (from its own ledger through the grace's last ledger; anyone may lift it on the ledger after), when it starts; one that does not fit is refused with `ArmBudget` (33) until the period ends. Nothing is given back when an
arm ends early. The budget refills on its own: no owner action, no reset function. An expiry's grace counts from
the arm window's last ledger, so an `expire` sent later adds no hold of its own and, once `arm_window +
grace_ledgers` have passed since the arm, lifts the freeze at once; a slashed reveal's grace starts at the reveal,
which is within the window. So anyone can lift every arm-made freeze with one call at most
`arm_window + grace_ledgers + 1` ledgers after the arm. Sealed claims need no budget. Costs: `docs/threat-model.md`.

### The arm bond rises (finding F12)

`arm_bond(pool)` = `terms.bond * 2^strikes`. A slashed or expired arm adds a strike (at most `MAX_STRIKES` = 6, a
bond of 64 x); one strike decays every `STRIKE_DECAY_LEDGERS` (720, about an hour) after the last (after its grace
hold's last ledger, when there is one); an arm that
ends with the bond returned adds none; a new registration starts at 0. The finder signs the transfer of exactly
`arm_bond(pool)` (simulation records it). `ArmState.bond` is what was taken. Costs: `docs/threat-model.md`.

## Registry

Constructor (called by the KitFactory): `__constructor(protocol: Address, sandbox: Address, guard_wasm: BytesN<32>)`.
It reads `sandbox.launcher()` and stores it.

### Protocol side

| Function | Auth | Returns | What it does |
|---|---|---|---|
| `new_guard(owner, target, freeze: Vec<Call>, unfreeze: Vec<Call>, role: Symbol, salt: BytesN<32>)` | `owner` | Guard address | Deploys a Guard on `target` with this Registry as pauser and this kit's Sandbox as thawer. `role` names the target's no-argument getter of the role holder (`pauser`, `get_controller`). Deploy salt = sha256(owner XDR ‖ salt). Event `guard_deployed`. |
| `new_role_guard(owner, target, freeze, unfreeze, role: Symbol, salt)` | `owner` | Guard address | The same for a target on OpenZeppelin `AccessControl`: `role` is the OZ role name, and the Guard reads it with OZ's own `has_role(account, role) -> Option<u32>`: armed when `has_role(guard, role)` is `Some` and `has_role(sandbox, role)` is `None` (a `has_role` that ignores its account never reads armed). The admin grants the role with OZ's `grant_role(guard, role, admin)`. Deploy salt = sha256(owner XDR ‖ salt ‖ 0x01), so it never collides with `new_guard`'s. Event `guard_deployed`. |
| `register(pool, guard, verifier, token, terms: Terms)` | the protocol (the Guard's owner) | - | Checks the terms, that `token` is a Stellar Asset Contract, that `guard` is one of this Registry's Guards (and runs the Guard Wasm), that it targets `pool`, that its owner is this kit's protocol, that it holds the role now (`pauser() == registry`), and if `bond > 0` that it can unfreeze. Refuses a new Guard with `Frozen` (29) while the Guard of the pool's last registration still records a hold (hold through the new Guard first). Pins the Wasm hashes of verifier, pool and Guard. Moves `terms.bounty` of `token` from the protocol into escrow. Event `registered`. |
| `request_withdraw(pool)` | owner | first ledger `withdraw` may run | Starts the notice period. Claims keep paying. Event `withdraw_requested`. |
| `withdraw(pool)` | owner | amount returned | Returns the escrow and deletes the registration (it remembers the Guard, for the check in `register`). Refused while armed (21); without a paid claim only after the notice (10, 11); after a pin change only a full notice after the ledger the change was recorded (27), even after a payout; a change no claim or `bump` has recorded yet also refuses with 27 (call `bump` to record it). Event `withdrawn`. |

### Finder side

| Function | Auth | Returns | What it does |
|---|---|---|---|
| `commit(by, pool, hash: BytesN<32>)` | `by` | ledger first recorded | Records a commitment on a registered, unpaid pool (temporary storage, `MAX_COMMIT_AGE` = 17,280 ledgers; `by` pays its fee and rent). Nothing removes a commitment except the claim that uses it, so a copier who front-runs the same hash cannot delete it. Re-committing the same hash does not refresh its age. |
| `claim_sealed(payee, pool, wasm: Bytes, salt: BytesN<32>)` | none | `Outcome` | Inline sealed claim. Needs a commitment `commitment(payee, pool, wasm, salt)` at least one ledger old (12, 13, 14). Under an open arm only with a commitment no newer than the arm (else 21); a paid one ends the arm `Superseded`. Runs `Sandbox.run_inline(pool, verifier, guard, wasm)`, which lifts the freeze in its frame if the pool is frozen, and after a proven loss the freeze check (`run_frozen`). Pays `payee`; a proven loss or 1003 leaves a hold. |
| `claim_sealed_at(payee, pool, exploit: Address, salt: BytesN<32>)` | none | `Outcome` | Sealed claim with an already-deployed exploit (for attacks that need setup state). Commitment `commitment_at(payee, pool, exploit, salt)`. Under an open arm as `claim_sealed`. Runs `Sandbox.run(pool, verifier, guard, exploit)`, then `run_frozen_at` after a proven loss. |
| `arm(finder, pool, hash: BytesN<32>)` | `finder` | last ledger of the window | Freeze first. Needs `bond > 0` (20), no open arm (21), the cooldown passed (23), pins intact (26), an open pool (29 `Frozen`: refused if any freeze is recorded or the target reports itself paused), and room in the pool's arm budget for `arm_window + grace_ledgers + 1` (33 `ArmBudget`). Moves `arm_bond(pool)` from `finder`, freezes the pool through the Guard (a plain call: if the freeze fails, the whole arm fails) and records `Arm`. `hash` is the **inline** commitment. Event `armed`. |
| `claim_armed(payee, pool, wasm, salt)` | none | `Outcome` | Reveal. `commitment(payee, pool, wasm, salt)` must equal the arm's hash (12); at least one ledger after the arm (13) and within the window (24). Runs `Sandbox.run_armed`, then after a proven loss the freeze check (`run_frozen`). Proven: paid, bond back to the finder, the pool is locked (`Proven`, frozen again in case the owner lifted it). 1003, 1006, 1007 or a pin change: bond back, locked (`FoundBroken`, `Proven`, `PinChanged`). 1008 (the protocol took the Guard's role back, so the thaw failed): bond back (`RoleLost`), the freeze is the protocol's. Anything else (1002, 1004, 1005): slashed (bond to the protocol, a strike; the arm's own freeze becomes a grace hold for `terms.grace_ledgers`, or is lifted at once when that is 0). Events `claimed`, `disarmed` (and `grace_held`). |
| `expire(pool)` | none | the bond | After the window (25 before): bond to the protocol and a strike, the arm's own freeze kept as a grace hold until `terms.grace_ledgers` after the window's last ledger (held through that ledger, so an `expire` on it still holds it; lifted at once when the grace is 0 or that ledger has passed; an owner's hold stays), reason `Expired`, event `grace_held` when held. If the Guard no longer holds the role, the bond goes back to the finder instead (`RoleLost`); if a pinned hash changed, the bond goes back and the pool is locked (`PinChanged`). Event `disarmed`. |
| `end_grace(pool)` | none | `bool` (true if the Guard lifted the freeze) | Lifts the grace hold a slashed or expired arm left, once its last ledger has passed: `NotInGrace` (31) if the Guard records no grace hold, `GraceNotOver` (32) on or before `Guard.grace_until()`. If the owner took the role back meanwhile, nothing runs and the freeze is the owner's. The owner may lift a grace hold earlier with `Guard.release`. |
| `bump(pool)` | none | - | Keep-alive: extends this Registry, the registration and every contract a claim on `pool` runs. If a pinned hash changed and nothing recorded it yet, records it instead (event `pins_changed`), which starts the withdraw notice. |

Every claim settles in the same transaction: payout, freeze and events. One payout per registration
(`AlreadyPaid`, 3); a claim under the floor (1007) or not proven uses nothing up. A sealed (unarmed) claim that
finds the pool already broken (1003) freezes it: that is how anyone reports a broken pool, with a do-nothing Wasm.
A claim's freeze is a hold (`Guard.lock`): no arm starts on the pool and only the owner lifts it (`Guard.release`).
If the freeze call fails after a proven claim (the team took the role back), the bounty is still paid and
`frozen = false` is returned and published. In general `frozen` (in `Paid` and in the `claimed` event) is true only
when the Registry's own freeze call succeeded in that transaction; it is never assumed.

### Views

| Function | Returns |
|---|---|
| `commitment(payee, pool, wasm, salt)` | `sha256("bg1/wasm" ‖ payee XDR ‖ pool XDR ‖ sha256(wasm) ‖ salt)` |
| `commitment_at(payee, pool, exploit, salt)` | `sha256("bg1/addr" ‖ payee XDR ‖ pool XDR ‖ exploit XDR ‖ salt)` |
| `registration(pool)` | `Option<Registration>` (kept after a payout, removed by `withdraw`) |
| `arm_of(pool)` | `Option<ArmState>` |
| `arm_bond(pool)` | `i128`: what the next arm costs now, `terms.bond * 2^strikes` |
| `arm_budget(pool)` | `Budget { left, resets_at }`: ledgers of arm-held freeze still free in the current period, and the ledger a new period starts with all 4,320 |
| `commit_of(pool, hash)` | `Option<CommitState>` |
| `pins_ok(pool)` | `bool`: every pinned hash still matches (panics `NotRegistered` if none) |
| `pools(start, limit)` | `Vec<Address>`: every pool ever registered, in order, at most 50 per page |
| `pool_count()` | `u32` |
| `exploit_address(wasm_hash)` | where an inline exploit with this hash runs during a claim here (fund it with capital; the capital is locked there for good) |
| `protocol()`, `sandbox()`, `launcher()`, `guard_wasm()`, `is_guard(addr)` | the kit's fixed configuration |

"XDR" above is the `ScVal` XDR of the address (`Address::to_xdr`), as in `nativeToScVal(Address).toXDR()`.

### Registry types

```rust
struct Registration {
    owner: Address, guard: Address, verifier: Address, token: Address, terms: Terms,
    escrow: i128, withdraw_at: Option<u32>, paid: bool, pins: Pins,
    changed_at: Option<u32>,  // first ledger a pin change was detected
    next_arm_at: u32,         // cooldown: the next arm is allowed from this ledger
    strikes: u32,             // slashed or expired arms counted in arm_bond, as of strike_at (one decays per 720 ledgers)
    strike_at: u32,
    budget_from: u32,         // the arm budget: first ledger of the current period
    budget_used: u32,         // ledgers its arms reserved
}
struct Budget { left: u32, resets_at: u32 }
struct Pins { verifier: BytesN<32>, pool: BytesN<32>, guard: BytesN<32> }
struct ArmState { finder: Address, hash: BytesN<32>, at: u32, until: u32, bond: i128 }
struct CommitState { by: Address, at: u32 }
enum ClaimKind { Inline, ByAddress, Armed }
enum DisarmReason { Proven, FoundBroken, PinChanged, Slashed, Expired, RoleLost, Unpaid, Superseded }  // bond to the finder except Slashed, Expired; to the escrow if its recipient cannot receive it
// Unpaid: a loss shown but not paid under an arm (1006, 1007): bond back, the pool locked (Proven)
// Superseded: a sealed claim committed no later than the arm was paid while it was open: bond back, no strike
```

### Registry errors (`RegistryError`, contract error codes)

| # | Name | # | Name |
|---|---|---|---|
| 1 | NotRegistered | 15 | NotSac |
| 2 | AlreadyRegistered | 16 | NotWasm |
| 3 | AlreadyPaid | 17 | NotProtocol |
| 4 | BadBounty | 18 | BadMinLoss |
| 5 | NotPauser (Guard does not hold the role) | 19 | BadBond |
| 6 | NotGuard | 20 | ArmingDisabled |
| 7 | GuardTargetMismatch | 21 | Armed |
| 8 | BadFullAt | 22 | NotArmed |
| 9 | BadNotice | 23 | ArmCooldown |
| 10 | NoWithdrawRequest | 24 | ArmExpired |
| 11 | NoticeNotOver | 25 | ArmNotExpired |
| 12 | NoCommitment | 26 | PinChanged |
| 13 | CommitTooYoung | 27 | ChangeNoticeNotOver |
| 14 | CommitTooOld | 28 | BadDocUrl |
| 30 | BadGrace (`grace_ledgers` above 17,280, or with a bond `arm_window + grace_ledgers + 1` above 4,320) | 29 | Frozen (`arm` on a pool frozen by anyone) |
| 31 | NotInGrace (`end_grace` with no grace hold) | 32 | GraceNotOver (`end_grace` too early) |
| 33 | ArmBudget (`arm` that does not fit the pool's arm budget for the period) | | |

`BadBond` (19) also covers a bond under 1% of the bounty.

Constants: `MIN_NOTICE_LEDGERS` 2, `MAX_NOTICE_LEDGERS` 535,680, `MIN_BOUNTY` 10,000,000, `MIN_LOSS_FLOOR_BPS` 10,
`MAX_COMMIT_AGE` 17,280, `MAX_ARM_WINDOW` 17,280, `MAX_GRACE_LEDGERS` 17,280, `ARM_COOLDOWN` 2, `MAX_STRIKES` 6, `STRIKE_DECAY_LEDGERS` 720,
`ARM_BUDGET_LEDGERS` 4,320, `ARM_BUDGET_PERIOD` 17,280, `MIN_BOND_BPS` 100, `MAX_DOC_URL` 256, `MAX_PAGE` 50.

### Registry events

Topic 0 is the event name (a Symbol); the fields marked topic follow; the rest is the data, an `ScMap` keyed by
field name.

| Event (topic 0) | Topics | Data |
|---|---|---|
| `guard_deployed` | target | guard, owner |
| `registered` | pool | guard, verifier, token, terms, pins |
| `armed` | pool, finder | hash, until, bond |
| `claimed` | pool, payee | kind: ClaimKind, code: u32, loss_bps: u32, paid: i128, frozen: bool, freeze_blocks: bool (the freeze check; false when nothing was proven, so read it with loss_bps > 0) |
| `disarmed` | pool | reason: DisarmReason, bond_to (the finder, the protocol, or the Registry itself when that account could not receive the bond, which then joins the pool's escrow), bond, unfrozen: bool (true only if this arm's own freeze was lifted) |
| `grace_held` | pool | until: u32 (the grace hold's last ledger; `end_grace` is accepted after it) |
| `pins_changed` | pool | at_ledger |
| `withdraw_requested` | pool | at_ledger |
| `withdrawn` | pool | amount |

A `claimed` event is published for every settled claim, paid or not (including 1007 and 1009). Events emitted
inside the Sandbox frame are rolled back; only the Registry's events survive.

## Sandbox

`__constructor(launcher: Address)`. Never returns `Ok` from a `run*` function; every outside call is a `try_` call.
Open to anyone, which is safe because the frame always fails (see the contract docs and
`sandbox_hostile_outer_caller_changes_nothing`). The SDK's probe simulates `run_inline` directly.

| Function | Returns |
|---|---|
| `run(pool, verifier, guard, exploit: Address)` | `Err(code)` always: `verifier.prepare`, before-reading, `guard.thaw()` (a `try_` call; the run goes on without it), exploit, after-reading |
| `run_inline(pool, verifier, guard, wasm: Bytes)` | `Err(code)` always: `verifier.prepare`, before-reading, `guard.thaw()` (as above), deploy, exploit, after-reading |
| `run_armed(pool, verifier, guard, wasm)` | `Err(code)` always: `verifier.prepare`, before-reading, `guard.thaw()`, deploy, exploit, after-reading, `guard.refreeze()` |
| `run_frozen(pool, verifier, guard, wasm)` | `Err(code)` always: the freeze check. `guard.refreeze()` (1010 if it fails), `verifier.prepare`, before-reading, deploy, exploit, after-reading |
| `run_frozen_at(pool, verifier, guard, exploit: Address)` | `Err(code)` always: the same with a deployed exploit |
| `launcher()` | the Launcher |
| `exploit_address(wasm_hash)` | `launcher.address_for(sandbox, wasm_hash)` |

## Guard

`__constructor(owner, target, registry, sandbox, freeze: Vec<Call>, unfreeze: Vec<Call>, role: Symbol, has_role: bool)`,
deployed only by `Registry.new_guard` (`has_role` false) and `Registry.new_role_guard` (true). Lists: freeze non-empty, at most 4 calls each (`MAX_CALLS`), at most 4 arguments per
call (`MAX_ARGS`).

| Function | Auth | What it does |
|---|---|---|
| `pause()` | the Registry | for an arm: refused (5 `Frozen`) unless `unfrozen()`; runs the freeze list and records `Arm` |
| `unpause() -> bool` | the Registry | lifts the freeze only if the record is `Arm` (runs the unfreeze list, records `Nobody`, returns true); if the Guard lost the role, records `Owner`; anything else: nothing, false |
| `lock(why: FrozenBy)` | the Registry | freezes (unless the target reports it is paused) and records `FoundBroken`, `Proven` or `PinChanged` (6 `BadHold` otherwise) |
| `grace(until: u32) -> bool` | the Registry | when an arm ends slashed: if the record is `Arm`, keeps the freeze and records `Grace` until ledger `until` (true); if the Guard lost the role, records `Owner`; anything else: nothing |
| `end_grace() -> bool` | the Registry (its `end_grace`, open to anyone, checks the ledger) | lifts a `Grace` freeze (runs the unfreeze list, records `Nobody`, true); if the Guard lost the role, records `Owner` |
| `thaw()` | the Sandbox | runs the unfreeze list (only ever inside the Sandbox's failing frame); the record is unchanged |
| `refreeze()` | the Sandbox | runs the freeze list |
| `hold()` | the owner | freezes and records `Owner`: no arm starts, no arm's end lifts it |
| `release()` | the owner | lifts any freeze and records `Nobody` |
| `forward(func: Symbol, args: Vec<Val>) -> Val` | the owner | any call on the target with the role; a call equal to one in the freeze list records `Owner`; one equal to a one-call unfreeze list records `Nobody` (with a longer list one call may leave the rest frozen, so the record stays until `release`); event `forwarded` (topic target, data func) |
| `frozen_by() -> FrozenBy` | - | `Nobody`, `Arm`, `Owner`, `FoundBroken`, `Proven`, `PinChanged`, `Grace` |
| `grace_until() -> u32` | - | the last ledger of the current (or last) grace hold; 0 if there never was one |
| `unfrozen() -> bool` | - | the record is `Nobody` and the target does not report `paused() == true` |
| `reports_pause() -> bool` | - | the target answered `paused()` with a bool at deployment: then each list runs only when it changes something, so OZ's own `pause`/`unpause` (which fail on the state they ask for) work as they are |
| `armed() -> bool` | - | getter shape (`new_guard`): `target.<role>()` with no arguments returns this Guard's address. `has_role` shape (`new_role_guard`): `target.has_role(guard, role)` is `Some` and `target.has_role(sandbox, role)` is `None` |
| `has_role_check() -> bool` | - | true for a Guard made by `new_role_guard` |
| `pauser() -> Option<Address>` | - | the Registry while `armed()` |
| `can_unfreeze() -> bool` | - | unfreeze list non-empty |
| `owner()`, `registry()`, `sandbox()`, `target()`, `role()`, `freeze_calls()`, `unfreeze_calls()` | - | configuration |

Errors (`GuardError`): 1 EmptyFreeze, 2 TooManyCalls, 3 TooManyArgs, 4 NoUnfreeze, 5 Frozen, 6 BadHold. Event
`freeze_held` (topic target; data by: FrozenBy) when the record changes.

For a Comet pool: freeze `[set_freeze_status(true)]`, unfreeze `[set_freeze_status(false)]`, role `get_controller`.
The protocol gives the Guard Comet's controller role with Comet's own `set_controller(guard)`; it takes it back with
`forward("set_controller", [owner])`. For an OZ vault: freeze `[pause(__self)]`, unfreeze `[unpause(__self)]`, role
`pauser`. For an OZ `AccessControl` vault (`contracts/examples/oz-role-vault`): the same lists, `new_role_guard` with
role `pauser`, and the admin's `grant_role(guard, pauser, admin)`; it takes the role back with `revoke_role`.

## Launcher

| Function | Auth | Returns |
|---|---|---|
| `launch(caller, wasm)` | `caller` | uploads `wasm`, deploys it at `address_for(caller, sha256(wasm))` |
| `address_for(caller, wasm_hash)` | - | `contractIdFor(launcher, sha256(caller XDR ‖ wasm_hash))` |

Binding the address to the caller means only a Sandbox can deploy at its own exploit address; nobody can occupy it
for real and break later inline claims with that Wasm.

## KitFactory

`__constructor(sandbox_wasm, registry_wasm, guard_wasm: BytesN<32>, launcher: Address)`. No admin.

| Function | Auth | Returns |
|---|---|---|
| `deploy_kit(protocol, salt)` | `protocol` | `Kit { protocol, registry, sandbox }`; event `kit_deployed` (topic protocol; data registry, sandbox) |
| `kit(registry)` | - | `Option<Kit>` |
| `kits(start, limit)` | - | `Vec<Kit>` in deployment order, at most 50 |
| `kit_count()` | - | `u32` |
| `code()` | - | `Code { sandbox, registry, guard: BytesN<32>, launcher: Address }` |

## CometKit (demo)

`__constructor(comet_wasm, verifier_wasm: BytesN<32>, attacks: Vec<BytesN<32>>, capital: i128)`. `attacks` are
the approved attack Wasm hashes (uploaded already); `capital` is what one twin run gets from the kit's float (the
kit's own balance of the pool's first token; `deploy` mints it).

```rust
struct PoolSpec { tokens: Vec<Address>, weights: Vec<i128>, vweights: Vec<u32>, balances: Vec<i128>, swap_fee: i128 }
struct Spawned { pool: Address, guard: Address, verifier: Address }
struct Pair { protected: Spawned, twin: Address }
struct AttackRun { exploit: Address, funded: bool, before: i128, after: i128 }  // pool's first-token balance
```

| Function | Auth | What it does |
|---|---|---|
| `spawn(owner, registry, spec, bounty_token, terms, salt) -> Spawned` | `owner` (one tree) | Protected pool: pulls `spec.balances` from the owner, deploys Comet, inits it, deploys a verifier, `registry.new_guard`, `set_controller(guard)`, LP shares to the owner, `registry.register`. |
| `spawn_twin(owner, spec, salt) -> Address` | `owner` | Unprotected twin: same code and spec, owner is controller. |
| `spawn_pair(owner, registry, spec, bounty_token, terms, salt) -> Pair` | `owner` | Both, added to the pair list (the site's spare pairs). Event `pair_spawned` (topic protected; data twin, index). |
| `attack(pool, attack: BytesN<32>) -> AttackRun` | none | Deploys an approved attack and runs it FOR REAL on `pool`. On a twin of this kit it first gets `capital` (at most `MAX_TWIN_RUNS` = 3 runs per twin); on any other pool it gets nothing (on a frozen pool it fails at the first swap: the thief's view). Event `attack_ran` (topic pool; data exploit, funded, before, after). |
| `pairs(start, limit)`, `pair_count()` | - | the pair list, at most 50 per page |
| `runs_of(pool) -> Option<u32>` | - | runs so far on a twin; `None` if not a twin of this kit |
| `attacks()`, `capital()` | - | configuration |

The owner's auth tree for `spawn`: `spawn` → [`A.transfer(owner, kit, balA)`, `B.transfer(owner, kit, balB)`,
`registry.new_guard(...)`, `registry.register(...)` → [`bounty.transfer(owner, registry, bounty)`]]. Pool, verifier
and Guard addresses are deterministic: pool = `contractIdFor(kit, sha256(owner XDR ‖ salt ‖ 0x00))`, verifier the
same with `0x01`, twin with `0x02`, Guard = `contractIdFor(registry, sha256(owner XDR ‖ salt))`. Simulation records
the tree; the CLI signs it.

Errors (`CometKitError`): 1 NotAnAttack, 2 NoRunsLeft, 3 BadSpec.

## Comet value-per-share verifier (the template instance)

`__constructor(pool, tokens: Vec<Address>, weights: Vec<u32>)` (2 to 8 tokens, integer weights summing to at most
5). `reading(pool) -> Reading`: `value` = (Π held_i^w_i)^(1/Σw) × 1e9 / LP supply, with held_i = min(token balance,
Comet's record) so a donation without `gulp` counts for nothing; `ok` = value ≥ floor × (1 − 1 bp), used by the
Sandbox only for "already broken" (1003). `prepare(pool)` (open to anyone, like `gulp`) books every token the pool
holds above its record with Comet's `gulp`; the Sandbox calls it inside the claim's frame just before the first
reading. `ratchet() -> i128` (open to anyone) raises the floor to the current value (nothing in the product needs it); `floor()`,
`pool()`, `tokens()`, `weights()`, `canary()`. Errors: 1 BadWeights, 2 WrongPool, 3 NotSac (every pool token must
be a Stellar Asset Contract; a pool of Wasm tokens needs its own verifier), 4 NoCanary. **Canary** (F15): the
verifier's own address holds LP shares, placed before it is deployed (CometKit sends 1/1000 of the kit's LP shares
to the precomputed address) and fixed at construction as `R` (refused if zero, `NoCanary`); the reading is the value
per share times `min(canary_now, R) / R`, so a bug that takes the canary's LP shares is a loss even at an unchanged
price. The canary also keeps the LP supply above zero (a pool with no LP share at all reads value 0, never `ok`). Rules a verifier must follow, and the conformance
test, in `docs/verifier-template.md` and `crates/tests/src/verifier.rs`.

## Vault assets-per-share verifier (any OpenZeppelin `FungibleVault`)

`__constructor(pool)`. It calls only OpenZeppelin's `FungibleVault` interface (`stellar-tokens`, the ERC-4626
vault): `query_asset()` (must be a Stellar Asset Contract, 3 `NotSac`), `decimals()` (the offset is read once as
`decimals() - asset.decimals()`, at most 10, 4 `BadOffset`), `total_assets()` and the asset's `balance(vault)` (the
vault must hold what it counts, 5 `NotIdle`), its own share `balance` (the canary, 6 `NoCanary` if zero), and in
`reading`: `total_supply()`, `total_assets()`, the asset's `balance(vault)` and the canary's `balance`. **Which
vaults:** only those whose `total_assets` is their own balance of the asset, as OZ's default is (the constructor
checks `total_assets <= asset.balance(vault)`; a vault that keeps a lower count of its own is read by that count, so
a theft that leaves the count alone is not paid); a vault that deploys capital elsewhere is refused, and one that starts doing so after
registration reads `ok = false` (a claim gets 1003 and pays nothing; one that moves capital out inside a claim's
frame reads no fall, 1006). Fail closed has a cost for such a vault: anyone's claim freezes it (1003, or 1006 under
an arm: bond back, `Proven` hold), so do not register one. It works on OZ's own example vault unmodified (`test-fixtures/oz-stock-vault`,
test `vault_verifier_reads_a_stock_oz_fungible_vault`).

- `value` = `(held + 1) * 1e9 * 10^o / (total_supply + 10^o) * min(canary_now, R) / R`: OZ's own virtual-offset
  price, with `held = total_assets()` (on a supported vault that is at most the balance; on one that counts more
  than it holds the reading is not `ok`, and following `total_assets` means capital moved out inside a claim's frame
  never reads as a fall), times the canary's share left (`R` = the shares
  the verifier held at construction; shares sent to it later count for nothing). Taking the canary is a loss at an
  unchanged price (F15); deposit the canary for the verifier's precomputed address before deploying it (the SDK's
  `ozPair` does).
- `ok` = value at least `1e9` less 1 bp: a fixed floor, the price of a share of an empty vault. OZ's roundings
  never lower the price in normal use, so a healthy vault never reads under it, also after every holder left and a
  new deposit started the supply again (F9: with a ratchet the floor stayed above the restarted price and a
  do-nothing claim read 1003 and paused the vault for free). No `ratchet`, no `prepare`.
- No empty vault: the canary keeps the supply above zero, so an exploit can never hold every share; one that redeems
  all its own shares leaves the price where it was and reads 1002 (row 24).
- Donations: OZ's `total_assets` is the vault's balance, so a donation counts at once. It is in `v0`, read in the
  claim's own frame, and only raises the value: it can neither hide a loss nor read as one. There is no booking call
  (Comet's `gulp`) for an exploit to make inside the frame.
- Views: `floor()` (always 1e9), `pool()`, `asset()`, `virtual_shares()`, `canary()` (`R`). Errors: 2 WrongPool,
  3 NotSac, 4 BadOffset, 5 NotIdle, 6 NoCanary.

### What a protocol on OZ `FungibleVault` adds for Break Glass

Everything else is OpenZeppelin's (`contracts/examples/oz-vault` is the worked example):

1. A getter `pauser() -> Address` with no arguments: the one address allowed to pause. The Guard reads it as its
   role (`role = pauser`). Or, on OZ `AccessControl`, nothing new: `#[only_role(caller, "pauser")]` on `pause` and
   `unpause`, a Guard from `new_role_guard`, and the admin's `grant_role(guard, "pauser", admin)`
   (`contracts/examples/oz-role-vault`; then items 2 and 3 are OZ's own).
2. `pause(caller)` and `unpause(caller)` (OZ `Pausable`) that require `caller == pauser()` and `caller`'s auth. The
   Guard calls them with itself as `caller` (`__self`). OZ's stock `pausable::pause`/`unpause` are fine: the Guard
   asks `paused()` first.
3. `set_pauser(new)` for the owner (OZ `#[only_owner]`): to hand the role to the Guard and take it back.
4. `#[when_not_paused]` on `deposit`, `mint`, `withdraw` and `redeem` (and anything else that moves value).

## Claim flows

Capital: the exploit runs as its own contract address. Before an inline or armed claim, fund
`registry.exploit_address(sha256(wasm))` with what the attack needs (2,000 TUSDC for the demo attack). The funding
is never spent (the run is rolled back) but it is **locked there for good**: no contract exists at that address
outside a claim's failing frame, so nothing can withdraw it. Any later claim with the same Wasm on this kit (any
pool, any finder) reuses it. For `claim_sealed_at`, fund the deployed exploit (whose own code decides withdrawals).

**Freeze first (default where the Guard can unfreeze; the demo's path):**
1. `salt` = 32 random bytes; `hash = commitment(payee, pool, wasm, salt)` (compute locally or simulate).
2. `arm(finder, pool, hash)`: signed by the finder; the bond moves; the pool is frozen now.
3. Wait at least one ledger (and at most `arm_window`).
4. `claim_armed(payee, pool, wasm, salt)`: no signature needed; anyone may submit it. **Pad write bytes** (below).
5. Result: `Paid(amount, loss_bps, true, freeze_blocks)` and the bond back, or `NotPaid(code)`.
6. If nobody reveals within the window, anyone calls `expire(pool)`.

**Plain sealed (where the Guard cannot unfreeze, e.g. a halt-only role):**
1. `commit(by, pool, commitment(payee, pool, wasm, salt))`, signed by `by`.
2. Wait one ledger. 3. `claim_sealed(payee, pool, wasm, salt)`, padded. Frozen and paid in one transaction. If
someone arms the pool between your commit and your reveal, the reveal still settles (your commitment is older).

**By address:** as plain sealed, with `commitment_at(payee, pool, exploit, salt)` and `claim_sealed_at`.

**Report a broken pool:** plain sealed with a do-nothing Wasm (`bg_exploit_harmless.wasm`): `NotPaid(1003)`,
`claimed.frozen = true`.

**Probe (nothing sent):** simulate `Sandbox.run_inline(pool, verifier, guard, wasm)` (or the claim itself) and read
the code with the table above. It also answers on a frozen pool (the thaw happens in the simulated frame). The SDK's
probe also simulates `run_frozen` after a proven loss, which gives the claim's `freeze_blocks` in advance.

## Client rules found on testnet

1. **Pad write bytes after simulating a claim.** Simulation under-counts write bytes after a rolled-back frame:
   add the XDR size of every existing read-write footprint entry (plus 8 per entry) to `writeBytes` and a small
   fee margin, or the claim passes simulation and fails on-chain (`docs/spike/RESULTS.md`, surprise 1).
2. Never design a claim that needs an account signature inside the frame: simulation cannot produce it, and the
   signed entry stays replayable (surprise 2). Claims need no signature at all.
3. Comet's approve uses `live_until = (seq / 100000 + 1) * 100000`; the demo attack pre-authorizes it as itself.

## Auth matrix (enforcing mode; tests in `crates/tests/src/auth.rs`)

| Contract.function | Who may call | Must not | Test |
|---|---|---|---|
| Registry.new_guard | the named owner | a stranger deploying a Guard in the owner's name | `auth_new_guard_needs_the_owner` |
| Registry.register | the protocol (Guard owner) | a stranger; the protocol without signing | `auth_register_needs_the_protocol` |
| Registry.request_withdraw / withdraw | the registration's owner | a stranger | `auth_withdraw_needs_the_owner` |
| Registry.commit | `by` | a commitment in someone else's name | `auth_commit_needs_by` |
| Registry.arm | the finder (moves the bond) | an arm that spends someone else's bond | `auth_arm_needs_the_finder` |
| Registry.claim_sealed / claim_sealed_at / claim_armed / expire / bump | anyone, no signature | (the commitment binds the payee) | `auth_claims_need_no_signature` |
| Guard.pause / unpause / lock | the Registry | the owner, the Sandbox, a stranger | `auth_guard_pause_is_registry_only`, row 2 (re-entry list) |
| Guard.hold / release | the owner | the Registry, the Sandbox, a stranger | row 2 (re-entry list), row 23 |
| Guard.thaw / refreeze | the Sandbox | the owner, the Registry, a stranger | `auth_guard_thaw_is_sandbox_only` |
| Guard.forward | the owner | the Registry, the Sandbox, a stranger | `auth_guard_forward_is_owner_only` |
| Launcher.launch | the named caller | deploying at a Sandbox's exploit address | `auth_launch_needs_the_caller` |
| KitFactory.deploy_kit | the protocol | a kit in someone else's name | `auth_deploy_kit_needs_the_protocol` |
| CometKit.spawn / spawn_twin / spawn_pair | the owner | spending someone else's balances | `auth_spawn_needs_the_owner` |
| CometKit.attack | anyone | (capital only for its own twins, 3 runs each) | `kit_pairs_twins_and_the_attack_runner` |
| Verifier.ratchet (Comet only) | anyone | (floor only rises; property test) | `ratchet_never_turns_normal_use_into_found_broken` |

## TTL

Every state-changing Registry call extends its instance and the entries it touches to 518,400 ledgers (about 30
days) when below 120,960. `register`, `arm`, the claims and `bump` also extend the Sandbox, Launcher, Guard,
verifier and pool (instance and code). Commitments live in temporary storage for `MAX_COMMIT_AGE`. Code that no
claim touches (the Runner, CometKit, the attack Wasm) is extended by the full deploy script.

## Testnet deployment

`./deploy.sh` (on `scripts/bg-deploy.ts`) deploys everything and writes `deployments/testnet.json` (contract ids, Wasm sha256,
terms, the canonical pair, spare pairs with funded Runner salts, TTL and cost records). `./run.sh` runs the protected/twin story
against it, and `scripts/bg-canonical.ts` records the dated canonical run in `deployments/canonical.json`. The terms document
every demo registration pins is `docs/bounty-terms.md`.

## Bindings

`bindings/<contract>/` (and the SDK's copy in `sdk/src/bindings/`, which keeps the SDK package self-contained) were
generated with `stellar contract bindings typescript --wasm <wasm> --output-dir ...`
(CLI 30.0.1; the CLI marks the command deprecated in favour of the JS SDK's own generator, but it works). Each
package depends on `@stellar/stellar-sdk` 17.4.0. `bindings/registry` type-checks with `tsc --noEmit` against
17.4.0. Regenerate after any contract change with `scripts/gen-bindings.sh`.
