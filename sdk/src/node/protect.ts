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
// the same command again. `dryRun` prints every step, the role hand-over and register included, and sends nothing.
import { Contract, Keypair, Operation, Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, type TermsInput, type TxResult } from "../client.js";
import { bytesToHex, hexToBytes, randomBytes, scAddress, scBool, scI128, scSymbol, units } from "../util.js";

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
  const exists = async (id: string | undefined) => !!id && (await bg.wasmHashOf(id).catch(() => undefined)) !== undefined;
  const role = a.role ?? "pauser";

  // ---- kit
  if (!st.registry && a.registry) st.registry = a.registry;
  if (st.registry && !a.registry && r0?.registry && (await exists(r0.registry))) skip("kit", `factory.deploy_kit(you): Registry ${st.registry}`);
  else if (!st.registry) {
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
  if (kb && (await kb.registration(a.target).catch(() => undefined))) {
    if (r0?.guard && r0.verifier) {
      skip("register", `registry.register(target, guard, verifier): ${a.target} is registered in ${registry}`);
      return finish();
    }
    throw new Error(`${a.target} is already registered in ${registry}`);
  }

  // ---- verifier, its canary first (the verifier reads it at construction and refuses to start without it)
  let ctor: xdr.ScVal[];
  let wasm: string;
  let canary: bigint;
  const verifierDone = await exists(st.verifier ?? at);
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
    wasm = a.verifierWasm.comet;
  } else {
    const held = await bg.balance(a.target, at).catch(() => 0n);
    canary = held > 0n ? held : VAULT_CANARY;
    const what = `vault.deposit(${units(canary)}, receiver = the verifier's address ${at}, from you)`;
    if (held > 0n) skip("canary", what);
    else if (dry) plan("canary", what);
    else rec("canary", what, await bg.send(a.owner, call(a.target, "deposit", scI128(canary), scAddress(at), scAddress(me), scAddress(me))));
    ctor = [scAddress(a.target)];
    wasm = a.verifierWasm.vault;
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
  if (await exists(st.guard)) skip("guard", `${gwhat}: Guard ${st.guard}`);
  else if (dry || !kb) plan("guard", gwhat);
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
