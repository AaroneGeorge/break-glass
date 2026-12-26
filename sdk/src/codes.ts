// The code table, the Outcome decoder and the plain-language outcome table (docs/API.md, "The code table").
// The Sandbox fails with exactly one u32 code; the Registry returns `NotPaid(code)` or
// `Paid(amount, loss, frozen, freeze_blocks)` and publishes the code in its `claimed` event. This file is the SDK's
// only parser of those codes.

export const LOSS_BASE = 100_000;
export const MAX_BPS = 10_000;

export const CODE = {
  NOT_PROVEN: 1002,
  ALREADY_BROKEN: 1003,
  VERIFIER_FAILED: 1004,
  DEPLOY_FAILED: 1005,
  PROVEN_NO_LOSS: 1006,
  UNDER_FLOOR: 1007,
  UNFREEZE_FAILED: 1008,
  PIN_CHANGED: 1009,
  /** The freeze check only (Sandbox `run_frozen`): the Guard could not freeze the pool in its frame. Never a claim's code. */
  FREEZE_FAILED: 1010,
} as const;

/** Loss in bps for a "proven" code (100_001..=110_000), else undefined. Mirrors `bg_iface::decode_loss`. */
export function decodeLoss(code: number): number | undefined {
  return code > LOSS_BASE && code <= LOSS_BASE + MAX_BPS ? code - LOSS_BASE : undefined;
}

export type CodeInfo = {
  code: number;
  /** Short name, e.g. "Proven", "NotProven", "FoundBroken". */
  name: string;
  /** Loss in the verifier's unit (bps) when proven. */
  lossBps?: number;
  /** A sealed (unarmed) claim with this code pays. */
  paid: boolean;
  /** A sealed (unarmed) claim with this code freezes the pool. */
  frozen: boolean;
  /** What a sealed (unarmed) claim with this code does: payout, freeze, notice (registry `settle`, `claim`). */
  sealed: string;
  /** What happens to an armed claim's freeze and bond (registry `settle`, `claim_armed` and `disarm`). */
  armed: string;
  /** One plain-language sentence for people who do not read code. */
  text: string;
};

/**
 * An armed claim that proved nothing (registry `disarm`, Slashed; an unrevealed arm's `expire` ends the same way):
 * the bond goes to the protocol and a strike doubles the next arm's bond. The pool does not reopen at once: the
 * arm's own freeze (`FrozenBy::Arm`) becomes a grace hold (`FrozenBy::Grace`) for the registration's
 * `grace_ledgers` (720 by default, about an hour), which the owner can release at any time and anyone can end after
 * it (`end_grace`, `cli/bg end-grace`). With no grace period the arm's freeze is lifted at once. A freeze someone
 * else made (an owner's hold, an earlier lock) is never lifted.
 */
export const SLASHED =
  "bond to the protocol and a strike (the next arm costs double); the arm's freeze becomes a grace hold (about an hour by default) that the owner can release at any time and anyone can end after it (end_grace); a freeze someone else made stays";

/** A proven loss at or above the floor: paid by the loss (bg_iface::payout), the pool frozen and held (Proven). */
const PAID_SEALED = "paid by the size of the loss; the pool is frozen and held (Proven) until the owner lifts it";
const PAID_ARMED = "paid by the size of the loss; the pool stays frozen and held (Proven) until the owner lifts it; bond back to the finder";

/** A sealed claim that proved nothing: the Registry pays nothing and freezes nothing. */
const SEALED_NOTHING = "nothing paid, nothing frozen (a freeze someone else made stays)";

/** An armed claim whose loss is public but unpaid (registry `settle`, DisarmReason::Unpaid, lock Proven). */
const UNPAID_HELD = "bond back to the finder (Unpaid); the pool stays frozen under a hold (Proven) that only the owner lifts, because the attack is public now";

const TABLE: Record<number, Omit<CodeInfo, "code">> = {
  [CODE.NOT_PROVEN]: {
    name: "NotProven",
    paid: false,
    frozen: false,
    sealed: SEALED_NOTHING,
    armed: SLASHED,
    text: "Not proven: the value of one pool share did not fall (more than 0.01%) while the attack ran.",
  },
  [CODE.ALREADY_BROKEN]: {
    name: "FoundBroken",
    paid: false,
    frozen: true,
    sealed: "nothing paid; the pool is frozen and held (FoundBroken) until the owner lifts it",
    armed: "bond back to the finder (FoundBroken); the pool stays frozen and held (FoundBroken) until the owner lifts it",
    text: "The pool was already broken before the attack ran, so it was frozen and nothing was paid.",
  },
  [CODE.VERIFIER_FAILED]: {
    name: "VerifierFailed",
    paid: false,
    frozen: false,
    sealed: SEALED_NOTHING,
    armed: SLASHED,
    text: "The pool's health check failed to run, so nothing could be proven.",
  },
  [CODE.DEPLOY_FAILED]: {
    name: "DeployFailed",
    paid: false,
    frozen: false,
    sealed: SEALED_NOTHING,
    armed: SLASHED,
    text: "The attack code could not be uploaded or started.",
  },
  [CODE.PROVEN_NO_LOSS]: {
    name: "ProvenNoLoss",
    paid: false,
    frozen: false,
    sealed: "nothing paid, nothing frozen",
    armed: UNPAID_HELD,
    text: "The health check flagged the pool, but its value did not fall, so there is no loss to pay for.",
  },
  [CODE.UNDER_FLOOR]: {
    name: "UnderFloor",
    paid: false,
    frozen: false,
    sealed: "nothing paid, nothing frozen",
    armed: UNPAID_HELD,
    text: "The attack worked but did less damage than the smallest loss the reward covers, so nothing was paid.",
  },
  [CODE.UNFREEZE_FAILED]: {
    name: "UnfreezeFailed",
    paid: false,
    frozen: false,
    sealed: "does not happen: only an armed claim thaws the pool",
    armed: "bond back to the finder (RoleLost); the Registry lifts no freeze: the freeze is the owner's (it took its emergency role back)",
    text: "The protocol took its emergency role back during the freeze, so the attack could not be tried. The finder's bond is returned.",
  },
  [CODE.PIN_CHANGED]: {
    name: "PinChanged",
    paid: false,
    frozen: false,
    sealed: "nothing paid, nothing frozen; the change is recorded and the escrow can be withdrawn only after a full notice",
    armed: "bond back to the finder (PinChanged); the change is recorded and the pool stays frozen under a hold (PinChanged) that only the owner lifts",
    text: "The pool, its health check or its guard changed code since the reward was posted, so nothing was paid.",
  },
};

/** Everything the code table says about one code. Unknown codes (including 0) are "Unknown", unpaid, unfrozen. */
export function describeCode(code: number): CodeInfo {
  const loss = decodeLoss(code);
  if (loss !== undefined)
    return {
      code,
      name: "Proven",
      lossBps: loss,
      paid: true,
      frozen: true,
      sealed: PAID_SEALED,
      armed: PAID_ARMED,
      text: `Proven: the attack would have cut the pool's value by ${fmtBps(loss)}. The pool was frozen and the reward paid.`,
    };
  const row = TABLE[code];
  if (row) return { code, ...row };
  return {
    code,
    name: "Unknown",
    paid: false,
    frozen: false,
    sealed: SEALED_NOTHING,
    armed: SLASHED,
    text: `Unknown result (code ${code}): treated as not proven.`,
  };
}

/** 241 -> "2.41%". */
export function fmtBps(bps: number): string {
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
}

/** The plain-language outcome table, one row per code (proven shown once, as a range). For the site and docs. */
export const OUTCOME_TABLE: { code: string; name: string; paid: string; frozen: string; sealed: string; armed: string; text: string }[] = [
  {
    code: "100001..=110000",
    name: "Proven",
    paid: "yes",
    frozen: "yes",
    sealed: PAID_SEALED,
    armed: PAID_ARMED,
    text: "Proven: the attack would have cut the pool's value by the loss shown. The pool is frozen and the reward is paid by the size of the loss.",
  },
  ...Object.entries(TABLE).map(([c, r]) => ({ code: c, name: r.name, paid: "no", frozen: r.frozen ? "yes" : "no", sealed: r.sealed, armed: r.armed, text: r.text })),
  { code: "other", name: "Unknown", paid: "no", frozen: "no", sealed: SEALED_NOTHING, armed: SLASHED, text: "Any other result counts as not proven." },
];

/** Payout for a proven loss: `bounty * min(loss, full_at_bps) / full_at_bps` (bg_iface::payout). */
export function payoutFor(bounty: bigint, lossBps: number, fullAtBps: number): bigint {
  return (bounty * BigInt(Math.min(lossBps, fullAtBps))) / BigInt(fullAtBps);
}

// ---------- Outcome ----------

/**
 * The Registry's `Outcome`, decoded. `freezeBlocks` is the freeze check of a paid claim: the same exploit, run again
 * against the pool frozen, took nothing (true), or still took value / the pool could not be frozen / that run failed
 * in another way (false). It is
 * undefined for an Outcome recorded before the Registry had the check (three values).
 */
export type Outcome =
  | { paid: true; amount: bigint; lossBps: number; frozen: boolean; freezeBlocks?: boolean; code: number }
  | { paid: false; code: number; frozen: boolean; info: CodeInfo };

/**
 * Decode an `Outcome` from any of its native forms: the bindings' `{tag, values}`, `scValToNative`'s
 * `["Paid", amount, bps, frozen, freeze_blocks]`, or an already decoded Outcome. `frozen` on NotPaid is what the
 * code table says for a sealed claim (1003 freezes); the `claimed` event carries the exact value.
 */
export function decodeOutcome(v: any): Outcome {
  if (v && typeof v === "object" && "paid" in v && "code" in v) return v as Outcome;
  let tag: string | undefined;
  let vals: any[] = [];
  if (Array.isArray(v)) [tag, ...vals] = v;
  else if (v && typeof v === "object" && "tag" in v) {
    tag = v.tag;
    vals = Array.isArray(v.values) ? [...v.values] : [v.values];
  }
  if (tag === "Paid") {
    const lossBps = Number(vals[1]);
    const o: Outcome = { paid: true, amount: BigInt(vals[0]), lossBps, frozen: Boolean(vals[2]), code: LOSS_BASE + lossBps };
    if (vals.length > 3) o.freezeBlocks = Boolean(vals[3]);
    return o;
  }
  if (tag === "NotPaid") {
    const code = Number(vals[0]);
    const info = describeCode(code);
    return { paid: false, code, frozen: info.frozen, info };
  }
  throw new Error(`not an Outcome: ${JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x))}`);
}

/** What the freeze check says, as a sentence (empty for an Outcome recorded without it). */
export function freezeCheckText(freezeBlocks: boolean | undefined): string {
  if (freezeBlocks === undefined) return "";
  return freezeBlocks
    ? "The same attack run against the frozen pool took nothing: the freeze blocks it."
    : "The same attack still took value from the frozen pool (or the pool could not be frozen, or that run failed): the freeze is not shown to block it.";
}

/**
 * One sentence for an Outcome, e.g. "Paid 12.05 XLM for a 2.41% loss; the pool is frozen.", and for a paid claim
 * with the freeze check a second one (`freezeCheckText`).
 */
export function explainOutcome(o: Outcome, opts: { symbol?: string; decimals?: number } = {}): string {
  const sym = opts.symbol ?? "XLM";
  if (o.paid) {
    const amt = Number(o.amount) / 10 ** (opts.decimals ?? 7);
    const first = `Paid ${amt.toFixed(2).replace(/\.?0+$/, "")} ${sym} for a ${fmtBps(o.lossBps)} loss; the pool is ${o.frozen ? "frozen" : "NOT frozen (the protocol had taken its emergency role back)"}.`;
    const check = freezeCheckText(o.freezeBlocks);
    return check ? `${first} ${check}` : first;
  }
  return o.info.text;
}

// ---------- should this claim be sent? ----------

/**
 * Codes after which an armed claim's bond goes back to the finder (registry `settle` and `disarm`): FoundBroken,
 * Unpaid (1006, 1007), RoleLost (1008) and PinChanged. Every other unpaid code slashes the bond.
 */
export const BOND_BACK = [CODE.ALREADY_BROKEN, CODE.PROVEN_NO_LOSS, CODE.UNDER_FLOOR, CODE.UNFREEZE_FAILED, CODE.PIN_CHANGED] as const;

/** What a claim's simulation says, and whether the clients send it: `send` false means they refuse unless forced. */
export type ClaimVerdict = { send: boolean; kind: "armed" | "sealed"; outcome: Outcome; reason: string };

/**
 * Whether a claim whose simulated Outcome is `o` is worth sending. A claim publishes the exploit Wasm for good, so
 * the SDK, the CLI and the site send it only when it pays, or (armed) when the bond comes back, or (sealed) when it
 * freezes a pool found broken (1003, `report`). An armed claim that would be slashed (1002, 1004, 1005, an unknown
 * code) is refused: sent, it loses the bond and publishes the exploit; not sent, the bond is lost at the arm's expiry
 * but the exploit stays private. A sealed claim that would pay nothing is refused for the same reason.
 * Typical cause of a slash the probe at arm time did not show: the pool's state changed after the arm (on Comet a
 * token transfer to the pool, or `gulp`, is not blocked by the freeze; docs/threat-model.md "Changes between arm and
 * reveal").
 */
export function claimVerdict(o: Outcome, kind: "armed" | "sealed"): ClaimVerdict {
  const sim = o.paid ? `Paid ${o.amount} for ${fmtBps(o.lossBps)}` : `NotPaid(${o.code}) ${o.info.name}`;
  if (o.paid) return { send: true, kind, outcome: o, reason: `the simulation pays (${sim})` };
  if (kind === "armed" && (BOND_BACK as readonly number[]).includes(o.code))
    return { send: true, kind, outcome: o, reason: `the simulation pays nothing but returns the bond (${sim}): ${o.info.armed}` };
  if (kind === "sealed" && o.code === CODE.ALREADY_BROKEN) return { send: true, kind, outcome: o, reason: `the simulation freezes a pool found broken (${sim})` };
  const why =
    kind === "armed"
      ? "it would neither pay nor return the bond: the bond goes to the protocol with a strike, and the exploit Wasm becomes public. Not sending also loses the bond when the arm expires, but keeps the exploit private"
      : "it would pay nothing, and the exploit Wasm becomes public";
  return { send: false, kind, outcome: o, reason: `refused: the simulated outcome is ${sim} (${o.info.text}) and ${why}. If the probe paid at arm time, the pool's state has changed since (docs/threat-model.md, "Changes between arm and reveal")` };
}

// ---------- contract errors ----------

/** Registry errors (docs/API.md "Registry errors"). */
export const REGISTRY_ERRORS: Record<number, string> = {
  1: "NotRegistered",
  2: "AlreadyRegistered",
  3: "AlreadyPaid",
  4: "BadBounty",
  5: "NotPauser",
  6: "NotGuard",
  7: "GuardTargetMismatch",
  8: "BadFullAt",
  9: "BadNotice",
  10: "NoWithdrawRequest",
  11: "NoticeNotOver",
  12: "NoCommitment",
  13: "CommitTooYoung",
  14: "CommitTooOld",
  15: "NotSac",
  16: "NotWasm",
  17: "NotProtocol",
  18: "BadMinLoss",
  19: "BadBond",
  20: "ArmingDisabled",
  21: "Armed",
  22: "NotArmed",
  23: "ArmCooldown",
  24: "ArmExpired",
  25: "ArmNotExpired",
  26: "PinChanged",
  27: "ChangeNoticeNotOver",
  28: "BadDocUrl",
  29: "Frozen",
  30: "BadGrace",
  31: "NotInGrace",
  32: "GraceNotOver",
  33: "ArmBudget",
};

export const COMETKIT_ERRORS: Record<number, string> = { 1: "NotAnAttack", 2: "NoRunsLeft", 3: "BadSpec" };
/**
 * CometVerifier (value per share) errors. NotSac: a pool token is not a Stellar Asset Contract (registration refuses
 * it). NoCanary: the verifier's address held no LP shares when it was constructed (CometKit places them).
 */
export const COMET_VERIFIER_ERRORS: Record<number, string> = { 1: "BadWeights", 2: "WrongPool", 3: "NotSac", 4: "NoCanary" };
/**
 * VaultVerifier (assets per share, contracts/verifiers/vault-assets-per-share) constructor errors. NotIdle: the vault
 * counts assets it does not hold (it deploys capital), which this verifier does not support. NoCanary: the verifier's
 * address held no vault shares when it was constructed.
 */
export const VAULT_VERIFIER_ERRORS: Record<number, string> = { 2: "WrongPool", 3: "NotSac", 4: "BadOffset", 5: "NotIdle", 6: "NoCanary" };
export const GUARD_ERRORS: Record<number, string> = { 1: "EmptyFreeze", 2: "TooManyCalls", 3: "TooManyArgs", 4: "NoUnfreeze", 5: "Frozen", 6: "BadHold" };
/** Comet (ef4cbfad) refuses swaps on a frozen pool with this contract error. */
export const COMET_FROZEN_ERROR = 14;
/** OpenZeppelin `PausableError::EnforcedPause`: a paused OzVault (`when_not_paused`) refuses deposits and withdrawals. */
export const OZ_ENFORCED_PAUSE = 1000;
/** OzVault (contracts/examples/oz-vault) errors; its pause errors are OZ's (1000, 1001), its owner errors OZ's (2100+). */
export const OZ_VAULT_ERRORS: Record<number, string> = {
  1: "NotSac",
  2: "BadAmount",
  3: "NotPauser",
  100: "InsufficientBalance",
  101: "InsufficientAllowance",
  403: "VaultInvalidAssetsAmount",
  404: "VaultInvalidSharesAmount",
  405: "VaultExceededMaxDeposit",
  406: "VaultExceededMaxMint",
  407: "VaultExceededMaxWithdraw",
  408: "VaultExceededMaxRedeem",
  411: "VaultZeroShares",
  412: "VaultZeroAssets",
  1000: "EnforcedPause",
  1001: "ExpectedPause",
};

export type ContractError = { kind: string; code: number; text: string };

/** Find "Error(Contract, #14)" (or "Error(WasmVm, InvalidAction)") in a simulation or diagnostic message. */
export function parseError(msg: string | undefined): ContractError | undefined {
  if (!msg) return undefined;
  const m = /Error\((\w+), #?(\w+)\)/.exec(msg);
  if (!m) return undefined;
  const code = /^\d+$/.test(m[2]) ? Number(m[2]) : NaN;
  return { kind: m[1], code, text: `Error(${m[1]}, ${Number.isNaN(code) ? m[2] : `#${code}`})` };
}

/** Short form of an error message: the contract error if there is one, else its first line. */
export function errorText(msg: string): string {
  return parseError(msg)?.text ?? msg.split("\n")[0].slice(0, 200);
}

/** Name a Registry contract error, e.g. 21 -> "Armed". */
export const registryErrorName = (code: number) => REGISTRY_ERRORS[code] ?? `RegistryError#${code}`;
