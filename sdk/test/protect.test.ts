// `protect` offline, against a stub RPC: the shape refusal for a stock OZ Pausable gated by its Owner, --dry-run
// (every step listed, nothing sent) and resuming a run whose register failed after the role went to the Guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Address, Keypair, SorobanDataBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, bytesToHex, instanceKey, keyId, randomBytes } from "../src/index.js";
import { detectShape, protect, unsupportedReason, type ProtectState } from "../src/node/index.js";
import { get, hexToBytes } from "../src/util.js";
import { fixture } from "./helpers.js";

const V = fixture("vectors.json");
const owner = Keypair.random();
const TARGET = V.commitment.pool;
const REGISTRY = V.registry;
const SANDBOX = V.sandbox;
const WASM = "aa".repeat(32);

const fnOf = (tx: any): { contract: string; fn: string } | undefined => {
  const ic = get(get(tx.operations[0], "func"), "invokeContract");
  return ic ? { contract: Address.fromScAddress(get(ic, "contractAddress")).toString(), fn: String(get(ic, "functionName")) } : undefined;
};
const inst = () => ({ contractData: { val: { instance: { executable: { type: "contractExecutableWasm", wasmHash: { value: hexToBytes(WASM) } } } } } });

/**
 * A stub RPC. `answers["fn"]` or `answers["C...:fn"]` is the simulated retval (an ScVal) or an error (a string);
 * `live` lists contract ids whose instance exists. Records the function of every transaction sent.
 */
function stub(answers: Record<string, xdr.ScVal | string>, live: string[] = []) {
  const sent: string[] = [];
  const b = new BreakGlass({ registry: REGISTRY, pollMs: 1 });
  const liveKeys = new Map(live.map((id) => [keyId(instanceKey(id)), id]));
  (b as any).server = {
    getLatestLedger: async () => ({ sequence: 100 }),
    getAccount: async (pub: string) => new Account(pub, "1"),
    getLedgerEntries: async (...keys: any[]) => ({ latestLedger: 100, entries: keys.filter((k) => liveKeys.has(keyId(k))).map((k) => ({ key: k, val: inst(), liveUntilLedgerSeq: 10_000 })) }),
    simulateTransaction: async (tx: any) => {
      const f = fnOf(tx);
      const a = f ? (answers[`${f.contract}:${f.fn}`] ?? answers[f.fn]) : undefined;
      if (a === undefined || typeof a === "string") return { _parsed: true, id: "1", latestLedger: 100, events: [], error: a ?? `HostError: Error(WasmVm, MissingValue) no ${f?.fn}` } as any;
      return { _parsed: true, id: "1", latestLedger: 100, events: [], minResourceFee: "100", transactionData: new SorobanDataBuilder(), result: { auth: [], retval: a } } as any;
    },
    sendTransaction: async (tx: any) => {
      sent.push(fnOf(tx)?.fn ?? "?");
      return { status: "PENDING", hash: "cd".repeat(32) };
    },
    getTransaction: async () => ({ status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 101, returnValue: xdr.ScVal.scvVoid() }),
  };
  return { b, sent };
}

const addr = (id: string) => nativeToScVal(Address.fromString(id));
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const terms = { bounty: 500_000_000n, fullAtBps: 1000, minLossBps: 10, noticeLedgers: 720, bond: 50_000_000n, armWindow: 12, graceLedgers: 720 };
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const struct = (o: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: o[k] })));
const bytes = (h: string) => xdr.ScVal.scvBytes(Buffer.from(hexToBytes(h)));
/** The factory's (V.launcher stands in for it) and the Registry's answers for a kit of `owner`'s. */
const ownKit = (registry: string, sandbox: string) => ({
  [`${V.launcher}:kit`]: struct({ protocol: addr(owner.publicKey()), registry: addr(registry), sandbox: addr(sandbox) }),
  [`${V.launcher}:code`]: struct({ guard: bytes(WASM), launcher: addr(V.launcher), registry: bytes(WASM), sandbox: bytes(WASM) }),
  [`${registry}:protocol`]: addr(owner.publicKey()),
  [`${registry}:guard_wasm`]: bytes(WASM),
  [`${registry}:is_guard`]: xdr.ScVal.scvBool(true),
});
/** A Guard's getters as `protect` deploys it on TARGET. */
const ownGuard = (guard: string, registry: string, role: string, hasRole: boolean, [f, u]: [string, string], arg: xdr.ScVal) => ({
  [`${guard}:owner`]: addr(owner.publicKey()),
  [`${guard}:target`]: addr(TARGET),
  [`${guard}:registry`]: addr(registry),
  [`${guard}:role`]: sym(role),
  [`${guard}:has_role_check`]: xdr.ScVal.scvBool(hasRole),
  [`${guard}:freeze_calls`]: xdr.ScVal.scvVec([struct({ args: xdr.ScVal.scvVec([arg]), func: sym(f) })]),
  [`${guard}:unfreeze_calls`]: xdr.ScVal.scvVec([struct({ args: xdr.ScVal.scvVec([arg]), func: sym(u) })]),
});
const base = { target: TARGET, owner, factory: V.launcher, verifierWasm: { vault: WASM, comet: WASM }, bountyToken: REGISTRY, terms };

test("detectShape finds no shape on a stock OZ Pausable gated by its Owner, and the refusal says why and names the shapes", async () => {
  const { b } = stub({ paused: xdr.ScVal.scvBool(false), get_owner: addr(owner.publicKey()) });
  assert.equal(await detectShape(b, TARGET, owner.publicKey()), undefined);
  const why = await unsupportedReason(b, TARGET, owner.publicKey());
  assert.match(why, /Pausable contract whose pause is gated by its Owner/);
  assert.match(why, /two-step transfer/);
  assert.match(why, /pauser .*role .*comet/s);
  const none = await unsupportedReason(stub({}).b, TARGET, owner.publicKey());
  assert.match(none, /answers none of get_controller/);
});

test("detectShape: Comet, the OZ pauser() getter, AccessControl", async () => {
  assert.equal(await detectShape(stub({ get_controller: addr(owner.publicKey()) }).b, TARGET, owner.publicKey()), "comet");
  assert.equal(await detectShape(stub({ pauser: addr(owner.publicKey()) }).b, TARGET, owner.publicKey()), "pauser");
  assert.equal(await detectShape(stub({ has_role: xdr.ScVal.scvVoid() }).b, TARGET, owner.publicKey()), "role");
});

test("protect --dry-run lists every step, the role hand-over and register included, and sends nothing", async () => {
  const { b, sent } = stub({ balance: i128(0n) });
  const saved: ProtectState[] = [];
  const p = await protect(b, { ...base, shape: "pauser", dryRun: true, save: (s) => saved.push(structuredClone(s)) });
  assert.deepEqual(sent, []);
  assert.deepEqual(saved, [], "a dry run writes no state");
  assert.equal(p.status, "dry-run");
  assert.deepEqual(p.steps.map((s) => s.step), ["kit", "canary", "verifier", "guard", "role", "register"]);
  assert.ok(p.steps.every((s) => s.status === "planned"));
  assert.match(p.steps[4].what, /set_pauser\(guard\).*register needs it/);
  assert.match(p.steps[5].what, /registry\.register.*escrows the bounty/);
});

test("protect resumes after a failed register: finished steps are checked on chain and skipped, only register is sent", async () => {
  const salt = randomBytes(32);
  const at = new BreakGlass().contractIdFor(owner.publicKey(), salt);
  const GUARD = SANDBOX;
  const resume: ProtectState = { status: "partial", shape: "pauser", target: TARGET, protocol: owner.publicKey(), registry: REGISTRY, sandbox: SANDBOX, verifierSalt: bytesToHex(salt), verifier: at, guard: GUARD, bountyToken: REGISTRY, steps: [] };
  const { b, sent } = stub(
    {
      [`${REGISTRY}:registration`]: xdr.ScVal.scvVoid(),
      [`${TARGET}:balance`]: i128(10_000_000n),
      [`${GUARD}:pauser`]: addr(REGISTRY),
      [`${REGISTRY}:register`]: xdr.ScVal.scvVoid(),
      [`${REGISTRY}:sandbox`]: addr(SANDBOX),
      // What the chain answers for the caller's own kit, Guard and verifier (protect checks each before it signs).
      ...ownKit(REGISTRY, SANDBOX),
      ...ownGuard(GUARD, REGISTRY, "pauser", false, ["pause", "unpause"], xdr.ScVal.scvSymbol("__self")),
      [`${at}:pool`]: addr(TARGET),
    },
    [REGISTRY, at, GUARD],
  );
  const saved: ProtectState[] = [];
  const p = await protect(b, { ...base, shape: "pauser", registry: REGISTRY, resume, save: (s) => saved.push(structuredClone(s)) });
  assert.deepEqual(sent, ["register"]);
  assert.deepEqual(p.resumed, ["kit", "canary", "verifier", "guard", "role"]);
  assert.equal(p.status, "protected");
  assert.equal(p.verifier, at);
  assert.equal(p.guard, GUARD);
  assert.equal(saved.at(-1)?.status, "protected");
});

test("protect refuses a saved state made by another key or for another target", async () => {
  const { b } = stub({});
  const other: ProtectState = { status: "partial", shape: "pauser", target: TARGET, protocol: Keypair.random().publicKey(), bountyToken: REGISTRY, steps: [] };
  await assert.rejects(protect(b, { ...base, shape: "pauser", resume: other }), /sign with that key/);
  await assert.rejects(protect(b, { ...base, shape: "pauser", resume: { ...other, protocol: owner.publicKey(), target: REGISTRY } }), /saved state is for/);
});
