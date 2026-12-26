// Writes docs/monitor/config/ (OpenZeppelin Monitor config for Break Glass on Stellar testnet) from
// deployments/testnet.json. The contract ids change on every redeploy: run this again after one.
//   node docs/monitor/gen-config.mjs [deployments/testnet.json] [webhook URL] [RPC URL]
// The RPC URL defaults to the deployment's; give the local rpc-shim.mjs (http://127.0.0.1:18932) for OZ Monitor
// v1.7.0, which cannot parse today's Stellar RPC getEvents responses without it (README.md, "Running it").
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const d = JSON.parse(readFileSync(process.argv[2] ?? join(here, "../../deployments/testnet.json"), "utf8"));
const hook = process.argv[3] ?? "http://127.0.0.1:18931/hook";
const out = join(here, "config");
const write = (p, v) => {
  mkdirSync(dirname(join(out, p)), { recursive: true });
  writeFileSync(join(out, p), JSON.stringify(v, null, 2) + "\n");
};

write("networks/stellar_testnet.json", {
  network_type: "Stellar",
  slug: "stellar_testnet",
  name: "Stellar Testnet",
  rpc_urls: [{ type_: "rpc", url: { type: "plain", value: process.argv[4] ?? d.rpcUrl ?? "https://soroban-testnet.stellar.org" }, weight: 100 }],
  network_passphrase: d.passphrase ?? "Test SDF Network ; September 2015",
  block_time_ms: 5000,
  confirmation_blocks: 1,
  cron_schedule: "0 */1 * * * *",
  max_past_blocks: 20,
  store_blocks: false,
});

// Signatures as OZ Monitor builds them for a #[contractevent] (src/services/filter/filters/stellar/filter.rs
// decode_events): the spec's event name, then the topic types, then the data fields in spec order, each typed from
// its value (a unit enum such as DisarmReason is a Vec of one Symbol). Every condition has an always-true
// expression: without one OZ Monitor matches the event but leaves events.N.args empty.
const registries = [...new Set([d.contracts.registry, d.oz?.registry, d.defindex?.registry].filter(Boolean))];
write("monitors/break_glass_registry.json", {
  name: "Break Glass Registry",
  paused: false,
  networks: ["stellar_testnet"],
  addresses: registries.map((address) => ({ address })),
  match_conditions: {
    functions: [],
    events: [
      { signature: "Armed(Address,Address,Bytes32,U32,I128)", expression: "bond >= 0" },
      { signature: "Claimed(Address,Address,Vec<Symbol>,U32,U32,I128,Bool,Bool)", expression: "paid >= 0" },
      { signature: "Disarmed(Address,Vec<Symbol>,Address,I128,Bool)", expression: "bond >= 0" },
      { signature: "GraceHeld(Address,U32)", expression: "until >= 0" },
    ],
    transactions: [{ status: "Success", expression: null }],
  },
  trigger_conditions: [],
  triggers: ["break_glass_registry_webhook"],
});

const guards = [...new Set([...d.pairs, ...(d.canonical ? [d.canonical] : []), ...(d.oz?.pairs ?? []), ...(d.oz?.rolePairs ?? [])].map((p) => p.guard).concat(d.defindex?.guard ?? []).filter(Boolean))];
write("monitors/break_glass_guards.json", {
  name: "Break Glass Guards",
  paused: false,
  networks: ["stellar_testnet"],
  addresses: guards.map((address) => ({ address })),
  match_conditions: {
    functions: [],
    events: [{ signature: "FreezeHeld(Address,Vec<Symbol>)", expression: "target != ''" }],
    transactions: [{ status: "Success", expression: null }],
  },
  trigger_conditions: [],
  triggers: ["break_glass_guard_webhook"],
});

// Arguments reach the message by their spec names (src/services/filter/filter_match.rs): the Registry's events name
// the pool `pool`, the Guard's FreezeHeld names it `target`.
const webhook = (name, pool) => ({
  name,
  trigger_type: "webhook",
  config: {
    url: { type: "plain", value: hook },
    method: "POST",
    headers: { "Content-Type": "application/json" },
    message: {
      title: "${monitor.name}: ${events.0.signature}",
      body: `\${events.0.signature} on pool \${events.0.args.${pool}} | https://stellar.expert/explorer/testnet/tx/\${transaction.hash}\n\n\${events}`,
    },
  },
});
write("triggers/break_glass_webhook.json", {
  break_glass_registry_webhook: webhook("Break Glass Registry event webhook", "pool"),
  break_glass_guard_webhook: webhook("Break Glass Guard freeze_held webhook", "target"),
});
console.log(`wrote ${out}: ${registries.length} registries, ${guards.length} guards (deployment ${d.date ?? "?"}, commit ${d.commit ?? "?"})`);
