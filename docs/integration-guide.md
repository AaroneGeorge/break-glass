# Protecting your protocol with Break Glass

Testnet only. The code is not audited. Read [threat-model.md](threat-model.md) first, in particular its limits.

This is for new deployments that keep a freeze role, and for protocols whose emergency role is a single address that
someone can still sign for and hand over. A role held by an account nobody can sign for cannot be given to a Guard.

## What you need

1. **A role that can freeze your contract**, in one of two shapes:
   - a getter that takes no arguments and returns the holder's address (`Registry.new_guard`). The Guard is "armed"
     only while that getter returns the Guard itself;
   - an OpenZeppelin `AccessControl` role, checked with `has_role(account, role) -> Option<u32>`
     (`Registry.new_role_guard`). The Guard is "armed" only while `has_role(guard, role)` is `Some` and
     `has_role(sandbox, role)` is `None`, so a `has_role` that ignores its account never reads armed.
2. **Freeze calls** that fit the Guard: at most 4 calls of at most 4 arguments each, fixed when the Guard is deployed.
   `__self` in the arguments stands for the Guard's address.
3. **Unfreeze calls**, if you want freeze first. A finder can only arm a pool whose Guard can lift the freeze.
4. **A verifier** for your pool: the one contract you write. See [verifier-template.md](verifier-template.md).
5. **A bounty in a Stellar Asset Contract token**, held in escrow from registration.

Your pool, verifier and Guard must be Wasm contracts. Their code hashes are pinned at registration: if any of them
changes, claims pay nothing and you register again.

## The one command: `protect`

`cli/bg protect` (the SDK package's `break-glass protect`) does steps 1 to 5 below on a vault or pool you deployed
and control, in one run, and prints every transaction:

| # | Step | What is sent |
|---|---|---|
| 1 | kit | `KitFactory.deploy_kit(you)`: your own Registry and Sandbox (skipped with `--registry` of a kit you have) |
| 2 | canary | the verifier's canary, before the verifier exists: a deposit of 1 unit of the vault's asset to the verifier's precomputed address, or 1/1000 of your Comet LP shares |
| 3 | verifier | the shipped verifier for the shape (vault assets per share, or Comet value per share with the pool's weights), at that address |
| 4 | guard | `new_guard` (a `pauser()` or `get_controller` getter) or `new_role_guard` (`AccessControl`), with pause and unpause (Comet: `set_freeze_status`) |
| 5 | role | the freeze role to the Guard: `set_pauser(guard)` (or `--setter`), `grant_role(guard, pauser, you)`, or Comet `set_controller(guard)` |
| 6 | register | `register` with your terms; the bounty is escrowed from you |

```sh
cli/bg protect <vault|pool> --source <identity | env:VAR> --bounty 50 --bond 5 [--dry-run] [--shape pauser|role|comet]
```

- **Shapes.** Read from the target by simulation: `get_controller` (Comet), `pauser()` (an OZ vault with a narrow
  pause role, as `contracts/examples/oz-vault`) or `has_role` (OZ `AccessControl`, as
  `contracts/examples/oz-role-vault`). A stock OZ `Pausable` contract whose `pause` is gated by its Owner
  (`#[only_owner]`; it answers `paused()` and `get_owner()`) is refused, with the reason: a Guard would have to
  become the Owner (the whole admin, upgrades included), and OZ Ownable's two-step transfer needs the new owner to
  accept. Give such a vault a narrow pause role first (an upgrade).
- **Keys.** `--source` takes a Stellar CLI identity or `env:VAR` (a secret key in that environment variable), as
  every other command. A secret on the command line is refused, and there is no default identity: protect signs as
  the target's owner, admin or controller.
- **`--dry-run`** lists all six steps, the role hand-over and `register` included, and sends nothing (the verifier address
  it shows is an example: each run picks a fresh salt).
- **Order, and resuming.** The role goes to the Guard (step 5) before `register` (step 6) because `register` checks
  that the Guard holds the role at that moment (`NotPauser`, 5). The order cannot be swapped, so the run is
  resumable instead. The ids are written to the state file (`--out`, default `.bg/protect/<target>.json`) after
  every step. If a step fails, for example `register` after the role has gone to the Guard, run **the same
  command again**: it reads the file, checks each finished step on chain, skips it, and sends the rest.
- **Testnet only**, one key: no multisig or unsigned-XDR output yet.

**Recorded on testnet, 26 Dec 2026** ([deployments/evidence/protect-2026-12-26.json](../deployments/evidence/protect-2026-12-26.json),
20 of 20 checks). A throwaway key deployed three contracts of its own and protected each through the CLI with
`--source env:VAR`. The dry run came first each time:

| Shape | Target | Registry (its own kit) | Guard | register |
|---|---|---|---|---|
| pauser (OzVault) | [CAJAU57T...](https://stellar.expert/explorer/testnet/contract/CAJAU57TMQLELXTBGBLQUI3LHZR2YTJNFJZPDGTBZVKHKT23WPSX2AXW) | [CBPSC437...](https://stellar.expert/explorer/testnet/contract/CBPSC437CZLNYRUY37NRD576LA36E3J4NZDIY5AAQ7BKOFFN2WO4EQTD) | [CC2VXE5B...](https://stellar.expert/explorer/testnet/contract/CC2VXE5BVL6CPPWGCEZ4VGJ6BAROTIOYXKK3XVJDVIC7C7E7A3JB5HCU) | [fa541177...](https://stellar.expert/explorer/testnet/tx/fa541177062d5d9ba939d92df57a36fba1a2ffce918ade6c7449fc8daf8ae750) |
| role (OzRoleVault) | [CCUNO556...](https://stellar.expert/explorer/testnet/contract/CCUNO556LTU7OAP3MBJCCIEEOPQIHKOBDRNKKLKEZCBW5OMFPJDKNE6S) | [CDPBML2Z...](https://stellar.expert/explorer/testnet/contract/CDPBML2ZRKUJTGLXO6YUKULBG2RJ3CRMAQ6RV5WT4AAB7JJT4O3M37MQ) | [CAK22MAQ...](https://stellar.expert/explorer/testnet/contract/CAK22MAQ5S7MK6UVRCJRIFBDYH4NVRBM7FWHDZMGAPYJOKMILQON622Y) | [e0dfeff9...](https://stellar.expert/explorer/testnet/tx/e0dfeff94fe470b643f21aa2deb2b3f793c5b6fede28b042d9f2236e3ef4d2e0) |
| comet (Comet ef4cbfad) | [CBXBVZ32...](https://stellar.expert/explorer/testnet/contract/CBXBVZ324TLRCUSK6DQENDFPNECOJPKOJ7MRHOYWHGRNSBXBX2SCSY6F) | [CDWNY2YS...](https://stellar.expert/explorer/testnet/contract/CDWNY2YSGBMLA2Y3O7OZ3FMPGOJ3YTGWMODKXA6A2HKF3CZEHJRWWTWQ) | [CCJPBWB4...](https://stellar.expert/explorer/testnet/contract/CCJPBWB4ZC75D63MB5TM2ECZMHMYJZVYJ5IXPM45C2M2SHODWHGV6AG6) | [6a081c26...](https://stellar.expert/explorer/testnet/tx/6a081c26a0079f922e4342f90cca699e1537d966228263bf2b093b49fcb3f367) |

On the pauser vault the first real run was given a bounty the key could not pay (50,000 XLM). It stopped at
`register` (`Error(Contract, #10)`, the token's balance check) after the role had gone to the Guard. The same
command with `--bounty 50` then resumed: kit, canary, verifier, guard and role were found done on chain and skipped,
and only `register` was sent.

### A walkthrough with a throwaway key

```sh
stellar keys generate bg-team --network testnet --fund         # a fresh testnet key; never reuse it elsewhere
ME=$(stellar keys address bg-team)
cli/bg faucet --token tusdc --amount 1100 --source bg-team     # test USDC from the deployment's SDEX offer
# your own vault: the example OzVault, whose Wasm is on testnet; you are its owner and pauser
VAULT=$(stellar contract deploy --network testnet --source bg-team --wasm-hash 78685dbe7a7739e7e903f8733612594303aa19b68fccb7faf53c1eb1f2bfc67e \
  -- --owner $ME --asset CA7CIRFXARMNYA4ZVZQFMDH4PAK56GAD62SE6WIODHUUQOAJTCD7U5T5 --pauser $ME)
stellar contract invoke --network testnet --source bg-team --id $VAULT \
  -- deposit --assets 10000000000 --receiver $ME --from $ME --operator $ME   # 1,000 TUSDC of deposits
cli/bg protect $VAULT --source bg-team --bounty 50 --bond 5 --dry-run   # the six steps, nothing sent
cli/bg protect $VAULT --source bg-team --bounty 50 --bond 5             # sends them; ids in .bg/protect/
cli/bg status $VAULT --registry <the registry it printed>
```

Without the Stellar CLI, put the key's secret in a variable and pass `--source env:BG_TEAM_SECRET`. To see a finder's
side on the same vault, see [try-your-own-exploit.md](try-your-own-exploit.md).

## The steps by hand

| Step | Call | Signed by |
|---|---|---|
| 1. Get your own Registry and Sandbox | `KitFactory.deploy_kit(protocol, salt)` | your protocol address |
| 2. Deploy your verifier | your own crate, from the template | you |
| 3. Deploy a Guard | `Registry.new_guard(owner, target, freeze, unfreeze, role, salt)`, or `Registry.new_role_guard(...)` with the same arguments for an `AccessControl` role | owner |
| 4. Give the Guard the role | your contract's own call (Comet: `set_controller(guard)`; the OZ vault: `set_pauser(guard)`; an `AccessControl` vault: `grant_role(guard, "pauser", admin)`) | current role holder or admin |
| 5. Post the bounty | `Registry.register(pool, guard, verifier, token, terms)` | your protocol address |
| 6. Keep it alive | `Registry.bump(pool)` | anyone |
| 7. Watch it | `cli/bg watch <pool> --webhook URL`, or the OpenZeppelin Monitor config in [monitor/](monitor/) | you |

The testnet KitFactory is in [../deployments/testnet.json](../deployments/testnet.json). `cli/bg protect` does steps 1
to 5 ([above](#the-one-command-protect)), `cli/bg register` does step 5 alone, the SDK has `newGuard` for step 3, and
`contracts/cometkit` (`spawn`) does the whole sequence for a Comet pool of the demo.
Full signatures: [API.md](API.md).

**Terms you choose:** `bounty`, `full_at_bps` (the loss that earns the whole bounty), `min_loss_bps` (at least 10),
`notice_ledgers` (how long before you can withdraw), `bond` and `arm_window` (freeze first; `bond = 0` turns it
off), `grace_ledgers` (how long the pool stays frozen after an arm that proves nothing or expires; 0 to 17,280), and
the hash and URL of your bounty terms. The demo uses 50 XLM, 1000, 10, 720, 5 XLM, 12 and 720 (`cli/bg register
--grace 720`). Do not copy the
demo's bond: see [what a false freeze costs](threat-model.md#griefing-what-a-false-freeze-costs).

**Afterwards:** after a payout, a found-broken claim, a pin change, or a loss the bounty does not pay under an arm
(1006, 1007), the pool stays frozen under a hold that only you lift: `Guard.release` (`cli/bg release <pool>`), or
`forward` of the call of a one-call unfreeze list, for example `forward("set_freeze_status", [false])`. Nothing a
finder does lifts it, and no arm can start while the pool is frozen (`Frozen`, 29). `Guard.hold` (`cli/bg hold`)
freezes and holds the pool yourself; claims still work on a held pool, because every claim lifts the freeze inside
its own frame. You take the role back with `forward("set_controller", [owner])` (or your contract's own call). To
register a held pool again with a new Guard, hold it through the new Guard first; the Registry refuses it until then.
To leave, call `request_withdraw`, wait the notice, then `withdraw`. Claims keep paying during the notice.

**Grace.** When an arm ends slashed (a reveal that proves nothing, or `expire`), its freeze is kept as a grace hold
for `grace_ledgers`, because a slashed reveal has just made its attack public: you have that long to look at the
revealed Wasm or patch. `Guard.release` (`cli/bg release <pool>`) ends it at any time; after its last ledger anyone
may end it (`Registry.end_grace`, `cli/bg end-grace <pool>`), and no arm starts meanwhile. A freeze you made during the
arm is never turned into a grace: it stays a hold only you lift. Choose the grace for your team's reaction time: a
longer one gives an absent team's griefer more frozen time per bond
([cost table](threat-model.md#griefing-what-a-false-freeze-costs)).

**Arm bond.** The bond you set is the price of the first arm. Each slashed or expired arm on your pool doubles the
next one (`Registry.arm_bond(pool)`, at most 64 times), one step comes off every 720 ledgers (about an hour) without
another, counted from the end of the last grace, and a new registration starts again at your bond.

**Watch your pools.** `cli/bg watch <pool>` (or `--all`) prints every `armed`, `claimed`, `disarmed`, `grace_held`,
`pins_changed` and withdrawal event of your Registry, and your Guard's `freeze_held`, as it lands; `--webhook URL`
POSTs each one as JSON. [monitor/](monitor/) has the same as an OpenZeppelin Monitor configuration, run on testnet on
26 Dec 2026: the OZ Monitor v1.7.0 release binary (sha256 checked), one `--block` run per test ledger (6444802,
6444804, 6445028) on the 882d526 deployment, reading testnet RPC through `rpc-shim.mjs`, a local pass-through that
adds back the `getEvents` field `inSuccessfulContractCall` v1.7.0 still requires; all five event signatures matched
and the webhook POSTs it sent are in `sample-webhook.json`. It has not been left running as a poller. Call `expire`
when an arm's window ends, and release a grace hold you judge harmless.

## Role table per protocol

Source commits were read on 18 December 2026: DeFindex `a0fcabf`, Blend v2 `0bf9b74`, OpenZeppelin
stellar-contracts `c7e9cc8` (and `bb10b0a` on 25 December, the commit `contracts/examples/oz-vault` builds on), and for
Aquarius the Certora audit snapshot `03a865a`. Check your own deployed version.

| Protocol | Role the Guard holds | Freeze | Freeze first? | What else the role can do | Tried? |
|---|---|---|---|---|---|
| Comet-style pool | Controller (`get_controller`) | `set_freeze_status(true)` | Yes | Hand the role to another address. Nothing else | **Yes**, on testnet, with Comet's own code |
| DeFindex vault | Emergency Manager (`get_emergency_manager`) | `rescue(strategy, __self)` | No: `rescue` moves funds and is not undone | Pause and unpause strategies | **Drill only**: the vault has no bug |
| Aquarius pool | An `EmergencyPauseAdmin` | `kill_deposit`, `kill_swap`, `kill_claim` | No: the role cannot unkill | Nothing else | **No, and it would not work today**: no getter and no `has_role` view |
| Blend v2 pool | The pool admin: **full admin** | `set_status(4)` | Unclear, see below | Everything the admin can do | **No** |
| OpenZeppelin `Pausable` | A `pauser` you add (`pauser()`) | `pause(__self)` | Yes: `unpause(__self)` | Nothing else, with the recipe below | **Yes (tested on testnet)**, on OZ's own `FungibleVault` with one planted bug (pair oz-1) |
| OpenZeppelin `Pausable` + `AccessControl` | The OZ role `pauser`, granted to a `has_role` Guard | `pause(__self)` | Yes: `unpause(__self)` | Nothing else: `#[only_role(caller, "pauser")]` on `pause` and `unpause` | **Yes (tested on testnet)**, on OZ's own `FungibleVault` with one planted bug (pair role-1) |

### Comet-style pool

The controller can call two things: `set_freeze_status(bool)` and `set_controller(address)`. There is no upgrade
function and no controller path to funds. A frozen pool refuses swaps and joins; liquidity providers can still exit.

| Who | Can do through the Guard |
|---|---|
| Your Registry (proven claim, or a finder arming) | Freeze. Unfreeze only the arm's own freeze, when that arm fails or expires |
| Your Sandbox | Unfreeze and refreeze, only inside its frame that is always rolled back |
| You (owner) | `hold`, `release`, and any controller call, including taking the role back |

Guard configuration: freeze `[set_freeze_status(true)]`, unfreeze `[set_freeze_status(false)]`, role
`get_controller`.

**The two mainnet BLND-USDC pools cannot do this.** Checked on 25 December 2026 with a read-only `get_controller` call
and the account record on Horizon. Both pools are listed in
[Blend's mainnet deployments](https://docs.blend.capital/mainnet-deployments.md).

| Pool | Contract | Controller | Signers of that account |
|---|---|---|---|
| Comet BLND-USDC (exploited 25 August) | `CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM` | [`GABQT4DOTOJDRMQ6UIEH6I3JVYB4E33KZ7DHL4LGTI7PPJ36BZEQQ246`](https://horizon.stellar.org/accounts/GABQT4DOTOJDRMQ6UIEH6I3JVYB4E33KZ7DHL4LGTI7PPJ36BZEQQ246) | the master key only, at weight 0 |
| Comet v1.1 BLND-USDC (the replacement) | `CASYAKK3SHDN6S2E6IUOBVRXT3KKPVQCVQO4GNBDTVE6XZQQMW4UMIHE` | [`GCDCMUEJDUWPXXXKYN6CMUCFRTNYJJEHKZUYE6SRSIMN7BERASCHDREB`](https://horizon.stellar.org/accounts/GCDCMUEJDUWPXXXKYN6CMUCFRTNYJJEHKZUYE6SRSIMN7BERASCHDREB) | the master key only, at weight 0 |

`set_controller` needs the current controller's signature, and neither account can sign. So neither pool can hand its
role to a Guard or to anyone else.

### DeFindex vault

`rescue(strategy, guard)` pulls the strategy's funds into the vault as idle and pauses the strategy
([lib.rs](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/lib.rs#L431-L483)).
The role can also pause and unpause strategies. It cannot take funds out of the vault, change roles, rebalance or
upgrade ([access.rs](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/access.rs#L4-L69)).
There is no vault-level pause, so deposits and withdrawals keep working: this stops investment, not users. The
Manager grants the role with `set_emergency_manager`.

Guard configuration: freeze `[rescue(<strategy>, __self)]` for each strategy (at most 4), no unfreeze, role
`get_emergency_manager`, `bond = 0`.

`./run.sh --full` runs this against an unmodified DeFindex vault from DeFindex's testnet factory. DeFindex has no
bug: the verifier is a tripwire that says the vault must hold a minimum amount, and the "attack" withdraws its own
deposit. It shows that the freeze works through the vault's own role, and nothing more.

### Aquarius pool

The emergency pause admin is the narrowest role we read: it can stop deposits, swaps and claims and cannot turn
them back on ([role.rs](https://github.com/Certora/aquarius-cantina-fv/blob/03a865a2b1ccb1e8f20e2754b885f393a6c5e77d/access_control/src/role.rs#L4-L24),
[contract.rs](https://github.com/Certora/aquarius-cantina-fv/blob/03a865a2b1ccb1e8f20e2754b885f393a6c5e77d/liquidity_pool/src/contract.rs#L853-L923)).

**Neither Guard mode can hold it.** The role has several members, and the getter we found returns all privileged
addresses as a map
([`get_privileged_addrs`](https://github.com/Certora/aquarius-cantina-fv/blob/03a865a2b1ccb1e8f20e2754b885f393a6c5e77d/liquidity_pool/src/contract.rs#L821)),
not one address, and the pool has no `has_role(account, role)` view for the `has_role` Guard to ask. The Guard would
not read as armed, and `register` would refuse it. Freeze first would not work either: the role can kill but not
unkill, so a Guard could not lift its own freeze. Supporting Aquarius needs a getter or a `has_role` view on the pool,
an unkill the role may call, and a verifier. We built none of them.

### Blend v2 pool

> **Caveat: full admin.** Blend has no smaller emergency role. To freeze a pool, the Guard must become its admin.
> That puts unaudited code in front of everything the admin controls: pool settings, reserves, emissions and the
> admin handover itself. Do not do this with a pool that holds real money.

`set_status(4)` ("admin frozen") blocks supply and borrow; withdrawals, repayments and liquidations continue
([contract.rs](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/contract.rs#L504-L511),
[pool.rs](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/pool/pool.rs#L71-L82)).
The pool has `get_admin`. The handover is `propose_admin(guard)`, then `forward("accept_admin", [])`. It needs an admin
who can still sign: on 25 December 2026 the admin of the Blend Fixed V2 pool
(`CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD`) was
[an account whose only signer has weight 0](https://horizon.stellar.org/accounts/GAX2VVWVHU5YQY5J3NJBXKHI3FFKZN54BE6GRJCWSIKSBZTQWJJNJMPC),
so that pool cannot hand its admin over.

Lifting the freeze with `set_status(0)` has conditions on the pool's backstop, so freeze first may fail on an
unhealthy pool. None of this has been tried. A Blend verifier would also have to deal with oracle prices, which a
one-transaction proof cannot attack across ledgers.

### OpenZeppelin `Pausable`

The library leaves authorization to your contract
([pausable/mod.rs](https://github.com/OpenZeppelin/stellar-contracts/blob/bb10b0a51dd331e6cacb6adf7bf87b706e413a12/packages/contract-utils/src/pausable/mod.rs#L58)):
`pause(e, caller)` and `unpause(e, caller)` are yours to gate, and `#[when_not_paused]` stops a function while paused.
In `examples/pausable` the owner pauses. For Break Glass, either add a narrow `pauser` role that may only pause and
unpause, with a getter that names it (below), or gate `pause` and `unpause` with an OZ `AccessControl` role and grant
it to a `has_role` Guard ([AccessControl](#openzeppelin-accesscontrol-a-has_role-guard)). Tested end to end on testnet
with [`contracts/examples/oz-vault`](../contracts/examples/oz-vault/src/lib.rs), OZ's own `FungibleVault` (stock
`Vault` contract type) with OZ `Pausable` and `Ownable` and one planted bug: [deployments/evidence/](../deployments/evidence/)
(`oz-vault-2026-12-25.json`, pair oz-1), `./run.sh --oz`, `crates/tests/src/ozvault.rs` and attack row 22.

What your contract must have: a `pauser()` getter naming one address, and `pause` and `unpause` callable by that
address, plus a way to set the address to your Guard. OZ's own `pausable::pause` and `pausable::unpause` are fine:
the Guard asks `paused()` first and calls them only when they change something.
**While frozen, every function marked `when_not_paused` is blocked, withdrawals included** if you mark them.

What you add (on top of `stellar-contract-utils`, `stellar-access` and `stellar-macros`; the example vault also
uses `stellar-tokens` for `FungibleVault`):

```rust
pub fn pauser(e: Env) -> Address { e.storage().instance().get(&Key::Pauser).unwrap() }
#[only_owner] pub fn set_pauser(e: Env, p: Address) { e.storage().instance().set(&Key::Pauser, &p) }
fn only_pauser(e: &Env, c: &Address) { c.require_auth(); if *c != pauser(e.clone()) { panic_with_error!(e, Error::NotPauser) } }

#[contractimpl]
impl Pausable for MyVault {
    fn paused(e: &Env) -> bool { pausable::paused(e) }
    fn pause(e: &Env, c: Address) { only_pauser(e, &c); pausable::pause(e) }
    fn unpause(e: &Env, c: Address) { only_pauser(e, &c); pausable::unpause(e) }
}
```

Then put `#[when_not_paused]` on every function an exploit could use (the example: `deposit` and `withdraw`), set the
pauser in the constructor (the owner), and call `set_pauser(guard)` after step 3.

Guard configuration: freeze `[pause(__self)]`, unfreeze `[unpause(__self)]`, role `pauser`.

| Who | Can do through the Guard |
|---|---|
| Your Registry (proven claim, or a finder arming) | Pause. Unpause only the arm's own pause, when that arm fails or expires |
| Your Sandbox | Unpause and pause again, only inside its frame that is always rolled back |
| You (Guard owner) | `release` (or `forward("unpause", [__self])`) after a payout; `hold`; any other call the pauser may make |
| You (contract owner) | `set_pauser(owner)` takes the role back directly; claims then stop freezing and an open arm returns the finder's bond (1008, `RoleLost`) |

Three things we learned building it:

- **OZ's own `pause` fails on a paused contract, so the Guard asks first.** `pausable::pause` fails with
  `EnforcedPause` (#1000) on a paused contract, and `unpause` with `ExpectedPause` (#1001) on a live one. After a
  proven armed claim the Registry pauses again (finding F5), on a vault the arm already paused. Our first build
  needed no-op wrappers in the vault for this; now the Guard reads `paused()` (if the target answered it when the
  Guard was deployed) and runs a call list only when it changes something, so stock `pause` and `unpause` work.
  The same reading makes `arm` refuse a vault that is already paused. `crates/tests/src/ozvault.rs` and attack
  rows 22 and 23 guard it.
- **The pause must cover the function the bug is in.** `when_not_paused` on `withdraw` also stops honest withdrawals
  while frozen (unlike Comet, where liquidity providers can still exit). Leaving `withdraw` open would leave the
  example's bug exploitable during the freeze.
- **A stock `FungibleVault` is supported, if it counts exactly its own balance.** `contracts/verifiers/vault-assets-per-share`
  calls only OZ's `FungibleVault` interface (`query_asset`, `total_assets`, `total_supply`, `decimals`), the asset's
  `balance(vault)` and its own share balance, and prices a share the way OZ does, with the vault's virtual offset.
  Its floor is fixed at an empty vault's share price, with no ratchet, `sync` or `prepare`: OZ's roundings never lower
  that price, so a healthy vault never reads under it, also after every holder left (finding F9). A donation raises
  `total_assets` at once, so it is already in the claim's first reading and can neither hide a loss nor read as one.
  `crates/tests/src/ozvault.rs` `vault_verifier_reads_a_stock_oz_fungible_vault` runs it against OZ's own example
  vault unmodified (finding F13).
- **Vaults that deploy capital are refused** (finding F14). OZ's default `total_assets` is the vault's own balance of
  the asset; a vault that counts assets held elsewhere (a strategy, a lending market) would make a holder's ordinary
  redemption, paid from the idle balance, read as a loss. The verifier's constructor refuses such a vault (`NotIdle`,
  5); one that starts deploying after registration reads not `ok` (a claim gets 1003 and pays nothing), and capital
  moved out inside a claim's frame reads no fall (1006). Fail closed has a cost: anyone's claim then freezes the vault
  (1003, or 1006 under an arm: the bond comes back and the vault is held), so do not register one. A
  capital-deploying vault needs a verifier written for it.
- **The verifier holds a canary** (finding F15). Deposit a small amount for the verifier's precomputed address before
  you deploy it (the SDK's `ozPair` does; the demo uses 1 TUSDC). The verifier fixes that share balance as `R` at
  construction (`NoCanary`, 6, if zero) and reads the value per share times `min(canary_now, R) / R`, so a bug that
  takes a holder's position at an unchanged share price (a missing authorization) is paid when it takes the canary.
  The theft of another holder's position alone is still not paid. The canary also keeps the supply above zero, so no
  exploit can hold every share.

The role can pause and unpause, and nothing else: it cannot move funds, change settings or upgrade. The contract's
owner keeps `set_pauser` and OZ's `Ownable` handover.

### OpenZeppelin `AccessControl`: a `has_role` Guard

If your vault already gates `pause` and `unpause` with an OZ role, you add nothing to its code. Tested end to end on
testnet with [`contracts/examples/oz-role-vault`](../contracts/examples/oz-role-vault/src/lib.rs), OZ's own
`FungibleVault` with OZ `Pausable` and `AccessControl` and one planted bug (`withdraw` never asks the holder to
authorize): [deployments/evidence/oz-role-2026-12-25.json](../deployments/evidence/oz-role-2026-12-25.json) (pair
role-1, 14 of 14 checks), `./run.sh --oz` and attack row 31. That bug leaves the share price alone; the claim is paid
because the exploit takes the verifier's canary.

```rust
#[contractimpl]
impl Pausable for MyVault {
    fn paused(e: &Env) -> bool { pausable::paused(e) }
    #[only_role(caller, "pauser")] fn pause(e: &Env, caller: Address) { pausable::pause(e) }
    #[only_role(caller, "pauser")] fn unpause(e: &Env, caller: Address) { pausable::unpause(e) }
}
```

Steps: deploy the Guard with `Registry.new_role_guard(owner, vault, [pause(__self)], [unpause(__self)], "pauser", salt)`,
then the admin calls `grant_role(guard, "pauser", admin)`. The Guard reads OZ's own `has_role(guard, "pauser")`; it
also asks `has_role(sandbox, "pauser")` and must get `None`, so a `has_role` that answers `Some` for anyone never reads
armed and `register` refuses it.

| Who | Can do through the Guard |
|---|---|
| Your Registry (proven claim, or a finder arming) | Pause. Unpause only the arm's own pause, when that arm fails or expires (after the grace) |
| Your Sandbox | Unpause and pause again, only inside its frame that is always rolled back |
| You (Guard owner) | `release`, `hold`, and any other call the role may make |
| The vault's admin | `revoke_role(guard, "pauser", admin)` takes the role back; claims then stop freezing and an open arm returns the finder's bond (1008, `RoleLost`) |

Other members of the role keep their power: the Guard does not need to be the only `pauser`.
