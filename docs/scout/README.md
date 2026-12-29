# CoinFabrik Scout on the Break Glass contracts

Tool: `cargo-scout-audit` 0.3.19 (CoinFabrik), its checks built on `nightly-2025-09-18`, output `md-gh`.
Source: a clean `git archive` of commit **2e9a68f** (contracts as fixed in d9a17be, findings F1 to F6).
Date: 2026-12-25. (A first pass on 302e6a7, before the fixes, gave the same findings with one more Medium in the
registry: the commitment slot's `extend_ttl`, removed with the F3 fix.) How to run it again: `attack/scout.sh` (also the `scout` workflow, nightly and by hand).

The reports in this folder are Scout's own output, one per contract. The triage below covers every finding
rated Critical or Medium. Enhancements are listed by count only.

| Contract | Critical | Medium | Enhancement | True positives |
|---|---|---|---|---|
| registry | 3 | 6 | 12 | 0 |
| sandbox | 0 | 1 | 1 | 0 |
| guard | 0 | 5 | 1 | 0 |
| launcher | 0 | 0 | 1 | 0 |
| kit-factory | 2 | 7 | 2 | 0 |
| cometkit | 3 | 6 | 4 | 0 |
| verifiers/comet-value-per-share | 3 | 14 | 2 | 0 |
| **total** | **11** | **39** | **23** | **0** |

Every product crate builds with `overflow-checks = true` in the release profile, so any arithmetic overflow
traps the whole call; it can never wrap silently. The Critical arithmetic findings are listed anyway, with the
reason each one cannot be reached.

## Critical

| Contract | Line | Scout check | Code | Why it is safe |
|---|---|---|---|---|
| registry | 414 | integer overflow | `reg.escrow -= amount` | `amount = payout(bounty, ..) <= bounty`, and a registration pays at most once (`paid` is set on the same line path), so `escrow == bounty` here. Checked by the state machine (`escrow_is_conserved`) and the verdict fuzzer. |
| registry | 492 | integer overflow | `now - c.at > MAX_COMMIT_AGE` | Reached only after `c.at >= now` panicked with CommitTooYoung on the line before, so `now > c.at`. |
| registry | 619 | integer overflow | `PoolCount n + 1` | A u32 count of registrations; 4 billion registrations is out of reach, and it traps rather than wraps. |
| kit-factory | 96 | integer overflow | `Count n + 1` | Same: a u32 count of kits. |
| kit-factory | 81 | incorrect exponentiation | `s2[31] ^= 1` | An intended XOR: the Sandbox salt is the base salt with its last bit flipped. Not an exponent. |
| cometkit | 260, 278 | integer overflow | `PairCount n + 1`, `Nonce + 1` | u32 counters. |
| cometkit | 288 | integer overflow | `runs r + 1` | u32 count of funded attack runs per pool. |
| comet-value-per-share | 69, 73 | integer overflow | `lo + (hi - lo + 1) / 2`, `mid - 1` | Bisection with `0 <= lo < hi` in the loop, so `hi - lo + 1 >= 1` and `mid >= 1`. The ratchet proptest and `fuzz_claim_inputs` drive it with random balances. |
| comet-value-per-share | 106 | integer overflow | `n += w` | The constructor caps the weight sum at `MAX_WEIGHT_SUM` (5) and the count at `MAX_TOKENS`. |

## Medium

| Contract | Lines | Scout check | Why it is safe or intended |
|---|---|---|---|
| all | many | unsafe `unwrap` | Each `unwrap` reads an instance key the constructor always sets (`Launcher`, `Code`, `Count`, `Pool`, `Tokens`, `Weights`, `Floor`, the owner). A missing key is impossible after construction; if it ever happened the call traps and changes nothing. |
| registry | 692 | ineffective `extend_ttl` | Intended: a commitment is a temporary entry that must expire `MAX_COMMIT_AGE` ledgers after it was made. Extending it to exactly that age, once, is the point. |
| registry, guard | 540-541, 158 | `Vec` input not validated | `new_guard`'s call lists are capped at `MAX_CALLS` and `MAX_ARGS` (row 5 checks the caps), and they belong to the owner's own Guard. `forward` is owner-only by design: it passes the owner's call straight to the target. |
| registry, kit-factory, cometkit | 853, 111, 302 | unbounded loop | Paged reads (`pools`, `kits`, `pairs`) cap a page at `MAX_PAGE` (50). |
| cometkit | 139 | unbounded loop | One transfer per pool token, paid for by the owner who calls `spawn` with his own spec; Comet's `init` refuses more than 8 tokens in the same transaction. |
| comet-value-per-share | 82, 97 | unbounded loop | `pow` loops `w <= 5` times; the token loop is capped by `MAX_TOKENS`. |
| registry, guard, kit-factory, cometkit | 855, 75, 113, 143, 304 | storage revert without access control | Flagged `push_back` calls are on local `Vec`s being built for a return value or an auth list, not on storage. |
| guard, cometkit, comet-value-per-share | 124-125, 211, 138-139 | dynamic types in instance storage | Bounded lists set once in the constructor (call lists, approved attack hashes, pool tokens and weights). Their size is capped, so the instance entry stays small. |

## Enhancement

- **Soroban version** (every crate): the workspace pins `soroban-sdk = "=30.0.0"` on purpose, matching the
  `stellar` CLI 30.0.1 and Protocol 30 on testnet. The pin is reviewed before each deployment.
- **Storage change events** (registry 11, others 0 to 3): every state change a client relies on already emits
  an event (`GuardDeployed`, `Registered`, `Armed`, `Claimed`, `Disarmed`, `PinsChanged`, `WithdrawRequested`,
  `Withdrawn`). The flagged setters are commitments (deliberately quiet, so a copier cannot watch for them),
  internal counters and TTL bumps.
