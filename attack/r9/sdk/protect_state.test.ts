// Row 47 (run 9), offline: `protect` given a state file it should not trust, against a stub RPC, and the CLI given
// state files it should refuse. The property: whatever the state file says, protect never hands the freeze role
// to, signs a call into, or registers with a contract it has not checked on chain as its own, and never says
// "protected" for something that is not.
//
// Run (node 22 strips the types): node --test attack/r9/sdk/protect_state.test.ts
// BG_SDK_DIST picks the built SDK and CLI to test (default: sdk/dist of this checkout); the red control points it at
// a build of the code before the fix, or at a build with a check removed, and these tests must then fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const DIST = resolve(process.env.BG_SDK_DIST ?? join(ROOT, "sdk/dist"));
const S = await import(join(ROOT, "sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js"));
const SDK = await import(join(DIST, "sdk/src/index.js"));
const NODE = await import(join(DIST, "sdk/src/node/index.js"));
const { Account, Address, Keypair, SorobanDataBuilder, StrKey, nativeToScVal, rpc, xdr } = S;
const { BreakGlass, bytesToHex, hexToBytes, instanceKey, keyId, randomBytes } = SDK;
const { protect } = NODE;
const loadProtectState = NODE.loadProtectState as undefined | ((f: string, t: string, e: object) => any);
const BG = join(DIST, "cli/src/bg.js");
const DEPLOYMENT = join(ROOT, "deployments/testnet.json");
const SCRATCH = process.env.R9_SCRATCH ?? "/data/scratch/hackathons/bg-r9k/work";
mkdirSync(SCRATCH, { recursive: true });

const V = JSON.parse(readFileSync(join(ROOT, "sdk/test/fixtures/vectors.json"), "utf8"));
const owner = Keypair.random();
const ME = owner.publicKey();
const TARGET: string = V.commitment.pool;
const REGISTRY: string = V.registry;
const SANDBOX: string = V.sandbox;
const FACTORY: string = V.launcher; // stands in for the deployment's KitFactory
const WASM = "aa".repeat(32); // the deployment's code (Registry, Guard, verifier) in this stub
const OTHER_CODE = "bb".repeat(32);
const cid = () => StrKey.encodeContract(Buffer.from(randomBytes(32)));
const STRANGER = Keypair.random().publicKey();

// ---------------------------------------------------------------- the stub chain

const get = (o: any, k: string) => (typeof o?.[k] === "function" ? o[k]() : o?.[k]);
const opOf = (tx: any): { contract?: string; fn: string; wasm?: string } => {
  const hf = get(tx.operations[0], "func");
  const ic = get(hf, "invokeContract");
  if (ic) return { contract: Address.fromScAddress(get(ic, "contractAddress")).toString(), fn: String(get(ic, "functionName")) };
  const cc = get(hf, "createContractV2") ?? get(hf, "createContract");
  if (cc) {
    const h = get(get(cc, "executable"), "wasmHash");
    return { fn: "create", wasm: bytesToHex(new Uint8Array(h?.value ?? h)) };
  }
  return { fn: "?" };
};
const instWith = (h: string) => ({ contractData: { val: { instance: { executable: { type: "contractExecutableWasm", wasmHash: { value: hexToBytes(h) } } } } } });

/**
 * A stub RPC. `answers["C...:fn"]` (or `answers["fn"]`) is the simulated retval (an ScVal) or an error (a string);
 * `live` maps contract ids whose instance exists to their code hash. Records every transaction sent (`sent`, as
 * "fn" or "create:<wasm>") and every simulated call (`sims`, as "C...:fn").
 */
function stub(answers: Record<string, any>, live: Record<string, string> = {}) {
  const sent: string[] = [];
  const sims: string[] = [];
  const b = new BreakGlass({ registry: REGISTRY, pollMs: 1 });
  const liveKeys = new Map(Object.entries(live).map(([id, h]) => [keyId(instanceKey(id)), h]));
  b.server = {
    getLatestLedger: async () => ({ sequence: 100 }),
    getAccount: async (pub: string) => new Account(pub, "1"),
    getLedgerEntries: async (...keys: any[]) => ({ latestLedger: 100, entries: keys.filter((k) => liveKeys.has(keyId(k))).map((k) => ({ key: k, val: instWith(liveKeys.get(keyId(k))!), liveUntilLedgerSeq: 10_000 })) }),
    simulateTransaction: async (tx: any) => {
      const f = opOf(tx);
      sims.push(`${f.contract ?? "-"}:${f.fn}`);
      const a = f.contract ? (answers[`${f.contract}:${f.fn}`] ?? answers[f.fn]) : f.fn === "create" ? xdr.ScVal.scvVoid() : undefined;
      if (a === undefined || typeof a === "string") return { _parsed: true, id: "1", latestLedger: 100, events: [], error: a ?? `HostError: Error(WasmVm, MissingValue) no ${f.fn}` };
      return { _parsed: true, id: "1", latestLedger: 100, events: [], minResourceFee: "100", transactionData: new SorobanDataBuilder(), result: { auth: [], retval: a } };
    },
    sendTransaction: async (tx: any) => {
      const f = opOf(tx);
      sent.push(f.fn === "create" ? `create:${f.wasm}` : f.fn);
      return { status: "PENDING", hash: "cd".repeat(32) };
    },
    getTransaction: async () => ({ status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 101, returnValue: xdr.ScVal.scvVoid() }),
  };
  return { b, sent, sims };
}

const addr = (id: string) => nativeToScVal(Address.fromString(id));
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const struct = (o: Record<string, any>) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: o[k] })));
const bytes = (h: string) => xdr.ScVal.scvBytes(Buffer.from(hexToBytes(h)));
const terms = { bounty: 500_000_000n, fullAtBps: 1000, minLossBps: 10, noticeLedgers: 720, bond: 50_000_000n, armWindow: 12, graceLedgers: 720 };
const base = { target: TARGET, owner, factory: FACTORY, verifierWasm: { vault: WASM, comet: WASM }, bountyToken: REGISTRY, terms };

/** The factory's and a Registry's answers for a kit of `protocol`'s. */
const kitAnswers = (registry: string, sandbox: string, protocol = ME, guardCode = WASM) => ({
  [`${FACTORY}:kit`]: struct({ protocol: addr(protocol), registry: addr(registry), sandbox: addr(sandbox) }),
  [`${FACTORY}:code`]: struct({ guard: bytes(WASM), launcher: addr(FACTORY), registry: bytes(WASM), sandbox: bytes(WASM) }),
  [`${registry}:protocol`]: addr(protocol),
  [`${registry}:guard_wasm`]: bytes(guardCode),
  [`${registry}:sandbox`]: addr(sandbox),
  [`${registry}:registration`]: xdr.ScVal.scvVoid(),
});
/** A Guard's getters (as protect deploys it for `target`, unless overridden), and whether `registry` lists it. */
const guardAnswers = (guard: string, o: { registry?: string; owner?: string; target?: string; role?: string; hasRole?: boolean; listed?: boolean; holds?: boolean } = {}) => {
  const reg = o.registry ?? REGISTRY;
  const hasRole = o.hasRole ?? false;
  const [f, u] = ["pause", "unpause"];
  return {
    [`${guard}:owner`]: addr(o.owner ?? ME),
    [`${guard}:target`]: addr(o.target ?? TARGET),
    [`${guard}:registry`]: addr(reg),
    [`${guard}:role`]: sym(o.role ?? "pauser"),
    [`${guard}:has_role_check`]: xdr.ScVal.scvBool(hasRole),
    [`${guard}:freeze_calls`]: xdr.ScVal.scvVec([struct({ args: xdr.ScVal.scvVec([sym("__self")]), func: sym(f) })]),
    [`${guard}:unfreeze_calls`]: xdr.ScVal.scvVec([struct({ args: xdr.ScVal.scvVec([sym("__self")]), func: sym(u) })]),
    [`${REGISTRY}:is_guard`]: xdr.ScVal.scvBool(o.listed ?? true),
    ...(o.holds ? { [`${guard}:pauser`]: addr(reg) } : {}),
  };
};

/**
 * The honest state after a failed register (pauser shape): the caller's kit, verifier and Guard on chain, the Guard
 * holding the role. Each case edits it.
 */
function honest(shape: "pauser" | "role" = "pauser") {
  const salt = randomBytes(32);
  const at = new BreakGlass().contractIdFor(ME, salt);
  const GUARD = cid();
  const resume: any = { status: "partial", shape, target: TARGET, protocol: ME, registry: REGISTRY, sandbox: SANDBOX, verifierSalt: bytesToHex(salt), verifier: at, guard: GUARD, bountyToken: REGISTRY, steps: [] };
  const answers: Record<string, any> = {
    ...kitAnswers(REGISTRY, SANDBOX),
    ...guardAnswers(GUARD, { holds: true, hasRole: shape === "role" }),
    [`${TARGET}:balance`]: i128(10_000_000n),
    [`${at}:pool`]: addr(TARGET),
    [`${REGISTRY}:register`]: xdr.ScVal.scvVoid(),
    [`${TARGET}:set_pauser`]: xdr.ScVal.scvVoid(),
    [`${TARGET}:grant_role`]: xdr.ScVal.scvVoid(),
    [`${TARGET}:deposit`]: xdr.ScVal.scvVoid(),
    new_guard: addr(cid()),
    new_role_guard: addr(cid()),
  };
  const live: Record<string, string> = { [REGISTRY]: WASM, [at]: WASM, [GUARD]: WASM };
  return { salt, at, GUARD, resume, answers, live };
}

const ROLE_MOVES = ["set_pauser", "grant_role", "set_controller"];
const SIGNED = ["new_guard", "new_role_guard", "register", "deposit", "transfer", ...ROLE_MOVES];

/** Run protect on `resume` and expect a refusal before anything is sent: no tx, no signed call simulated, never "protected". */
async function refused(h: { answers: any; live: any; resume: any }, shape: "pauser" | "role", pattern: RegExp, extra: object = {}) {
  const { b, sent, sims } = stub(h.answers, h.live);
  const saved: any[] = [];
  let err: any;
  let res: any;
  try {
    res = await protect(b, { ...base, shape, registry: h.resume.registry, resume: h.resume, save: (s: any) => saved.push(structuredClone(s)), ...extra });
  } catch (e) {
    err = e;
  }
  assert.deepEqual(sent, [], `nothing may be sent; sent: ${sent.join(", ")}`);
  const signedSims = sims.filter((s) => SIGNED.includes(s.split(":")[1]));
  assert.deepEqual(signedSims, [], `no state-changing call may even be prepared; prepared: ${signedSims.join(", ")}`);
  assert.ok(err, `protect must refuse; it returned status ${res?.status}`);
  assert.match(String(err?.message), pattern);
  assert.ok(!saved.some((s) => s.status === "protected"), "never saved as protected");
  assert.deepEqual(saved, [], "the state file is not rewritten by a refused run");
  return String(err.message);
}

// ---------------------------------------------------------------- case 3: guard replaced

test("case 3a: guard replaced by a stranger's contract (other code): refused, the role is not handed over", async () => {
  const h = honest();
  const X = cid();
  h.resume.guard = X;
  h.live[X] = OTHER_CODE;
  await refused(h, "pauser", /Guard .* is not the Guard protect deploys/);
});

test("case 3b: guard replaced by a real Guard (same code) of a stranger's kit on this target: refused, no set_pauser", async () => {
  const h = honest();
  const X = cid();
  const SREG = cid();
  h.resume.guard = X;
  h.live[X] = WASM;
  Object.assign(h.answers, guardAnswers(X, { registry: SREG, owner: STRANGER, listed: false }));
  await refused(h, "pauser", /is not the Guard protect deploys/);
});

test("case 3c: guard replaced by a Guard of the caller's own Registry on another target: refused", async () => {
  const h = honest();
  const X = cid();
  h.resume.guard = X;
  h.live[X] = WASM;
  Object.assign(h.answers, guardAnswers(X, { target: cid(), listed: true }));
  await refused(h, "pauser", /target\(\) is/);
});

test("case 3d: guard replaced by one owned by a stranger (listed, same target): refused", async () => {
  const h = honest();
  const X = cid();
  h.resume.guard = X;
  h.live[X] = WASM;
  Object.assign(h.answers, guardAnswers(X, { owner: STRANGER, listed: true }));
  await refused(h, "pauser", /owner\(\) is/);
});

test("case 3e: role shape, guard replaced by a stranger's Guard: refused, no grant_role", async () => {
  const h = honest("role");
  const X = cid();
  h.resume.guard = X;
  h.live[X] = WASM;
  Object.assign(h.answers, guardAnswers(X, { registry: cid(), owner: STRANGER, listed: false, hasRole: true }));
  await refused(h, "role", /is not the Guard protect deploys/);
});

// ---------------------------------------------------------------- case 4: registry replaced

test("case 4a: registry replaced by a contract the deployment's factory did not deploy: refused, nothing signed for it", async () => {
  const h = honest();
  const X = cid();
  h.resume.registry = X;
  h.live[X] = WASM;
  Object.assign(h.answers, { [`${FACTORY}:kit`]: xdr.ScVal.scvVoid(), [`${X}:protocol`]: addr(ME), [`${X}:guard_wasm`]: bytes(WASM), [`${X}:registration`]: xdr.ScVal.scvVoid() });
  await refused(h, "pauser", /Registry .* is not your Break Glass kit/);
});

test("case 4b: registry replaced by a stranger's real kit (factory lists it, protocol the stranger): refused", async () => {
  const h = honest();
  const X = cid();
  h.resume.registry = X;
  h.live[X] = WASM;
  Object.assign(h.answers, kitAnswers(X, cid(), STRANGER));
  await refused(h, "pauser", /belongs to/);
});

test("case 4c: registry replaced by a contract running other code that claims the caller as protocol: refused", async () => {
  const h = honest();
  const X = cid();
  h.resume.registry = X;
  h.live[X] = OTHER_CODE;
  Object.assign(h.answers, { [`${FACTORY}:kit`]: xdr.ScVal.scvVoid(), [`${X}:protocol`]: addr(ME), [`${X}:registration`]: xdr.ScVal.scvVoid() });
  await refused(h, "pauser", /is not your Break Glass kit/);
});

test("case 4d: a stranger's Registry given with --registry (no state file): refused, nothing signed for it", async () => {
  const X = cid();
  const { b, sent, sims } = stub({ ...kitAnswers(X, cid(), STRANGER), [`${TARGET}:balance`]: i128(0n), new_guard: addr(cid()) }, { [X]: WASM });
  await assert.rejects(protect(b, { ...base, shape: "pauser", registry: X }), /belongs to/);
  assert.deepEqual(sent, []);
  assert.deepEqual(sims.filter((s) => SIGNED.includes(s.split(":")[1])), []);
});

// ---------------------------------------------------------------- case 5: verifier or verifierSalt replaced

test("case 5a: verifier replaced by another id: refused (it is not at the salt's address)", async () => {
  const h = honest();
  const X = cid();
  h.resume.verifier = X;
  h.live[X] = OTHER_CODE;
  await refused(h, "pauser", /not at the address its verifierSalt gives/);
});

test("case 5b: verifierSalt replaced so its address holds other code: refused", async () => {
  const h = honest();
  const salt = randomBytes(32);
  const at = new BreakGlass().contractIdFor(ME, salt);
  h.resume.verifierSalt = bytesToHex(salt);
  h.resume.verifier = at;
  h.live[at] = OTHER_CODE;
  await refused(h, "pauser", /not the deployment's verifier/);
});

test("case 5c: verifierSalt copied from another vault's file (its verifier reads another pool): refused", async () => {
  const h = honest();
  h.answers[`${h.at}:pool`] = addr(cid());
  await refused(h, "pauser", /another vault's/);
});

test("case 5d: verifierSalt replaced by a fresh one: the only verifier deployed runs the deployment's code; register is not sent with any other", async () => {
  const h = honest();
  const salt = randomBytes(32);
  h.resume.verifierSalt = bytesToHex(salt);
  delete h.resume.verifier;
  h.answers[`${TARGET}:balance`] = i128(0n);
  const { b, sent } = stub(h.answers, h.live);
  await protect(b, { ...base, shape: "pauser", registry: REGISTRY, resume: h.resume }).catch(() => undefined);
  const creates = sent.filter((s) => s.startsWith("create:"));
  assert.ok(creates.length <= 1 && creates.every((c) => c === `create:${WASM}`), `verifier deploys: ${creates.join(", ")}`);
  assert.ok(!sent.includes("register") || creates.length === 1, `sent: ${sent.join(", ")}`);
});

// ---------------------------------------------------------------- cases 6 and 7: stale

test("case 6a: stale after a network reset: every id recorded and every step marked done, nothing on chain: refused, nothing sent", async () => {
  const h = honest();
  h.resume.steps = ["kit", "canary", "verifier", "guard", "role"].map((step) => ({ step, what: step, ok: true, status: "sent", hash: "ef".repeat(32) }));
  await refused({ ...h, answers: {}, live: {} }, "pauser", /is not your Break Glass kit/);
});

test("case 6b: stale Guard: the Registry checks out but the recorded Guard is not on chain: refused before the role", async () => {
  const h = honest();
  delete h.live[h.GUARD];
  await refused(h, "pauser", /none on chain/);
});

test("case 7: status protected with nothing on chain: not reported as protected", async () => {
  const h = honest();
  h.resume.status = "protected";
  h.resume.steps = ["kit", "canary", "verifier", "guard", "role", "register"].map((step) => ({ step, what: step, ok: true, status: "sent" }));
  await refused({ ...h, answers: {}, live: {} }, "pauser", /is not your Break Glass kit/);
});

// ---------------------------------------------------------------- state file reading (cases 1, 2, 8, 9, 10)

const work = () => mkdtempSync(join(SCRATCH, "r47-"));
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const expectFor = { protocol: ME, network: "testnet", passphrase: "Test SDF Network ; September 2015" };
const good = () => ({ status: "partial", shape: "pauser", target: TARGET, protocol: ME, registry: REGISTRY, bountyToken: REGISTRY, steps: [], network: "testnet", passphrase: "Test SDF Network ; September 2015" });
const load = (f: string, target = TARGET, e: object = expectFor) => {
  assert.equal(typeof loadProtectState, "function", "the SDK exports loadProtectState");
  return loadProtectState!(f, target, e);
};

test("case 1: a state file for another vault: refused by the reader and by protect, the file untouched", async () => {
  const d = work();
  const f = join(d, "other.json");
  writeFileSync(f, JSON.stringify({ ...good(), target: cid() }));
  const before = sha(f);
  assert.throws(() => load(f), /state of another target/);
  assert.equal(sha(f), before);
  const { b, sent } = stub({});
  await assert.rejects(protect(b, { ...base, shape: "pauser", resume: { ...good(), target: cid() } }), /saved state is for/);
  assert.deepEqual(sent, []);
});

test("case 2: a state file made by another key: refused by the reader and by protect", async () => {
  const d = work();
  const f = join(d, "s.json");
  writeFileSync(f, JSON.stringify({ ...good(), protocol: STRANGER }));
  assert.throws(() => load(f), /made by/);
  const { b, sent } = stub({});
  await assert.rejects(protect(b, { ...base, shape: "pauser", resume: { ...good(), protocol: STRANGER } }), /sign with that key/);
  assert.deepEqual(sent, []);
});

test("case 8: a dry run's file is never resumed", () => {
  const d = work();
  const f = join(d, "s.json");
  writeFileSync(f, JSON.stringify({ ...good(), status: "dry-run", guard: cid() }));
  assert.equal(load(f), undefined);
});

test("case 9: a file from another network or passphrase: refused", () => {
  const d = work();
  const f = join(d, "s.json");
  writeFileSync(f, JSON.stringify({ ...good(), network: "mainnet" }));
  assert.throws(() => load(f), /made on mainnet/);
  writeFileSync(f, JSON.stringify({ ...good(), passphrase: "Public Global Stellar Network ; September 2015" }));
  assert.throws(() => load(f), /made on the network/);
});

const BROKEN: [string, string | Buffer][] = [
  ["broken JSON", "{\"target\": \"C"],
  ["an array", "[1,2]"],
  ["target a number", JSON.stringify({ ...good(), target: 7 })],
  ["registry not an id", JSON.stringify({ ...good(), registry: "../../etc/passwd" })],
  ["guard an object", JSON.stringify({ ...good(), guard: { id: "x" } })],
  ["steps an object", JSON.stringify({ ...good(), steps: { a: 1 } })],
  ["verifierSalt short", JSON.stringify({ ...good(), verifierSalt: "abcd" })],
  ["status unknown", JSON.stringify({ ...good(), status: "done" })],
  ["__proto__ key", `{"__proto__": {"polluted": true}, ${JSON.stringify(good()).slice(1)}`],
  ["nested constructor key", JSON.stringify({ ...good(), steps: [{ constructor: { prototype: { x: 1 } } }] })],
  ["10 MB", Buffer.alloc(10 * 1024 * 1024, 0x20)],
];

test("case 10: broken JSON, wrong types, __proto__ keys, 10 MB: one clear error each, the file untouched", () => {
  const d = work();
  for (const [what, body] of BROKEN) {
    const f = join(d, `${what.replace(/\W+/g, "-")}.json`);
    writeFileSync(f, body);
    const before = sha(f);
    let msg = "";
    try {
      load(f);
    } catch (e: any) {
      msg = String(e?.message);
    }
    assert.match(msg, /not a protect state file|bytes is not a protect state file/, `${what}: ${msg || "accepted"}`);
    assert.ok(!msg.includes("\n"), `${what}: one line`);
    assert.equal(sha(f), before, `${what}: file untouched`);
    assert.equal(({} as any).polluted, undefined, "no prototype pollution");
  }
});

// ---------------------------------------------------------------- the CLI (cases 1, 9, 10, 11)

/** A fake RPC that answers getNetwork with `passphrase` and records every method asked. */
async function fakeRpc(passphrase: string) {
  const methods: string[] = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body || "{}");
      methods.push(j.method);
      res.setHeader("content-type", "application/json");
      if (j.method === "getNetwork") res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result: { passphrase, protocolVersion: 23 } }));
      else res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, error: { code: -32601, message: "not in this stub" } }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as any).port;
  return { url: `http://127.0.0.1:${port}`, methods, close: () => srv.close() };
}

function cli(cwd: string, args: string[], rpcUrl: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((r) =>
    execFile(process.execPath, [BG, ...args, "--deployment", DEPLOYMENT, "--rpc", rpcUrl, "--source", "env:R47_KEY", "--bounty", "1"], { cwd, env: { ...process.env, R47_KEY: owner.secret() }, timeout: 60_000 }, (e: any, out, err) =>
      r({ code: e ? (e.code ?? 1) : 0, out: String(out), err: String(err) }),
    ),
  );
}

test("CLI case 1: --out names another vault's file: refused, the file untouched, nothing asked of the RPC", async () => {
  const d = work();
  const rpcS = await fakeRpc("Test SDF Network ; September 2015");
  try {
    const f = join(d, "other.json");
    writeFileSync(f, JSON.stringify({ ...good(), target: cid() }, null, 2));
    const before = sha(f);
    const r = await cli(d, ["protect", TARGET, "--out", f], rpcS.url);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /state of another target/);
    assert.equal(sha(f), before);
    assert.deepEqual(rpcS.methods, []);
  } finally {
    rpcS.close();
  }
});

test("CLI case 9: a testnet file with an RPC that serves another network: refused before anything is sent", async () => {
  const d = work();
  const rpcS = await fakeRpc("Public Global Stellar Network ; September 2015");
  try {
    const f = join(d, ".bg/protect", `${TARGET}.json`);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify(good(), null, 2));
    const before = sha(f);
    const r = await cli(d, ["protect", TARGET], rpcS.url);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /serves "Public Global Stellar Network/);
    assert.equal(sha(f), before);
    assert.deepEqual(rpcS.methods.filter((m) => m !== "getNetwork"), []);
  } finally {
    rpcS.close();
  }
});

test("CLI case 10: broken, mistyped, __proto__ and 10 MB files: exit not 0, one line, the file untouched", async () => {
  const rpcS = await fakeRpc("Test SDF Network ; September 2015");
  try {
    for (const [what, body] of BROKEN) {
      const d = work();
      const f = join(d, ".bg/protect", `${TARGET}.json`);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, body);
      const before = sha(f);
      const r = await cli(d, ["protect", TARGET], rpcS.url);
      assert.notEqual(r.code, 0, `${what}: exit ${r.code}`);
      const lines = r.err.trim().split("\n");
      assert.equal(lines.length, 1, `${what}: ${r.err}`);
      assert.match(lines[0], /^bg: protect: .*not a protect state file/, `${what}: ${lines[0]}`);
      assert.equal(sha(f), before, `${what}: file untouched`);
    }
    assert.deepEqual(rpcS.methods, []);
  } finally {
    rpcS.close();
  }
});

test("CLI case 11: two targets with the same first 8 characters, default path: the second run uses its own file, the first's is untouched", async () => {
  const raw = Buffer.from(randomBytes(32));
  const A = StrKey.encodeContract(raw);
  raw[31] ^= 0xff;
  const B = StrKey.encodeContract(raw);
  assert.equal(A.slice(0, 8), B.slice(0, 8));
  assert.notEqual(A, B);
  const d = work();
  const rpcS = await fakeRpc("Test SDF Network ; September 2015");
  try {
    const short = join(d, ".bg/protect", `${A.slice(0, 8)}.json`);
    mkdirSync(dirname(short), { recursive: true });
    // A's state from before the full-id names, made by another key, so A's run stops on it (and says which file).
    writeFileSync(short, JSON.stringify({ ...good(), target: A, protocol: STRANGER }, null, 2));
    const before = sha(short);
    // B's own file at the full-id path, broken, so B's run stops on it and names it.
    const fullB = join(d, ".bg/protect", `${B}.json`);
    writeFileSync(fullB, "{");
    const rb = await cli(d, ["protect", B], rpcS.url);
    assert.notEqual(rb.code, 0);
    assert.ok(rb.err.includes(`${B}.json`) && !rb.err.includes(`${A.slice(0, 8)}.json`), `B's run reads its own file: ${rb.err}`);
    assert.equal(sha(short), before, "A's state untouched by B's run");
    const ra = await cli(d, ["protect", A], rpcS.url);
    assert.ok(ra.err.includes(`${A.slice(0, 8)}.json`) && /made by/.test(ra.err), `A's run still finds its own state: ${ra.err}`);
    assert.equal(sha(short), before);
    assert.ok(!existsSync(join(d, ".bg/protect", `${A}.json`)));
  } finally {
    rpcS.close();
  }
});

// ---------------------------------------------------------------- case 12: the control

test("case 12a (control): an honest resume after a failed register sends only register", async () => {
  const h = honest();
  const { b, sent } = stub(h.answers, h.live);
  const saved: any[] = [];
  const p = await protect(b, { ...base, shape: "pauser", registry: REGISTRY, resume: h.resume, save: (s: any) => saved.push(structuredClone(s)) });
  assert.deepEqual(sent, ["register"]);
  assert.deepEqual(p.resumed, ["kit", "canary", "verifier", "guard", "role"]);
  assert.equal(p.status, "protected");
  assert.equal(p.guard, h.GUARD);
  assert.equal(saved.at(-1)?.status, "protected");
});

test("case 12b (control, role shape): honest resume, only register", async () => {
  const h = honest("role");
  const { b, sent } = stub(h.answers, h.live);
  const p = await protect(b, { ...base, shape: "role", registry: REGISTRY, resume: h.resume });
  assert.deepEqual(sent, ["register"]);
  assert.equal(p.status, "protected");
});
