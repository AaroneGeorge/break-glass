# Watching Break Glass with OpenZeppelin Monitor

[OpenZeppelin Monitor](https://github.com/OpenZeppelin/openzeppelin-monitor) supports Stellar (Soroban) contract
events. This folder has a ready config for Stellar testnet that watches:

- the Registries (`contracts.registry`, `oz.registry`, `defindex.registry` in `deployments/testnet.json`): `armed`,
  `claimed`, `disarmed` and `grace_held`;
- every Guard of the deployment (one per pool): `freeze_held`, with `by` the new holder of the freeze (`Arm`, `Owner`,
  `FoundBroken`, `Proven`, `PinChanged`, `Grace`, or `Nobody` when it is lifted).

Each match is POSTed to a webhook. Run with OZ Monitor **v1.7.0** (released 2026-10-22, commit `4565bb1`) against
testnet on 2026-12-26: all five signatures below matched a real ledger and the webhook payloads it sent are in
[`sample-webhook.json`](sample-webhook.json). v1.7.0 needs a small local RPC shim to read today's testnet RPC (see
"Running it").

`cli/bg watch <pool>|--all [--webhook URL]` does the same without OZ Monitor (see the CLI's help).

## Files

| File | What it is |
|---|---|
| `config/networks/stellar_testnet.json` | the network (testnet RPC, passphrase, a poll every minute) |
| `config/monitors/break_glass_registry.json` | the 3 Registries; `Armed`, `Claimed`, `Disarmed`, `GraceHeld` |
| `config/monitors/break_glass_guards.json` | the 36 Guards of the 882d526 deployment (30 Comet pairs, the canonical pair, 3 OZ pairs, the `AccessControl` pair, DeFindex); `FreezeHeld` |
| `config/triggers/break_glass_webhook.json` | two webhook triggers (POST, JSON `{title, body}`), one per monitor |
| `gen-config.mjs` | writes `config/` from `deployments/testnet.json` |
| `rpc-shim.mjs` | a local pass-through to Stellar RPC that adds back the one `getEvents` field v1.7.0 requires |
| `webhook-receiver.mjs` | a local webhook receiver for testing: one JSON line per POST |
| `sample-webhook.json` | the payloads OZ Monitor v1.7.0 POSTed for the test ledgers below |

The contract ids are those of the deployment of 2026-12-26 (commit `882d526`, recorded in `f372827`). **They change on every redeploy**:
run `node docs/monitor/gen-config.mjs [deployments/testnet.json] [webhook URL]` again after one. OZ Monitor reads the
contract specs once at startup, so restart it after a new config.

## Running it

The release binary (no Rust build needed; OZ Monitor is AGPL-3.0, nothing of it is copied here). Its sha256 is the
digest GitHub records for the release asset (`gh api repos/OpenZeppelin/openzeppelin-monitor/releases/assets/665842914 --jq .digest`):

```sh
mkdir ozmon && cd ozmon
curl -sSfLO https://github.com/OpenZeppelin/openzeppelin-monitor/releases/download/v1.7.0/openzeppelin-monitor-v1.7.0-x86_64-unknown-linux-gnu.tar.gz
echo "4b907cedfca06eb724afd854bbdadf960e1bc3aeb61b856b18bb1b1f19ab7ee7  openzeppelin-monitor-v1.7.0-x86_64-unknown-linux-gnu.tar.gz" | sha256sum -c
tar xzf openzeppelin-monitor-v1.7.0-x86_64-unknown-linux-gnu.tar.gz      # one file: openzeppelin-monitor
```

v1.7.0 fails on every ledger against today's testnet RPC (stellar-rpc 30.0.1): `Failed to parse events from
response for method 'getEvents': missing field inSuccessfulContractCall`. The RPC no longer sends that field and
v1.7.0 still requires it. `rpc-shim.mjs` forwards every call to the RPC and adds the field back (as `true`) to each
event of a `getEvents` answer; point the network at it with the third argument of `gen-config.mjs`:

```sh
B=/path/to/break-glass
node $B/docs/monitor/rpc-shim.mjs &                                  # 127.0.0.1:18932 -> soroban-testnet.stellar.org
node $B/docs/monitor/webhook-receiver.mjs hooks.jsonl &              # 127.0.0.1:18931, the default webhook URL
node $B/docs/monitor/gen-config.mjs $B/deployments/testnet.json http://127.0.0.1:18931/hook http://127.0.0.1:18932
cp -r $B/docs/monitor/config .                                       # networks/, monitors/, triggers/
./openzeppelin-monitor --check                                       # validate the config
./openzeppelin-monitor --monitor-path config/monitors/break_glass_registry.json --network stellar_testnet --block <ledger>
./openzeppelin-monitor                                               # or run it: polls every minute
```

(`gen-config.mjs` writes into `docs/monitor/config/`; run it with the shim URL only for your own copy, the committed
config points at the public RPC.) Without the shim, or with a release that parses the current `getEvents`, drop the
third argument. With Docker set `MONITOR_DATA_DIR`, or progress is not kept across restarts. OZ Monitor reads the
contract specs at startup, so restart it after a new config. It logs `Failed to decode topic as UTF-8` for some
events of other contracts in the same ledger; that is harmless.

### Test ledgers

A `--block` run sends real webhook POSTs for that ledger's matches. **Deployment of 2026-12-26 (commit `882d526`)**,
the one in `deployments/testnet.json` today; these ledgers are replaced after the next redeploy:

| Ledger | Monitor | What happened | Matched |
|---|---|---|---|
| 6444802 | registry, guards | pair-5 armed (freeze first) | `Armed`; `FreezeHeld` (by `Arm`) |
| 6444804 | registry, guards | pair-5 claimed: paid 12.05 XLM for a 2.41% loss, the freeze blocks it | `Disarmed` (Proven), `Claimed` (`freeze_blocks` true); `FreezeHeld` (by `Proven`) |
| 6445028 | registry, guards | pair-23 slashed (1002): the freeze became a grace hold | `GraceHeld`, `Disarmed` (Slashed), `Claimed`; `FreezeHeld` (by `Grace`) |

On any deployment, find such ledgers with `cli/bg watch --all --once --from <the deployment's ledger field>`: every
`armed`, `claimed`, `disarmed` and `grace_held` line starts with its ledger.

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
| Registry `claimed` | `Claimed(Address,Address,Vec<Symbol>,U32,U32,I128,Bool,Bool)` | pool, payee, kind, code, loss_bps, paid, frozen, freeze_blocks |
| Registry `disarmed` | `Disarmed(Address,Vec<Symbol>,Address,I128,Bool)` | pool, reason, bond_to, bond, unfrozen |
| Registry `grace_held` | `GraceHeld(Address,U32)` | pool, until |
| Guard `freeze_held` | `FreezeHeld(Address,Vec<Symbol>)` | target, by |

All five matched on testnet with v1.7.0 (the test ledgers above; payloads in `sample-webhook.json`).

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
