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
import { Contract, Keypair, Operation, Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { BreakGlass, type TermsInput, type TxResult } from "../client.js";
import { hexToBytes, randomBytes, scAddress, scBool, scI128, scSymbol, units } from "../util.js";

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

/**
 * The target's shape, read by simulation (nothing sent): Comet answers `get_controller`, the OZ example vault
 * `pauser`, an OZ AccessControl contract `has_role(caller, role)`. Undefined if none answers.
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
  log?: (step: Step) => void;
};

export type Step = { step: string; what: string; hash?: string; ok: boolean; error?: string };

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

/** Run every step on `a.target`; each transaction is logged with its hash. Throws at the first that fails. */
export async function protect(bg: BreakGlass, a: ProtectInput): Promise<Protected> {
  const me = a.owner.publicKey();
  const steps: Step[] = [];
  const rec = <T extends TxResult>(step: string, what: string, r: T): T => {
    const s: Step = { step, what, hash: r.hash, ok: r.ok, error: r.error };
    steps.push(s);
    a.log?.(s);
    if (!r.ok) throw new Error(`${step}: ${what}: ${r.error}${r.hash ? ` (tx ${r.hash})` : ""}`);
    return r;
  };
  const role = a.role ?? "pauser";

  // ---- kit
  let registry = a.registry;
  let sandbox: string | undefined;
  if (!registry) {
    const k = rec("kit", "factory.deploy_kit(you): your own Registry and Sandbox", await bg.invoke(a.owner, bg.kitFactoryClient(a.factory), "deploy_kit", { protocol: me, salt: randomBytes(32) }));
    ({ registry, sandbox } = k.value as { registry: string; sandbox: string });
  }
  const kb = new BreakGlass({ rpcUrl: bg.rpcUrl, passphrase: bg.passphrase, friendbotUrl: bg.friendbotUrl, explorer: bg.explorer, registry, viewSource: me });

  // ---- verifier, its canary first (the verifier reads it at construction and refuses to start without it)
  const salt = randomBytes(32);
  const at = bg.contractIdFor(me, salt);
  let ctor: xdr.ScVal[];
  let wasm: string;
  let canary: bigint;
  if (a.shape === "comet") {
    const tokens: string[] = (await answers(bg, me, call(a.target, "get_tokens"))) ?? [];
    if (tokens.length < 2) throw new Error(`${a.target}: get_tokens gave ${tokens.length} tokens`);
    const weights = a.weights ?? (await cometWeights(bg, a.target, tokens, me));
    if (weights.length !== tokens.length) throw new Error(`--weights: ${weights.length} weights for ${tokens.length} tokens`);
    const lp = await bg.balance(a.target, me);
    canary = lp / COMET_CANARY_PART;
    if (canary <= 0n) throw new Error(`you hold ${units(lp)} LP shares of ${a.target}: the verifier's canary is 1/${COMET_CANARY_PART} of them, so hold some first (join the pool)`);
    rec("canary", `send ${units(canary)} LP shares (1/${COMET_CANARY_PART} of yours) to the verifier's address ${at}`, await bg.transfer(a.owner, a.target, at, canary));
    ctor = [scAddress(a.target), xdr.ScVal.scvVec(tokens.map(scAddress)), xdr.ScVal.scvVec(weights.map((w) => xdr.ScVal.scvU32(w)))];
    wasm = a.verifierWasm.comet;
  } else {
    canary = VAULT_CANARY;
    rec("canary", `vault.deposit(${units(canary)}, receiver = the verifier's address ${at}, from you)`, await bg.send(a.owner, call(a.target, "deposit", scI128(canary), scAddress(at), scAddress(me), scAddress(me))));
    ctor = [scAddress(a.target)];
    wasm = a.verifierWasm.vault;
  }
  const v = rec(
    "verifier",
    `deploy the ${a.shape === "comet" ? "Comet value-per-share" : "vault assets-per-share"} verifier at ${at}`,
    await bg.send(a.owner, Operation.createCustomContract({ address: Address.fromString(me), wasmHash: hexToBytes(wasm) as any, salt: salt as any, constructorArgs: ctor })),
  );
  const verifier = v.value as string;
  if (verifier !== at) throw new Error(`the verifier deployed at ${verifier}, not at its canary's address ${at}`);

  // ---- Guard
  const comet = a.shape === "comet";
  const freeze = comet ? [{ func: "set_freeze_status", args: [scBool(true)] }] : [{ func: "pause", args: [scSymbol("__self")] }];
  const unfreeze = comet ? [{ func: "set_freeze_status", args: [scBool(false)] }] : [{ func: "unpause", args: [scSymbol("__self")] }];
  const getter = comet ? "get_controller" : role;
  const g = rec(
    "guard",
    `registry.${a.shape === "role" ? "new_role_guard" : "new_guard"}(target, freeze [${freeze[0].func}], unfreeze [${unfreeze[0].func}], ${a.shape === "role" ? `role ${role}` : `getter ${getter}`})`,
    await kb.newGuard(a.owner, { target: a.target, freeze, unfreeze, role: getter, hasRole: a.shape === "role" }),
  );
  const guard = g.value as string;

  // ---- the role, to the Guard
  if (a.shape === "pauser") rec("role", `vault.${a.setter ?? "set_pauser"}(guard)`, await bg.send(a.owner, call(a.target, a.setter ?? "set_pauser", scAddress(guard))));
  else if (a.shape === "role") rec("role", `grant_role(guard, ${role}, you) (OZ AccessControl)`, await bg.send(a.owner, call(a.target, "grant_role", scAddress(guard), scSymbol(role), scAddress(me))));
  else rec("role", "pool.set_controller(guard) (Comet)", await bg.send(a.owner, call(a.target, "set_controller", scAddress(guard))));

  // ---- register
  rec("register", `registry.register(target, guard, verifier, bounty ${units(a.terms.bounty)})`, await kb.register(a.owner, { pool: a.target, guard, verifier, token: a.bountyToken, terms: a.terms }));
  if (!sandbox) sandbox = await kb.view(kb.registryClient(), "sandbox").catch(() => undefined);

  const t = a.terms;
  return {
    shape: a.shape,
    target: a.target,
    protocol: me,
    registry: registry!,
    sandbox,
    guard,
    verifier,
    canary: units(canary),
    bountyToken: a.bountyToken,
    terms: { bounty: units(t.bounty), fullAtBps: t.fullAtBps, minLossBps: t.minLossBps, noticeLedgers: t.noticeLedgers, bond: units(t.bond), armWindow: t.armWindow, graceLedgers: t.graceLedgers ?? 0 },
    steps,
  };
}
