# Break Glass contract API (frozen 2026-12-25; amended the same day: `RoleLost`, commitments never deleted by others, verifier records cap and SAC-only tokens, `bump` records pin changes; amended 2026-12-25 evening: the loss is measured in the claim's frame, verifier `prepare`)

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
| Vault assets-per-share verifier | `contracts/verifiers/vault-assets-per-share` | `bg_verifier_vault.wasm` | pool | The template for a share vault with its own record (the OZ vault) |
| OZ vault (example target) | `contracts/examples/oz-vault` | `bg_oz_vault.wasm` | pool (demo) | A share vault on OpenZeppelin `Pausable` with a `pauser` role and one planted bug; never for real money |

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
    bond: i128,            // bond to arm (freeze first); 0 disables arming; 0..=MAX_BOUNTY
    arm_window: u32,       // ledgers a reveal is accepted after arm; 1..=17_280 when bond > 0. The freeze lasts
                           // until the reveal or an `expire` call after the window: it never ends on its own
    doc_hash: BytesN<32>,  // sha256 of the bounty terms document
    doc_url: String,       // where it is published; at most 256 bytes
}
struct Reading { ok: bool, value: i128 }               // what a verifier returns; `value` must never fall in normal use
// A verifier: `reading(pool) -> Reading`, and optionally `prepare(pool)` (book what anyone could book, e.g. gulp)
enum Outcome { Paid(i128 amount, u32 loss_bps, bool frozen), NotPaid(u32 code) }
struct Call { func: Symbol, args: Vec<Val> }            // one Guard call; the symbol `__self` in args = the Guard
```

Loss is measured in the verifier's unit. For Comet that is basis points of **LP value per share**: an 11.5% drain
of one side of a 20/80 pool reads as about 241 bps. Payout = `bounty * min(loss, full_at_bps) / full_at_bps`.

## The code table (Sandbox codes and Registry codes)

The Sandbox fails with exactly one u32 contract error code. `bg_iface::decode_loss` is the only parser.

**What "proven" means.** Inside one frame the Sandbox calls the verifier's `prepare(pool)` (optional, a `try_`
call), reads `v0`, runs the exploit and reads `v1`. Proven = `loss_bps(v0, v1) > TOLERANCE_BPS` (1 bp): the value
fell by more than 1 bp from the reading taken just before the exploit. The verifier's `ok` decides only two things:
`ok == false` at `v0` is "already broken" (1003), and after the exploit it tells 1002 from 1006. Until 25 Dec
evening (finding F7) the Sandbox paid only when `ok` turned false, and `ok` compares with the floor set when the
verifier was deployed. Value that accrued since (swap fees, or anyone's donation booked with Comet's open `gulp`,
which works while the pool is frozen) then hid a real loss: a reveal under an arm read 1002, the finder was
slashed and the pool unfrozen with the exploit public. Regression tests: `crates/tests/src/flows.rs` (`f7_*`, the
scorer's repro) and `attack/src/rows_d.rs` (row 21).

| Code | Meaning | Paid | Frozen |
|---|---|---|---|
| 1002 | Not proven: the value did not fall more than 1 bp below `v0` | no | no (armed: unfrozen, bond slashed) |
| 1003 | Already broken before the exploit ran ("found broken") | no | **yes** (armed: kept, bond back) |
| 1004 | The verifier failed | no | no (armed: unfrozen, bond slashed) |
| 1005 | Inline Wasm could not be uploaded or deployed | no | no (armed: unfrozen, bond slashed) |
| 1006 | The verifier reads broken after the exploit, but its value did not fall more than 1 bp | no | no (armed: unfrozen, bond slashed) |
| 1007 | Registry only: proven, but under `min_loss_bps`. Nothing used up | no | no (armed: unfrozen, bond slashed) |
| 1008 | Armed claim only: the Guard could not lift the freeze inside the frame (the protocol took its role back) | no | no (armed: bond back to the finder, `RoleLost`; the Registry makes no unfreeze call) |
| 1009 | Registry only: a pinned code hash changed since `register` | no | no (armed: kept, bond back) |
| 100_001..=110_000 | Proven, loss = code - 100_000 bps | **yes** | **yes** (armed: bond back; `frozen` is false if the Guard no longer holds the role) |
| anything else (incl. 0) | Unknown, Ok, or a non-contract error | no | no (armed: unfrozen, bond slashed) |

`NotPaid(code)` returns this code. `Claimed` events carry it.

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
- **LPs withdrawing while frozen** (Comet's freeze allows only withdrawals): value per share does not change, and
  an exploit sized from the pool's live records (as the demo attack is) still runs on the smaller pool.

What stays with the finder: an exploit that does not work on the pool as it is, too little capital at
`exploit_address`, a loss under `min_loss_bps` (1007), or no reveal in time. All of these can be checked before
arming by simulating the claim (the probe), and again before the reveal. The state machine's liveness invariant
(`attack/src/sm.rs`, `real_exploit_on_a_healthy_pool_is_paid`) checks across random sequences of fees, donations,
`gulp`, `ratchet`, owner unfreezes and thief runs that a real exploit on a pool that reads healthy is paid and its
finder is never slashed.

## Registry

Constructor (called by the KitFactory): `__constructor(protocol: Address, sandbox: Address, guard_wasm: BytesN<32>)`.
It reads `sandbox.launcher()` and stores it.

### Protocol side

| Function | Auth | Returns | What it does |
|---|---|---|---|
| `new_guard(owner, target, freeze: Vec<Call>, unfreeze: Vec<Call>, role: Symbol, salt: BytesN<32>)` | `owner` | Guard address | Deploys a Guard on `target` with this Registry as pauser and this kit's Sandbox as thawer. Deploy salt = sha256(owner XDR ‖ salt). Event `guard_deployed`. |
| `register(pool, guard, verifier, token, terms: Terms)` | the protocol (the Guard's owner) | - | Checks the terms, that `token` is a Stellar Asset Contract, that `guard` is one of this Registry's Guards (and runs the Guard Wasm), that it targets `pool`, that its owner is this kit's protocol, that it holds the role now (`pauser() == registry`), and if `bond > 0` that it can unfreeze. Pins the Wasm hashes of verifier, pool and Guard. Moves `terms.bounty` of `token` from the protocol into escrow. Event `registered`. |
| `request_withdraw(pool)` | owner | first ledger `withdraw` may run | Starts the notice period. Claims keep paying. Event `withdraw_requested`. |
| `withdraw(pool)` | owner | amount returned | Returns the escrow and deletes the registration. Refused while armed (21); without a paid claim only after the notice (10, 11); after a pin change only a full notice after the ledger the change was recorded (27), even after a payout; a change no claim or `bump` has recorded yet also refuses with 27 (call `bump` to record it). Event `withdrawn`. |

### Finder side

| Function | Auth | Returns | What it does |
|---|---|---|---|
| `commit(by, pool, hash: BytesN<32>)` | `by` | ledger first recorded | Records a commitment on a registered, unpaid pool (temporary storage, `MAX_COMMIT_AGE` = 17,280 ledgers; `by` pays its fee and rent). Nothing removes a commitment except the claim that uses it, so a copier who front-runs the same hash cannot delete it. Re-committing the same hash does not refresh its age. |
| `claim_sealed(payee, pool, wasm: Bytes, salt: BytesN<32>)` | none | `Outcome` | Inline sealed claim on an unarmed pool. Needs a commitment `commitment(payee, pool, wasm, salt)` at least one ledger old (12, 13, 14). Runs `Sandbox.run_inline`. Pays `payee`. |
| `claim_sealed_at(payee, pool, exploit: Address, salt: BytesN<32>)` | none | `Outcome` | Sealed claim with an already-deployed exploit (for attacks that need setup state). Commitment `commitment_at(payee, pool, exploit, salt)`. Runs `Sandbox.run`. |
| `arm(finder, pool, hash: BytesN<32>)` | `finder` | last ledger of the window | Freeze first. Needs `bond > 0` (20), no open arm (21), the cooldown passed (23), pins intact (26). Moves the bond from `finder`, freezes the pool through the Guard (a plain call: if the freeze fails, the whole arm fails). `hash` is the **inline** commitment. Event `armed`. |
| `claim_armed(payee, pool, wasm, salt)` | none | `Outcome` | Reveal. `commitment(payee, pool, wasm, salt)` must equal the arm's hash (12); at least one ledger after the arm (13) and within the window (24). Runs `Sandbox.run_armed`. Proven: paid, bond back to the finder, the pool is frozen again (in case the owner lifted it) and stays frozen. 1003 or a pin change: bond back, frozen again (in case the owner lifted it) and stays frozen. 1008 (the protocol took the Guard's role back, so the thaw failed): bond back (`RoleLost`). Anything else: bond to the protocol, pool unfrozen. Events `claimed`, `disarmed`. |
| `expire(pool)` | none | the bond | After the window: bond to the protocol, pool unfrozen (25 before), reason `Expired`. If the Guard no longer holds the role, the bond goes back to the finder instead (reason `RoleLost`). Event `disarmed`. |
| `bump(pool)` | none | - | Keep-alive: extends this Registry, the registration and every contract a claim on `pool` runs. If a pinned hash changed and nothing recorded it yet, records it instead (event `pins_changed`), which starts the withdraw notice. |

Every claim settles in the same transaction: payout, freeze and events. One payout per registration
(`AlreadyPaid`, 3); a claim under the floor (1007) or not proven uses nothing up. A sealed (unarmed) claim that
finds the pool already broken (1003) freezes it: that is how anyone reports a broken pool, with a do-nothing Wasm.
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
}
struct Pins { verifier: BytesN<32>, pool: BytesN<32>, guard: BytesN<32> }
struct ArmState { finder: Address, hash: BytesN<32>, at: u32, until: u32, bond: i128 }
struct CommitState { by: Address, at: u32 }
enum ClaimKind { Inline, ByAddress, Armed }
enum DisarmReason { Proven, FoundBroken, PinChanged, Slashed, Expired, RoleLost }  // bond to the finder except Slashed, Expired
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

Constants: `MIN_NOTICE_LEDGERS` 2, `MAX_NOTICE_LEDGERS` 535,680, `MIN_BOUNTY` 10,000,000, `MIN_LOSS_FLOOR_BPS` 10,
`MAX_COMMIT_AGE` 17,280, `MAX_ARM_WINDOW` 17,280, `ARM_COOLDOWN` 2, `MAX_DOC_URL` 256, `MAX_PAGE` 50.

### Registry events

Topic 0 is the event name (a Symbol); the fields marked topic follow; the rest is the data, an `ScMap` keyed by
field name.

| Event (topic 0) | Topics | Data |
|---|---|---|
| `guard_deployed` | target | guard, owner |
| `registered` | pool | guard, verifier, token, terms, pins |
| `armed` | pool, finder | hash, until, bond |
| `claimed` | pool, payee | kind: ClaimKind, code: u32, loss_bps: u32, paid: i128, frozen: bool |
| `disarmed` | pool | reason: DisarmReason, bond_to, bond, unfrozen: bool |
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
| `run(pool, verifier, exploit: Address)` | `Err(code)` always: `verifier.prepare`, before-reading, exploit, after-reading |
| `run_inline(pool, verifier, wasm: Bytes)` | `Err(code)` always: `verifier.prepare`, before-reading, deploy, exploit, after-reading |
| `run_armed(pool, verifier, guard, wasm)` | `Err(code)` always: `verifier.prepare`, before-reading, `guard.thaw()`, deploy, exploit, after-reading, `guard.refreeze()` |
| `launcher()` | the Launcher |
| `exploit_address(wasm_hash)` | `launcher.address_for(sandbox, wasm_hash)` |

## Guard

`__constructor(owner, target, registry, sandbox, freeze: Vec<Call>, unfreeze: Vec<Call>, role: Symbol)`, deployed
only by `Registry.new_guard`. Lists: freeze non-empty, at most 4 calls each (`MAX_CALLS`), at most 4 arguments per
call (`MAX_ARGS`).

| Function | Auth | What it does |
|---|---|---|
| `pause()` | the Registry | runs the freeze list |
| `unpause()` | the Registry | runs the unfreeze list (4 `NoUnfreeze` if empty) |
| `thaw()` | the Sandbox | runs the unfreeze list (only ever inside the Sandbox's failing frame) |
| `refreeze()` | the Sandbox | runs the freeze list |
| `forward(func: Symbol, args: Vec<Val>) -> Val` | the owner | any call on the target with the role; event `forwarded` (topic target, data func) |
| `armed() -> bool` | - | `target.<role>()` with no arguments returns this Guard's address. The only role-check shape. |
| `pauser() -> Option<Address>` | - | the Registry while `armed()` |
| `can_unfreeze() -> bool` | - | unfreeze list non-empty |
| `owner()`, `registry()`, `sandbox()`, `target()`, `role()`, `freeze_calls()`, `unfreeze_calls()` | - | configuration |

Errors (`GuardError`): 1 EmptyFreeze, 2 TooManyCalls, 3 TooManyArgs, 4 NoUnfreeze.

For a Comet pool: freeze `[set_freeze_status(true)]`, unfreeze `[set_freeze_status(false)]`, role `get_controller`.
The protocol gives the Guard Comet's controller role with Comet's own `set_controller(guard)`; it takes it back with
`forward("set_controller", [owner])`.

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
`pool()`, `tokens()`, `weights()`. Errors: 1 BadWeights, 2 WrongPool, 3 NotSac (every pool token must be a
Stellar Asset Contract; a pool of Wasm tokens needs its own verifier). Rules a verifier must follow, and the
conformance test, in `docs/verifier-template.md` and `crates/tests/src/verifier.rs`.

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
5. Result: `Paid(amount, loss_bps, true)` and the bond back, or `NotPaid(code)`.
6. If nobody reveals within the window, anyone calls `expire(pool)`.

**Plain sealed (where the Guard cannot unfreeze, e.g. a halt-only role):**
1. `commit(by, pool, commitment(payee, pool, wasm, salt))`, signed by `by`.
2. Wait one ledger. 3. `claim_sealed(payee, pool, wasm, salt)`, padded. Frozen and paid in one transaction.

**By address:** as plain sealed, with `commitment_at(payee, pool, exploit, salt)` and `claim_sealed_at`.

**Report a broken pool:** plain sealed with a do-nothing Wasm (`bg_exploit_harmless.wasm`): `NotPaid(1003)`,
`claimed.frozen = true`.

**Probe (nothing sent):** simulate `Sandbox.run_inline(pool, verifier, wasm)` (or the claim itself) and read the
code with the table above.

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
| Guard.pause / unpause | the Registry | the owner, the Sandbox, a stranger | `auth_guard_pause_is_registry_only` |
| Guard.thaw / refreeze | the Sandbox | the owner, the Registry, a stranger | `auth_guard_thaw_is_sandbox_only` |
| Guard.forward | the owner | the Registry, the Sandbox, a stranger | `auth_guard_forward_is_owner_only` |
| Launcher.launch | the named caller | deploying at a Sandbox's exploit address | `auth_launch_needs_the_caller` |
| KitFactory.deploy_kit | the protocol | a kit in someone else's name | `auth_deploy_kit_needs_the_protocol` |
| CometKit.spawn / spawn_twin / spawn_pair | the owner | spending someone else's balances | `auth_spawn_needs_the_owner` |
| CometKit.attack | anyone | (capital only for its own twins, 3 runs each) | `kit_pairs_twins_and_the_attack_runner` |
| Verifier.ratchet | anyone | (floor only rises; property test) | `ratchet_never_turns_normal_use_into_found_broken` |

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

`bindings/<contract>/` were generated with `stellar contract bindings typescript --wasm <wasm> --output-dir ...`
(CLI 30.0.1; the CLI marks the command deprecated in favour of the JS SDK's own generator, but it works). Each
package depends on `@stellar/stellar-sdk` 17.4.0. `bindings/registry` type-checks with `tsc --noEmit` against
17.4.0. Regenerate after any contract change with `scripts/gen-bindings.sh`.
