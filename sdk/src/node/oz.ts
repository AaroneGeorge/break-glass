// The second pool shape on testnet: OzVault (contracts/examples/oz-vault), a vault on OpenZeppelin Stellar
// Contracts' FungibleVault (ERC-4626), Pausable and Ownable whose narrow `pauser` role a Guard holds. Shared by deploy.sh (scripts/bg-deploy.ts,
// the published OZ pairs), run.sh --oz (scripts/bg-story.ts, a fresh stack) and scripts/bg-oz.ts (the evidence run
// on the published pair).
//
// One pair: a protected vault (Guard = pauser, freeze [pause(__self)], unfreeze [unpause(__self)], role getter
// `pauser`, verifier bg_verifier_vault, a registered bounty) and an unprotected twin (the owner is its pauser), each
// seeded with 1,000 TUSDC by the deployer, plus two Runner salts for the thief. The vault has a planted bug (withdraw
// clamps the shares it burns), and bg_exploit_oz_vault takes the whole vault for a 1 TUSDC deposit.
import { Contract, Keypair } from "@stellar/stellar-sdk";
import { BreakGlass, runnerOp, type TermsInput, type TxResult } from "../client.js";
import { OZ_ENFORCED_PAUSE, explainOutcome, parseError, payoutFor } from "../codes.js";
import type { DeployedPair } from "../deployment.js";
import { randomBytes, scAddress, scI128, scSymbol, units } from "../util.js";
import { Book, U, deployContract, fundRunnerSalt, type Stack } from "./stack.js";

/** Wasm short names the OZ pairs need (files bg_<name>.wasm). */
export const OZ_WASM = ["oz_vault", "verifier_vault", "exploit_oz_vault", "exploit_oz_normal"] as const;
/** Each vault's seed deposit, the exploit's capital (TUSDC) and the bounty (XLM). */
export const OZ = { seedTusdc: 1_000, capitalTusdc: 1, bountyXlm: 50 };
const SEED = BigInt(OZ.seedTusdc) * U;
const CAP = BigInt(OZ.capitalTusdc) * U;

export type OzKit = { registry: string; sandbox: string; exploitAddress: string; normalAddress: string; bg: BreakGlass; txs: Record<string, string> };

/** A kit of its own for the OZ vault protocol (protocol = `owner`), with the two in-claim exploit addresses funded. */
export async function setupOzKit(bg: BreakGlass, s: Stack, owner: Keypair, wasm: { exploit: Uint8Array; normal: Uint8Array }, book: Book): Promise<OzKit> {
  const kit = book.add("oz.kit", "owner", "factory.deploy_kit(owner) for the OZ vault protocol", await bg.invoke(owner, bg.kitFactoryClient(s.factory), "deploy_kit", { protocol: owner.publicKey(), salt: randomBytes(32) }));
  const { registry, sandbox } = kit.value as { registry: string; sandbox: string };
  const k = new BreakGlass({ rpcUrl: bg.rpcUrl, passphrase: bg.passphrase, registry, viewSource: owner.publicKey() });
  const f1 = book.add("oz.fund", "owner", "fund exploit_oz_vault's in-claim address (1 TUSDC)", await k.fundExploit(owner, wasm.exploit, s.tusdc, CAP)) as TxResult & { address: string };
  const f2 = book.add("oz.fund", "owner", "fund exploit_oz_normal's in-claim address (1 TUSDC)", await k.fundExploit(owner, wasm.normal, s.tusdc, CAP)) as TxResult & { address: string };
  return { registry, sandbox, exploitAddress: f1.address, normalAddress: f2.address, bg: k, txs: { kit: kit.hash!, fundExploit: f1.hash!, fundNormal: f2.hash! } };
}

const call = (id: string, fn: string, ...args: any[]) => new Contract(id).call(fn, ...args);

/** Deploy an OzVault on TUSDC owned by `owner` with `pauser`, and seed it with 1,000 TUSDC from `owner`. */
async function seededVault(bg: BreakGlass, s: Stack, owner: Keypair, vaultHash: string, pauser: string, book: Book, step: string, label: string): Promise<{ id: string; deployTx: string; seedTx: string }> {
  const id = await deployContract(bg, owner, `${label} (OzVault, pauser ${pauser === owner.publicKey() ? "owner" : "Guard"})`, vaultHash, [scAddress(owner.publicKey()), scAddress(s.tusdc), scAddress(pauser)], book);
  const deployTx = book.rows.at(-1)!.hash!;
  const me = scAddress(owner.publicKey());
  const seed = book.add(step, "owner", `${label}.deposit(${OZ.seedTusdc} TUSDC, owner, owner, owner)`, await bg.send(owner, call(id, "deposit", scI128(SEED), me, me, me)));
  return { id, deployTx, seedTx: seed.hash! };
}

/**
 * One OZ pair: the protected vault (deployed with the owner as pauser, seeded, verifier, Guard, `set_pauser(guard)`,
 * `register`) and its twin, and two funded Runner salts. Returns it in the DeployedPair shape.
 */
export async function ozPair(bg: BreakGlass, s: Stack, kit: OzKit, owner: Keypair, terms: TermsInput, hashes: { vault: string; verifier: string }, book: Book, id: string): Promise<DeployedPair & { txs: Record<string, string> }> {
  const p = await seededVault(bg, s, owner, hashes.vault, owner.publicKey(), book, id, "vault");
  const verifier = await deployContract(bg, owner, "vault verifier (assets per share)", hashes.verifier, [scAddress(p.id)], book);
  const verifierTx = book.rows.at(-1)!.hash!;
  const g = book.add(id, "owner", "registry.new_guard(vault, [pause(self)], [unpause(self)], pauser)", await kit.bg.newGuard(owner, { target: p.id, freeze: [{ func: "pause", args: [scSymbol("__self")] }], unfreeze: [{ func: "unpause", args: [scSymbol("__self")] }], role: "pauser" }));
  const guard = g.value as string;
  const sp = book.add(id, "owner", "vault.set_pauser(guard) (OZ only_owner)", await bg.send(owner, call(p.id, "set_pauser", scAddress(guard))));
  const reg = book.add(id, "owner", `registry.register(vault, guard, verifier, ${units(terms.bounty)} XLM)`, await kit.bg.register(owner, { pool: p.id, guard, verifier, token: s.xlm, terms }));
  const t = await seededVault(bg, s, owner, hashes.vault, owner.publicKey(), book, id, "twin");
  const twinSalt = await fundRunnerSalt(bg, s, owner, book, id, "fund twinSalt (1 TUSDC at the Runner's address)", owner, CAP);
  const stealSalt = await fundRunnerSalt(bg, s, owner, book, id, "fund stealSalt (1 TUSDC)", owner, CAP);
  return {
    id,
    protected: p.id,
    guard,
    verifier,
    twin: t.id,
    twinSalt,
    stealSalt,
    spawnTx: reg.hash,
    txs: { vault: p.deployTx, seed: p.seedTx, verifier: verifierTx, guard: g.hash!, setPauser: sp.hash!, register: reg.hash!, twin: t.deployTx, twinSeed: t.seedTx },
  };
}

type Check = (section: string, what: string, pass: boolean, detail: string) => void;

export type OzStoryResult = {
  twin: { pool: string; before: string; after: string; thiefGain: string; tx?: string };
  probe: { raw: string; lossBps: number; normalRaw: string; normalCode: number };
  protected: { pool: string; before: string; after: string; afterThief: string; paused: boolean };
  claim: { armTx?: string; armLedger?: number; tx?: string; ledger?: number; lossBps: number; paid: string; code?: number; frozen: boolean; text: string; feesXlm: string };
  steal: { tx?: string; ledger?: number; error?: string; simulation?: string };
  timings: { freezeToResult: number };
};

/**
 * The OZ story on one fresh pair, asserting only deterministic outcomes through `check`: the twin drained for real
 * by the thief; the protected vault probed (paid, 10000 bps; normal use 1002), armed (paused at once), claimed (paid
 * the formula, still paused, balance unchanged, bond back); the thief's run, signed before the arm, refused with
 * OpenZeppelin's EnforcedPause (#1000).
 */
export async function ozStory(
  bg: BreakGlass,
  s: Stack,
  kit: OzKit,
  pair: DeployedPair,
  who: { finder: Keypair; whitehat: Keypair; thief: Keypair },
  wasm: { exploit: Uint8Array; normal: Uint8Array },
  terms: TermsInput,
  book: Book,
  check: Check,
): Promise<OzStoryResult> {
  const A = s.tusdc;
  const k = kit.bg;
  const { finder, whitehat, thief } = who;
  const n = (v: bigint) => units(v);
  // ---- the twin, for real
  const [t0] = await bg.sacBalances([{ token: A, holder: pair.twin }]);
  const twinRun = book.add("oz.twin", "thief", "runner.run(exploit_oz_vault, twin) FOR REAL", await bg.send(thief, runnerOp(s.runner, wasm.exploit, pair.twin, pair.twinSalt)));
  const thiefAt = bg.runnerAddress(s.runner, pair.twinSalt);
  const [t1, gain] = await bg.sacBalances([{ token: A, holder: pair.twin }, { token: A, holder: thiefAt }]);
  check("oz", "twin vault drained for real by a 1 TUSDC deposit", t1 === 0n && t0 > 0n, `TUSDC ${n(t0)} -> ${n(t1)}`);
  check("oz", "the thief took the whole vault", gain === t0 + CAP, `thief's contract holds ${n(gain)} TUSDC`);
  // ---- probes (simulated, nothing sent)
  const P = pair.protected;
  const pr = await k.probe(P, wasm.exploit);
  check("oz", "probe proves a total loss (10000 bps)", pr.outcome.paid && pr.outcome.lossBps === 10_000, `${pr.raw}: ${explainOutcome(pr.outcome)}`);
  const pn = await k.probe(P, wasm.normal);
  check("oz", "probe of normal use (deposit, withdraw, redeem) is not proven (1002)", pn.code === 1002, pn.raw);
  // ---- arm, claim
  const stealPrep = await bg.prepare(thief, runnerOp(s.runner, wasm.exploit, P, pair.stealSalt));
  check("oz", "before the freeze the thief's run simulates fine (it would drain the vault)", stealPrep.ok, stealPrep.ok ? "signed, held back" : stealPrep.error);
  const [p0] = await bg.sacBalances([{ token: A, holder: P }]);
  const [f0, w0] = [await bg.xlmBalance(finder.publicKey()), await bg.xlmBalance(whitehat.publicKey())];
  const tArm = Date.now();
  const armed = await k.arm(finder, { pool: P, payee: whitehat.publicKey(), wasm: wasm.exploit });
  book.add("oz.arm", "finder", "registry.arm(finder, vault, commitment)  [bond, pause now]", armed);
  const fz = await bg.vaultFrozen(P);
  check("oz", "arm paused the vault at once (OZ Pausable through the Guard)", fz.frozen && (await bg.vaultPaused(P)) === true, `paused() = true; deposit simulation: ${fz.error}`);
  const claim = await k.claimArmed(finder, { pool: P, payee: whitehat.publicKey(), wasm: wasm.exploit, salt: armed.salt }, { armedAtLedger: armed.ledger });
  book.add("oz.claim", "finder", "registry.claim_armed(payee = whitehat, padded)", claim);
  const freezeToResult = Math.round((Date.now() - tArm) / 100) / 10;
  const o = claim.outcome!;
  const paid = o.paid ? o.amount : 0n;
  check("oz", "paid by loss: Paid(bounty x min(loss, full_at) / full_at), frozen", o.paid && o.frozen && o.lossBps === 10_000 && paid === payoutFor(terms.bounty, o.lossBps, terms.fullAtBps), explainOutcome(o));
  const ev = claim.claimed;
  check("oz", "claimed event: kind Armed, code 110000, frozen", !!ev && ev.kind === "Armed" && ev.code === 110_000 && ev.paid === paid && ev.frozen, ev ? `code ${ev.code}, paid ${n(ev.paid)}, frozen ${ev.frozen}` : "missing");
  const w1 = await bg.xlmBalance(whitehat.publicKey());
  check("oz", "the payee received exactly the payout", w1 - w0 === paid, `+${n(w1 - w0)} XLM`);
  const f1 = await bg.xlmBalance(finder.publicKey());
  const fees = (armed.feeCharged ?? 0n) + (claim.feeCharged ?? 0n);
  check("oz", "the finder got the bond back (paid only fees)", f0 - f1 === fees, `fees ${n(fees)} XLM`);
  const [p1] = await bg.sacBalances([{ token: A, holder: P }]);
  check("oz", "vault balance unchanged (the drain ran only in the erased frame)", p1 === p0, `TUSDC ${n(p1)}`);
  check("oz", "still paused after the claim", (await bg.vaultPaused(P)) === true, "paused() = true");
  // ---- the thief, now
  const steal = await bg.submit(stealPrep);
  book.add("oz.steal", "thief", "runner.run(exploit_oz_vault, vault) after the pause (pre-signed)", steal, false);
  const sim = await bg.send(thief, runnerOp(s.runner, wasm.exploit, P, pair.stealSalt), { simulateOnly: true });
  const se = parseError(sim.error);
  check("oz", "the thief is refused with OpenZeppelin's EnforcedPause (#1000)", !steal.ok && !sim.ok && se?.kind === "Contract" && se.code === OZ_ENFORCED_PAUSE, `on-chain: ${steal.error}; simulation: ${sim.error}`);
  const [p2] = await bg.sacBalances([{ token: A, holder: P }]);
  check("oz", "vault still unchanged after the thief", p2 === p0, `TUSDC ${n(p2)}`);
  return {
    twin: { pool: pair.twin, before: n(t0), after: n(t1), thiefGain: n(gain - CAP), tx: twinRun.hash },
    probe: { raw: pr.raw, lossBps: pr.outcome.paid ? pr.outcome.lossBps : 0, normalRaw: pn.raw, normalCode: pn.code },
    protected: { pool: P, before: n(p0), after: n(p1), afterThief: n(p2), paused: true },
    claim: { armTx: armed.hash, armLedger: armed.ledger, tx: claim.hash, ledger: claim.ledger, lossBps: o.paid ? o.lossBps : 0, paid: n(paid), code: ev?.code, frozen: o.paid && o.frozen, text: explainOutcome(o), feesXlm: n(fees) },
    steal: { tx: steal.hash, ledger: steal.ledger, error: steal.error, simulation: sim.error },
    timings: { freezeToResult },
  };
}

/** The pair's ids as a short table row for logs. */
export const ozPairLine = (p: DeployedPair) => `${p.id}: vault ${p.protected}, twin ${p.twin}, guard ${p.guard}, verifier ${p.verifier}`;
