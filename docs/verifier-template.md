# Writing a verifier

A verifier is the one piece a protocol writes for Break Glass. The Sandbox reads it before and after an exploit;
the loss it reports sizes the bounty. `contracts/verifiers/comet-value-per-share` is the template: copy that crate
and change `value_of` for your pool.

## Interface

```rust
fn reading(env: Env, pool: Address) -> Reading   // Reading { ok: bool, value: i128 }
fn prepare(env: Env, pool: Address)              // optional: book what anyone could book (Comet: `gulp`)
```

`value` is the quantity whose fall is the loss. Inside the claim's frame the Sandbox calls `prepare(pool)` (a `try_`
call, so a verifier without it still works), reads `v0`, runs the exploit and reads `v1`. The loss is
`(v0 - v1) / v0` in basis points, and the claim is **proven** when it is more than 1 bp (`TOLERANCE_BPS`). The
reference is `v0`, the reading taken just before the exploit, not a value stored at deployment. Otherwise the claim
gets 1002, "not proven: the value did not fall more than 1 bp below the pre-exploit reading".

`ok = false` means "broken". The Sandbox uses it for two things only: `ok == false` at `v0` is "already broken"
(1003, the pool stays frozen), and after the exploit it tells 1006 (reads broken, but the value did not fall) from
1002. `ok` never decides whether a claim pays.

Until finding F7 (25 Dec 2026) the Sandbox paid only when `ok` turned false, and `ok` compares with the floor set at
deployment. Value that had accrued since (swap fees, or a donation booked with Comet's open `gulp`, which works
while the pool is frozen) then hid a real loss: an armed finder got 1002, lost the bond and the pool was unfrozen
with the exploit public. See `docs/attack-report.md` (F7, row 21) and `docs/API.md` (the code table).

`prepare` exists for value that a reading does not count yet but the exploit could book inside the frame. On Comet a
donation without `gulp` counts for nothing (rule 2); an exploit that calls `gulp` itself would book it inside the
frame and lift `v1`, hiding part of its own loss. The template's `prepare` books every token the pool holds above
its record with `gulp` before `v0`. It must be open to anyone and do only what anyone could already do outside a
claim, so it adds no power to change a reading that did not exist before.

## Rules

1. **Measure what holders own per unit of claim**, not whether the books balance. For a weighted pool that is LP
   value per share. A "records equal holdings" check passes on a drained Comet pool, because the 25 Aug 2026
   attack ends with `gulp`.
2. **Count what the pool really has and owes to holders.** Per token, take the smaller of the real holdings
   (`token.balance(pool)`) and the pool's own record. Holdings alone can be lifted by a donation; records alone are
   what a bug corrupts.
3. **Floor and ratchet.** `ok` is `value >= floor`, less a small rounding tolerance (1 bp in the template). The
   floor starts at the value at deployment and only rises. It marks "already broken" (1003) and nothing else: a
   loss is measured from `v0`, so value above the floor cannot hide one. An open `ratchet` is safe only if normal
   use (swaps, joins, exits, donations) never lowers the value; rule 2 is what makes that true for Comet.
   **Mind the empty pool** (finding F9): when every holder leaves, the supply is 0 and a value per share has no
   meaning. Never read it as value 0: an exploit that holds every share and exits them all (nobody else loses
   anything) then reads as a 100% loss and takes the whole bounty (row 24). Read it as `ok` with a value no exit
   lowers: the price of the next share where the pool can be joined again (the vault verifier: OZ's own
   `(held + 1) * 1e9`), or `i128::MAX` where it cannot (Comet: its joins divide by the supply). If the pool can be
   joined again from zero supply, the value restarts at its starting price, so a floor that a ratchet lifted above
   it reads a healthy pool as broken (a free freeze, again and again). Either fix the floor at a price normal use
   can never go under (the vault verifier: the empty-vault price), or do not ratchet. Comet cannot be joined at
   zero supply, so the template keeps its ratchet.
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
6. **Read-only, no outside settings.** `reading` writes nothing (`prepare` may write, but only what anyone could
   write outside a claim, and only inside the frame that is rolled back) and reads only the pool, its tokens and the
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

**A second verifier from the template:** `contracts/verifiers/vault-assets-per-share`, for any OpenZeppelin
`FungibleVault` (the ERC-4626 vault of `stellar-tokens`). It calls only OZ's interface (`query_asset`,
`total_assets`, `total_supply`, `decimals`), so it reads OZ's own example vault unmodified
(`test-fixtures/oz-stock-vault`) as well as `contracts/examples/oz-vault`. `value` is OZ's own virtual-offset price,
`(held + 1) * 1e9 * 10^o / (supply + 10^o)` with `held = min(asset.balance(vault), total_assets())` and `o` the
vault's decimals offset. Its floor is fixed at 1e9, the price of a share of an empty vault, which OZ's roundings never
go under in normal use (rule 3). No `prepare` is needed: OZ's `total_assets` is the vault's balance, so a donation
counts at once and is already in `v0`. The asset must be a SAC. It passes the same checks in
`crates/tests/src/ozvault.rs` (`vault_verifier_conforms`, `vault_verifier_reading_is_total_at_extreme_balances`,
`vault_verifier_reads_a_stock_oz_fungible_vault`, and the property `oz_vault_normal_use_never_lowers_assets_per_share`
over deposits, withdrawals, redemptions and donations), attack row 22 replays row 21 on it (donations before and
under an arm), and row 24 checks the empty-vault and supply-restart cases.
Row 21 of the attack suite (`attack/src/rows_d.rs`) checks the in-frame measurement on the template: a real
exploit after donations booked with `gulp`, after a `ratchet` and after fees from 244 normal swaps is still paid at
its measured loss, and normal swaps inside the frame read 1002. A verifier for another pool should pass the same
cases. The property test `ratchet_never_turns_normal_use_into_found_broken` mixes swaps, joins, exits, donations and
ratchets on a protected pool and checks that the reading stays `ok` throughout.
