# Break Glass: go/no-go spike results (2026-12-18, testnet only)

> **Round 2 (same day) is at the end: [Round 2 evidence](#round-2-evidence-2026-12-18).** All six items have testnet
> hashes: E1 to E4 and E6 are GO, and E5 is a measured result (the sealed claim stops copiers; a thief in the same
> ledger wins about half the time). `./run.sh` now runs both rounds and stops on any failure. Evidence run:
> 46/46 unit and property tests, round 1 30/30, round 2 40/40 (`out/run-all-2026-12-18T13-27.log`). After a
> review fix to the Guard, a full rerun was green again: 48/48, 30/30, 40/40 (`out/last-run.log`).


**Verdict: GO.** The core trick works on Soroban testnet, in one transaction, with real contracts. A Registry
`try_`-calls a separate Sandbox. The Sandbox runs the exploit between two verifier checks and always fails with a
verdict code, so all of its effects roll back. The Registry reads the code and then pauses the pool and pays the bounty.
Every spoof we tried was refused. Testnet also showed three things that unit tests did not, and the real build must
handle them (see "Surprises"):
1. simulation under-counts write bytes, so a naive client's claim fails on-chain;
2. simulation cannot produce auth for G-accounts that sign inside the frame;
3. auth entries used inside the frame are not burned, so they can be replayed.

Time used: about 2 h 15 min of the 3 h box. `./run.sh` passed end to end twice in a row (29/29 checks, then 30/30
after adding the replay check). 18/18 unit tests pass.

## GO / NO-GO per test

| # | Test | Result | Evidence (final run `out/run-2026-12-18T12-21-43-960Z.md`) |
|---|---|---|---|
| T1 | One tx: verdict read, pool paused, bounty paid, pool balance unchanged | **GO** | tx [`099a2a2e…`](https://stellar.expert/explorer/testnet/tx/099a2a2e1f1657287c158829ac1d4d099473b8ab2e5fb69c661cbbac7b8df099) returns `Paid(50 XLM)`. Pool A paused. Whitehat +50 XLM (before the 0.0018 XLM fee). Pool A still holds 100 XLM, total_deposits 100. The exploit contract holds 0. A second claim is refused (`AlreadyPaid`, #3). Control test: the same exploit called directly drains the pool. |
| T2 | Harmless and spoof exploits not paid, pool not paused | **GO** | Six on-chain claims return `NotPaid(1002)`: harmless, fail-with-1001, nested 1001 through a plain call, re-enter Sandbox, re-enter Registry, and drain-then-fail-with-1001. Pool A unpaused, 100 XLM; escrow unchanged. A budget burner is refused at simulation (`Error(Budget, ExceededLimit)`). Unit tests add: an already-broken pool gives `AlreadyBroken` (1003). **A naive Sandbox that calls the exploit with a plain call IS spoofed and pays** (`t2_naive_sandbox_is_spoofable`), which proves the `try_` rule. |
| T3 | Simulation footprint covers the rolled-back frame; tx lands | **GO, with a client fix** | The footprint is fine: the T1 read-write footprint contains `Balance(exploit)`, an entry written only inside the rolled-back frame, and that entry is absent from the ledger afterwards. **The resources are not fine:** simulation declares too few write bytes. Without a fix, the drain-then-fail claim passes simulation and then **fails on-chain** with `resource_limit_exceeded` ("operation byte-write resources exceeds amount specified", 224 > 0). Failed txs: [`2a68e782…`](https://stellar.expert/explorer/testnet/tx/2a68e782e4bf6db654c5ea553b3827300f64dc8f2f75377a11201f72bf2f00e8) (first run), [`ec459627…`](https://stellar.expert/explorer/testnet/tx/ec459627e9984c037171f86f67ce146b8a242c596c5c94003ed0b04d71dda8ff) (reproduced on purpose). With the fix (pad write bytes, below) every claim lands. |
| T4 | Auth inside the frame | **GO for exploit-as-contract; avoid G-account auth** | (a) The exploit acts as its own address: the pool's `from.require_auth()` passes by the direct-invoker rule. Only the whitehat's source-account auth for `claim` is needed (T1 tx). (b) The exploit pays an outside G-account, whose `require_auth` runs inside the frame. Simulation in recording mode returns `NotPaid(1002)`, because the inner auth is dropped. A hand-built entry signed by that account, with **root = `pool.withdraw(attacker, 100)`** (a non-root invocation), makes it `Paid`: tx [`b343a823…`](https://stellar.expert/explorer/testnet/tx/b343a8230e9bd0387b27c5eca402f50b4203d9e3dcfaef0a0d2c6a2fddf36ab4). **That entry's nonce was never consumed.** After the owner unpaused pool B, the whitehat replayed the same signed entry in a plain `withdraw` and moved 100 XLM from pool B to the attacker: tx [`517438d2…`](https://stellar.expert/explorer/testnet/tx/517438d2db0afd16425d6515c26fafe5abcbf10a44e897f3daeea6cbf347c84a). |
| T5 | Inline exploit: Wasm in the claim tx, uploaded and deployed inside the frame | **GO** | `claim_inline` with an 820-byte exploit Wasm, made unique by a custom section, returns `Paid`: tx [`68c738a9…`](https://stellar.expert/explorer/testnet/tx/68c738a97b792e7910ee39389da1b5302762479fb17a9a1406fbf4239d9858e8). Pool C paused, 100 XLM. Afterwards **neither the code entry nor the instance exists on the ledger**. A constructor that fails with 1001 gets `NotPaid(1005)`; garbage Wasm gets 1005 (unit test); a second inline claim with the same Wasm does not collide (unit test). |
| T6 | Instructions, fees, resources | **GO** | See the table below. A paid claim costs 5.0M instructions (8.3M inline), 1.2-2% of the 400M per-tx limit, and 0.0018-0.0025 XLM in fees on testnet. |

## T6: claim transactions on testnet (final run)

Testnet limits (read from `stellar network settings` today): 400,000,000 instructions per tx; 132,096-byte tx size;
131,072-byte contract code; 132,096 write bytes per tx; 40 MiB memory.

| claim | outcome | instructions | write B (sim + pad = declared) | ro/rw entries | resource fee declared (stroops) | fee charged (stroops) | tx size B |
|---|---|---|---|---|---|---|---|
| harmless | NotPaid 1002 | 3,606,212 | 0 + 0 = 0 | 13/0 | 9,945 | 5,148 | 1,264 |
| spoof 1: fail with 1001 | NotPaid 1002 | 3,316,024 | 0 | 13/0 | 9,858 | 5,061 | 1,264 |
| spoof 2: nested 1001 | NotPaid 1002 | 3,652,961 | 0 | 14/0 | 10,064 | 5,268 | 1,312 |
| spoof 3: re-enter Sandbox | NotPaid 1002 | 3,342,778 | 0 | 13/0 | 9,866 | 5,069 | 1,264 |
| spoof 4: re-enter Registry | NotPaid 1002 | 3,343,242 | 0 | 13/0 | 9,866 | 5,069 | 1,264 |
| spoof 5: drain then 1001 | NotPaid 1002 | 4,350,066 | 0 + 624 = 624 | 11/4 | 35,649 | 11,119 | 1,484 |
| **T1 good exploit** | **Paid 50 XLM** | **4,984,941** | 1,132 + 1,356 = 2,488 | 10/7 | 42,160 | **17,819** | 1,636 |
| T4b outside account + hand auth | Paid 50 XLM | 5,893,796 | 1,132 + 1,448 = 2,580 | 10/8 | 45,253 | 20,952 | 1,984 |
| T5 inline, constructor spoof | NotPaid 1005 | 4,273,309 | 0 | 14/1 | 13,810 | 9,014 | 2,372 |
| **T5 inline good exploit (820 B)** | **Paid 50 XLM** | **8,274,231** | 1,132 + 1,356 = 2,488 | 10/9 | 49,282 | **24,941** | 3,304 |

Unit-test numbers (real Wasm in the test host, `cargo test -- --nocapture`): T1 claim 4.59M instructions, 5.6 MB
modelled memory, 8 write entries / 1,500 write bytes. Inline claim 7.66M instructions. The SDK's mainnet fee estimate
(0.34 XLM) uses a deliberately high rent rate; the testnet fees charged above are the real numbers. Inline upload and
deploy of 820 B costs about 3.3M extra instructions. Large exploits were **not measured**: their bytes count against
the 132 KB tx size and add parsing instructions.

## What was built

| Path | What |
|---|---|
| `crates/iface/src/lib.rs` | The `Verdict` codes (1001 Proven, 1002 NotProven, 1003 AlreadyBroken, 1004 VerifierFailed, 1005 DeployFailed), the `Outcome` type, and the client traits. |
| `contracts/pool` | VulnerablePool. Bug: `withdraw` debits credit only up to the deposit but transfers the full amount. `pause` is open only to the pauser (the Registry); `unpause` only to the admin. |
| `contracts/verifier` | SolvencyVerifier: `check(pool) = token.balance(pool) >= pool.total_deposits()`. |
| `contracts/sandbox` | Runs check, exploit, check, and always returns `Err(Verdict)`. Every outside call is a `try_` call. The inline path deploys through the Launcher. |
| `contracts/launcher` | Uploads the Wasm and deploys it with salt = Wasm hash. Reached only through `try_`. |
| `contracts/registry` | Holds the bounty in escrow (`register` transfers it in). `claim` / `claim_inline` `try_`-call the Sandbox and pay only on `Err(Ok(Verdict::Proven))`, then pause and pay in the same tx. Emits a `Claimed` event with the code on every claim. |
| `contracts/exploit-*` | good (drains as itself), harmless, spoof (modes 1-6), attacker (drains to an outside G-account), ctor-spoof (constructor fails with 1001). |
| `contracts/sandbox-naive` | The wrong design, used only in tests, to prove the `try_` rule. Never deployed. |
| `crates/bg-tests/src/test.rs` | 18 unit tests that run the built Wasm (`contractimport!`). |
| `scripts/demo.ts` | Testnet scenario: upload, deploy, three pools, all claims, checks, results in `out/run-*.{md,json}`. |
| `run.sh` | One command: build, unit tests, `bg-*` identities via Friendbot, npm install, scenario (about 4.5 min). |

## Surprises (in order of importance)

1. **Simulation under-counts write bytes after a rolled-back frame, so a claim can pass simulation and fail
   on-chain.** The host charges a write for every read-write footprint entry that exists at the end of the tx,
   changed or not (`soroban-env-host 30.0.1 e2e_invoke.rs:315-325`, `1005-1012`). In recording mode (what RPC
   simulation uses), rollback restores the storage map, which drops entries that were first loaded inside the
   failed frame, so simulation counts 0 bytes for them. On-chain, the map is pre-filled from the footprint, so the same
   entries count. Fix in the client: after simulating, add the XDR size of every existing read-write footprint entry
   to `writeBytes` and add a fee margin (`padWriteBytes` in `scripts/demo.ts`). The extra fee is small: 624 extra
   bytes cost about 6,000 stroops. The footprint itself is complete: the footprint is recorded separately and is
   not rolled back.
2. **Auth inside the frame is not burned, so it can be replayed.** On rollback, the host also restores the auth
   trackers and the nonce storage write. A G-account's signed entry consumed inside the Sandbox therefore stays
   valid until its expiry ledger, and anyone who saw the claim tx can reuse it outside. We did this on testnet and
   moved 100 XLM. The same rollback in **recording** mode drops the inner `require_auth`, so simulation returns
   "not proven" and the client must hand-build the entry, with a non-root invocation as its root.
3. **The host masks constructor error codes.** A recoverable error in `__constructor` becomes
   `Error(Context, InvalidAction)` (`host/lifecycle.rs:134-147`). Even a Sandbox that deploys directly is therefore not
   spoofed by a constructor that fails with 1001 (`t5_direct_deploy_does_not_leak_constructor_code`). The Launcher
   is defence in depth and a clean way to get code 1005, not a hard requirement.
4. **Out-of-budget goes straight through both `try_` calls** (it is not recoverable), so the whole claim fails.
   Nothing is paid or paused, and only the claimant loses the fee. RPC simulation refuses it before sending.
5. **Unit tests match simulation if you let them.** `mock_all_auths()` disallows non-root auth, like RPC
   simulation, and gives the same "not proven" for case T4(b). `mock_auths([...])` runs in enforcing mode, like
   the chain. Neither catches surprise 1: only a real network does.
6. Re-entry is refused as a recoverable error that `try_` catches. Exploits that call back into the Sandbox or the
   Registry just get "not proven".

## Design rules for the real build

1. **The Sandbox is its own contract, never returns `Ok`, and `try_`-calls everything it does not control**
   (exploit, verifier, launcher). A plain call lets a callee's error code become the Sandbox's own, and the spoof
   gets paid (shown by the unit test).
2. **The Registry pays only on `Err(Ok(Verdict::Proven))` from the Sandbox address it stores.** Every other result,
   including `Ok`, unknown codes and non-contract errors, is "not paid". Log the code in a Registry event: events
   emitted inside the Sandbox are rolled back, and the u32 code is the only thing that comes out.
3. **Check the invariant before the exploit**, and refuse with `AlreadyBroken` if it fails. Otherwise anyone can
   claim a pool that is already broken.
4. **Exploits act as their own contract address.** Do not design claims that need a G-account signature inside the
   frame: simulation cannot produce it, and the signed entry stays replayable outside. If one is ever needed, set its
   expiry to the next ledger and warn the signer.
5. **Every client (web UI, CLI, bots) must pad write bytes after simulating a claim** (surprise 1), or claims that
   touch existing entries inside the frame fail on-chain. Ship this in our SDK helper and the claim playground, and
   say it in the README for people who write their own client.
6. **The inline path deploys with salt = Wasm hash through a `try_`-called Launcher.** Nothing persists, so the next
   claim with the same Wasm does not collide. Keep inline exploits small; they count against the 132 KB tx size.
7. **One payout per registration** (a `paid` flag). A real build needs: owner unpause and re-arm, bounty top-up,
   and a check at `register` that `pool.pauser() == registry` (the spike only fails at claim time if it is not).
8. **Front-running is open in this spike.** `claim(claimant, pool, exploit)` pays whoever submits first, and the
   exploit address (or the inline Wasm) is public in the tx. Untested proposal: pay a beneficiary that the exploit
   fixes itself (a constructor arg read by the Registry **outside** the Sandbox, or baked into the inline Wasm), not
   the `claimant` argument.
9. **The verifier is the protocol's risk.** It must be total and cheap. A failing verifier gives `VerifierFailed`
   (1004) and pays nothing. A paid claim used about 5M of 400M instructions, so there is a lot of room.
10. **Budget burners need no defence.** Out-of-budget fails the whole tx, and only the claimant pays.

## Not tested (open items)

- Submitting the budget burner on-chain with a hand-built footprint, to show the fee lands on the claimant only.
  Here it was refused at simulation.
- Inline exploits near the size limits, and the instructions they need for parsing.
- Front-running protection (rule 8), and mempool visibility of claim txs on Stellar.
- OpenZeppelin `pausable` as the pause interface (our pool has its own `pause`).
- Verdict tiers (a severity code in the u32), condition claims, and Reflector or other price feeds.
- TTL and rent of Registry storage for long-lived registrations.
- Whether stellar.expert shows the verdict code; it is in the tx's return value and the `Claimed` event.

## How to rerun

```
cd spike-bg && ./run.sh                       # build, 46 unit/property tests, bg-* identities, round 1 + round 2 (~14 min)
SKIP_TESTS=1 ./run.sh                         # testnet only
ROUNDS=2 SECTIONS=e1,e5 ./run.sh              # a subset of round 2 (sections e1,e2,e3,e4,e5,e6)
cargo test -p bg-tests -- --nocapture         # unit tests with cost lines (after stellar contract build)
```

Versions: stellar CLI 30.0.1, soroban-sdk =30.0.0 (soroban-env-host 30.0.1), `@stellar/stellar-sdk` 17.4.0, Node
22.24.0 (`.nvmrc`; 22.18 is the minimum, for built-in TypeScript stripping), target `wasm32v1-none`. Round 2 was
built with rustc 1.100.1 (round 1 with 1.99.1; the stable toolchain was updated during round 2, and both rounds pass
on it). The test identities `bg-owner`, `bg-alice`, `bg-whitehat`, `bg-attacker`, `bg-copier` and `bg-thief` live
only in `~/.config/stellar/identity/` (testnet, funded by Friendbot). No secret is printed or written in this folder.
Earlier full run with the same outcome: `out/run-2026-12-18T12-16-17-788Z.md`. Licence: MIT (`LICENSE`).

---

## Round 2 evidence (2026-12-18)

Goal: turn the round-1 scorers' "unproven / to build" objections into testnet evidence. Everything below comes from
one full `./run.sh` (build, 46/46 unit and property tests, round 1 30/30, round 2 40/40):
`out/run2-2026-12-18T13-36-08-097Z.md` (all steps, resources, hashes) and `out/run-all-2026-12-18T13-27.log`. Earlier partial
round-2 runs with the same outcomes are kept in `out/run2-*.md`. Explorer links:
`https://stellar.expert/explorer/testnet/tx/<hash>`.

Round-2 contracts (testnet): Registry2 `CALLAJ6774YS3L2GGKQPFYPTZXUIPOFFGL32JSDHT6NHAQHKY3ILADM7`, Sandbox2
`CBY6VJEFQSHCPQTHRWRMJSEJW5LYRD4JUYQWBKWW63LLNJWTQT7H6C3S`, Launcher
`CDNNR2J3BYNS7YRRRQ3VEZACJ7ELUTCNYLW6MVLU5P5XUGMXVIOXUVO7`, ReadingVerifier
`CDZOWLYPYQX32VMTLKRAVOXNFH27VRHECEH6S7VYTZVPY2IQMPYASVTY`, DemoKit
`CB7ZQHULQ3APCWO2R42ZTTPPCVAQ4EBRSXKF45P4NQ47AN3Z6EW7U6J3`, Runner
`CCACGT5MTWMAOIBXXG6WCLAA56MFKMBGZLV7Z7H3WSZNU6EYWESBCOAE`.

### Summary table

| # | Item | Result | Key evidence (tx hashes) |
|---|---|---|---|
| E1 | Computed loss-sized verdict | **GO** | The Sandbox fails with `100000 + loss_bps`; the Registry reads it through `try_` and pays `bounty × min(bps, full_at) / full_at`. Pool D, 5% skim: `Paid(2.5 XLM, 500 bps, frozen)` `3556e9425e6707c8bef651fe2354b38cdd5c529b6adca26b4179b76f35b38fe2`. Pool E, full drain: `Paid(50 XLM, 10000 bps, frozen)` `b4883e8872a9db6dd9ade6a9415e42df8924d69c6713ddbf5746bd470ab1b4d1`. Both pools frozen, both still hold 100 XLM. An exploit that itself fails with the in-range code 110000 gets `NotPaid(1002)`: `fab85e001553437dd81630306277cafe351f0fa9bf7dc5586013acd593753bb8`. Unit: a 429-code sweep against the built Registry (205 in range paid exactly the formula, 224 others paid nothing and froze nothing), plus 6 proptest properties (20,000 cases each). |
| E2 | Real protocol pause interfaces | **GO (DeFindex)**, others mapped | An unmodified DeFindex vault, created through DeFindex's own testnet factory (`98dbecf0d8ee5c3c2de973e074b1098061dec12e4959dffd4f0bfc2e37ef0634`). Our Guard is its **EmergencyManager** (`1bf361e69521265ad9fa6037bc883232a8dffc4988fb7128942683b93a46993e`). Registered (`e43f9fa50b46e1819b4607cedac031e401e6a05b93b45f5c19ae9ca79426c9cd`). Claim `a32b4f5a2d7c3ceffacf194fa7827eb573e907c0dc9ca4f5224204a23fffaf40`: `Paid(1.82 XLM, 910 bps, frozen)`. The Guard called the vault's own `rescue(strategy, guard)`, and `get_assets` shows the strategy `paused: true`. The vault still holds 110 XLM, and a depositor withdrew 10 XLM after the freeze (`8e53af8933e49d8ec29db90a352738ac70785a4844bcc38606d295379626cf4d`). **Caveat: DeFindex has no bug.** The claim uses a declared tripwire verifier ("vault holds ≥ 105 XLM") and an "exploit" that withdraws its own 10 XLM deposit. What is real is the freeze path through the vault's own role and code. Role table for all four targets: below. |
| E3 | Twin pool | **GO** | The same 792-byte drain Wasm hits both pools. Unprotected twin T (`CDAPDMTWKYVZ3ZDLGD7RARGQXM57WVNMRC7TP4UIOR7TCKWMN3S6HLM6`), run for real by the thief: **100 → 0 XLM** (`435039d606d275eed7be5dcd4fa524e4e40626cfee1c8385b41396e1d8412117`). Protected P (`CA6GQTCD3Y6NZOKEPHTOTKQ5TPAKM7HNHOTWRMDJMTGVG2MPHCP3HKCG`), through a sealed claim (commit `c6a9c4f7b56172bc04b8b2496b7fdead8a9ae153d0a91ca43bee037a90a3f8a0`, claim `d3abe7cfab142167887be690b3a693ef5376dffccede52c3a1dbb5e0b381e8e1`): **100 → 100 XLM**, frozen, whitehat +50 XLM. |
| E4 | Registry hardening | **GO** | Squatter's `register` of someone else's pool fails on-chain (it needs the pool admin's signature): `746228c6bbd7fdcd44d9bf9aa529e0541b87163fa8c3494970567f9e11547a85`. Pauser not the Registry: refused, `NotPauser` (#5). Notice withdrawal: request `f20df439bcff6eb11226410460656ecd832188139bcfc6e0106a64d99eb929af`; withdrawing early is refused with `NoticeNotOver` (#11); after 3 ledgers 50 XLM comes back (`0f199dc92b0b455372195de09761ec8ccd485ec306090d0b2b7d5d9a735667a1`); a later claim gets `NotRegistered` (#1). Failing pause (wiring changed after register, `1add24165b492395097549958ec610d861dc4a11c5d68c7ec62b417be59e4117`): the claim is **still paid, reported `frozen = false`** (`f11eaf4cd25041dfe35e04ffdad57150844f2df5e2c1aaa23e3ea083506e1133`); the pool is not paused. Also: `run.sh` stops on any failure, MIT `LICENSE`, Node pinned at ≥ 22.18 (`.nvmrc` 22.24.0). Unit tests cover these cases and the Guard: owner cannot call `pause`; owner can `forward` (a manual drill); strangers cannot. |
| E5 | Front-running | **Measured** | **Copier: stopped.** Swapping in his own payee gets `NoCommitment` (#12). His own fresh commit is too young in its ledger (#13), and one ledger later the bounty is gone (`AlreadyPaid`, #3). Resubmitting the whitehat's reveal unchanged pays the **whitehat** 50 XLM; the copier pays only the fee (`81b08e84e5094e0c36edec87dd45460be13607347aa71a57ca4c7f38ed1a083c`). **Thief who runs the Wasm for real in the same ledger: wins about half the time.** 16 races over three runs: whitehat 8, thief 8. When the thief is applied first, the pool is drained and the claim returns `AlreadyBroken` (1003) and pays nothing. The tx handed to the RPC first won 12 of 16, but not always. Table below. |
| E6 | DemoKit and inline Wasm size | **GO** | One tx deploys pool + Guard + owner's 100 XLM deposit + escrowed registration: `1b1cfaef89200ad96dc6ea42e1dca1354206a2de3d077c3bdd1958550053ac97`. Costs: 6.30M instructions, 2,524 write bytes, 8 rw entries, 2,476-byte tx, **3.36M stroops (0.34 XLM) fee, mostly rent** for two new instances and a 30-day registration TTL. Inline exploits through `claim_sealed`, all paid and erased: 16 KB `a97d4105c8cf856b5b1162d1308dc25fbc92f78d51015b2a14a7ba513c917c0c` (23.1M instructions, 18,120 B tx, 63,302 stroops); 64 KB `26e72ad02c504f046453b13b750ce1e1a0bdefbda44487f062257b4b6d891b2d` (67.4M, 67,272 B, 183,710 stroops); 100 KB `8ddffb895819ee23931abdc3faf6ab1c32a88d984c4cea11e8a4d8233a9dfc3d` (100.5M, 104,136 B, 274,009 stroops). **`claim_inline` carries the Wasm twice** (arguments and the claimant's auth entry): 64 KB through it is 132,816 B, over the 132,096 B limit. A 100 KB `claim_inline` was rejected at submit with `tx_soroban_invalid`. |

### E1: code table and payout

The table is parsed in one place, `bg_iface::decode_loss` (`crates/iface/src/lib.rs`). The Sandbox fails with
`soroban_sdk::Error::from_contract_error(code)`. The Registry's client declares the error type as
`soroban_sdk::Error`, so any u32 arrives unchanged, with no enum conversion. A contract error of any other kind, an
`Ok`, a host error or an abort all count as code 0, which does not pay.

| code | meaning | pays / freezes |
|---|---|---|
| 1002 | not proven (invariant holds after the exploit) | no |
| 1003 | already broken before the exploit | no (see design change 1) |
| 1004 | verifier failed | no |
| 1005 | inline Wasm could not be uploaded or deployed | no |
| 1006 | invariant broken, but the verifier's value did not drop | no |
| 100,001 to 110,000 | proven, loss = code − 100,000 bps (1 to 10,000) | yes: `bounty × min(bps, full_at) / full_at`, then freeze |
| anything else, incl. 1001 (round-1 "Proven") | unknown | no |

The loss is measured from the verifier's own `Reading { ok, value }` before and after the exploit. It is rounded up,
so any real loss counts as at least 1 bp, and clamped to 10,000. The maths saturates safely for any i128. Bounty ≤
`i128::MAX / 10000` is enforced at `register`, so the payout cannot overflow. Property tests (`crates/bg-tests/src/prop.rs`):
- only the range decodes;
- payout is in 0..=bounty, and equals the bounty at or above `full_at`;
- payout is monotonic in bps;
- invalid terms pay 0;
- `loss_bps` is bounded, monotonic, and 0 exactly when nothing was lost;
- a measured loss round-trips through the code.

On the built Wasm, `e1_registry_code_sweep` drives a fake Sandbox through 429 codes at two `full_at` settings.

### E2: what a Guard would hold on each target

Source commits read on 2026-12-18: DeFindex `a0fcabf`, Blend v2 `0bf9b74`, OpenZeppelin stellar-contracts `c7e9cc8`
(main), Aquarius: the Certora audit snapshot `03a865a` (the official `AquaToken/soroban-amm` repository returns 404 today).

| Target | Role the Guard holds | Freeze call | What else that role can do | Who grants / revokes | Freeze-only? | Testnet |
|---|---|---|---|---|---|---|
| **DeFindex vault** | `EmergencyManager` (role key 0) ([access.rs L4-11, L52-69](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/access.rs#L4-L69)) | `rescue(strategy, guard)`: pulls the strategy's funds into the vault as idle and pauses the strategy ([lib.rs L431-483](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/lib.rs#L431-L483)) | `pause_strategy`, `unpause_strategy` ([L497-543](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/lib.rs#L497-L543)). It cannot move funds out of the vault, change roles, rebalance or upgrade. There is no vault-level pause: `deposit` and `withdraw` keep working ([L231-416](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/lib.rs#L231-L416)), so the "freeze" stops investment, not users. | The Manager, via `set_emergency_manager` ([L758-764](https://github.com/paltalabs/defindex/blob/a0fcabfae38f1c7b0c9c2f10ff51d225f8edc2f1/apps/contracts/vault/src/lib.rs#L758-L764)) | Nearly: emergency-only, but it can also unpause | **Done on testnet (E2 above).** Factory `CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32` (permissionless), XLM strategy `CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM`, our vault `CCKLTPO7RLMUMC7AUZMZSOUMB3JFG3SHK5BG7FFLTDN3U7MY4QQAS4CT`, our Guard `CBMZ42BXHYLUEPD7P2YZZYHYZQESZ255ERIZVEQ4G5CMN2XHKVX666CX` |
| **Aquarius pool** | One of the pool's `EmergencyPauseAdmin`s (the only multi-member role) ([role.rs L4-24](https://github.com/Certora/aquarius-cantina-fv/blob/03a865a2b1ccb1e8f20e2754b885f393a6c5e77d/access_control/src/role.rs#L4-L24)) | `kill_deposit`, `kill_swap`, `kill_claim` (and `kill_gauges_claim` on the live pool) ([contract.rs L853-923](https://github.com/Certora/aquarius-cantina-fv/blob/03a865a2b1ccb1e8f20e2754b885f393a6c5e77d/liquidity_pool/src/contract.rs#L853-L923)) | Nothing else. It cannot `unkill_*` (that needs PauseAdmin or Admin; a live-pool simulation returned #102). LP `withdraw` is never blocked. | The pool Admin, via `set_privileged_addrs` ([L792-814](https://github.com/Certora/aquarius-cantina-fv/blob/03a865a2b1ccb1e8f20e2754b885f393a6c5e77d/liquidity_pool/src/contract.rs#L792-L814)) | **Yes**, the cleanest | Not done. Router-created pools take their roles from Aquarius's router, so we cannot get the role. A standalone deploy of the on-chain pool Wasm needs `initialize_all` with several undocumented arguments and a shared-executable setup we did not try. |
| **Blend v2 pool** | The pool **admin** (there is no smaller role) | `set_status(4)` "admin frozen": blocks supply and borrow; withdraw, repay and liquidations continue ([contract.rs L504-511](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/contract.rs#L504-L511), [pool.rs L75-82](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/pool/pool.rs#L71-L82)) | Everything the admin can do: `propose_admin`, `update_pool`, `queue_set_reserve` / `cancel_set_reserve` / `set_reserve` (one-week timelock), `set_emissions_config` ([contract.rs L369-531](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/contract.rs#L369-L531)). The Guard must forward all of it for the operator. | `propose_admin` / `accept_admin` | **No**: full admin | Pool factory `CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6` (blend-utils `testnet.contracts.json`). A deploy with any admin simulated OK (research note); not done. |
| **OZ Pausable** | Whatever the contract wires to `pause(e, caller)`. The library leaves authorization to the contract ([pausable/mod.rs L59](https://github.com/OpenZeppelin/stellar-contracts/blob/c7e9cc845ccffc21a4caf24fca02eb84727db66f/packages/contract-utils/src/pausable/mod.rs#L59)). In `examples/pausable` it is the **owner** ([contract.rs](https://github.com/OpenZeppelin/stellar-contracts/blob/c7e9cc845ccffc21a4caf24fca02eb84727db66f/examples/pausable/src/contract.rs)). | `pause(guard)` | In the example: also `unpause`, nothing else. In a real contract the owner usually holds much more. No OZ example grants a separate `"pauser"` role; `#[only_role(caller, "pauser")]` would make one. | The contract's owner or role admin | Depends on the contract | Not done (DeFindex was feasible). OZ crates on crates.io (0.8.0) pin soroban-sdk 28; only `main` is on 30. |

What this means for the adapter: the Guard needs no per-protocol code. Its fixed call list and its `armed()` check are
data, for example `[rescue(strategy, __self)]` and `get_emergency_manager() == self` for DeFindex, or
`[pause()]` and `pauser() == self` for our demo pool. The Registry checks `armed()` through the target's own getter
at `register`.

### E5: same-ledger races (canonical run)

Both txs were simulated from the same state, then handed to the public RPC within milliseconds, alternating which
went first. "L#n" is the ledger and the application order inside it.

| trial | handed first | claim | thief | pool after | winner |
|---|---|---|---|---|---|
| 1 | claim | `737db48953b231160a74ca612428c1af28639bfe6aca5cd1340e412eab495a46` L6315414#14 Paid | `86432cf3f79b5ab9b657f84ddbd43b1b52e63c33c40355c6392ff4a8add86bea` #28 failed (Paused) | 20 XLM | whitehat |
| 2 | thief | `b4bec07c1894c54c08cda47d6531a480c6c8a7f70f11cd01a1fc613d539c07c8` L6315418#24 NotPaid 1003 | `5fe1a23c72de1ed61f455973575be4175a136d3c7ecdc99dc7977790d62696db` #12 drained | 0 | thief |
| 3 | claim | `413be4e4bb8fb5afef3bac390b09f8edbc4054814b9a3fce1e1cf1e1ee13098a` L6315422#13 Paid | `cd3abc1bc53ef9d5a7169e65ef52ef9614c3d01867d21f514ec41874d7141ee2` #15 failed | 20 XLM | whitehat |
| 4 | thief | `8924f714bee03e819bfcd51d936d6c631627a0e59434bb51bdc59fc286602fb7` L6315426#34 NotPaid 1003 | `bfded76068b8e3e767c38c5a3ebe133881ef4fbe25965bee1a81429341e127ce` #12 drained | 0 | thief |
| 5 | claim | `92f1d28a6f4cfcde986d5e5b963561243aa49936f3a5144dfba757d027a06a2f` L6315430#18 Paid | `68ab263577bb3dc6d2766d648a02c2d820987e28058ac6b00a9fe7bc01aceead` #21 failed | 20 XLM | whitehat |
| 6 | thief | `8831a45018befa73bddf14bd37ae44fe41276784703fba0c2e47a9ac21709c58` L6315434#22 NotPaid 1003 | `4805e52f194284e12892ab00611f38aeb45aaee291a9b3e146789992029effe1` #21 drained | 0 | thief |

The same alternation in two more runs:
- earlier run (`out/run2-2026-12-18T13-13-42-072Z.md`): whitehat, thief, thief, whitehat. In trial 3 the claim was
  handed first but applied 15th, and the thief's tx 9th.
- rerun after the review fix (`out/run2-2026-12-18T13-57-52-005Z.md`): thief, thief, whitehat, whitehat, whitehat,
  thief. In trial 1 the claim was handed first and still lost (applied 13th, thief 7th); in trial 4 the thief was
  handed first and lost.

Total: 16 races, whitehat 8, thief 8; the tx handed first won 12.

Honest reading:
- The sealed claim fully stops a **copier** who only resubmits or re-targets the claim.
- It does nothing against a **thief** who lifts the Wasm from the pending claim and runs it for real in the same
  ledger. Whichever tx is applied first wins. Arrival order decides most of the time (12 of 16 here) but not always.
- A real thief sees the claim only after it is flooded, so he is always later. That makes his odds worse than in
  this test, but not zero, and he needs a watcher on the overlay. We did not test whether a pending tx can be seen
  that way; the public RPC has no pending-tx API.
- A drained pool is not frozen today, because the claim that lost the race returns 1003. See design change 1.

### Design rules and changes from round 2

Changes to the card's design:
1. **"Found broken" (1003) must freeze.** In every race the thief won, the claim landed right after the drain with
   code 1003, paid nothing and left the pool open. Freezing on 1003, with no payout or a small watch fee, caps a
   repeatable exploit at one drain. It also turns the card's outcome 3 from "[unit], pays nothing" into a real
   defence. Its risk is the verifier's: a verifier that reads `false` wrongly lets anyone freeze.
2. **`claim_sealed` is the only inline path in the judged build.** Besides stopping copiers, it needs no signature,
   so the Wasm rides once. `claim_inline` (claimant-signed) carries the Wasm twice and tops out below 64 KB; sealed
   works at 100 KB (104,136 B tx, 100.5M instructions, 0.027 XLM). Measured up to 100 KB. The ceiling is near
   128 KB of Wasm (untested): the tx limit is 132,096 B and the contract-size limit 131,072 B. The card's two-transaction flow (commit, then
   claim a ledger later) is confirmed: about 5 s apart on testnet.
3. **A failing pause pays, and says so.** Decided and tested: the pause is a `try_` call. If it fails (the wiring
   changed after `register`), the bounty is still paid, and both `Outcome2::Paid(amount, bps, frozen=false)` and the
   `Claimed` event say so. The register-time `armed`/pauser check makes this rare; the board should show `frozen`.
4. **Registration is bound to the protocol, not to whoever calls first.** `register` needs `handle.admin()`'s auth.
   A Guard handle must be one this Registry deployed (`new_guard`), must target the registered pool, and must be
   `armed()` per the target's own getter. A squatter's own genuine Guard is refused (`NotPauser`); an outside
   contract is refused (`NotGuard`).
   **Review fix (after the evidence run):** an independent review found that `new_guard` accepted any role check,
   so a check such as `is_paused() == true` could make a squatter's Guard read as armed once a pool was paused.
   The Guard constructor now refuses a check that does not ask about this Guard (`WeakRoleCheck`). Allowed:
   `IsSelf` with no arguments (a getter that returns the stored role holder), or `IsTrue` with `__self` among the
   arguments (e.g. `has_role(__self, …)`). Test: `e4_forged_role_check_is_refused`. The Guards in the evidence run
   all use allowed shapes (`pauser()`, `get_emergency_manager()`), so their results stand. A full rerun on the
   fixed code (`out/last-run.log`, `out/run2-2026-12-18T13-57-52-005Z.md`) was green: 48/48, 30/30, 40/40.
   **Residual:** `IsTrue` is only as honest as the target's query. A target function that ignores the named address
   and returns `true` would still be forgeable. For production, keep a short list of vetted check shapes per
   protocol, or also require the target admin's signature where the target exposes an admin getter.
5. **Escrow is locked by notice, not forever.** `request_withdraw`, then `withdraw` once `notice_ledgers` (≥ 2 in
   the spike; days in a real deployment) have passed. Claims keep paying during the notice. After a paid claim the
   rest comes back at once.
6. **Loss sizing works, but the reading is the protocol's.** The verifier now returns `Reading { ok, value }`. An
   invariant break that `value` does not see gets 1006 and pays nothing. A protocol must make `value` the thing it
   loses.
7. **The real-protocol story leads with DeFindex** (narrow emergency role, done on testnet). Aquarius has the
   cleanest halt-only role, but its source repository is gone and it was not tried. Blend gives the Guard full
   admin. OZ Pausable depends on each contract's wiring.
8. **DemoKit costs about 0.34 XLM per visitor pool**, mostly rent: two new instances and the 30-day TTL extension
   on the registration. For a public site with Friendbot keys that is affordable (Friendbot gives 10,000 XLM). A
   shorter TTL on demo registrations would cut it.
9. **Client rules carried over from round 1 still hold.** Every claim padded its write bytes: e.g. 1,304 simulated
   + 1,660 padded on `claim_sealed`. Without the pad, round 1's T3 failure reproduced on-chain again
   (`c70472c65e8c86e42452c9eeb085103392c5f1e09f6b76089d6031b1dda6d742`).

### What was added in round 2

| Path | What |
|---|---|
| `crates/iface/src/lib.rs` (end) | Code table, `decode_loss` / `encode_loss` / `loss_bps` / `payout`, `Reading`, `Outcome2`, handle and Guard types |
| `contracts/sandbox2` | Measures loss from `Reading`, fails with the computed code; same `try_` rules as round 1 |
| `contracts/registry2` | Loss-sized settle, admin-bound `register`, pauser/armed check, `new_guard`, notice withdrawal, failing-pause semantics, `commit` / `claim_sealed` / `commitment` |
| `contracts/guard` | Fixed freeze call list (Registry only), `forward` (owner only), `armed()` from the target's own getter, `__self` substitution |
| `contracts/demokit` | One-tx pool + Guard + deposit + registration |
| `contracts/reading-verifier`, `contracts/floor-verifier` | Solvency reading for our pool; declared tripwire for the DeFindex drill |
| `contracts/exploit-skim`, `contracts/exploit-vault`, `contracts/runner` | 5% exploit; DeFindex drill "exploit" (own-deposit withdrawal); real, unsandboxed run of a Wasm (thief and twin) |
| `contracts/sandbox-fake` | Test-only: fails with any code, as Sandbox, exploit or verifier |
| `crates/bg-tests/src/test2.rs`, `prop.rs` | 22 Wasm-level tests and 8 property tests (with round 1's 18: 48; 46 at the evidence run, before the review fix) |
| `scripts/lib.ts`, `scripts/demo2.ts` | Shared client (round 1 now uses it too, still 30/30); round-2 scenario with sections |
| `run.sh`, `LICENSE`, `.nvmrc`, `scripts/package.json` | Fails loudly, checks versions, runs both rounds; MIT; Node ≥ 22.18 |

### Still not tested

- Freezing on 1003 (design change 1) is not implemented.
- A real Aquarius or Blend pool behind a Guard. The OZ Pausable example on testnet.
- Mempool visibility: whether a thief can see a pending claim before it is applied, and how fast.
- Fee bidding or surge pricing as a lever on in-ledger order.
- Registration TTL and rent over weeks; TTL extension of shared contracts for the judging window.
- A verifier conformance kit (a weak verifier that trusts a pool-supplied number).

---

## Round 3 evidence (2026-12-20)

Goal: the three round-3 questions from `research/bg/competition-r3.md` (D1 a real exploit against real protocol code,
D2 freeze first, D3 a per-protocol kit with code pins) and the attack-suite table. Everything below comes from one
full `./run.sh` (Comet fetch and build, contract build, 76/76 unit, property and attack tests, round 1 30/30,
round 2 40/40, round 3 39/39, attack table all PASS): `out/run-all-2026-12-20T00-08.log` and
`out/run3-2026-12-20T00-37-28-925Z.md` (every step, resources and hash). Explorer links:
`https://stellar.expert/explorer/testnet/tx/<hash>`. The fast mode (`FAST=1 ./run.sh`: all unit tests, round 3 on
testnet with 3 races) is described under "How to rerun (round 3)".

Round-3 contracts (testnet): Registry3 (owner's kit) `CBIXTIOMU42ZG2Q3A22MXEXL7B7BS4PP4APPGTPTGUKJ4UB72KZ2LHJO`,
Sandbox3 `CBLVJPQDUTIXH3D7OBIWWPVKBM2R2SWSKLIBX7GO56MAPHB3D5B3FPWS`, KitFactory
`CC67J3AOTGKX2FET2CZXELMW6XFVCUPIILZ5HG2WSGWFLS4Y62VAH36I`, Launcher
`CDDKA72RG5EHFXTS3NQASYZZLWYDITPK4GPW37QYOQGDM7623FDQGOZV`, CometKit
`CD5XQHFEQTSFNQTORVVNCW2ZXMZY7KZOQ56W4NFOR5QMAA23WPC3GTKL`, Runner
`CA3WGB6D24JMMQLKXC3K4AJZRM3LN3PJUD2NOLVNB4YTT64BELIM4SRR`. Test tokens (classic assets issued by bg-owner, wrapped
as SACs): TUSDC `CA7CIRFXARMNYA4ZVZQFMDH4PAK56GAD62SE6WIODHUUQOAJTCD7U5T5`, TBLND
`CDRSLQMI32TL534XC4UKVNFOIKB54S4DNIPC7YSMHXU7IFUJZUUHFTDE`. Comet Wasm on testnet: sha256
`d851d8f9b0e4a7cdf9b2fe237b4087eaab33b744ce8d59039c87dd6fda8c9e02`. All other IDs are in the run file's `Contracts`
block.

### Summary table

| # | Item | Result | Key evidence (tx hashes) |
|---|---|---|---|
| D1 | Comet replay (same-token swap, 25 Aug 2026) | **GO** | Comet built from its own repository at the exploited commit `ef4cbfad` by `scripts/fetch-comet.sh` (never copied into this tree). Our exploit Wasm (`contracts/exploit-comet`, 2,772 B): one self-swap at the 1/3 cap, two buys of B at the 1/3 cap of the shrunken A record, `gulp(A)`, sell all B; two rounds. **Unprotected twin T** (`CAURKEKQ3FRHDFFYHOMHOVLOYLNICA4MH2I62QQETUSDQ7ZJTXY7ERAP`), run for real by the thief: **TUSDC 1,000 → 885.44 (−114.56), thief +114.56** (`4580694a2fada11b6c61ca30da69affa8f1cbfefb1aef6c45df8a6cff8c0febc`, 37.4M instructions). **Protected P** (`CCN3OCZ4KVKLVPFTGI6XYZDB2CVVLLICKYVMUUNIM2VNKIL2IJXQ37K6`), Guard is Comet's controller (`set_controller` `e96a67068ca0dbd8f34a3665b5853d0ac7fe05df10f0bdfd3fb0b4eb63d787e3`), registered (`be10b01555f73b1574b287b7be557b99bf9a543b6a4a12d4082f30399afc9ecd`). Sealed claim (commit `6d7243fb8ed898ea97fe906d8629aa28689b1cc74fc98def5dd4f8a6b6d8f4eb`, claim `2f6c395bad9e929624690da14083eb4bb6af3242faf0649a4057bf65106e3448`): **`Paid(12.05 XLM, 241 bps, frozen)`**; loss measured in the erased frame as 241 bps of LP value per share; P still holds 1,000 TUSDC and 100,000 TBLND; frozen through Comet's own `set_freeze_status` (a swap now fails `Error(Contract, #14)` ErrFreezeOnlyWithdrawals). The same exploit run for real against P afterwards: refused, #14. An LP exits 10% from the frozen pool (`b4cedb0688b7b735a6fb480e06f38a2f379640affa27d17c904784360bf1c504`). Unit: the exploit fitted to the 04:08:19 UTC mainnet round reproduces it within 0.08% per swap and 0.95% net (`d1_one_round_matches_mainnet_round`). Guard role: below. |
| D2 | Freeze first | **GO** | `arm(finder, pool, commitment)` takes a 5 XLM bond and freezes at once (`fa18ebceea43ba4597584adb8bede4387c7479069b2ce63bc0d7d72cc99bd121`). `claim_armed` makes the Sandbox thaw the pool **only inside the rolled-back frame**, run the exploit, measure, refreeze, and fail with the verdict. Proven: paid, bond back to the finder, pool stays frozen. **16 races, the thief's real run simulated and signed before the arm: whitehat 16, thief 0** (table below; 15 of 16 in the same ledger, the thief applied first in 10, once a whole ledger early, and still failed). Not proven (harmless Wasm): `NotPaid(1002)`, bond to the protocol, pool unfrozen (`e78d8a09ff754800182e61f794e0d144cc81cc62b10130bf9fd4c941cccc0e45`). Never revealed: anyone calls `expire` after the 6-ledger window, bond to the protocol, unfrozen (`18308c3fabc9524c3dc74a6d1102257b3d2f727a3a705c59047cdd199ebad0a2`). Unit: a second arm is refused (#21), withdraw while armed is refused (#21), re-arm cooldown (#23), a late claim after expiry (#24), `thaw` callable only by the Sandbox, and the Sandbox's `run_armed` called directly changes nothing. |
| D3 | Per-protocol kit, code pins, SAC-only | **GO** | `KitFactory.deploy_kit(protocol)` deploys one Registry + Sandbox per protocol (owner `bc7fcc66924a4ea73f84396c5fdfff4541376cf943ef2fcbaa8652cf2de54178`, alice `9d3573ee26fa26151897c312eb9a913f6d95a97a1b71fb2dfd3720885294a869`); each Registry deploys its own Guards. `register` pins the verifier, pool and Guard code hashes with `Address::executable()`. A verifier deployed through a **Protocol 28 executable reference** (`RefPublisher`, `executable_refs().set`) was repointed to an always-OK verifier with no call on the verifier at all (`25433677eef2d0aff7b9906288063aea9767c1aedcc935d78db5367a9f4e3171`): `pins_ok` turns false and the next claim gets **`NotPaid(1009)` PinChanged**, registration marked `changed_at` (`1f92f942920202330ed4f6e880fa4bf1bf80f94395ed21057faee2123c7f979a`). A Wasm SEP-41 token (Comet's LP share) as bounty: refused, `NotSac` (#15). Unit: arm after a pin change (#26), withdraw held for the notice period counted from the change (#27), a Guard from another protocol's kit (#6), `deploy_kit` for someone else (#17). P28 answer: below. |
| A | Attack suite (11 rows) | **11/11 PASS**, 2 holes fixed | Table below. Holes found in round 2's Registry and fixed in Registry3: u32 overflow in `notice_ledgers` (row 8) and 1-bp griefing (row 9). On-chain rows: budget burner (`87dea1d38373a9d4f643638dcedc2693787a958795a4fcff7e68d3a0c1034012`) and unpadded write bytes (`2eba8fd07dfa389794697468710149f6652e0a0575ef257df84e906065716298`). CoinFabrik Scout 0.3.19 ran on six contracts: 0 true positives (triage below). `cargo clippy`: 0 warnings in round-3 code; `cargo fmt` clean. |

### D1: what the Guard holds on a Comet pool

The Guard is the pool's **controller**. In Comet at `ef4cbfad` the controller can call exactly two functions:
`set_freeze_status(bool)` and `set_controller(address)`. Comet has no upgrade function, no fee switch and no
controller path to funds. `init` mints the first LP shares to whoever is controller at init (CometKit inits as
itself, then hands the LP to the owner and the controller to the Guard in the same transaction).

Through the Guard (`contracts/guard3`) those powers are split:

| Who | Can do | Cannot do |
|---|---|---|
| Registry (on a proven claim, or `arm`) | `set_freeze_status(true)`, the fixed freeze list given at `new_guard` | unfreeze, hand over the controller, any other call |
| Sandbox (only inside `run_armed`, which always fails and rolls back) | `thaw` = `set_freeze_status(false)`, then `refreeze` | make a thaw outlast the erased frame |
| Owner (protocol) | `forward` any call: unfreeze after a payout, `set_controller` back to itself (revoke; `armed()` turns false and claims fail `NotArmed`) | call `pause` / `thaw` directly |

A frozen Comet pool refuses `swap_exact_amount_in/out`, `join_pool` and both `dep_*` calls (#14), and still allows
`exit_pool`, both `wdr_*` calls and `gulp`, so LPs can always leave. Not checked: who holds the controller on the
mainnet Comet pools today.

### D1: Comet build provenance

Comet pins soroban-sdk 20.5.0, whose `soroban-env-common` pins `ethnum = 1.5.0`, which no longer compiles on current
rustc (E0512). The mainnet pool's Wasm metadata says rustc 1.77.2 and sdk 20.5.0, so `scripts/fetch-comet.sh` builds
with `cargo +1.77.2 build --locked` (the repository's own lockfile) and then `stellar contract optimize`. Result:
28,994 B, sha256 `d851d8f9…8c9e02`, reproducible across runs. The mainnet pool `CAS3FL…VEAM` Wasm (fetched from the
public mainnet RPC) is 29,046 B with the same exported functions, but not byte-identical (likely a different
optimizer). Pool parameters on testnet are ours (20/80, 1,000 TUSDC / 100,000 TBLND, 0.3% fee); the mainnet-round fit
is a unit test against the same Wasm.

### D2: the 16 races (canonical run)

Each race: a fresh pool from CometKit; the thief's `runner.run(exploit_comet, pool)` simulated and signed **before**
the arm (the strongest thief: valid footprint, no simulation after the freeze); arm; one ledger later both
transactions handed to the RPC, alternating which goes first.

| trial | sent first | claim_armed (ledger#order) | thief (ledger#order) | winner |
|---|---|---|---|---|
| 1 | claim | `1f320efb47…` L6340557#19 | `04efcf673e…` L6340557#16 | whitehat |
| 2 | thief | `9c7dcf02b2…` L6340564#18 | `44d974a7c9…` L6340564#20 | whitehat |
| 3 | claim | `ab983e2df7…` L6340570#19 | `0f56f0d630…` L6340570#7 | whitehat |
| 4 | thief | `d6977257ad…` L6340576#16 | `ec6b1771b7…` L6340575#16 (a ledger before the claim) | whitehat |
| 5–16 | alternating | see `out/run3-2026-12-20T00-37-28-925Z.md` | | whitehat ×12 |

Every claim paid `Paid(12.05 XLM, 241 bps, frozen)`, every thief transaction failed on-chain, every pool kept its
balances and stayed frozen. Round 2's same test without the freeze: whitehat 8, thief 8.

### D3: is this really a Protocol 28 feature?

Partly. `Address::executable()` (host `get_address_executable`) is **Protocol 23**; the pin itself needs nothing
newer. What is Protocol 28 is **executable references** (`executable_refs()`, `ContractExecutable::ExternalRef`,
host `create_external_ref_contract`, `update_current_contract_executable_ref`): a contract can run code that someone
else repoints, with no `upgrade` call on the contract. That is the threat the pin answers, and the test uses it for
real on testnet: `executable()` resolves the reference, so the repoint shows up as a changed hash. Honest pitch:
"pins that still hold under Protocol 28's shared code references", not "built on a Protocol 28 feature".

### Attack suite (`attack/run.sh`)

| Row | Attack | Unit (Wasm-level) | Testnet | Result and rule |
|---|---|---|---|---|
| 1 | Spoofed verdict | PASS 2/2 | - | Exploit or verifier failing with a paying code: `NotPaid(1002)` / `(1004)`; 429-code sweep through a fake Sandbox pays only the formula |
| 2 | Re-entry | PASS 1/1 | - | Exploit re-entering `claim`, `arm`, `withdraw`, `expire`, `commit`, Sandbox `run`/`run_armed`, Guard `thaw`/`pause`/`unpause`, `deploy_kit`: all refused, `NotPaid(1002)`, no state change |
| 3 | Budget burn on-chain | PASS 1/1 | PASS 1/1 | Hand-built footprint, 100M declared instructions: fails whole on-chain, claimant pays 34,296 stroops, escrow and pool untouched (`87dea1d3…`) |
| 4 | Copier race | PASS 3/3 | PASS 21/21 | Copier arming with the whitehat's commitment: the whitehat is paid, the copier only gets his bond back; thief 0/16 on testnet |
| 5 | Squatting | PASS 2/2 | - | Someone else's pool or kit: `NotProtocol` (#17), `NotPauser` (#5), weak role check refused, unsigned register fails |
| 6 | Verifier swap | PASS 2/2 | PASS 6/6 | Pins: `NotPaid(1009)`, see D3 |
| 7 | Notice abuse | PASS 1/1 | - | Claim during the notice period still pays; early withdraw #11; notice 0, 1, 535,681, u32::MAX refused (#9) |
| 8 | u32 overflow in `notice_ledgers` | PASS 2/2 | - | **Hole in Registry2** (notice u32::MAX traps `request_withdraw`, escrow stuck). **Fixed:** notice bounded to 2..535,680 ledgers (~31 days), saturating add |
| 9 | 1-bp griefing | PASS 3/3 | - | **Hole in Registry2** (a 1 bp "loss" paid bounty/10,000 and burned the one-shot registration). **Fixed:** `min_loss_bps` ≥ 10, below it `NotPaid(1007)` with nothing burned or frozen; `MIN_BOUNTY` 1 unit; arm spam costs a bond each plus a cooldown |
| 10 | Auth replay | PASS 1/1 | - | `claim_sealed` / `claim_armed` need no signature (the commitment binds the payee); `arm` needs the finder's |
| 11 | Write-byte under-count | - | PASS 1/1 | Unpadded `claim_armed` fails on-chain (`2eba8fd0…`); padded ones pass (1,784 simulated + 3,248 pad) |

### Scout (CoinFabrik `cargo-scout-audit` 0.3.19)

Installing took four tries (a 25-minute timeout, the `/tmp` tmpfs quota, then a half-installed
`nightly-2025-09-18`); it runs with `TMPDIR` and the build dir on disk. Reports: `out/scout/*.md` and `*.log`.

| Contract | Critical | Medium | Enhancement | Triage |
|---|---|---|---|---|
| registry3 | 2 | 10 | 11 | Criticals: `reg.escrow -= amount` (amount ≤ bounty ≤ escrow by construction) and `now - at` (only reached after `at < now`); `overflow-checks = true` traps either anyway. Mediums: `unwrap` on instance keys set in the constructor; `extend_ttl(MAX_COMMIT_AGE, MAX_COMMIT_AGE)` on a commitment is intended (it must expire); unvalidated `Vec<Call>` in `new_guard` (the owner's own Guard; worth a length cap) |
| guard3 | 0 | 5 | 1 | `push_back` flagged as storage is a local Vec; `unwrap` on constructor keys; dynamic types in instance storage (fixed-size call lists) |
| sandbox3 | 0 | 1 | 1 | `unwrap` on a constructor key |
| kit-factory, cometkit | 1 each | 4, 3 | 2, 1 | `^` flagged as "not exponent": an intended XOR on a salt byte; loop over the pool's token list |
| comet-verifier | 3 | 11 | 2 | Bisection `hi - lo`, `mid - 1` keep `lo ≤ hi`; `n += w` bounded by the weight-sum check (≤ 5) |

All enhancements are "emit an event when storage changes": the real build should emit events on register, arm,
claim, expire and pin change, so watchers need no polling.

### Design rules and changes from round 3

1. **Freeze first is the default claim path where the role can unfreeze.** It turns the race from a coin toss
   (round 2: 8/16) into a rule (16/16): the thief's transaction, even signed before the arm, hits a frozen pool. The
   bond (5 XLM here) prices a false alarm; an unproven claim unfreezes at once and pays the bond to the protocol.
   `register` refuses a bond when the Guard's role cannot unfreeze (`can_unfreeze`), so DeFindex's `rescue` (round
   2) stays on plain `claim_sealed`.
2. **A copier who front-runs the arm gains nothing.** The commitment binds the payee, so an arm with someone else's
   commitment pays that someone; the copier risks his bond.
3. **The verifier must measure value per LP share, not records against holdings.** After the exploit's `gulp`,
   Comet's records equal its holdings again, so a reconciliation check passes on a drained pool. CometVerifier uses
   V = (Π balance^w)^(1/Σw) / supply, which never falls in normal use. It needs a floor set at deploy and a public
   `ratchet`, because fees raise V and a stale floor loosens.
4. **Loss is reported in LP-value bps, and terms must be set in that unit.** An 11.5% drain of the TUSDC side is
   2.41% of LP value: with "full at 10%" it paid 24% of the bounty. Protocols will want `full_at_bps` lower than they
   expect.
5. **Exploit capital is pre-funded at a deterministic address.** The Sandbox has no flash loan; the whitehat funds
   `contractIdFor(launcher, sha256(wasm))` before the claim (2,000 TUSDC here). That is visible on-chain; under
   freeze first it leaks nothing useful, under plain `claim_sealed` it hints at the target. A flash-loan stand-in
   inside the Sandbox is open.
6. **Pin every code hash a verdict depends on** (verifier, pool, Guard). A pin change refuses claims (`1009`), blocks
   new arms, and holds the escrow for the notice period counted from the change. Open choice: whether a pin change
   should instead pay the next valid claim in full.
7. **One kit per protocol.** No shared Registry state across protocols; a Guard from another kit is refused.
8. **SAC-only bounty tokens.** A Wasm token can block or re-enter on transfer; the SAC cannot.
9. **Costs.** CometKit spawn (pool + verifier + Guard + registration in one transaction): 13.9M instructions,
   1.22 XLM, mostly rent. `arm`: 2.4M instructions, 0.11 XLM. `claim_armed`: 48.0M instructions, 0.005 XLM.
   `claim_sealed` on Comet: 46.7M instructions, 0.016 XLM. The exploit itself: 37.4M. Comet claims sit at about 48%
   of the 100M instruction limit, so larger exploits need the inline size limits from round 2 in mind.
10. **The owner can still unfreeze during an arm** with `forward`. That only lets a thief into the owner's own pool,
    so it is left in, but a UI should warn.

### What was added in round 3

| Path | What |
|---|---|
| `scripts/fetch-comet.sh` | Clones Comet at `ef4cbfad` into `.cache/` (git-ignored), builds with rustc 1.77.2 and the repo's lockfile, optimizes |
| `contracts/registry3` | Terms with floor, bond and arm window; SAC check; pins; `arm` / `claim_armed` / `expire`; bounded notice; codes 1007 and 1009 |
| `contracts/sandbox3`, `contracts/guard3` | `run_armed` (thaw, run, measure, refreeze, fail); Guard with Registry-only pause, Sandbox-only thaw, owner `forward` |
| `contracts/kit-factory`, `contracts/cometkit` | One kit per protocol; one-transaction Comet pool + verifier + Guard + registration |
| `contracts/comet-verifier`, `contracts/exploit-comet` | LP-value-per-share verifier with floor and ratchet; the same-token-swap exploit |
| `contracts/ref-publisher`, `contracts/verifier-ok`, `contracts/exploit-call` | P28 executable references; always-OK verifier for the swap test; test-only re-entry caller |
| `crates/iface/src/lib.rs` (end) | Codes 1007–1009, Comet interface from its published ABI, Sandbox3 and Guard3 interfaces |
| `attack/` | 28 Wasm-level tests (D1 4, D2 6, D3 3, rows 15) and `attack/run.sh` (per-row table, reads the latest testnet run) |
| `scripts/demo3.ts` | Round-3 testnet scenario (sections d1, d2, d3, a; `RACES`) |
| `run.sh`, `rust-toolchain.toml`, `rustfmt.toml` | Round 3, fast mode, attack table; toolchain pinned to 1.100.1; formatting settings |

### How to rerun (round 3)

```
cd spike-bg && ./run.sh                       # everything: rounds 1-3, 16 races (~38 min)
FAST=1 ./run.sh                               # all unit tests + round 3 on testnet with 3 races (8 min, green: run-fast-2026-12-20T00-39.log)
ROUNDS=3 SECTIONS=d1,d3 ./run.sh              # a subset of round 3 (sections d1,d2,d3,a; RACES=n)
attack/run.sh                                 # the attack table alone (unit rows + the latest testnet run)
```

Toolchain: `rust-toolchain.toml` pins rustc 1.100.1 with `wasm32v1-none`; `fetch-comet.sh` overrides it with
`+1.77.2` for Comet only. Other versions as in round 2.

### Still not tested

- Who holds the controller on the mainnet Comet pools, and whether they would hand it to a Guard.
- A flash-loan stand-in inside the Sandbox (exploit capital is pre-funded today).
- Events for watchers; a length cap on Guard call lists.
- Mempool visibility of an `arm` and fee bidding (less important now that the freeze lands first).
