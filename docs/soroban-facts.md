# Soroban facts found while building Break Glass

Five things that unit tests or the documentation did not tell us. Each one has the test or the testnet transaction
that shows it, and what Break Glass does about it. All observed on testnet and in the test host with
soroban-sdk 30.0.0, stellar CLI 30.0.1 and `@stellar/stellar-sdk` 17.4.0.

"Spike" below means the early prototype of 18 December 2026. Its transactions are history: they show how the network
behaves, not how the final contracts behave. The spike log is [spike/RESULTS.md](spike/RESULTS.md).

## 1. Simulation under-counts write bytes after a rolled-back frame

A claim can pass simulation and then fail on-chain.

The host charges write bytes for every read-write footprint entry that exists at the end of the transaction, changed
or not. In simulation, the rollback of a failed frame drops entries that were first loaded inside that frame, so they
are counted as zero bytes. On-chain the storage map is filled from the footprint, so the same entries count. This is
our reading of `soroban-env-host` 30.0.1 (`e2e_invoke.rs`, lines 315-325 and 1005-1012).

**Shown by:**

- Final code, attack row 11: an unpadded `claim_armed`
  [failed on-chain](https://stellar.expert/explorer/testnet/tx/ea980408f6b556f188900a9d809595b1cd23ed514707d1462c4ff116513abd0c)
  with `operation byte-write resources exceeds amount specified (2784, 1864)`. The same claim, padded,
  [paid](https://stellar.expert/explorer/testnet/tx/69a56894fd52a42a5a0592a200e088905ae0bdc4b71dd7a03514470ae16dd873).
- Offline replay of a captured simulation: `sdk/test/pad.test.ts`, fixture `sdk/test/fixtures/pad-claim-armed.json`.
- Spike: [a failed claim](https://stellar.expert/explorer/testnet/tx/2a68e782e4bf6db654c5ea553b3827300f64dc8f2f75377a11201f72bf2f00e8).

**What we do:** after simulating a claim, the SDK adds to `writeBytes` the XDR size of every existing read-write
footprint entry plus 8 bytes each, and raises the resource fee by 20,000 stroops (`sdk/src/pad.ts`). If you write
your own client, you must do the same. In one live run the pad was larger than the simulated figure: 1,740 bytes
simulated, 3,204 added (`site/smoke-runs/live-2026-12-25T13-21-15-867Z.json`).

Unit tests do not catch this. Only a real network does.

## 2. An auth entry used inside a rolled-back frame stays replayable

When a frame fails, the host also undoes the nonce write. A signed authorization entry that was consumed inside the
frame is therefore still valid until its expiry ledger, and anyone who saw the transaction can use it again outside.

**Shown by (spike only):**

- A claim where an outside account signed inside the frame:
  [b343a823...](https://stellar.expert/explorer/testnet/tx/b343a8230e9bd0387b27c5eca402f50b4203d9e3dcfaef0a0d2c6a2fddf36ab4).
- The same signed entry replayed in a plain `withdraw`, which moved 100 XLM out of a pool:
  [517438d2...](https://stellar.expert/explorer/testnet/tx/517438d2db0afd16425d6515c26fafe5abcbf10a44e897f3daeea6cbf347c84a).

A related point: in simulation (recording mode) the inner `require_auth` is dropped by the same rollback, so such a
claim simulates as "not proven" unless the client builds the entry by hand.

**What we do:** no claim needs an account signature inside the frame. The exploit runs as its own contract address,
and `claim_sealed`, `claim_sealed_at` and `claim_armed` need no signature at all. Tests:
`row10_claims_need_no_signature_inside_the_frame` (`attack/src/rows_b.rs`) and `auth_claims_need_no_signature`
(`crates/tests/src/auth.rs`).

## 3. A signed inline claim carries the Wasm twice

When the claimant signs a call that takes the exploit Wasm as an argument, the bytes appear in the call arguments
and again in the signed authorization entry. This halves the largest exploit that fits.

**Shown by (spike only):** a 64 KB exploit sent through the signed `claim_inline` made a 132,816-byte transaction,
over the 132,096-byte limit; a 100 KB one was rejected with `tx_soroban_invalid`. The unsigned sealed claim carried
a 100 KB exploit in a 104,136-byte transaction using 100.5M instructions:
[8ddffb89...](https://stellar.expert/explorer/testnet/tx/8ddffb895819ee23931abdc3faf6ab1c32a88d984c4cea11e8a4d8233a9dfc3d).

**What we do:** the final Registry has no signed inline claim. `claim_sealed` and `claim_armed` take no signature, so
the Wasm is sent once. A copier cannot redirect them because an earlier commitment binds the payee. We have not
measured the largest exploit the final code accepts.

## 4. A constructor's error code is hidden

If a contract's `__constructor` fails with a contract error, the caller does not get that code. The host turns it into
`Error(Context, InvalidAction)` (`host/lifecycle.rs`, lines 134-147, our reading).

This matters because the Registry pays on a code. An exploit whose constructor fails with a paying code must not be
paid.

**Shown by:**

- `t5_direct_deploy_does_not_leak_constructor_code` (`crates/tests/src/spoofs.rs`): even a sandbox that deploys the
  exploit directly sees no code.
- `row01_constructor_spoof_is_not_paid_inline_or_armed` (`attack/src/rows_a.rs`): the real Sandbox returns 1005
  (deploy failed).

**What we do:** the Sandbox deploys through a separate Launcher with `try_` and reports 1005. You cannot read why an
exploit's constructor failed from the claim result.

## 5. The public testnet RPC keeps about 7 days of history

`getHealth` on `soroban-testnet.stellar.org` reports `ledgerRetentionWindow` 120,960 ledgers, about 7 days
([../site/E0-RESULT.md](../site/E0-RESULT.md)). Older transactions and events cannot be read from that RPC.

**What we do:** the site never depends on RPC history. Its recorded run is a file built into the page. Run reports
are written to `target/runs/` on your machine. A block explorer can still show older transactions.

A second limit on testnet: it is reset from time to time, and entries archive if nobody extends them. See
"If the ids do not resolve" in the [README](../README.md).
