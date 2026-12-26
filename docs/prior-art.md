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
