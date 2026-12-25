# Break Glass

Freeze-first bug bounties for Soroban pools. A finder proves an exploit against the live pool inside a frame that
always rolls back; the same transaction freezes the pool and pays a bounty sized by the measured loss.

- Contract API, error codes, events and claim flows: [docs/API.md](docs/API.md)
- Spike history (rounds 1 to 3, testnet evidence): [docs/spike/RESULTS.md](docs/spike/RESULTS.md)

## Build and test

```sh
./scripts/fetch-comet.sh        # builds the Comet pool Wasm (AGPL-3.0, fetched at build time, never committed)
stellar contract build          # all contracts and test fixtures
cargo test                      # tests against the built Wasm, enforcing auth
```

Toolchains: rustc 1.100.1 (`rust-toolchain.toml`), rustc 1.77.2 for Comet only, stellar CLI 30.0.1, Node 22.

## Layout

| Path | What |
|---|---|
| `contracts/` | Registry, Sandbox, Guard, Launcher, KitFactory, CometKit, verifiers |
| `crates/iface` | Shared types, the code table, payout maths |
| `crates/testkit`, `crates/tests` | Test world (enforcing auth) and contract tests |
| `test-fixtures/` | Exploits, spoofs and pools used only by tests and the demo |
| `bindings/` | Generated TypeScript bindings (`scripts/gen-bindings.sh`) |
| `scripts/`, `deployments/` | Testnet deploy and the recorded deployment |

## Licence

MIT. Comet (CometDEX/comet-contracts-v1) is AGPL-3.0 and is only fetched and built locally by `scripts/fetch-comet.sh`.
