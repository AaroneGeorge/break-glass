# Architecture

Break Glass is a set of Soroban contracts, a TypeScript SDK, a CLI and a static web page. There is no server.
Full function signatures, codes and events are in [API.md](API.md).

## Contracts

```
                      KitFactory ---- deploys one kit per protocol ----+
                                                                       |
   Protocol --register, withdraw--> +------------+  try_run   +---------v--+
                                    |  Registry  |----------->|  Sandbox   |
   Finder ---commit, arm, claim---> |  escrow,   |<-----------|  always    |
                                    |  terms,    |  one code  |  fails     |
   Payee <--------reward----------- |  code pins |            +--+---+---+-+
                                    +-----+------+               |   |   |
                                          | pause / unpause      |   |   +--> Launcher --> exploit
                                          v          thaw /      |   |                     (inline Wasm)
                                    +------------+   refreeze    |   |
   Protocol ----- forward --------> |   Guard    |<--------------+   |
                                    | holds the  |                   |  reading(pool), before and after
                                    | freeze role|                   v
                                    +-----+------+             +------------+
                                          | the role's calls   |  Verifier  |
                                          v                    +-----+------+
                                    +------------+                   |
                                    |    Pool    |<------------------+
                                    +------------+
```

| Contract | One per | What it does |
|---|---|---|
| Registry | protocol | Holds the bounty, the terms and the code pins. Takes commitments and arms. Reads the Sandbox's code and settles |
| Sandbox | protocol | Lets the verifier `prepare` if it has one (Comet's books donations; the vault verifier has none), reads it, lifts any freeze in its frame, runs the exploit, reads it again, and always fails with one code |
| Guard | pool | Holds the pool's freeze role and splits it between Registry, Sandbox and owner. Records who froze the pool (`frozen_by`): an arm, the owner, a claim's hold, or a grace. Two shapes: a getter that names the holder (`Registry.new_guard`), or an OpenZeppelin `AccessControl` role read with `has_role` (`Registry.new_role_guard`) |
| Launcher | network | Deploys an exploit sent as Wasm, at an address bound to the Sandbox |
| Verifier | pool | Says whether the pool is healthy and what a share of it is worth, times what is left of its own canary position (a bug that takes the canary is a loss even at an unchanged share price) |
| KitFactory | network | Deploys a Registry and a Sandbox for a protocol |
| CometKit (demo) | network | Creates protected Comet pools and unprotected twins, and runs attacks on them for real |

## Why the Sandbox works

A failed contract call on Soroban undoes everything it did: storage, events and authorization. The Registry calls the
Sandbox with `try_`, so the failure comes back as a value and the Registry carries on in the same transaction.

The Sandbox never returns `Ok`. It ends by failing with one u32 code, which is the only thing that leaves the frame.
It calls everything it does not control (exploit, verifier, Launcher) with `try_`, so an exploit cannot fail with a
"proven" code of its own and have it passed up.

| Code | Meaning |
|---|---|
| 100001 to 110000 | Proven. The loss is the code minus 100000, in basis points |
| 1002 | Not proven: the value did not fall more than 1 bp below the reading taken just before the exploit |
| 1003 | The pool was already broken |
| 1004, 1005, 1006, 1008 | Verifier failed, exploit could not be deployed, broken but no loss, freeze could not be lifted |
| 1007, 1009 | Added by the Registry: proven but under `min_loss_bps`, a pinned code hash changed |

A separate Sandbox contract is needed because a Soroban contract cannot call itself.

## Claim with freeze first

```
 finder                Registry                Guard / Pool            Sandbox
   |                      |                         |                      |
   |-- arm(hash) + bond ->|-- pause --------------->| pool FROZEN (by Arm) |
   |                      |                         |                      |
   |        ... at least one ledger, at most arm_window ...                |
   |                      |                         |                      |
   |-- claim_armed ------>|-- try_run_armed ------------------------------->|
   |   (payee, wasm,      |                         |<-- thaw -------------|  \
   |    salt)             |                         |    verifier: before  |   |
   |                      |                         |<-- exploit runs -----|   | all of
   |                      |                         |    verifier: after   |   | this is
   |                      |                         |<-- refreeze ---------|   | undone
   |                      |<------------------------------- fail(code) -----|  /
   |                      |                         |                      |
   |                      |  proven: pay payee by loss, return bond, pool held frozen
   |                      |  1003, 1006, 1007, pin change: return bond, pool held frozen
   |                      |  1002, 1004, 1005: bond to the protocol, a strike, the arm's own freeze kept as a
   |                      |                    grace hold for terms.grace_ledgers (end_grace after it)
```

`arm` is refused (`Frozen`, 29) on a pool that is already frozen, by anyone: the team, an earlier claim, or a target
that reports itself paused. So the only freeze an arm's end ever lifts is the one that arm made. Every other freeze
is a **hold** (`Owner`, `Proven`, `FoundBroken`, `PinChanged`) that only the owner lifts, with `Guard.release`
(`cli/bg release`) or a `forward` of a one-call unfreeze list.

**Grace.** When an arm ends slashed (a reveal that proves nothing, or `expire`), its freeze is not lifted at once:
it becomes a `Grace` hold until `terms.grace_ledgers` have passed (event `grace_held`), because a slashed reveal has
just made its attack public. The owner can release it at any time; after its last ledger anyone can end it
(`Registry.end_grace`, `cli/bg end-grace`). No arm starts during a grace. With `grace_ledgers = 0` the arm's freeze is
lifted at once, as before. Sealed claims and the probe still work on a held pool:
the Sandbox lifts the freeze inside its frame first. A pool registered again with a new Guard while the old Guard
holds it is refused until the owner holds it through the new Guard.

**The bond rises.** `arm` takes `arm_bond(pool)` = `terms.bond` x 2^strikes. A slashed or expired arm adds a strike, at
most 6 (64 times the bond); one strike decays every 720 ledgers after the last (counted from the end of its grace); an
arm whose bond comes back adds none; a new registration starts at the registered bond.

The commitment is `sha256` over the payee, the pool, the exploit Wasm's hash and a salt. The reveal needs no
signature, so anyone may submit it and nobody can redirect the money.

If nobody reveals within the window, anyone calls `expire`: the bond goes to the protocol, a strike is added and the
arm's own freeze becomes a grace hold (lifted at once if `grace_ledgers` is 0; another hold stays). If the protocol has taken the role back, the bond returns to the finder.
If a pinned code hash changed meanwhile, `expire` returns the bond and leaves the pool held (`PinChanged`).

## Plain sealed claim

For a Guard that cannot unfreeze (`bond = 0`).

```
 commit(hash)  -> wait one ledger ->  claim_sealed(payee, pool, wasm, salt)
                                        Sandbox runs, fails with a code
                                        proven: pay and freeze, in this one transaction
```

`claim_sealed_at` is the same for an exploit that is already deployed, for attacks that need setup.

Anyone can report a pool that is already broken with a do-nothing Wasm: the code is 1003 and the pool freezes under
a hold. Nothing is paid. The verifier's canary keeps the share supply above zero, so no exploit can hold every share,
and emptying a pool is not a free 1003.

## Who is trusted with what

| Party | Trusted for | Not able to |
|---|---|---|
| Protocol (owner) | Choosing an honest verifier and terms | Withdraw the bounty without the notice period; change verifier, pool or Guard code without stopping payouts and starting a new notice |
| Verifier | The measurement, including which pools it supports (the vault verifier: only vaults that count exactly their own balance). This is the largest risk the protocol takes | Write anything (template rule, not enforced by the Registry) |
| Finder | Nothing | Move pool funds, or freeze a healthy pool without paying a bond |
| Registry | Escrow and settlement. It has no admin and no upgrade function | |
| Sandbox | Running the exploit where nothing survives | Persist any effect |
| Guard | The freeze role | Be called by anyone but its Registry, its Sandbox and its owner |
| Token issuer | A Stellar asset issuer keeps clawback and authorization powers | |
| Client and RPC | Simulating and padding resources correctly ([soroban-facts.md](soroban-facts.md)) | Redirect a claim |

The owner keeps full control of their own protocol: they can hold or release the freeze, take the role back or
upgrade. What they cannot do is take the escrow out quickly. What a finder must still trust the protocol for is in
[threat-model.md](threat-model.md#what-a-finder-must-still-trust-finding-f10).

## Code pins

`register` records `Address::executable()` of the verifier, the pool and the Guard. Every claim and arm compares
them again. `executable()` (available since Protocol 23) resolves a Protocol 28 executable reference to the code it
points to now, so a swap behind a shared reference shows as a changed hash even though nothing was called on the
contract. A change stops payouts, returns an open arm's bond and holds the escrow for a full notice period.

Pins cover code, not settings. A verifier with a switch that turns it off would not be noticed. The template forbids
such settings; the test `row06_limit_a_setting_the_verifier_reads_is_not_pinned` shows the limit.

## Off-chain parts

| Part | Where | What |
|---|---|---|
| SDK | `sdk/` | Simulate, pad write bytes, commit, arm, claim, decode outcomes and events, health check |
| CLI | `cli/` | The same actions from a shell, and `watch` (every Registry and Guard event as it lands, optionally POSTed to a webhook) |
| Monitoring | `docs/monitor/` | An OpenZeppelin Monitor configuration for the same events, run on testnet on 26 Dec 2026: the OZ Monitor v1.7.0 release binary (sha256 checked), one `--block` run per test ledger (6444802, 6444804, 6445028) on the 882d526 deployment, reading testnet RPC through `rpc-shim.mjs`, a local pass-through that adds back the `getEvents` field `inSuccessfulContractCall` v1.7.0 still requires; all five event signatures matched and the webhook POSTs it sent are in `sample-webhook.json`. It has not been left running as a poller |
| Conformance | `crates/verifier-conformance` | The checks a new verifier should pass before it is registered |
| Site | `site/` | A recorded run (and an offline replay of it), and "Try it live" with throwaway keys made in the browser |
| Deployment | `deploy.sh`, `deployments/testnet.json` | Contract ids, Wasm hashes, terms and spare pool pairs |
