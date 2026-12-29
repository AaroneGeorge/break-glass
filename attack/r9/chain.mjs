// Read-only chain lookups for the run-9 rows (claims audit, links): contract instances, Wasm code entries and token
// balances, by RPC. Nothing is signed or sent.
//
//   echo '{"contracts":["C..."],"wasm":["<hex>"],"balances":[["<token C...>","<holder C...|G...>"]]}' | node attack/r9/chain.mjs
//
// Prints {"contracts":{"C...":true|false},"wasm":{"<hex>":true|false},"balances":{"<token>/<holder>":"<stroops>"|null}}.
// RPC: RPC_URL, else deployments/testnet.json rpcUrl.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(join(root, "sdk", "package.json"));
const { rpc, xdr, Address, Contract, TransactionBuilder, Account, Keypair, scValToNative, nativeToScVal } = require("@stellar/stellar-sdk");

const dep = JSON.parse(readFileSync(join(root, "deployments", "testnet.json"), "utf8"));
const server = new rpc.Server(process.env.RPC_URL || dep.rpcUrl);
const q = JSON.parse(readFileSync(0, "utf8"));
const out = { contracts: {}, wasm: {}, balances: {} };

async function entries(keys) {
  const found = new Set();
  for (let i = 0; i < keys.length; i += 100) {
    const r = await server.getLedgerEntries(...keys.slice(i, i + 100));
    for (const e of r.entries) found.add(e.key.toXDR("base64"));
  }
  return found;
}

const instKey = (id) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(id).toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
  }));
const codeKey = (hex) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hex, "hex") }));

const ck = (q.contracts || []).map((id) => [id, instKey(id)]);
const wk = (q.wasm || []).map((h) => [h, codeKey(h)]);
const found = await entries([...ck, ...wk].map(([, k]) => k));
for (const [id, k] of ck) out.contracts[id] = found.has(k.toXDR("base64"));
for (const [h, k] of wk) out.wasm[h] = found.has(k.toXDR("base64"));

// a balance is a simulated `balance(holder)` call from a throwaway source (simulation needs no funded account)
const src = new Account(Keypair.random().publicKey(), "0");
for (const [token, holder] of q.balances || []) {
  const tx = new TransactionBuilder(src, { fee: "100", networkPassphrase: dep.passphrase })
    .addOperation(new Contract(token).call("balance", nativeToScVal(holder, { type: "address" })))
    .setTimeout(30).build();
  try {
    const sim = await server.simulateTransaction(tx);
    out.balances[`${token}/${holder}`] = rpc.Api.isSimulationSuccess(sim) ? String(scValToNative(sim.result.retval)) : null;
  } catch {
    out.balances[`${token}/${holder}`] = null;
  }
}
console.log(JSON.stringify(out));
