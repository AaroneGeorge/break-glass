// The DeFindex drill: an unmodified DeFindex vault, created through DeFindex's own permissionless testnet factory,
// with our Guard as its EmergencyManager. DeFindex has no bug here: the verifier is a declared tripwire ("the
// vault holds at least 105 XLM") and the "exploit" withdraws its own 10 XLM deposit. What is real is the freeze
// path through the vault's own role and code: the Guard calls the vault's `rescue(strategy, guard)`, which pauses
// the strategy; deposits and withdrawals keep working.
import { Contract, Keypair, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, type TxResult } from "../client.js";
import { scAddress, scBool, scI128, scSymbol, scU32, scVec, randomBytes } from "../util.js";
import { Book, deployContract, XLM, type Stack } from "./stack.js";

/** DeFindex testnet (paltalabs/defindex public/testnet.contracts.json at a0fcabf; re-checked live 2026-12-25). */
export const DEFINDEX = {
  factory: "CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32",
  strategy: "CDVLOSPJPQOTB6ZCWO5VSGTOLGMKTXSFWYTUP572GTPNOWX4F76X3HPM",
  router: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
};
export const DRILL = { depositXlm: 100, exploitXlm: 10, floorXlm: 105, bountyXlm: 20 };

const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: scSymbol(k), val: fields[k] })));
const str = (s: string) => xdr.ScVal.scvString(s);

export type Drill = { factory: string; strategy: string; router: string; vault: string; guard: string; floorVerifier: string; exploit: string; registry: string; sandbox: string; bountyXlm: number; floorXlm: number; depositXlm: number };

/** Is DeFindex's factory (and the XLM strategy) still on testnet? */
export async function defindexAlive(bg: BreakGlass): Promise<boolean> {
  return !!(await bg.wasmHashOf(DEFINDEX.factory)) && !!(await bg.wasmHashOf(DEFINDEX.strategy));
}

/**
 * Set the drill up on a kit of its own (protocol = `owner`): vault, deposit, Guard, role handover, tripwire
 * verifier, the drill exploit with its 10 XLM deposit, and the registration (bond 0: `rescue` cannot be undone
 * by the Guard, so arming is off and the claim is a plain sealed claim by address).
 */
export async function setupDrill(bg: BreakGlass, s: Stack, owner: Keypair, finder: Keypair, hashes: { floor: string; exploit: string }, book: Book, docHash?: Uint8Array): Promise<Drill> {
  const kit = book.add("dfx.1", "owner", "factory.deploy_kit(owner) for the DeFindex drill", await bg.invoke(owner, bg.kitFactoryClient(s.factory), "deploy_kit", { protocol: owner.publicKey(), salt: randomBytes(32) }));
  const { registry, sandbox } = kit.value as { registry: string; sandbox: string };
  const d = new BreakGlass({ rpcUrl: bg.rpcUrl, passphrase: bg.passphrase, registry, viewSource: owner.publicKey() });
  const roles = xdr.ScVal.scvMap([0, 1, 2, 3].map((k) => new xdr.ScMapEntry({ key: scU32(k), val: scAddress(owner.publicKey()) })));
  const assets = scVec(struct({ address: scAddress(s.xlm), strategies: scVec(struct({ address: scAddress(DEFINDEX.strategy), name: str("XLM Blend Strategy"), paused: scBool(false) })) }));
  const nameSymbol = xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: str("name"), val: str("BreakGlassDrill") }), new xdr.ScMapEntry({ key: str("symbol"), val: str("BGD") })]);
  const cv = book.add("dfx.2", "owner", "DeFindex factory.create_defindex_vault (unmodified vault)", await bg.send(owner, new Contract(DEFINDEX.factory).call("create_defindex_vault", roles, scU32(100), assets, scAddress(DEFINDEX.router), nameSymbol, scBool(false))));
  const vault = cv.value as string;
  book.add("dfx.3", "owner", `vault.deposit(${DRILL.depositXlm} XLM, invest=false)`, await bg.send(owner, new Contract(vault).call("deposit", scVec(scI128(BigInt(DRILL.depositXlm) * XLM)), scVec(scI128(0n)), scAddress(owner.publicKey()), scBool(false))));
  const g = book.add("dfx.4", "owner", "registry.new_guard(vault, freeze = [rescue(strategy, self)])", await d.newGuard(owner, { target: vault, freeze: [{ func: "rescue", args: [scAddress(DEFINDEX.strategy), scSymbol("__self")] }], unfreeze: [], role: "get_emergency_manager" }));
  const guard = g.value as string;
  book.add("dfx.5", "owner", "vault.set_emergency_manager(guard) (the vault's Manager)", await bg.send(owner, new Contract(vault).call("set_emergency_manager", scAddress(guard))));
  const floorVerifier = await deployContract(bg, owner, `tripwire verifier (vault holds >= ${DRILL.floorXlm} XLM)`, hashes.floor, [scAddress(s.xlm), scI128(BigInt(DRILL.floorXlm) * XLM)], book);
  const exploit = await deployContract(bg, owner, "drill exploit (withdraws its own deposit)", hashes.exploit, [scAddress(s.xlm)], book);
  book.add("dfx.6", "finder", `exploit.fund(${DRILL.exploitXlm} XLM into the vault)`, await bg.send(finder, new Contract(exploit).call("fund", scAddress(finder.publicKey()), scAddress(vault), scI128(BigInt(DRILL.exploitXlm) * XLM))));
  book.add(
    "dfx.7",
    "owner",
    `registry.register(vault, guard, tripwire, ${DRILL.bountyXlm} XLM, bond 0)`,
    await d.register(owner, {
      pool: vault,
      guard,
      verifier: floorVerifier,
      token: s.xlm,
      terms: { bounty: BigInt(DRILL.bountyXlm) * XLM, fullAtBps: 10_000, minLossBps: 10, noticeLedgers: 720, bond: 0n, armWindow: 0, docHash, docUrl: "docs/bounty-terms.md" },
    }),
  );
  return { ...DEFINDEX, vault, guard, floorVerifier, exploit, registry, sandbox, bountyXlm: DRILL.bountyXlm, floorXlm: DRILL.floorXlm, depositXlm: DRILL.depositXlm };
}

/** The strategy's `paused` flag, read from the vault's own `get_assets`. */
export async function strategyPaused(bg: BreakGlass, vault: string): Promise<boolean | undefined> {
  const r: TxResult = await bg.send(Keypair.random(), new Contract(vault).call("get_assets"), { simulateOnly: true });
  return r.ok ? r.value?.[0]?.strategies?.[0]?.paused : undefined;
}
