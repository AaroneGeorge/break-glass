# E1-O2: a fresh pair from the browser

**Result: it works with no server, no owner key and no contract change.** Every visit uses up one of the 30 spare
pairs; 23 are left after today's tests. When none is fresh, or when the visitor presses "Make my own pair", the
visitor's throwaway keys make a fresh pair in **13 to 28 s** (three ledgers; 13 to 15 s in four of the five runs of the final version). That pair costs **0.484 XLM in fees**,
plus a **50 XLM reward** that the visitor's own protocol key escrows in the visitor's own kit. All of it comes from
the visitor's Friendbot XLM. The spare-pair path is still the default while a spare pair is fresh. Measured on
2026-12-25 against `deployments/testnet.json` v2 (commit 7917aac).

## Does `spawn_pair` need the kit owner's signature?

Only the signature of the `owner` argument, and the caller picks that argument. The problem is the Registry it
registers with:

- `CometKit.spawn_pair(owner, registry, spec, bounty_token, terms, salt)` calls `owner.require_auth()`. It pulls
  both pools' starting balances from `owner` (`transfer(owner, kit, amount)`) and calls
  `registry.new_guard(owner, …)` and `registry.register(…)`. CometKit itself has no admin.
- `Registry.register` checks `Guard.owner() == protocol`, the protocol fixed when the kit was deployed (bg-owner
  for the demo kit, `CAIWGDV2…`). Otherwise it refuses with `NotProtocol`, which is attack row 5, "squatting". So
  a pool owned by a visitor can never join the demo kit's Registry. That is the design, not a bug.
- The demo tokens TUSDC and TBLND are classic assets issued by bg-owner, so a visitor cannot get them either.

So: "the owner signs one tree and the balances come from the owner" is true. Using bg-owner from the browser is
ruled out, so the demo kit is out of reach.

## The honest alternative: a visitor-owned kit (built)

The visitor's keys do what any protocol would do, through contracts that are already deployed:

| Round | Transaction(s), sent in parallel from different source accounts | Signers |
|---|---|---|
| accounts | One classic transaction from the finder: create the protocol key P (100 XLM), two helper accounts (5 XLM each) and the thief. The finder and the helpers add a trustline to P's TUSDC, and P pays each of them 2,000 TUSDC. | finder, P, helpers |
| 1 | P deploys the SAC for `TUSDC:P`. A helper deploys the SAC for `TBLND:P`. The other helper calls `KitFactory.deploy_kit(P, salt)`, which gives P its own Registry and Sandbox from the factory's pinned Wasm hashes (the same code as the demo kit). | P (deploy_kit auth) |
| 2 | P calls `CometKit.spawn_pair(P, P's Registry, spec, XLM, terms, salt)`: a protected Comet pool (Guard, verifier, registered, 50 XLM escrow from P) and its unprotected twin, with the same 1,000 TUSDC / 100,000 TBLND 20/80 spec and the same terms as the spare pairs. At the same time the finder and the helpers send 2,000 TUSDC each to the in-claim address of P's Sandbox (`Launcher.address_for(P's Sandbox, sha256(exploit))`) and to the two Runner salt addresses. | P (spawn), each sender |

After that the three clicks run unchanged. Arm and claim go to P's Registry (the adapter keeps one SDK client per
kit), the twin attack and the thief go through the shared Runner, and the claim runs in P's Sandbox. The result is
identical to a spare pair: **241 bps, 12.05 of 50 XLM, the pool stays frozen, and the thief gets Comet #14.**

What the visitor should know (the page says it): the protocol here is the visitor's own third throwaway key. It
issues that pair's test tokens, owns the kit and pays the reward, so the finder is paid by the visitor's own key.
The pools still run Comet's real code, and the kit runs the factory's pinned code. The stage label switches to
"deployed just now by your own throwaway keys on testnet, with test tokens your protocol key issued", and a
"Protocol" row shows P's address.

A smaller pair was not needed: the visitor-owned kit keeps the exact spec and terms, so the numbers on the page
stay the same.

## Time (Playwright, headless Chromium, public RPC)

| Run (UTC) | How | Friendbot | Own pair (rounds) | Setup total | Twin | Arm | Wait | Claim | **Freeze to result** | Steal |
|---|---|---|---|---|---|---|---|---|---|---|
| 13:37 | button, first version (mints signed by P) | 7.9 s | 20.6 s (3.0 + 5.7 + 11.3) | 28.5 s | 8.1 | 4.3 | 6.8 | 6.9 | **23.0 s** | 3.3 |
| 13:39 | button | 6.2 s | 14.9 s (4.6 + 5.0 + 5.0) | 21.2 s | 4.3 | 4.8 | 7.1 | 7.8 | **23.1 s** | 2.6 |
| 13:40 | `?pairs=none`, the first click falls back | 6.7 s | 28.2 s (9.6 + 9.5 + 7.7) | 34.9 s | 6.7 | 3.8 | 7.3 | 6.1 | **23.1 s** | 3.4 |
| 13:44 | button | 8.5 s | 13.0 s (2.8 + 5.0 + 4.8) | 21.5 s | 5.1 | 6.4 | 7.2 | 7.2 | **23.1 s** | 3.8 |
| 13:47 | button (final build) | 7.7 s | 13.6 s (2.8 + 5.6 + 4.9) | 21.3 s | 4.3 | 7.1 | 6.4 | 8.0 | **24.1 s** | 2.8 |
| 13:48 | `?pairs=none` (final build) | 8.7 s | 13.3 s (2.9 + 5.3 + 4.8) | 22.1 s | 5.2 | 6.4 | 5.9 | 3.2 | **18.0 s** | 3.7 |

In the first version, P signed the capital mints. That added an auth signature and a second simulation to each
one, and they landed a ledger after `spawn_pair`. Paying the capital classically in the accounts transaction
removed P from those transactions, and the pair now takes three ledgers. The 13:40 run had slow ledgers (about
2 ledgers per round). The making of the pair happens before "Freeze and claim", so it is outside the 30 s budget.
Freeze to result stays between 18 and 24 s, as on a spare pair (13.5 to 24 s across all live runs today).

## Cost (testnet XLM, from the visitor's 10,000 Friendbot XLM)

| Item | XLM | Notes |
|---|---|---|
| Fees, own pair (8 transactions, rent included) | 0.484 | spawn_pair 0.391, deploy_kit 0.051, 3 capital transfers 0.010 each, 2 SACs 0.005 each, accounts 0.0001 |
| Reward escrow | 50 | P to P's own Registry. 12.05 is paid to the visitor's finder; 37.95 stays in escrow (P could withdraw it after the 720-ledger notice, but P is a throwaway key) |
| Parked on throwaway accounts | 110 | P (100, 49.60 left after escrow and fees), two helpers (5 each). Never spent |

Checked on-chain after the 13:44 run: P holds 49.6035176 XLM. The finder holds 9,802.0183815 XLM (10,000 − 210 for
the accounts − fees + the 12.05 reward; the 5 XLM bond came back). With a pasted key instead of Friendbot, "Make my
own pair" needs at least 200 XLM on that key (the spare path needs 80).

Evidence, run 13:44. Kit: Registry `CBW3OUKGN5EMOXMCOM3F7IAYOAFMJGFBLW53UPTOBH3ZHLIAOCN4THJT`, Sandbox
`CDBTOSZMZWWCFFWLG6URTLA3PPVLQ4BGWOPSTKFQG26AGQTFONYAZVUH`, protocol
`GBLPNDHJ4DWIBCSC2F57AGICVUORK5G45RU5XENYK5Y7X2UVD4U6LUJX`. Transactions:

- deploy_kit `735d4f2b3878437003134795ffa219c95e88f53ad59aa8beb9559f6a05402317`
- spawn_pair `3c5fcde62a0b5d2b1e74bb44c5d6709d1a23de063f76b939f1ec47d517c74866`
- twin attack `833006646a4d90be22c7e4c8ed6b8eb0fc0ef0f4f4145b472cf1e41e38052e00`
- claim `8b57017aec16416eab6f863306fe55ce17e9f3d85c020923e2cd6a2551abc769`, Paid 12.05 XLM, 241 bps
- thief `5c8497049c9205ece95404001c991afccb2025a4f758d7116d4f08bed11c7e97`, failed with `Error(Contract, #14)`

Full step logs: `smoke-runs/own-*.json`.

## Tests

- `tests/own.spec.ts`, two tests:
  - "Make my own pair", then the three clicks;
  - `?pairs=none`, which behaves as if all spare pairs were used, so the first click makes the visitor's own
    pair, still in three clicks.

  Both assert 241 bps / 12.05 XLM, a frozen pool, the thief's #14, freeze to result ≤ 30 s, and no CSP problem.
- `tests/live.spec.ts` now also asserts that the default is a spare pair.

## Side effects for other tracks (no contract change needed)

- **CometKit's pair list grows by one per visitor pair.** `pairs()` / `pair_count` include visitor pairs, so a
  board listing CometKit pairs should filter by the demo kit's Registry or by `deployments/testnet.json`. The SDK's
  `deploymentKeys` (TTL extension) iterates `PairAt(0..pair_count)`. It will also extend visitor pairs' `PairAt`
  entries (one small entry each). This is harmless, but the TTL bump grows a little.
- **KitFactory's kit list grows by one per visitor pair.** `kits()` will show visitor kits next to the Comet and
  DeFindex kits. Any board that reads it should label them as visitor kits or filter by protocol.
- **Two visitors spawning in the same ledger collide** on CometKit's `PairCount`: both are simulated against the
  same count, and only one survives the ledger (the deploy script runs its spawns one at a time for the same
  reason). The page retries `spawn_pair` up to twice with a new salt.
