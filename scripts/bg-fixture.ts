// Capture the write-byte pad fixture (sdk/test/fixtures/pad-claim-armed.json) from testnet: a real claim_armed
// simulation, the read-write footprint's entries at that moment, the pad padWriteBytes computed, and what
// happened on-chain to the same claim sent unpadded (it must fail) and padded (it must pass). The SDK's unit test
// replays the pad offline from this file. Run after run.sh (it reuses the stack of the newest target/runs file):
//   node sdk/dist/scripts/bg-fixture.js
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rpc } from "@stellar/stellar-sdk";
import { BreakGlass, keyId } from "../sdk/src/index.js";
import { Book, demoTerms, identity, readWasm, repoRoot, spawnProtected, wasmSource, writeJson, type Stack } from "../sdk/src/node/index.js";
import { get } from "../sdk/src/util.js";

async function main() {
  const root = repoRoot();
  const runs = readdirSync(join(root, "target/runs")).filter((f) => f.endsWith(".json")).sort();
  if (!runs.length) throw new Error("no target/runs/*.json: run ./run.sh first");
  const s: Stack = JSON.parse(readFileSync(join(root, "target/runs", runs.at(-1)!), "utf8")).stack;
  const bg = new BreakGlass({ registry: s.registry, viewSource: s.owner });
  const [owner, finder] = [identity("bg-owner"), identity("bg-alice")];
  const wasm = readWasm(wasmSource(root), "exploit_comet");
  const book = new Book();
  const p = await spawnProtected(bg, s, owner, demoTerms(), book, "fx.1");
  const armed = await bg.arm(finder, { pool: p.pool, payee: finder.publicKey(), wasm });
  book.add("fx.2", "finder", "arm", armed);
  await bg.waitForLedger(armed.ledger! + 1);
  const op = bg.op(bg.registryClient(), "claim_armed", { payee: finder.publicKey(), pool: p.pool, wasm, salt: armed.salt });

  // The simulation and the entries padWriteBytes reads, captured before anything is sent.
  const sim = await bg.simulate(finder.publicKey(), op);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  const dataXdr = sim.transactionData.build().toXDR("base64");
  const rw = get(get(get(sim.transactionData.build(), "resources"), "footprint"), "readWrite");
  const found = await bg.server.getLedgerEntries(...rw);
  const entries = found.entries.map((e) => ({ key: keyId(e.key), val: e.val.toXDR("base64") }));

  const unpadded = await bg.submit(await bg.prepare(finder, op, { pad: false }));
  book.add("fx.3", "finder", "claim_armed WITHOUT the pad (must fail on-chain)", unpadded, false);
  const padded = await bg.submit(await bg.prepare(finder, op, { pad: true }));
  book.add("fx.4", "finder", "claim_armed with the pad", padded);

  writeJson(join(root, "sdk/test/fixtures/pad-claim-armed.json"), {
    about: "A real claim_armed simulation on testnet and its read-write entries; padWriteBytes replays offline from this. Captured by scripts/bg-fixture.ts.",
    date: new Date().toISOString(),
    registry: s.registry,
    pool: p.pool,
    simulation: { transactionData: dataXdr, minResourceFee: sim.minResourceFee, latestLedger: sim.latestLedger },
    readWriteKeys: rw.length,
    entries,
    padded: { pad: padded.pad, hash: padded.hash, ok: padded.ok },
    unpadded: { hash: unpadded.hash, ok: unpadded.ok, error: unpadded.error },
  });
  console.log(`fixture written: sim ${padded.pad?.simWriteBytes} B + pad ${padded.pad?.pad} B; unpadded ${unpadded.error}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
