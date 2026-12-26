# bg-verifier-conformance

The Break Glass verifier conformance check, as a library. A verifier is the protocol's safety rule: `reading(pool)`
returns `ok` and a `value`, and the Sandbox pays any fall of `value` inside a claim's frame. Run this check on your
verifier, against your real pool code in a `soroban_sdk` test `Env`, before you register it.

## What it checks

You implement the `Subject` trait for your pool: the `Env`, the pool, the verifier, a list of normal-use steps
(swaps, deposits, withdrawals, joins, exits, donations...) and the real attack. `check(&mut subject,
&Options::default())` runs, in order:

| # | Check | Fails when |
|---|---|---|
| 1 | fresh | the first reading is not `ok`, or its value is not positive |
| 2 | total | a normal-use step fails, or a reading after it fails or reads broken |
| 3 | monotone | normal use lowers `value` by more than 1 bp below the highest earlier reading (the Sandbox would pay it) |
| 4 | bounded | one reading costs more than `Options::max_instructions` (default 10M, 2.5% of a transaction's 400M) |
| 5 | read-only | a reading writes a ledger entry |
| 6 | catches | after the attack runs for real, the reading is not broken, or its value has not fallen |

It returns a `Report` (each check, the instructions of one reading, the value before and after the attack);
`report.all()` is true when all six pass. How to write a verifier that passes: `docs/verifier-template.md`.

## Use it from your own repository

The crate is not on crates.io (`publish = false`); use it as a git dependency. The repository
`github.com/AaroneGeorge/break-glass` becomes public at the hackathon submission; pin a commit:

```toml
[dependencies]
soroban-sdk = "=30.0.0"
# Reading, the shared types and the client traits (your verifier returns bg_iface::Reading)
bg-iface = { git = "https://github.com/AaroneGeorge/break-glass", rev = "<commit>" }

[dev-dependencies]
soroban-sdk = { version = "=30.0.0", features = ["testutils"] }
bg-verifier-conformance = { git = "https://github.com/AaroneGeorge/break-glass", rev = "<commit>" }
```

Both crates need soroban-sdk 30.0.0 exactly, like the Break Glass contracts. Then, in a test:

```rust
use bg_verifier_conformance::{check, Options, Subject};

struct Mine { env: Env, pool: Address, verifier: Address /* and whatever runs your pool */ }
impl Subject for Mine {
    fn env(&self) -> &Env { &self.env }
    fn pool(&self) -> &Address { &self.pool }
    fn verifier(&self) -> &Address { &self.verifier }
    fn steps(&self) -> usize { 8 }
    fn step(&mut self, i: usize) -> bool { /* normal use step i; true if it ran */ true }
    fn attack(&mut self) -> bool { /* the real exploit, for real; true if it ran */ true }
}

let report = check(&mut mine, &Options::default());
assert!(report.all(), "{report:?}");
```

## A worked example outside the workspace

[`examples/own-verifier`](../../examples/own-verifier) is a standalone Cargo project (its own `[workspace]`, not a
member of this repository's workspace): a toy share pool with a planted bug, its own verifier written from the
template, and a test that runs `check` on it (all six pass) and on a weak verifier (fails checks 3 and 6). In the
repository it uses path dependencies; the git form is in its `Cargo.toml` as a comment.

```sh
cd examples/own-verifier && cargo test
```

## In this repository

`crates/tests` runs the check on the two shipped verifiers: `bg-verifier-comet` on a Comet pool
(`crates/tests/src/verifier.rs`) and `bg-verifier-vault` on the OZ vault example (`crates/tests/src/ozvault.rs`),
and shows `test-fixtures/verifier-weak-records` failing checks 3 and 6.
