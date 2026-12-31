# Market count: mainnet contracts with a pause surface

Measured 1 January 2027 (IST) on Stellar mainnet state at **ledger 66,293,439**, closed
**2026-12-31 23:12:08 UTC** (1 Jan 2027 04:42 IST).

## The numbers

| What | Contracts | Wasm hashes |
|---|---|---|
| Live Wasm contracts on mainnet (all) | 73,833 | 2,295 |
| **Any pause switch**: `pause` + `unpause`, or Comet's `set_freeze_status` + controller | **602** (589 with unexpired TTL) | 192 |
| **Tier 1: the exact interface the shipped Guards read** | **63** (all 63 with unexpired TTL) | 29 |
| of which Comet-style pools (`set_freeze_status(bool)`, `get_controller() -> address`, `set_controller`) | 19 | 3 |
| of which `pauser() -> address` + `pause(address)` + `unpause(address)` | 0 | 0 |
| of which `has_role(address, symbol) -> option<u32>` + `grant_role` + `pause(address)` + `unpause(address)` | 44 | 26 |
| Tier 1b: `pause` + `unpause` + a role getter with another name (`get_pauser`, `guardian`, `pause_guardian`, ...) | 11 | 9 |
| Tier 2: `pause` + `unpause` + a `has_role` view with another signature (returns `bool`, enum or string role) | 59 | 17 |
| Tier 3: `pause` + `unpause`, no role the contract itself lets you read | 469 | 137 |

Source: `market-count/raw/tiers.json`, `market-count/raw/census_summary.json`. The list of all 602 with tier: `market-count/raw/tier_contracts.csv`.

**The honest reading.** 63 is an exact count of an interface, not of adopters:

- **None of the 63 is a vault the shipped verifiers measure.** By function names, 0 of the 63 are vault-shaped
  (`deposit`/`withdraw` or `total_assets`). The 44 role contracts are 26 LayerZero OFT bridge endpoints (functions
  `lz_receive`, `oft_type`; build packages `oft`, `ethena-oft`, `everdawn-oft`), 15 tokens (Janus Henderson and
  deRWA fund tokens, AllUnity EUR, Ascend deposits and others) and 3 others. For them the Guard's role check and
  pause calls fit unchanged, but each would need its own verifier (`market-count/raw/tier1_detail.csv`).
- **Only 16 of the 44 have a pause-named role granted on chain** (`PAUSER_ROLE` or `pauser`) at this ledger; the
  other 28 have no such role in storage (`market-count/raw/extras.json`, key `tier1_ozrole`). On those the pause may sit with
  another role or the owner. This was not tested per contract.
- **Comet: 13 of 19 pools have a controller that can still act**, 6 do not. 9 controllers are accounts that can
  sign, 4 pools share one smart-account contract as controller (not checked further), 6 are accounts with master
  weight 0 and no signers. The 6 locked pools include the ones with the most holders (62, 62, 55, 39 LP balance
  entries). The 13 that can act have 1 to 3 LP balance entries each, and 7 of them are frozen right now.
- So the README sentence "No live Stellar vault or pool we checked qualifies today" still holds, and this count supports it
  with a full census instead of a sample.

Where real vaults are: **Tier 2 and Tier 3**. Vault-shaped contracts by tier: Tier 1b 4, Tier 2 16, Tier 3 98
(118 of the 602). The 16 in Tier 2 are Spectra's 10 principal tokens and 6 "Spectra FungibleVault Wrapper"
contracts, whose `has_role` returns `bool`; the wrappers have a `PAUSER` role granted on chain.

## Method

1. **Take the whole live ledger state from SDF's public history archive.** The History Archive State file
   `https://history.stellar.org/prd/core-live/core_live_001/.well-known/stellar-history.json` named checkpoint ledger
   66,293,439 and 39 distinct bucket files (live bucket list and hot archive). The same file on `core_live_002` and
   `core_live_003` was byte-identical (`cmp`). Saved copy: `market-count/raw/has-core_live_001.json`.
2. **Download the 39 buckets** (4.56 GB gzip) and **check each one's sha256** against the hash in its name: all
   matched (`market-count/raw/scan.log`, last column). No level had a pending merge.
3. **Scan every record** (120,471,248 in the live list, 1,459,178 in the hot archive): keep each `CONTRACT_CODE`
   entry, each contract-instance `CONTRACT_DATA` entry, their dead keys and all TTL entries
   (`market-count/scripts/scan_buckets.py`). Merge newest bucket first, so the first record seen for a key is the current one
   (`market-count/scripts/analyze.py`). Every stored Wasm's sha256 equals its key (0 mismatches).
4. **Read each Wasm's interface**: the `contractspecv0` section (function names, argument and return types),
   intersected with the Wasm export section so a listed function is really exported. All 2,276 specs parsed; 19
   Wasm have no spec and were judged on exports alone.
5. **Sort into tiers** by the rules in the table above (`market-count/scripts/tiers.py`). The Tier 1 rules follow what the Guard
   contract reads: `get_controller` or `pauser()` getters, or `has_role(account, role) -> Option<u32>`
   ([integration-guide.md](integration-guide.md) lines 13-15, 35-36 and 157-162; [contracts/guard/src/lib.rs](../contracts/guard/src/lib.rs) lines 194-198).
6. **Second pass** over the same buckets for the 603 pause-surface contracts: all their storage entries (role
   tables, freeze flags) and the Comet controllers' account entries (`market-count/scripts/scan_pass2.py`, `market-count/scripts/roles.py`).
   "Can sign" means master weight plus signer weights reach the medium threshold.
7. **Cross-check against a public RPC** (read-only `getLedgerEntries`, `https://mainnet.sorobanrpc.com`, ledger
   66,293,753): all 63 Tier 1 contracts returned, all 63 with the same Wasm hash (`market-count/raw/extras.json`).

Reproduce: `sh docs/market-count/scripts/run.sh <scratch_dir> <out_dir>` (curl, gzip, python3 standard library; about 7 GB and 20
minutes). To repeat this exact ledger, start from the saved `market-count/raw/has-core_live_001.json`: bucket files are named
by their hash and stay in the archive. Anyone can also check single contracts: every ID in
`market-count/raw/tier_contracts.csv` can be opened in any explorer or read with `stellar contract info interface --id <C...>
--network mainnet`.

## Census totals (for scale)

- Live state: 2,295 Wasm code entries; 74,405 contract instances = 73,833 Wasm + 572 Stellar Asset Contracts.
  73,040 of the Wasm instances have unexpired TTL on both instance and code; 129 point at archived code.
- One Wasm (`07097f83...`) accounts for 59,618 of the 73,833 instances, so most live contracts are copies of one
  small contract.
- Hot archive (archived, restorable by anyone who pays rent): 105,260 Wasm contracts and 3,690 asset contracts.
  Not counted above. Of them, 2,631 have `pause` + `unpause`, 71 of those with `has_role`, and 136 are
  Comet-shaped (`market-count/raw/extras.json`).
- Wider net, not used as the number: 1,798 live contracts have some function whose name contains pause, freeze,
  kill, halt, emergency or shutdown (`market-count/raw/census_summary.json`, `any_pause_like_name`).

## Named protocols: in or out

Identified by function-name fingerprint, on-chain token name, or the `source_repo` field in the Wasm metadata.

| Protocol | Live contracts found | Verdict | Why |
|---|---|---|---|
| Comet pools | 19 (3 Wasm) | **Tier 1** | Exact shape. 13 controllers can act, 6 cannot (above). The two BLND-USDC pools named in the README (`CAS3FL6T...`, `CASYAKK3...`) are among the 6 locked ones |
| LayerZero OFT endpoints | 26 | **Tier 1** (role) | OZ `has_role` signature, `pause(operator)`, `unpause(operator)`. They use two roles, `PAUSER_ROLE` and `UNPAUSER_ROLE`; 14 have `PAUSER_ROLE` granted. Not vaults |
| Fund and deposit tokens (Janus Henderson, deRWA, AllUnity EUR, Ascend, Strata share token, others) | 15 + 3 others | **Tier 1** (role) | Same signature. Tokens, not vaults; 2 have a `pauser` role granted |
| Spectra principal tokens and FungibleVault wrappers | 10 + 6 | Tier 2 | Vault-shaped, role-gated pause, but `has_role` returns `bool`, which the Guard does not read. Wrappers hold another vault's shares, so they would likely fail the idle check (guess, not tested) |
| Societe Generale structured products (`SG ...`) | 33 | Tier 2 | Tokens; `has_role(account, Role) -> bool` with an enum role |
| Upshift vaults | 9 (2 Wasm): 7 whose Wasm metadata names `upshift-protocol/stellar-upshift-vault-contracts`, plus the README's `CCL3WITW...` and `CC6TRAPQ...` on a second Wasm | Tier 3 | `pause(admin)`: no pauser getter, no `has_role`. Matches the README |
| DeFindex, newer vaults (token names "DeFindex USDC Gami/Sentora/Templar") | 9 | Tier 3 | `pause(caller)` + `unpause(caller)`, no role view on the contract |
| DeFindex, older vault Wasm | 74 | Out | No `pause`/`unpause`; has `rescue`, `pause_strategy`, an emergency-manager getter. README: rescue leaves withdrawals open |
| Blend pools (v2 and forks) | 20 pools (5 Wasm), 12 backstops | Out | No `pause`/`unpause`; `set_status` sits with the full admin |
| Aquarius pools | 489 (3 Wasm) | Out | `kill_*` / `unkill_*` functions, no `pause`/`unpause`, no role view |
| Soroswap pairs and router | 208 + 1 | Out | No pause function of any kind |
| Phoenix pools | 6 | Out | No pause function |
| Spiko funds (9), a credit-facility family (9 Wasm x 15 contracts, each with an `authority` getter; one Wasm carries names like "Franklin Templeton BENJI x USDC Repo"; grouping them as one family is a guess), a concentrated-liquidity pool family (86) | about 230 | Tier 3 | Pause exists; the gate is an owner, admin or an external authority contract |

## Limits

- **Interface, not behaviour.** A matching signature does not prove that `pause` is gated by that role, what a
  pause blocks, or that the team would hand the role over. Only the on-chain role tables (16 of 44) and the Comet
  controller accounts were checked beyond the interface.
- **Not a count of vaults or of value.** No balances were valued; "vault-shaped" is a function-name test. Mainnet
  holds test deployments too (token names such as "Ascend MMF SEP57 Test", "EURAUstg", "testStellar"); they are
  not filtered out. So 63 is exact for the interface and an upper bound for serious adopters.
- **The spec is self-declared.** Function names were confirmed against the export section; argument types come
  from the spec only.
- **Other names are missed on purpose.** `set_paused(bool)`, `kill_*`, `set_status`, `freeze` and similar are
  outside the 602 (they are inside the 1,798).
- **Tier 1b is a guess about meaning.** A getter called `guardian` may not be the address that may call `pause`.
- **The two-role OFT layout** (`PAUSER_ROLE` to pause, `UNPAUSER_ROLE` to unpause) against a Guard that checks one
  role was not tested.
- **One moment.** Checkpoint ledger 66,293,439; the RPC cross-check ran about 300 ledgers later.
- **Live state only.** Archived contracts are reported separately above, not counted.
- **Upgrades.** 33 of the 44 role contracts and 247 of the 469 Tier 3 contracts export `upgrade`, so their teams
  could add a narrow role; that is a code change and is not counted as a fit.
- **Sources.** Only SDF's public history archive and one read-only public RPC (`getLedgerEntries`). No explorer
  data was used. Hubble/BigQuery needs credentials and was not tried.

## Files

Everything below is in [market-count/](market-count/) (about 2.4 MB).

- `scripts/run.sh` (whole pipeline), `scan_buckets.py`, `analyze.py`, `scan_pass2.py`, `roles.py`, `tiers.py`,
  `extras.py`, `xdrlib_min.py` (strkey, Wasm sections, contract spec and SCVal decoding; no third-party imports).
- `raw/has-core_live_001.json` (checkpoint and bucket hashes; `_002` and `_003` are the identical copies),
  `raw/scan.log` (per-bucket records and hash check), and the other step logs.
- `raw/census_summary.json`, `raw/tiers.json`, `raw/extras.json` (all figures above).
- `raw/tier_contracts.csv` (602 contracts with tier), `raw/tier1_detail.csv` (the 63: label, controller status,
  roles on chain, RPC check), `raw/pause_surface_wasm.jsonl` (signatures per Wasm), `raw/pause_surface_instances.csv`,
  `raw/storage_layout.jsonl` (decoded instance storage and role entries), `raw/accounts.json` (controller account
  signers), `raw/wasm_table.jsonl.gz` (all 2,295 Wasm with functions).

Left out: `instances.csv.gz` (all 74,405 live instances, 3.9 MB) and the 46 third-party Wasm binaries the pass read;
`scripts/run.sh` writes both again.
