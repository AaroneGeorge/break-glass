# Testnet evidence

Every on-chain claim the [README](../README.md) makes, with its transactions. Explorer: stellar.expert, testnet.

## The deployment

Deployed on 26 December 2026 from commit `882d526`, recorded in `f372827`; every id is in
[deployments/testnet.json](../deployments/testnet.json). Every entry is extended to the maximum TTL (live until ledger
9555131, about 180 days). It cost 2,009.43 testnet XLM over 171 transactions: 129.43 in fees (of which 105.20 TTL
rent), 1,770 in escrow and 110 in DeFindex deposits.

| Contract | Id |
|---|---|
| Registry | [CDIAT6Q2C6JIN3CJSKOWIXQWJSN5BZAQR7E653WMQBTCVARAXNDCLDW5](https://stellar.expert/explorer/testnet/contract/CDIAT6Q2C6JIN3CJSKOWIXQWJSN5BZAQR7E653WMQBTCVARAXNDCLDW5) |
| Sandbox | [CBGDMMHEIHRWOCNBWHF7NYY4JMDPZ47UM4I7Y2QIAMODYBPUYYMOV5QU](https://stellar.expert/explorer/testnet/contract/CBGDMMHEIHRWOCNBWHF7NYY4JMDPZ47UM4I7Y2QIAMODYBPUYYMOV5QU) |
| Launcher | [CA4ADA5H6AWUTX4SKUZTMW4TVKR3JS44G3ELJFX4BUETUDWAT2IHPPBU](https://stellar.expert/explorer/testnet/contract/CA4ADA5H6AWUTX4SKUZTMW4TVKR3JS44G3ELJFX4BUETUDWAT2IHPPBU) |
| KitFactory | [CBVCQ4AGELNQUGE2OW5LIIFSKH37UB3FEN54BWQ6BHO2G5DY2RCPJA3F](https://stellar.expert/explorer/testnet/contract/CBVCQ4AGELNQUGE2OW5LIIFSKH37UB3FEN54BWQ6BHO2G5DY2RCPJA3F) |
| CometKit (makes the demo pools) | [CCLWBKWM4T5YCQ3XY2KHK5Y6QIEW7BU6HO7A3WXSA5D7UAPK3576IRZU](https://stellar.expert/explorer/testnet/contract/CCLWBKWM4T5YCQ3XY2KHK5Y6QIEW7BU6HO7A3WXSA5D7UAPK3576IRZU) |
| Runner (runs the attack for real on a twin) | [CD6DD6CV27OR4EVUNVZKJTTHGFBTM2N5G2OO4JAAXVYZV6NK26YEXJVP](https://stellar.expert/explorer/testnet/contract/CD6DD6CV27OR4EVUNVZKJTTHGFBTM2N5G2OO4JAAXVYZV6NK26YEXJVP) |
| OZ vault kit: Registry, Sandbox | [CCN62V7DWMG57P47RHBN7UPKY7HRLEWHWHZP4UGO6JDDJWRADL64LGWF](https://stellar.expert/explorer/testnet/contract/CCN62V7DWMG57P47RHBN7UPKY7HRLEWHWHZP4UGO6JDDJWRADL64LGWF), [CBML6EXEUAY6MP22BDG4MLDPK4PUCMNZZGQNZC45AJNPZXRT2AA5E7I2](https://stellar.expert/explorer/testnet/contract/CBML6EXEUAY6MP22BDG4MLDPK4PUCMNZZGQNZC45AJNPZXRT2AA5E7I2) |
| DeFindex kit: Registry, Sandbox | [CCVRFZKKDQYYKO6V72KKGO6ZOVDBNIZ26OC7QRYCLKBQXLOPAJJDEUTJ](https://stellar.expert/explorer/testnet/contract/CCVRFZKKDQYYKO6V72KKGO6ZOVDBNIZ26OC7QRYCLKBQXLOPAJJDEUTJ), [CAMDQQSY742WBAVCWHQZF5VPXJP3J4UDP26DAS3GKQCZILCGCDW6FDWM](https://stellar.expert/explorer/testnet/contract/CAMDQQSY742WBAVCWHQZF5VPXJP3J4UDP26DAS3GKQCZILCGCDW6FDWM) |

Deploy transactions:
[Launcher](https://stellar.expert/explorer/testnet/tx/ba88785ce69528f369b009b7f1fac4bc9eb9d71f1e06d3721313b59309a4222b),
[KitFactory](https://stellar.expert/explorer/testnet/tx/2b015325185d38568c9c0ad4435ac6c93c78cee600a42364662eda0bc377769e),
[Registry and Sandbox kit](https://stellar.expert/explorer/testnet/tx/a2a9eeea5e04938e54cd9d1020fd8180e308a856fd2bbced24abfa0f2ac1eaff),
[CometKit](https://stellar.expert/explorer/testnet/tx/1e2e6449a298fd590292f8ae8a43d0ca6d75c57880471e285291b970ed69f376),
[Runner](https://stellar.expert/explorer/testnet/tx/987a6b3606b4961a44b9ca8be795b7451369b39d60903d8598490cb5169c3843).

The deployment lists 30 spare Comet pairs for site visitors, three OZ `pauser()` vault pairs (`oz-1` to `oz-3`) and
one OZ `AccessControl` pair (`role-1`), 50 XLM bounty each. The site and `cli/bg list --pairs` check each pair on-chain
(registered, not paid, not armed, not frozen, twin not attacked) and skip used ones.

## A live run of the web page

[site/smoke-runs/live-2026-12-26T02-37-56-763Z.json](../site/smoke-runs/live-2026-12-26T02-37-56-763Z.json), pair-15,
26 Dec 2026 02:37 UTC. "Freeze and claim" took 18.6 s to the result; the arm took and returned a 5 XLM bond; the claim's
freeze check read yes.

| Step | On testnet |
|---|---|
| The attack run for real on the unprotected pool `CDJENYQJ...`: 1,000 -> 885.44 | [tx 0a028669...](https://stellar.expert/explorer/testnet/tx/0a02866963e01d27ae183488898dd37a1a28d81e644c193d94517b61ba023d6c) |
| The arm on the protected pool `CAFD6ZLZ...`: 5 XLM bond, frozen at once | [tx f5467d84...](https://stellar.expert/explorer/testnet/tx/f5467d8461abe7b2b6195d772db0a6441f8811fe2b4f7068ccb5278420903b4d) |
| The claim: paid 12.05 XLM, 241 basis points, bond back, frozen, `freeze_blocks` true | [tx 9956431f...](https://stellar.expert/explorer/testnet/tx/9956431f729b1faa17af41eeaf0e8a06d1ef0e8e06c1d5ca72f904441f3062ca) |
| The thief's run, prepared before the freeze and sent after the claim: Comet's own `Error(Contract, #14)` | [tx f1da6f51...](https://stellar.expert/explorer/testnet/tx/f1da6f51bbd99bf35504de65281ac0a89f96a8d282aa7e020d9dd993f1ff48b8) |

An earlier live run on this deployment, pair-22 (13.5 s):
[live-2026-12-26T01-23-35-831Z.json](../site/smoke-runs/live-2026-12-26T01-23-35-831Z.json). "Make my own pair":
[own-2026-12-26T02-39-01-397Z.json](../site/smoke-runs/own-2026-12-26T02-39-01-397Z.json) (the visitor's keys made a
pair in 15.5 s for 0.52 XLM in fees; "Freeze and claim" took 18.0 s) and its fallback when no spare pair is fresh,
[own-fallback-2026-12-26T02-40-01-282Z.json](../site/smoke-runs/own-fallback-2026-12-26T02-40-01-282Z.json) (15.5 s,
24.2 s). Files in `site/smoke-runs/` from before 26 Dec 00:57 UTC are on earlier deployments.

Pairs used on this deployment as of 26 Dec 02:40 UTC: pair-5 (the OpenZeppelin Monitor test ledgers,
[docs/monitor/](monitor/README.md)), pair-15 and pair-22 (the live runs above), pair-21 and pair-24 (earlier runs whose
reports are not in the repository), `oz-1` and `role-1` (the vault runs below). `cli/bg list --pairs` then read 25 of
30 Comet pairs and 2 of 3 OZ pairs (`oz-2`, `oz-3`) as fresh.

## The fast story, `./run.sh`

[deployments/evidence/story-2026-12-26.json](../deployments/evidence/story-2026-12-26.json): a fresh stack from commit `0e7beb7` (the
same contracts as the deployment), 19 of 19 checks. The twin fell 1,000 -> 885.44; the protected pool was paid 12.05 XLM
for 241 bps and stayed frozen, with `freeze_blocks` true; the one-round attack was paid 6.05 XLM for 121 bps; the
pre-signed thief failed with `Error(Contract, #14)`.

| Checks | What they show |
|---|---|
| The unprotected pool is drained; the thief is ahead | The attack is real: run for real, it takes money |
| A simulation proves the loss before anything is sent | A finder can see what a claim would pay at no cost |
| Before the freeze the thief's own run would succeed | The thief in this test had a working transaction |
| `arm` freezes the pool at once and takes the bond | The freeze is Comet's own switch, and it is not free to use |
| Paid by the formula; same loss as the simulation; `claimed` and `disarmed` events | The reward follows the measured loss and is recorded on-chain |
| The freeze check reads true | The same attack, run again against the frozen pool in the claim, took nothing |
| The payee gets exactly the payout; the finder gets the bond back | Money moves as stated |
| The protected pool's balances are unchanged, and it stays frozen | The attack ran only in the undone frame |
| The claim needed the write-byte pad | See [Soroban facts](soroban-facts.md) |
| The thief is refused with Comet's error; the pool is still unchanged | The freeze held |
| A one-round attack is paid less than the two-round one | The reward follows the loss the submitted exploit causes; it is not fixed |

## The races, `./run.sh --race`

[deployments/evidence/race-2026-12-26.json](../deployments/evidence/race-2026-12-26.json) (commit `d23c6ad`, the deployed contracts):
the thief's real run, signed before anything else, sent in the same moment as the finder's reveal, alternating which is
sent first, each trial on a fresh protected pool.

| Mode | Trials | Finder paid, thief refused | Thief drained the pool |
|---|---|---|---|
| Freeze first (arm a ledger before the reveal) | 16 | 16 | 0 |
| Baseline: a plain sealed claim, no arm | 16 | 8 | 8 |

The baseline is an upper bound for a copier who reacts with one transaction. Its thief was signed in advance; a real
copier would first have to see the reveal, and testnet has no public mempool. Transactions in one ledger are ordered by
hash, not by fee or arrival (15 of 16 baseline pairs landed in the same ledger). The run of 25 Dec,
[race-2026-12-25.json](../deployments/evidence/race-2026-12-25.json) on commit `bf01d67`, had the baseline thief at 11 of 16. The
prototype lost 8 of 16 on 18 Dec ([spike, E5](spike/RESULTS.md)). Attack run 9, row 4, repeated freeze first: 16 of 16
([attack report](attack-report.md#row-4-freeze-first-against-a-pre-signed-thief)).

## Vaults on OpenZeppelin `Pausable`

The same Registry, Sandbox and Guard code protect OpenZeppelin Stellar Contracts' own share vault, `FungibleVault`, with
OZ `Pausable`, in two shapes ([recipe](integration-guide.md#openzeppelin-pausable)). Both vaults are our examples, each
with one bug we planted, run on the published pairs on 26 Dec 2026. `./run.sh --oz` plays both on a fresh stack (30
checks).

**A `pauser()` getter, with OZ `Ownable`** ([`contracts/examples/oz-vault`](../contracts/examples/oz-vault/src/lib.rs)).
The bug: `withdraw` clamps the shares it burns to what the caller holds instead of refusing, so one share withdraws
everything. Pair `oz-1`, 15 of 15 checks ([evidence](../deployments/evidence/oz-vault-2026-12-26.json)); arm to result 17.4 s.

| Step | On testnet |
|---|---|
| The bug run for real on the unprotected twin: a 1 TUSDC deposit takes the vault, 1,000 -> 0 | [tx d5d38c23...](https://stellar.expert/explorer/testnet/tx/d5d38c238394ef19e0b6ce47161fd9c359233a14d63870e861e7efa2bd060e9a) |
| Arm on the protected vault: bond posted, paused at once through OZ `Pausable` | [tx bb251c8f...](https://stellar.expert/explorer/testnet/tx/bb251c8fb6b3e24c0b5597f06fbed9f6d4d21d96c8477b51792c150a1241cb94) |
| The claim: the full 50 XLM for a 100% loss; the vault keeps its 1,001 TUSDC and stays paused; `freeze_blocks` true | [tx c3defeaf...](https://stellar.expert/explorer/testnet/tx/c3defeafaa7137eef2df09c5ff48d495226165766e085ee07b580caa0b335d6b) |
| The thief's run, signed before the arm: OpenZeppelin's `EnforcedPause`, `Error(Contract, #1000)` | [tx 9fe72f8d...](https://stellar.expert/explorer/testnet/tx/9fe72f8d97c853d955ce6e14f7ed0f45b3ac88210f45de7a8bfe948800fa2a5b) |

**An OZ `AccessControl` role, checked with `has_role`**
([`contracts/examples/oz-role-vault`](../contracts/examples/oz-role-vault/src/lib.rs)). The Guard is made with
`Registry.new_role_guard` and granted the role `pauser`; the vault's `pause` and `unpause` are
`#[only_role(caller, "pauser")]`. The bug: `withdraw` never asks the holder to authorize. That leaves the share price
unchanged; the claim is paid because the exploit takes the verifier's canary position. Pair `role-1`, 15 of 15 checks
([evidence](../deployments/evidence/oz-role-2026-12-26.json)); arm to result 17.7 s.

| Step | On testnet |
|---|---|
| The bug run for real on the unprotected twin: the depositor's position taken without its signature, 1,000 -> 0 | [tx 894ee3ba...](https://stellar.expert/explorer/testnet/tx/894ee3bacc0805a9df773d20bf56911b3a42f4e87af8a9cb5147faa5be58c97d) |
| Arm on the protected vault: bond posted, paused at once through the Guard's OZ role | [tx 71f7b7e0...](https://stellar.expert/explorer/testnet/tx/71f7b7e06712d964df090c2af2660f97eb34092c779364160fb4f84137fb56a2) |
| The claim: the canary's 100% loss, the full 50 XLM; the vault keeps its 1,001 TUSDC and stays paused; `freeze_blocks` true | [tx af5c59db...](https://stellar.expert/explorer/testnet/tx/af5c59db225ff5c8d5d8cb0dfc7013e16ba38777864ffd59c763e3759c69adce) |
| The thief's run, signed before the arm: `EnforcedPause`, `Error(Contract, #1000)` | [tx c8f70ccd...](https://stellar.expert/explorer/testnet/tx/c8f70ccda57f4f4c475bf76d70ba6da0614bfc3487411d26c86c25293d82af3b) |

**When the pause does not stop the attack: `freeze_blocks` false.** The open-exit vault
([`test-fixtures/oz-exit-vault`](../test-fixtures/oz-exit-vault/src/lib.rs), a test fixture) is OZ's `FungibleVault`
whose `withdraw` never asks the holder to authorize and, as many vaults choose, stays open during a pause. A throwaway
key deployed a pair and protected one with `bg protect` (its own kit from the KitFactory; no core contract deployed).
The finder, another throwaway key, armed and claimed with `cli/bg arm` and `cli/bg claim`. 9 of 9 checks
([evidence](../deployments/evidence/exit-vault-2026-12-26.json)).

| Step | On testnet |
|---|---|
| The bug run for real on the unprotected twin: the depositor's position taken, 1,000 -> 0 | [tx b4492372...](https://stellar.expert/explorer/testnet/tx/b4492372098722ac45ba84168baf2f6f73873a23de381a3b39ae78d703546d3a) |
| Arm on the protected vault [CDRSLABL...](https://stellar.expert/explorer/testnet/contract/CDRSLABLWTE4MTZF4UDSC64OZ4HNWNGK274ARF2GDBXLHU3JFI2HKU5Y): bond posted, paused at once | [tx 63403d82...](https://stellar.expert/explorer/testnet/tx/63403d824a6ac2264c04505ea91545cc00f56d917b77b82b4d53da94eac9786f) |
| The claim: the canary's 100% loss, the full 50 XLM; the vault keeps its 1,001 TUSDC and stays paused (Proven); `freeze_blocks` **false** | [tx 1db07176...](https://stellar.expert/explorer/testnet/tx/1db07176248a530a3e388112f868c175ef94d0fd6f5e02510ef3c948a543ae7d) |
| The thief's run, signed before the arm and sent after the claim: it goes through on the paused vault, as the check said | [tx a4569f04...](https://stellar.expert/explorer/testnet/tx/a4569f04cfdd29401af1e861c307a90b6f6f39f50e30c8b438ff4cb2c9c5a729) |

**`bg protect` on contracts a team deployed itself.** A throwaway key deployed an OzVault, an OzRoleVault and a Comet
pool (`ef4cbfad`, `init` from its own account) and protected each through the CLI with `--source env:VAR`, after a
`--dry-run`. 20 of 20 checks ([evidence](../deployments/evidence/protect-2026-12-26.json)). On the OzVault the first
run stopped at `register` (a bounty the key could not pay, `Error(Contract, #10)`) after the role had gone to the
Guard; the same command with a smaller bounty resumed it and sent only `register`.

| Shape | Target | Its own Registry | `register` |
|---|---|---|---|
| pauser | [CAJAU57T...](https://stellar.expert/explorer/testnet/contract/CAJAU57TMQLELXTBGBLQUI3LHZR2YTJNFJZPDGTBZVKHKT23WPSX2AXW) | [CBPSC437...](https://stellar.expert/explorer/testnet/contract/CBPSC437CZLNYRUY37NRD576LA36E3J4NZDIY5AAQ7BKOFFN2WO4EQTD) | [tx fa541177...](https://stellar.expert/explorer/testnet/tx/fa541177062d5d9ba939d92df57a36fba1a2ffce918ade6c7449fc8daf8ae750) (resumed) |
| role | [CCUNO556...](https://stellar.expert/explorer/testnet/contract/CCUNO556LTU7OAP3MBJCCIEEOPQIHKOBDRNKKLKEZCBW5OMFPJDKNE6S) | [CDPBML2Z...](https://stellar.expert/explorer/testnet/contract/CDPBML2ZRKUJTGLXO6YUKULBG2RJ3CRMAQ6RV5WT4AAB7JJT4O3M37MQ) | [tx e0dfeff9...](https://stellar.expert/explorer/testnet/tx/e0dfeff94fe470b643f21aa2deb2b3f793c5b6fede28b042d9f2236e3ef4d2e0) |
| comet | [CBXBVZ32...](https://stellar.expert/explorer/testnet/contract/CBXBVZ324TLRCUSK6DQENDFPNECOJPKOJ7MRHOYWHGRNSBXBX2SCSY6F) | [CDWNY2YS...](https://stellar.expert/explorer/testnet/contract/CDWNY2YSGBMLA2Y3O7OZ3FMPGOJ3YTGWMODKXA6A2HKF3CZEHJRWWTWQ) | [tx 6a081c26...](https://stellar.expert/explorer/testnet/tx/6a081c26a0079f922e4342f90cca699e1537d966228263bf2b093b49fcb3f367) |

**What the vault verifier supports.** Only vaults whose `total_assets` is exactly their own balance, which is
OpenZeppelin's default. Its constructor refuses a vault that counts assets deployed elsewhere (`NotIdle`), a reading
that finds `total_assets` above the balance pays nothing (1003), and capital moved out inside a claim's frame reads 1006
(not paid). Capital-deploying vaults (DeFindex-style strategies) need a verifier of their own.

## The DeFindex drill, `./run.sh --full`

[deployments/evidence/defindex-2026-12-26.json](../deployments/evidence/defindex-2026-12-26.json) (commit `fa92daa`, the deployed
contracts), 5 of 5 checks: an unmodified DeFindex vault (no bug) behind our Guard, a tripwire verifier and an "attack"
that withdraws its own deposit. The sealed claim paid 0.95 XLM for a 4.77% loss and paused the vault's strategy
through its own EmergencyManager `rescue`
([tx ffad967d...](https://stellar.expert/explorer/testnet/tx/ffad967d08e5f80dac80a330cd04923867217aa5ce7dc10c2b1448e081621996)).
Its freeze check read false: `rescue` leaves withdrawals open, and depositors could still withdraw after it
([tx f724f274...](https://stellar.expert/explorer/testnet/tx/f724f2741974625bc10d8483a0a9b24a94647b2c15de980f952f9c5129311bf1)).
`./run.sh --full` runs the story, this drill and both OZ vaults: 54 checks.
