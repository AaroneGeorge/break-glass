// `cli/bg protect`: put Break Glass in front of a pool or vault the caller deployed and controls, in one run. The
// steps are the ones the demo builders take (sdk/src/node/oz.ts ozPair and ozRolePair for OZ vaults, CometKit's
// `protected` in contracts/cometkit for Comet), on the caller's own contracts:
//   kit       KitFactory.deploy_kit(caller): a Registry and a Sandbox of the caller's own (Registry.register needs
//             the Guard's owner to be the kit's protocol, so a stranger cannot use the deployer's kit)
//   verifier  its canary first (vault: deposit CANARY of the asset for the verifier's precomputed address; Comet: send
//             1/1000 of the caller's LP shares there), then the verifier deployed at that address
//   guard     Registry.new_guard (a role getter: OZ example `pauser`, Comet `get_controller`) or new_role_guard (OZ
//             AccessControl `has_role`), with the shape's freeze and unfreeze calls
//   role      handed to the Guard: `set_pauser(guard)`, `grant_role(guard, role, caller)` or Comet `set_controller(guard)`
//   register  Registry.register with the caller's terms; the bounty is escrowed from the caller
//
// The order cannot change: `register` checks that the Guard holds the role now (NotPauser, #5), so the role goes to
// the Guard first. Instead the run is resumable: after every step the ids so far are saved (`ProtectInput.save`,
// the CLI's --out file, status "partial"), and a run given that state (`resume`) checks each recorded step on chain
// and skips the ones already done. A `register` that failed after the role went to the Guard is finished by running
// the same command again. The state file is not trusted: before anything is signed, a recorded Registry must be the
// caller's own kit from the deployment's KitFactory (checkRegistry), a recorded Guard must run the Registry's Guard
// code with this run's owner, target, getter and calls (checkGuard), and a recorded verifier must be the
// deployment's verifier code on this target at the salt's address; anything else is refused (ProtectStateError). `dryRun` prints every step, the role hand-over and register included, and sends nothing.
import { existsSync, readFileSync, statSync } from "node:fs";
import { Contract, Keypair, Operation, Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, type TermsInput, type TxResult } from "../client.js";
import { bytesToHex, hexToBytes, isAccountId, isContractId, randomBytes, scAddress, scBool, scI128, scSymbol, units } from "../util.js";

/** The three shapes a Guard knows: an OZ-style `pauser()` getter, OZ AccessControl `has_role`, Comet's controller. */
export type Shape = "pauser" | "role" | "comet";

/** The vault verifier's canary: 1 unit of the vault's asset (7 decimals), as the demo's OZ pairs use. */
export const VAULT_CANARY = 10_000_000n;
/** The Comet verifier's canary: 1/1000 of the caller's LP shares, as CometKit sends. */
export const COMET_CANARY_PART = 1000n;

const call = (id: string, fn: string, ...args: xdr.ScVal[]) => new Contract(id).call(fn, ...args);

async function answers(bg: BreakGlass, source: string, op: xdr.Operation): Promise<any | undefined> {
  const sim = await bg.simulate(source, op);
  if (rpc.Api.isSimulationError(sim)) return undefined;
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

/** The shapes protect supports, as one sentence (for refusals). */
export const SHAPES_TEXT =
  "pauser (a `pauser()` getter and an owner-only setter such as `set_pauser`, as contracts/examples/oz-vault), role (OpenZeppelin AccessControl `has_role`, as contracts/examples/oz-role-vault: the Guard is granted a `pauser` role) or comet (Comet's `get_controller`)";

/**
 * Why `target` has none of the supported shapes, as a sentence to print. A stock OpenZeppelin Pausable contract
 * whose `pause` is gated by its Owner (`#[only_owner]`; it answers `paused()` and `get_owner()`) is named as such:
 * a Guard cannot hold that role without holding ownership itself (the whole admin, upgrades included), and OZ
 * Ownable's two-step transfer needs the new owner to accept it, which a Guard does not do.
 */
export async function unsupportedReason(bg: BreakGlass, target: string, caller: string): Promise<string> {
  const paused = await answers(bg, caller, call(target, "paused"));
  const owner = await answers(bg, caller, call(target, "get_owner"));
  if (paused !== undefined && owner !== undefined)
    return `${target} is an OpenZeppelin Pausable contract whose pause is gated by its Owner (it answers paused() and get_owner(), and has no pauser() getter, no has_role and no get_controller). A Guard cannot take that role: it would have to become the Owner (the whole admin, upgrades included), and OZ Ownable's two-step transfer needs the new owner to accept, which a Guard does not do. Supported shapes: ${SHAPES_TEXT}. Give the vault a narrow pause role (a pauser() getter with an owner-only setter, or AccessControl), then run protect again.`;
  if (paused !== undefined) return `${target} answers paused() but names no pause role protect can hand to a Guard. Supported shapes: ${SHAPES_TEXT}. Pass --shape (with --role or --setter) if it has one under another name.`;
  return `${target} answers none of get_controller (Comet), pauser() (OZ example vault) or has_role (OZ AccessControl). Supported shapes: ${SHAPES_TEXT}. Pass --shape if it has another getter.`;
}

/**
 * The target's shape, read by simulation (nothing sent): Comet answers `get_controller`, the OZ example vault
 * `pauser`, an OZ AccessControl contract `has_role(caller, role)`. Undefined if none answers (`unsupportedReason`
 * says why).
 */
export async function detectShape(bg: BreakGlass, target: string, caller: string, role = "pauser"): Promise<Shape | undefined> {
  if ((await answers(bg, caller, call(target, "get_controller"))) !== undefined) return "comet";
  if ((await answers(bg, caller, call(target, "pauser"))) !== undefined) return "pauser";
  if ((await answers(bg, caller, call(target, "has_role", scAddress(caller), scSymbol(role)))) !== undefined) return "role";
  return undefined;
}

export type ProtectInput = {
  target: string;
  shape: Shape;
  /** The caller: the target's owner or admin (pauser shape: OZ owner; role shape: AccessControl admin; Comet: controller). */
  owner: Keypair;
  /** The deployment's KitFactory, and the Wasm hashes of its verifiers (deployments/testnet.json wasmSha256). */
  factory: string;
  verifierWasm: { vault: string; comet: string };
  /** A kit the caller already has (its Registry); else a new one is deployed. */
  registry?: string;
  bountyToken: string;
  terms: TermsInput;
  /** AccessControl role name (role shape) or the name the Guard reads (default `pauser`). */
  role?: string;
  /** The OZ owner's setter for the pauser shape (default `set_pauser`, the OZ example vault's). */
  setter?: string;
  /** Comet: the verifier's weights as small integers in token order (default: the pool's normalized weights, reduced). */
  weights?: number[];
  /** Print every step and send nothing. */
  dryRun?: boolean;
  /** The state an earlier run saved (its --out file): steps it finished are checked on chain and skipped. */
  resume?: ProtectState;
  /** Called with the state after every step that changed it (the CLI writes it to --out). */
  save?: (s: ProtectState) => void;
  log?: (step: Step) => void;
};

/** `sent`: a transaction went through; `skipped`: an earlier run did it (checked on chain); `planned`: --dry-run. */
export type Step = { step: string; what: string; hash?: string; ok: boolean; error?: string; status?: "sent" | "skipped" | "planned" | "failed" };

/** What a run has done so far: the ids, the verifier's salt (its address and canary), and every step's record. */
export type ProtectState = {
  status: "partial" | "protected" | "dry-run";
  shape: Shape;
  target: string;
  protocol: string;
  registry?: string;
  sandbox?: string;
  verifierSalt?: string;
  verifier?: string;
  canary?: string;
  guard?: string;
  bountyToken: string;
  steps: Step[];
};

export type Protected = {
  shape: Shape;
  target: string;
  protocol: string;
  registry: string;
  sandbox?: string;
  guard: string;
  verifier: string;
  canary: string;
  bountyToken: string;
  terms: Record<string, string | number>;
  steps: Step[];
  /** "protected" after a full run; "dry-run" when nothing was sent. */
  status: "protected" | "dry-run";
  /** Steps an earlier run had finished and this one skipped. */
  resumed: string[];
};

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));

/** Comet's normalized weights reduced to the smallest integers (20/80 -> [1, 4]); the verifier takes at most a sum of 5. */
export async function cometWeights(bg: BreakGlass, pool: string, tokens: string[], source: string): Promise<number[]> {
  const w: bigint[] = [];
  for (const t of tokens) {
    const v = await answers(bg, source, call(pool, "get_normalized_weight", scAddress(t)));
    if (v === undefined) throw new Error(`${pool}: get_normalized_weight(${t}) failed`);
    w.push(BigInt(v));
  }
  const g = w.reduce((a, b) => gcd(a, b));
  return w.map((x) => Number(x / g));
}

/** Placeholders a dry run prints for ids that exist only once a transaction has run. */
const PLAN_REGISTRY = "<your new Registry>";
const PLAN_GUARD = "<the new Guard>";

/**
 * A Registry, Guard or verifier id (from the state file or --registry) that is not the caller's own Break Glass
 * contract for this target, as read on chain. Thrown before anything is signed: protect never hands the freeze role
 * to, signs a call into, or registers with a contract it has not checked.
 */
export class ProtectStateError extends Error {}

/** The most a state file may hold (one is a few KB). */
export const STATE_MAX_BYTES = 256 * 1024;

/**
 * Read a state file (the CLI's --out) for a run on `target` by `expect.protocol`, strictly. No file, or a dry run's:
 * undefined (nothing to resume). Throws ProtectStateError, with one sentence and the file left as it is, if the file
 * is too large, not JSON, holds `__proto__`/`constructor`/`prototype` keys or wrong types, or is for another target,
 * key, network or passphrase. Only the known fields are kept. The ids it returns are still unchecked: `protect`
 * checks each on chain before it signs anything.
 */
export function loadProtectState(file: string, target: string, expect: { protocol: string; network?: string; passphrase?: string }): ProtectState | undefined {
  if (!existsSync(file)) return undefined;
  const no = (why: string) => new ProtectStateError(`${file}: ${why}. The file was left as it is and nothing was sent`);
  const size = statSync(file).size;
  if (size > STATE_MAX_BYTES) throw no(`${size} bytes is not a protect state file (one is a few KB)`);
  let bad: string | undefined;
  let j: any;
  try {
    j = JSON.parse(readFileSync(file, "utf8"), (k, v) => {
      if (k === "__proto__" || k === "constructor" || k === "prototype") bad = k;
      return v;
    });
  } catch (e: any) {
    throw no(`not a protect state file (not JSON: ${e?.message ?? e})`);
  }
  if (bad) throw no(`not a protect state file (it holds a "${bad}" key)`);
  if (!j || typeof j !== "object" || Array.isArray(j)) throw no("not a protect state file (not a JSON object)");
  const str = (k: string, ok: (s: string) => boolean, what: string, need = false) => {
    const v = j[k];
    if (v === undefined && !need) return undefined;
    if (typeof v !== "string" || !ok(v)) throw no(`not a protect state file (${k} is ${JSON.stringify(v)?.slice(0, 80)}, not ${what})`);
    return v;
  };
  const cid = (s: string) => isContractId(s);
  const t = str("target", cid, "a contract id", true)!;
  if (t !== target) throw no(`it is the state of another target, ${t}, not ${target}. Pass another --out for ${target}`);
  const status = str("status", (s) => ["partial", "protected", "dry-run"].includes(s), "partial, protected or dry-run", true) as ProtectState["status"];
  const shape = str("shape", (s) => ["pauser", "role", "comet"].includes(s), "pauser, role or comet", true) as Shape;
  const protocol = str("protocol", isAccountId, "an account id", true)!;
  if (protocol !== expect.protocol) throw no(`it was made by ${protocol}; sign with that key to resume, or pass another --out`);
  const network = str("network", () => true, "a name");
  if (network && expect.network && network !== expect.network) throw no(`it was made on ${network}, not ${expect.network}`);
  const passphrase = str("passphrase", () => true, "a passphrase");
  if (passphrase && expect.passphrase && passphrase !== expect.passphrase) throw no(`it was made on the network "${passphrase}", not "${expect.passphrase}"`);
  if (j.steps !== undefined && !Array.isArray(j.steps)) throw no("not a protect state file (steps is not a list)");
  if (status === "dry-run") return undefined;
  const s: ProtectState = { status, shape, target: t, protocol, bountyToken: str("bountyToken", cid, "a contract id") ?? "", steps: [] };
  for (const k of ["registry", "sandbox", "verifier", "guard"] as const) {
    const v = str(k, cid, "a contract id");
    if (v) s[k] = v;
  }
  const salt = str("verifierSalt", (x) => /^[0-9a-f]{64}$/i.test(x), "32 bytes in hex");
  if (salt) s.verifierSalt = salt;
  const canary = str("canary", () => true, "an amount");
  if (canary) s.canary = canary;
  return s;
}

const asHex = (v: unknown) => (v instanceof Uint8Array ? bytesToHex(v) : typeof v === "string" ? v.toLowerCase() : undefined);
const callsText = (l: unknown) => JSON.stringify(((l as { func: string; args: unknown[] }[]) ?? []).map((c) => [c.func, c.args]));

/**
 * Check on chain that `id` is a Registry of the caller's own kit from the deployment's KitFactory: the factory
 * lists it (`kit(registry)`) with the caller as its protocol, it runs the factory's Registry code, and its
 * `protocol()` is the caller. Returns the kit's Sandbox and the Guard code the Registry deploys.
 */
export async function checkRegistry(bg: BreakGlass, factory: string, id: string, me: string, from: string): Promise<{ sandbox?: string; guardWasm: string }> {
  const no = (why: string) => new ProtectStateError(`${from} Registry ${id} is not your Break Glass kit: ${why}. Nothing was sent. If the state file is stale (a network reset), edited or for another vault, move it away or pass another --out to start again`);
  const kit = await answers(bg, me, call(factory, "kit", scAddress(id)));
  if (kit === undefined) throw no(`the deployment's KitFactory ${factory} did not answer kit(), so it cannot be checked`);
  if (kit === null) throw no(`the deployment's KitFactory ${factory} did not deploy it`);
  if (kit.protocol !== me) throw no(`its kit belongs to ${kit.protocol}, not to you (${me})`);
  const code = await answers(bg, me, call(factory, "code"));
  const want = asHex(code?.registry);
  const got = await bg.wasmHashOf(id).catch(() => undefined);
  if (!want || got !== want) throw no(`it runs code ${got ?? "(none on chain)"}, not the factory's Registry code ${want ?? "?"}`);
  const protocol = await answers(bg, me, call(id, "protocol"));
  if (protocol !== me) throw no(`its protocol() is ${protocol ?? "(no answer)"}, not you`);
  const guardWasm = asHex(await answers(bg, me, call(id, "guard_wasm")));
  if (!guardWasm || guardWasm !== asHex(code?.guard)) throw no(`its Guard code ${guardWasm ?? "(no answer)"} is not the factory's ${asHex(code?.guard) ?? "?"}`);
  return { sandbox: kit.sandbox, guardWasm };
}

/**
 * Check on chain that `id` is the Guard protect deploys for this target on this Registry: the Registry's Guard
 * code, listed by the Registry (`is_guard`), owned by the caller, on the target, with the getter or role, the
 * AccessControl flag and the freeze and unfreeze calls protect gives it.
 */
export async function checkGuard(
  bg: BreakGlass,
  g: { id: string; registry: string; guardWasm: string; me: string; target: string; role: string; hasRole: boolean; freeze: { func: string; args: xdr.ScVal[] }[]; unfreeze: { func: string; args: xdr.ScVal[] }[] },
  from: string,
): Promise<void> {
  const no = (why: string) => new ProtectStateError(`${from} Guard ${g.id} is not the Guard protect deploys for ${g.target}: ${why}. The freeze role was not handed to it and nothing was sent. Move the state file away or pass another --out to start again`);
  const got = await bg.wasmHashOf(g.id).catch(() => undefined);
  if (got !== g.guardWasm) throw no(`it runs code ${got ?? "(none on chain)"}, not the Registry's Guard code ${g.guardWasm}`);
  if ((await answers(bg, g.me, call(g.registry, "is_guard", scAddress(g.id)))) !== true) throw no(`your Registry ${g.registry} did not deploy it (is_guard is not true)`);
  const want: [string, unknown][] = [
    ["owner", g.me],
    ["target", g.target],
    ["registry", g.registry],
    ["role", g.role],
    ["has_role_check", g.hasRole],
    ["freeze_calls", callsText(g.freeze.map((c) => ({ func: c.func, args: c.args.map((a) => scValToNative(a)) })))],
    ["unfreeze_calls", callsText(g.unfreeze.map((c) => ({ func: c.func, args: c.args.map((a) => scValToNative(a)) })))],
  ];
  for (const [fn, w] of want) {
    let v = await answers(bg, g.me, call(g.id, fn));
    if (fn.endsWith("_calls") && v !== undefined) v = callsText(v);
    if (v !== w) throw no(`its ${fn}() is ${v === undefined ? "(no answer)" : JSON.stringify(v)}, not ${JSON.stringify(w)}`);
  }
}

/**
 * Run every step on `a.target`, or (`dryRun`) print them all and send nothing. Each transaction is logged with its
 * hash. Throws at the first that fails; the state saved so far (`save`) lets the same call finish the job later.
 */
export async function protect(bg: BreakGlass, a: ProtectInput): Promise<Protected> {
  const me = a.owner.publicKey();
  const dry = !!a.dryRun;
  const r0 = a.resume;
  if (r0) {
    if (r0.target !== a.target) throw new Error(`the saved state is for ${r0.target}, not ${a.target}`);
    if (r0.protocol !== me) throw new Error(`the saved state was made by ${r0.protocol}; sign with that key to resume`);
    if (r0.shape !== a.shape) throw new Error(`the saved state is for shape ${r0.shape}, not ${a.shape}`);
  }
  const st: ProtectState = { status: dry ? "dry-run" : "partial", shape: a.shape, target: a.target, protocol: me, bountyToken: a.bountyToken, steps: [], ...(r0 ? { registry: r0.registry, sandbox: r0.sandbox, verifierSalt: r0.verifierSalt, verifier: r0.verifier, canary: r0.canary, guard: r0.guard } : {}) };
  const resumed: string[] = [];
  const persist = () => !dry && a.save?.(st);
  const push = (s: Step) => {
    st.steps.push(s);
    a.log?.(s);
    persist();
  };
  const skip = (step: string, what: string) => {
    resumed.push(step);
    push({ step, what: `${what} (done by an earlier run, checked on chain)`, ok: true, status: "skipped" });
  };
  const plan = (step: string, what: string) => push({ step, what, ok: true, status: "planned" });
  const rec = <T extends TxResult>(step: string, what: string, r: T): T => {
    const s: Step = { step, what, hash: r.hash, ok: r.ok, error: r.error, status: r.ok ? "sent" : "failed" };
    push(s);
    if (!r.ok) throw new Error(`${step}: ${what}: ${r.error}${r.hash ? ` (tx ${r.hash})` : ""}. The steps so far are saved: run the same command again to resume`);
    return r;
  };
  const role = a.role ?? "pauser";

  // ---- kit. A Registry from the state file or --registry is used only once it checks out on chain as the caller's
  // own kit from the deployment's factory (checkRegistry); nothing is signed into it before that.
  if (r0?.registry && a.registry && r0.registry !== a.registry) throw new ProtectStateError(`the saved state names Registry ${r0.registry} but --registry is ${a.registry}: pass the state's, or another --out to start again. Nothing was sent`);
  if (r0?.guard && !r0.registry) throw new ProtectStateError(`the saved state names Guard ${r0.guard} but no Registry: the file is edited or broken. Move it away or pass another --out to start again. Nothing was sent`);
  let guardWasm: string | undefined;
  const known = r0?.registry ?? a.registry;
  if (known) {
    const k = await checkRegistry(bg, a.factory, known, me, r0?.registry ? "the saved state's" : "the given (--registry)");
    st.registry = known;
    st.sandbox = k.sandbox ?? st.sandbox;
    guardWasm = k.guardWasm;
    if (r0?.registry) skip("kit", `factory.deploy_kit(you): Registry ${st.registry}`);
  } else {
    if (dry) plan("kit", "factory.deploy_kit(you): your own Registry and Sandbox");
    else {
      const k = rec("kit", "factory.deploy_kit(you): your own Registry and Sandbox", await bg.invoke(a.owner, bg.kitFactoryClient(a.factory), "deploy_kit", { protocol: me, salt: randomBytes(32) }));
      ({ registry: st.registry, sandbox: st.sandbox } = k.value as { registry: string; sandbox: string });
      persist();
    }
  }
  const registry = st.registry ?? PLAN_REGISTRY;
  const kb = st.registry ? bg.forRegistry(st.registry, me) : undefined;

  if (!st.verifierSalt) st.verifierSalt = bytesToHex(randomBytes(32));
  const salt = hexToBytes(st.verifierSalt);
  const at = bg.contractIdFor(me, salt);
  persist();

  // Already registered: nothing to do.
  const reg = kb ? await kb.registration(a.target).catch(() => undefined) : undefined;
  if (reg) {
    if (r0?.guard && r0.verifier) {
      // The Registry is checked as the caller's own, so its registration is the truth: report its Guard and verifier.
      st.guard = reg.guard;
      st.verifier = reg.verifier;
      skip("register", `registry.register(target, guard, verifier): ${a.target} is registered in ${registry}`);
      return finish();
    }
    throw new Error(`${a.target} is already registered in ${registry}`);
  }

  // ---- verifier, its canary first (the verifier reads it at construction and refuses to start without it)
  // The verifier lives at the address the caller's key and the salt give, so only the caller can deploy there; a
  // recorded one elsewhere means the file was edited, and one there must run the deployment's verifier code on this
  // target (a salt copied from another vault's file would point at that vault's verifier).
  let ctor: xdr.ScVal[];
  const wasm = a.shape === "comet" ? a.verifierWasm.comet : a.verifierWasm.vault;
  let canary: bigint;
  if (r0?.verifier && r0.verifier !== at) throw new ProtectStateError(`the saved state's verifier ${r0.verifier} is not at the address its verifierSalt gives (${at}): the file was edited. Nothing was sent. Move it away or pass another --out to start again`);
  const vcode = await bg.wasmHashOf(at).catch(() => undefined);
  const verifierDone = vcode !== undefined;
  if (verifierDone) {
    if (vcode !== wasm.toLowerCase()) throw new ProtectStateError(`the contract at the verifier's address ${at} runs code ${vcode}, not the deployment's verifier ${wasm}. Nothing was sent. Move the state file away or pass another --out to start again`);
    const pool = await answers(bg, me, call(at, "pool"));
    if (pool !== a.target) throw new ProtectStateError(`the verifier at ${at} reads ${pool ?? "(no answer)"}, not ${a.target}: the state file's verifierSalt is another vault's. Nothing was sent. Move it away or pass another --out to start again`);
  }
  if (a.shape === "comet") {
    const tokens: string[] = (await answers(bg, me, call(a.target, "get_tokens"))) ?? [];
    if (tokens.length < 2) throw new Error(`${a.target}: get_tokens gave ${tokens.length} tokens`);
    const weights = a.weights ?? (await cometWeights(bg, a.target, tokens, me));
    if (weights.length !== tokens.length) throw new Error(`--weights: ${weights.length} weights for ${tokens.length} tokens`);
    const held = await bg.balance(a.target, at).catch(() => 0n);
    const lp = await bg.balance(a.target, me);
    canary = held > 0n ? held : lp / COMET_CANARY_PART;
    const what = `send ${units(canary)} LP shares (1/${COMET_CANARY_PART} of yours) to the verifier's address ${at}`;
    if (held > 0n) skip("canary", what);
    else {
      if (canary <= 0n) throw new Error(`you hold ${units(lp)} LP shares of ${a.target}: the verifier's canary is 1/${COMET_CANARY_PART} of them, so hold some first (join the pool)`);
      if (dry) plan("canary", what);
      else rec("canary", what, await bg.transfer(a.owner, a.target, at, canary));
    }
    ctor = [scAddress(a.target), xdr.ScVal.scvVec(tokens.map(scAddress)), xdr.ScVal.scvVec(weights.map((w) => xdr.ScVal.scvU32(w)))];
  } else {
    const held = await bg.balance(a.target, at).catch(() => 0n);
    canary = held > 0n ? held : VAULT_CANARY;
    const what = `vault.deposit(${units(canary)}, receiver = the verifier's address ${at}, from you)`;
    if (held > 0n) skip("canary", what);
    else if (dry) plan("canary", what);
    else rec("canary", what, await bg.send(a.owner, call(a.target, "deposit", scI128(canary), scAddress(at), scAddress(me), scAddress(me))));
    ctor = [scAddress(a.target)];
  }
  st.canary = units(canary);
  const vwhat = `deploy the ${a.shape === "comet" ? "Comet value-per-share" : "vault assets-per-share"} verifier at ${at}`;
  if (verifierDone) {
    st.verifier = at;
    skip("verifier", vwhat);
  } else if (dry) plan("verifier", vwhat);
  else {
    const v = rec("verifier", vwhat, await bg.send(a.owner, Operation.createCustomContract({ address: Address.fromString(me), wasmHash: hexToBytes(wasm) as any, salt: salt as any, constructorArgs: ctor })));
    if (v.value !== at) throw new Error(`the verifier deployed at ${v.value}, not at its canary's address ${at}`);
    st.verifier = at;
    persist();
  }

  // ---- Guard
  const comet = a.shape === "comet";
  const freeze = comet ? [{ func: "set_freeze_status", args: [scBool(true)] }] : [{ func: "pause", args: [scSymbol("__self")] }];
  const unfreeze = comet ? [{ func: "set_freeze_status", args: [scBool(false)] }] : [{ func: "unpause", args: [scSymbol("__self")] }];
  const getter = comet ? "get_controller" : role;
  const gwhat = `registry.${a.shape === "role" ? "new_role_guard" : "new_guard"}(target, freeze [${freeze[0].func}], unfreeze [${unfreeze[0].func}], ${a.shape === "role" ? `role ${role}` : `getter ${getter}`})`;
  if (st.guard) {
    // Only a resumed state has a Guard here: check it is the one this run would have deployed, before the role.
    if (!st.registry || !guardWasm) throw new ProtectStateError(`the saved state names Guard ${st.guard} without a checked Registry. Nothing was sent`);
    await checkGuard(bg, { id: st.guard, registry: st.registry, guardWasm, me, target: a.target, role: getter, hasRole: a.shape === "role", freeze, unfreeze }, "the saved state's");
    skip("guard", `${gwhat}: Guard ${st.guard}`);
  } else if (dry || !kb) plan("guard", gwhat);
  else {
    const g = rec("guard", gwhat, await kb.newGuard(a.owner, { target: a.target, freeze, unfreeze, role: getter, hasRole: a.shape === "role" }));
    st.guard = g.value as string;
    persist();
  }
  const guard = st.guard ?? PLAN_GUARD;

  // ---- the role, to the Guard (before register: register checks the Guard holds it now)
  const rwhat = a.shape === "pauser" ? `vault.${a.setter ?? "set_pauser"}(guard)` : a.shape === "role" ? `grant_role(guard, ${role}, you) (OZ AccessControl)` : "pool.set_controller(guard) (Comet)";
  const holds = st.guard ? await bg.view(bg.guardClient(st.guard), "pauser").catch(() => undefined) : undefined;
  if (holds) skip("role", `${rwhat}: the Guard holds the role`);
  else if (dry || !st.guard) plan("role", `${rwhat} (hands the freeze role to the Guard; register needs it there)`);
  else if (a.shape === "pauser") rec("role", rwhat, await bg.send(a.owner, call(a.target, a.setter ?? "set_pauser", scAddress(guard))));
  else if (a.shape === "role") rec("role", rwhat, await bg.send(a.owner, call(a.target, "grant_role", scAddress(guard), scSymbol(role), scAddress(me))));
  else rec("role", rwhat, await bg.send(a.owner, call(a.target, "set_controller", scAddress(guard))));

  // ---- register
  const regWhat = `registry.register(target, guard, verifier, bounty ${units(a.terms.bounty)})`;
  if (dry || !kb || !st.verifier || !st.guard) plan("register", `${regWhat} (escrows the bounty from you)`);
  else rec("register", regWhat, await kb.register(a.owner, { pool: a.target, guard: st.guard, verifier: st.verifier, token: a.bountyToken, terms: a.terms }));
  return finish();

  async function finish(): Promise<Protected> {
    if (!st.sandbox && kb) st.sandbox = await kb.view(kb.registryClient(), "sandbox").catch(() => undefined);
    if (!dry) st.status = "protected";
    persist();
    const t = a.terms;
    return {
      shape: a.shape,
      target: a.target,
      protocol: me,
      registry,
      sandbox: st.sandbox,
      guard: st.guard ?? PLAN_GUARD,
      verifier: st.verifier ?? at,
      canary: st.canary ?? "?",
      bountyToken: a.bountyToken,
      terms: { bounty: units(t.bounty), fullAtBps: t.fullAtBps, minLossBps: t.minLossBps, noticeLedgers: t.noticeLedgers, bond: units(t.bond), armWindow: t.armWindow, graceLedgers: t.graceLedgers ?? 0 },
      steps: st.steps,
      status: dry ? "dry-run" : "protected",
      resumed,
    };
  }
}
