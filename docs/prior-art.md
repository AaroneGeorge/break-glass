# Prior art, and what is new

The longer version of the [README](../README.md#prior-art)'s summary.

The base idea is not ours. [HoneyPause](https://github.com/merklejerk/honeypause) (Ethereum, ETHDenver 2024) runs a
whitehat's exploit in a reverted frame, then pauses and pays.
[ProofOfHack](https://github.com/gzeoneth/ProofOfHack) (ETHGlobal Paris 2023) did the same earlier, and
[OpenZeppelin's `Bounty.sol`](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/v1.12.0/contracts/Bounty.sol)
paid a researcher for breaking an invariant on a copy of a contract. On Stellar,
[Veil](https://dorahacks.io/buidl/46240) and [Validus](https://github.com/ola196/validus-protocol) pay when a
zero-knowledge proof of an exploit verifies; going by their pages, nothing runs against the live contract and nothing
is frozen (we did not run them).

Automatic bounties with an emergency halt are older still. [Hydra](https://www.usenix.org/conference/usenixsecurity18/presentation/breindenbach)
(Breidenbach, Daian, Tramèr and Juels, USENIX Security 2018) runs several independently written versions of a
contract side by side (N-of-N-version programming); when they disagree at runtime it pays the bounty automatically and
halts the contract, and its Submarine Commitments hide a bounty claim from those who would race it on-chain. Break Glass
differs in three ways: it needs one implementation and a per-pool verifier, not several versions; it pays by the loss
the submitted exploit causes in a rolled-back run of the live pool, not for any disagreement; and instead of hiding the
claim it freezes the pool first, so a copier sees the attack only once the pool is frozen.

Stopping a protocol by putting up a stake is older too. MakerDAO's
[Emergency Shutdown Module](https://developers.skyeco.com/archive/shutdown/emergency-shutdown/) (now deprecated) let MKR
holders who together deposited a set threshold of MKR shut down the whole protocol; the deposit could not be taken back.
[Drosera](https://github.com/drosera-network) (Ethereum) lets developers write "traps", contracts that watch on-chain
data and trigger on-chain responses through a network of operators. Break Glass differs in what triggers it: a small
deposit from anyone freezes one pool, is tied to a sealed attack with a deadline, and comes back when the attack is
proven.

## How it compares

Three entries in Stellar Hacks: Full Orbit also pay for a proven exploit on Stellar. Each row below says only what that
project's own README says; we read the READMEs on 1 Jan 2027 and ran none of the projects. HoneyPause and ProofOfHack
are the earlier designs above. The Break Glass row cites our own evidence.

| | When the pool freezes | How the exploit is proven | Copiers and front-running | Payout | Testnet evidence |
|---|---|---|---|---|---|
| **Break Glass** | At the arm, before the reveal: a bond and a hash freeze one pool through its own pause role | The revealed exploit runs against the live pool inside a Sandbox frame that always fails, so it is rolled back; only the measured loss survives | The pool is frozen before the attack is public. Measured: finder 16, thief 0 with the arm; 8 and 8 without ([race evidence](../deployments/evidence/race-2026-12-26.json), [testnet evidence](testnet-evidence.md#the-races-runsh---race)) | `bounty × min(loss, full_at) / full_at` from escrow; the bond comes back | [Canonical run](../deployments/canonical.json), [attack report](attack-report.md) |
| **[Decoy](https://github.com/capinhoooo/decoy)** | On a paid claim: the shared CAP-85 tag is repointed to a frozen build, so every pool in the fleet stops swaps and deposits while withdrawals stay open. A permissionless keeper also freezes the fleet after a drain with no claim | The exploit runs for real against a funded decoy pool in the claim; the decoy must fall and no production pool may move. Anonymous claims by a zero-knowledge proof, on a separate fleet | Commit and reveal, first committer per Wasm hash. Its README adds: "A copier who rewrites the Wasm bytes and wins the apply order inside one ledger can still race." | The bounty the protocol sets, paid in the claim transaction | Claim, freeze, patch and refusals on testnet, every transaction in its `proofs/testnet.json` |
| **[Peira](https://github.com/pextacy/peira)** | No freeze step in its README | The arena runs the revealed attack on a fresh copy of the contract, with play money, and checks the sponsor's rule | Seal a fingerprint, strike in a later ledger; once an attack is paid, that bounty closes. Its limits add that a failed strike shows the attack too | The posted reward, in the same transaction, if the rule breaks | Paid strikes on testnet, each linked in its README |
| **[Breachproof](https://github.com/ETIM-PAUL/BreachProof)** | On a paying claim, if the target names the bounty contract as its guardian | A RISC Zero zkVM proof (Groth16) of the exploit, run against a snapshot of the target's ledger state, verified on Soroban | The exploit runs privately and the claim does not publish it (the hunter may publish once the fix is proven or the deadline passes); the payout goes to the hunter named in the proof; duplicate claims are blocked | Scaled by the proven damage, in tiers; the rest returns to the protocol | A real proof verified, the hunter paid, the vault paused (its v1); its README says `main` now carries a v2 built after the hackathon deadline |
| **[HoneyPause](https://github.com/merklejerk/honeypause)** (Ethereum) | In the claim, once the exploit is proven | The exploit runs in a call frame that is reverted, between two checks by the project's verifier | Its README tells the whitehat to send the claim through a private mempool on Ethereum mainnet | The registered bounty, paid by the project's payer contract | A Sepolia deployment; the mainnet address is "TBD" |
| **[ProofOfHack](https://github.com/gzeoneth/ProofOfHack)** (2023) | An emergency action, such as a pause, when the hack condition is met | The payload runs on chain and reverts with "success" or "fail" by the protocol's hack condition | Not discussed as a risk; its README lists a searcher who front-runs a hacker to secure a protocol as a use case | Can include a payout to the whitehat | Goerli transactions, linked in its README |

What only Break Glass does, each point with its evidence:

- **It freezes at the arm, before the reveal.** `Registry.arm` takes a bond and a hash and calls the Guard's pause in
  the same transaction ([architecture](architecture.md)); in the canonical run the arm froze the pool in ledger 6446013
  and the claim came in ledger 6446015 ([canonical.json](../deployments/canonical.json)).
- **It proves inside a rolled-back frame on the live pool.** The Sandbox lifts the freeze, measures, runs the exploit,
  measures again and always fails; only the failure code with the loss survives
  ([README, how it works](../README.md#how-it-works)).
- **The race is measured.** Finder 16, thief 0 with the arm; finder 8, thief 8 as a plain sealed claim
  ([race-2026-12-26.json](../deployments/evidence/race-2026-12-26.json)).

Where others are ahead, as their READMEs describe them:

- **Decoy stops a whole fleet with one call** (a CAP-85 tag repointed to a frozen build); Break Glass freezes one pool
  through that pool's own pause role. Decoy also offers anonymous claims by a zero-knowledge proof and builds on more
  of Stellar's 2026 features (its README lists CAP-85 shared executables, CAP-84 muxed payouts, an ML-DSA owner and the
  BN254 and Poseidon2 host functions).
- **A Breachproof claim does not publish the exploit**; a paid Break Glass claim publishes it, so pools with the same bug that
  are not registered stay exposed.
- **No freeze that anyone can start.** Decoy, Peira and Breachproof freeze, if at all, only on a proven claim (Decoy
  also after a drain). On Break Glass anyone with the deposit can freeze a pool, within the arm budget and at a rising
  price; that is the cost of freezing first
  ([threat model](threat-model.md#griefing-what-a-false-freeze-costs)).

## What we add

What we add, and did not find in Hydra, HoneyPause or ProofOfHack (our search was not exhaustive), is one mechanism:
**freeze first** ([README](../README.md#how-it-works)). The finder freezes the pool before showing the attack, and the freeze is
lifted only inside the sandbox frame.

The rest is evidence and hardening:

- **Evidence: a replay of a real exploit** (Comet, 25 August) against Comet's own code.
- **Hardening: code-hash pins that hold under shared references.** The pin reads `executable()` (added in Protocol 23).
  Protocol 28 executable references let a contract's code change with no call on the contract; the pins are there to
  catch that.
- **Pricing: the payout follows the loss** the submitted exploit causes, up to the bounty. The finder chooses how big
  that exploit is.
