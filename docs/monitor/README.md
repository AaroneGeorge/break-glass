# Watching Break Glass with OpenZeppelin Monitor

[OpenZeppelin Monitor](https://github.com/OpenZeppelin/openzeppelin-monitor) supports Stellar (Soroban) contract
events. This folder has a ready config for Stellar testnet that watches:

- the Registries (`contracts.registry`, `oz.registry`, `defindex.registry` in `deployments/testnet.json`): `armed`,
  `claimed`, `disarmed` and `grace_held`;
- every Guard of the deployment (one per pool): `freeze_held`, with `by` the new holder of the freeze (`Arm`, `Owner`,
  `FoundBroken`, `Proven`, `PinChanged`, `Grace`, or `Nobody` when it is lifted).

Each match is POSTed to a webhook. Checked against OZ Monitor **v1.7.0** (released 2026-10-22, commit `4565bb1`).
The config has not been run against a live OZ Monitor: the event signatures below are worked out from its source.

`cli/bg watch <pool>|--all [--webhook URL]` does the same without OZ Monitor (see the CLI's help).

## Files

| File | What it is |
|---|---|
| `config/networks/stellar_testnet.json` | the network (testnet RPC, passphrase, a poll every minute) |
| `config/monitors/break_glass_registry.json` | the 3 Registries; `Armed`, `Claimed`, `Disarmed`, `GraceHeld` |
| `config/monitors/break_glass_guards.json` | the 36 Guards of the c9851d9 deployment (30 Comet pairs, the canonical pair, 3 OZ pairs, the `AccessControl` pair, DeFindex); `FreezeHeld` |
| `config/triggers/break_glass_webhook.json` | two webhook triggers (POST, JSON `{title, body}`), one per monitor |
| `gen-config.mjs` | writes `config/` from `deployments/testnet.json` |

The contract ids are those of the deployment of 2026-12-25 (commit `c9851d9`, recorded in `abbf2c6`). **They change on every redeploy**:
run `node docs/monitor/gen-config.mjs [deployments/testnet.json] [webhook URL]` again after one. OZ Monitor reads the
contract specs once at startup, so restart it after a new config.

## Running it

```sh
git clone --branch v1.7.0 https://github.com/OpenZeppelin/openzeppelin-monitor && cd openzeppelin-monitor
cp -r /path/to/break-glass/docs/monitor/config/* config/   # networks/, monitors/, triggers/
cargo run --release -- --check                             # validate the config (Rust 1.90+)
cargo run --release                                        # or: docker compose up -d (mounts ./config)
```

With Docker set `MONITOR_DATA_DIR`, or progress is not kept across restarts. To test a monitor on one ledger:
`cargo run --release -- --monitor-path config/monitors/break_glass_registry.json --network stellar_testnet --block <ledger>`
(for example 6441714, the arm of pair-28, and 6441716, its claim). OZ Monitor is AGPL-3.0; nothing of it is copied
here.

## No contract spec needed in the config

The monitors list addresses only. OZ Monitor downloads each contract's Wasm from the RPC and reads its spec
(`src/services/blockchain/clients/stellar/client.rs:643-717`); our contracts are built with `#[contractevent]`, so
the spec names every event and its fields. To see the spec yourself:
`stellar contract info interface --network testnet --contract-id <C...> --output json-formatted`.
To pin it instead, add `"contract_spec": [ ...the event_v0 entries of that output... ]` to an address; it then
replaces the downloaded one (`src/bootstrap/mod.rs:288-350`).

## How the signatures are formed

For each event (`src/services/filter/filters/stellar/filter.rs:545-784`): topic 0 is matched against the spec's
`prefix_topics` (`"armed"`); the name in the signature is the spec's event name (the struct's, `Armed`); then come
the types of the remaining topics, then the data map's fields in spec order, each typed from its value
(`helpers.rs:280-330`, `1240-1290`). A unit enum (`DisarmReason`, `ClaimKind`, `FrozenBy`) is a vector of one
symbol, so its type is `Vec<Symbol>`; `BytesN<32>` is `Bytes32`.

| Event | Signature | Argument names |
|---|---|---|
| Registry `armed` | `Armed(Address,Address,Bytes32,U32,I128)` | pool, finder, hash, until, bond |
| Registry `claimed` | `Claimed(Address,Address,Vec<Symbol>,U32,U32,I128,Bool)` | pool, payee, kind, code, loss_bps, paid, frozen |
| Registry `disarmed` | `Disarmed(Address,Vec<Symbol>,Address,I128,Bool)` | pool, reason, bond_to, bond, unfrozen |
| Registry `grace_held` | `GraceHeld(Address,U32)` | pool, until |
| Guard `freeze_held` | `FreezeHeld(Address,Vec<Symbol>)` | target, by |

`GraceHeld` and `FrozenBy::Grace` come with the next deployment (grace holds); until then that condition matches
nothing. Its signature assumes the event is `struct GraceHeld { #[topic] pool: Address, until: u32 }`.

## Limits found in v1.7.0

- A condition without an `expression` matches but passes no arguments to the message
  (`filter.rs:525-531`), so each condition has an always-true one (`bond >= 0`, `target != ''`).
- `Bytes32` values (the arm's `hash`) cannot be used in an expression: the evaluator has no such type and the
  condition never matches (`evaluator.rs:569-577`; fixed by the open PR
  [#557](https://github.com/OpenZeppelin/openzeppelin-monitor/pull/557)). They still print in messages.
- Message variables use the spec's names (`${events.0.args.pool}`, `${events.0.args.target}`;
  `src/services/filter/filter_match.rs:198-219`), so the Registry and the Guard monitors have a trigger each.
- Anyone can publish an event called `freeze_held`; listing the Guards' addresses is what keeps the monitor to ours
  (`cli/bg watch` checks the Guard against the pool's registration for the same reason).
- New pairs or a redeploy mean new Guard addresses: regenerate and restart.
