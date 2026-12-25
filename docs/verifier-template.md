# Writing a verifier

A verifier is the one piece a protocol writes for Break Glass. The Sandbox reads it before and after an exploit;
the loss it reports sizes the bounty. `contracts/verifiers/comet-value-per-share` is the template: copy that crate
and change `value_of` for your pool.

## Interface

```rust
fn reading(env: Env, pool: Address) -> Reading   // Reading { ok: bool, value: i128 }
```

`ok = false` means "broken". `value` is the quantity whose fall is the loss: the Sandbox measures
`(before - after) / before` in basis points.

## Rules

1. **Measure what holders own per unit of claim**, not whether the books balance. For a weighted pool that is LP
   value per share. A "records equal holdings" check passes on a drained Comet pool, because the 25 Aug 2026
   attack ends with `gulp`.
2. **Count what the pool really has and owes to holders.** Per token, take the smaller of the real holdings
   (`token.balance(pool)`) and the pool's own record. Holdings alone can be lifted by a donation; records alone are
   what a bug corrupts.
3. **Floor and ratchet.** `ok` is `value >= floor`, less a small rounding tolerance (1 bp in the template). The
   floor starts at the value at deployment and only rises. An open `ratchet` is safe only if normal use (swaps,
   joins, exits, donations) never lowers the value; rule 2 is what makes that true for Comet.
4. **Trusted token code only.** Every pool token must be a Stellar Asset Contract; the template refuses anything
   else at construction (`NotSac`, 3). A Wasm token can lie in `balance` or take a fee on transfer, which makes
   normal use read as a loss (paid) or a healthy pool read broken (a free freeze). A protocol whose pool holds Wasm
   tokens needs its own verifier that accounts for them. Residual: a SAC issuer with clawback or authorization
   powers can still move balances; that is a trust assumption about the issuer.
5. **Total and bounded.** `reading` never fails for its pool, at any balance, and does a fixed amount of work. A
   failing verifier gives code 1004: no claim on the pool can pay. Watch the arithmetic: the template's product of
   `held_i ^ w_i` would overflow I256 once a balance passes 2^(255 / sum w) (2^51 for 80/20), so it shifts each
   larger balance right by a multiple of `sum w` before multiplying and takes the shift back out of the root
   exactly. Below that bound the reading is exact; above it each large balance keeps at least 47 top bits, and the reading
   only ever rounds down (by under 1e-9 for the pools tested; by up to about 0.15% for an absurdly lopsided one).
6. **Read-only, no outside settings.** `reading` writes nothing and reads only the pool, its tokens and the
   verifier's own fixed configuration, so the Registry's code pin covers its whole behaviour. No admin, no
   upgrade, no oracle.

## Conformance test

`crates/tests/src/verifier.rs` runs six checks against a verifier on a fresh pool:

| # | Check |
|---|---|
| 1 | Reads `ok` with a positive value on a fresh pool |
| 2 | Total: swaps both ways, a join and an exit never make it fail or read broken; and (`verifier_reading_is_total_at_extreme_balances`, on a records-only pool) it reads at balances up to `i128::MAX`, within 1e-9 of a reference for the 15 pools tested (a pool that lopsided, e.g. `i128::MAX` of one token against 1 unit of the heavy one, reads up to about 0.15% low, never high) |
| 3 | Bounded: one reading costs under 5M instructions |
| 4 | Read-only: a reading writes no ledger entry |
| 5 | Catches the canonical attack: after the attack runs for real, it reads broken and its value has fallen |
| 6 | Refuses a pool token that is not a Stellar Asset Contract (`attack/` rows 13 cover fee-on-transfer and lying tokens) |

The template passes all six. `test-fixtures/verifier-weak-records` (records equal holdings) fails check 5.
The property test `ratchet_never_turns_normal_use_into_found_broken` mixes swaps, joins, exits, donations and
ratchets on a protected pool and checks that the reading stays `ok` throughout.
