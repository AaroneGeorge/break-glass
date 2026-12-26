// The test tokens' faucet on testnet: TUSDC and TBLND are classic assets of the deployer wrapped as SACs, so only
// accounts the deployer paid hold any. deploy.sh therefore places standing SDEX offers from the issuer (sell the
// token for XLM), and `cli/bg faucet` buys from them: a trustline if missing, then one path payment from XLM. A
// stranger with a Friendbot account can then fund a modified exploit's in-claim address (`cli/bg fund-exploit`).
//
// Offers are found and refreshed through Horizon (Stellar RPC has no "offers of an account" view); the purchase is
// a path payment with a strict receive amount, so it either gets exactly that amount or fails, and never leaves an
// offer of the buyer's behind.
import { Asset, Contract, Horizon, Keypair, Operation, rpc, scValToNative } from "@stellar/stellar-sdk";
import type { BreakGlass } from "../client.js";
import { get, parseUnits, units } from "../util.js";

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";

/**
 * The standing offers deploy.sh places: TUSDC at 0.001 XLM (2,000 TUSDC, the Comet exploit's capital, costs 2 XLM),
 * TBLND at 0.00004 XLM (the demo pools' own price, 0.04 TUSDC). An offer is refreshed when less than half is left.
 */
export const SDEX_OFFERS = [
  { code: "TUSDC", amount: "10000000", priceXlm: "0.001" },
  { code: "TBLND", amount: "100000000", priceXlm: "0.00004" },
] as const;

export type SdexOffer = { code: string; issuer: string; sac: string; offerId: string; amount: string; priceXlm: string; tx?: string; action: "created" | "refreshed" | "kept" };

/** The classic asset behind a Stellar Asset Contract: its `name()` is "CODE:ISSUER" ("native" for XLM). */
export async function sacAsset(bg: BreakGlass, sac: string): Promise<Asset> {
  const sim = await bg.simulate(bg.viewSource, new Contract(sac).call("name"));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${sac} is not a Stellar Asset Contract (name() failed)`);
  const name = String(scValToNative(sim.result!.retval));
  if (name === "native") return Asset.native();
  const [code, issuer] = name.split(":");
  if (!code || !issuer) throw new Error(`${sac}: name() is ${name}, not CODE:ISSUER`);
  return new Asset(code, issuer);
}

const sameAsset = (a: any, asset: Asset) => (asset.isNative() ? a.asset_type === "native" : a.asset_code === asset.getCode() && a.asset_issuer === asset.getIssuer());

/** The offer id a manageSellOffer created or updated, from the transaction's result (getTransaction). */
async function offerIdOf(bg: BreakGlass, hash: string): Promise<string | undefined> {
  const r: any = await bg.server.getTransaction(hash);
  // TransactionResult.result.results[0].tr.manageSellOfferResult.success.offer (an XDR union: created, updated, deleted)
  const results = get(get(r.resultXdr, "result"), "results") ?? [];
  const offer = get(get(get(results[results.length - 1], "tr"), "manageSellOfferResult"), "success");
  const o = get(offer, "offer");
  const entry = o && String(get(o, "switch")?.name ?? "") !== "manageOfferDeleted" ? get(o, "offer") : undefined;
  return entry ? String(get(entry, "offerId")) : undefined;
}

/**
 * Make sure `issuer` has one standing offer selling `code` (its own asset) for XLM at `priceXlm`, with at least half
 * of `amount` left: keep it if so, else refresh it to `amount` (same offer id); create it if there is none. Extra
 * offers for the same pair (from an older deploy) are deleted, so deploys never stack offers. Returns the offer.
 */
export async function ensureSellOffer(bg: BreakGlass, issuer: Keypair, code: string, amount: string, priceXlm: string, horizonUrl = HORIZON_TESTNET): Promise<SdexOffer> {
  const asset = new Asset(code, issuer.publicKey());
  const sac = asset.contractId(bg.passphrase);
  const horizon = new Horizon.Server(horizonUrl);
  const page = await horizon.offers().forAccount(issuer.publicKey()).limit(200).call();
  const mine = page.records.filter((o: any) => sameAsset(o.selling, asset) && sameAsset(o.buying, Asset.native()));
  const [first, ...extra] = mine;
  const ops = extra.map((o: any) => Operation.manageSellOffer({ selling: asset, buying: Asset.native(), amount: "0", price: o.price, offerId: o.id }));
  const keep = first && Number(first.amount) >= Number(amount) / 2 && Number(first.price) === Number(priceXlm);
  if (keep && !ops.length) return { code, issuer: issuer.publicKey(), sac, offerId: String(first.id), amount: first.amount, priceXlm: first.price, action: "kept" };
  if (!keep) ops.push(Operation.manageSellOffer({ selling: asset, buying: Asset.native(), amount, price: priceXlm, offerId: first ? first.id : "0" }));
  const r = await bg.sendClassic(issuer, ops);
  if (!r.ok) throw new Error(`SDEX offer for ${code}: ${r.error}`);
  const offerId = keep ? String(first.id) : first ? String(first.id) : await offerIdOf(bg, r.hash!);
  if (!offerId) throw new Error(`SDEX offer for ${code}: tx ${r.hash} landed but no offer id in its result`);
  return { code, issuer: issuer.publicKey(), sac, offerId, amount: keep ? first.amount : amount, priceXlm, tx: r.hash, action: keep ? "kept" : first ? "refreshed" : "created" };
}

/** What `amount` (display units) of `asset` costs in XLM on the SDEX now (Horizon strict-receive paths); undefined if no path. */
export async function quoteXlm(asset: Asset, amount: string, horizonUrl = HORIZON_TESTNET): Promise<string | undefined> {
  const horizon = new Horizon.Server(horizonUrl);
  const paths = await horizon.strictReceivePaths([Asset.native()], asset, amount).call();
  const best = paths.records.map((p: any) => p.source_amount as string).sort((a, b) => Number(a) - Number(b))[0];
  return best;
}

export type FaucetResult = { asset: string; sac: string; amount: string; costXlm: string; maxXlm: string; trustline: "created" | "existed"; tx?: string; balance: bigint };

/**
 * Buy `amount` (display units, 7 decimals) of the asset behind `sac` with XLM, for `buyer`: one transaction with
 * the trustline (if missing) and a strict-receive path payment to itself, paying at most the current quote plus 2%
 * (or `maxXlm`). Returns the buyer's balance of the SAC after it.
 */
export async function buyWithXlm(bg: BreakGlass, buyer: Keypair, sac: string, amount: string, opts: { horizonUrl?: string; maxXlm?: string } = {}): Promise<FaucetResult> {
  const asset = await sacAsset(bg, sac);
  if (asset.isNative()) throw new Error("that is XLM: Friendbot gives XLM");
  const want = units(parseUnits(amount));
  const horizonUrl = opts.horizonUrl ?? HORIZON_TESTNET;
  const quote = await quoteXlm(asset, want, horizonUrl);
  if (!quote && !opts.maxXlm) throw new Error(`nobody sells ${want} ${asset.getCode()} for XLM on the SDEX now (no path on ${horizonUrl}); the deployment places a standing offer at deploy time`);
  const maxXlm = opts.maxXlm ?? units((parseUnits(quote!) * 102n) / 100n + 1n);
  const account = await new Horizon.Server(horizonUrl).loadAccount(buyer.publicKey());
  const has = account.balances.some((b: any) => b.asset_type !== "native" && b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer());
  const ops = [
    ...(has ? [] : [Operation.changeTrust({ asset })]),
    Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: maxXlm, destination: buyer.publicKey(), destAsset: asset, destAmount: want, path: [] }),
  ];
  const r = await bg.sendClassic(buyer, ops);
  if (!r.ok) throw new Error(`buying ${want} ${asset.getCode()} (at most ${maxXlm} XLM): ${r.error}${r.hash ? ` (tx ${r.hash})` : ""}`);
  return { asset: `${asset.getCode()}:${asset.getIssuer()}`, sac, amount: want, costXlm: quote ?? "?", maxXlm, trustline: has ? "existed" : "created", tx: r.hash, balance: await bg.balance(sac, buyer.publicKey()) };
}
