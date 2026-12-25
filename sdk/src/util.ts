// Small helpers shared by the SDK. Browser-safe: Web Crypto and Uint8Array only, no Node APIs.
import { Address, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Read a field of an XDR object. SDK 17 builds field-style objects (`entry.contractData.val`); older js-xdr
 * objects use methods (`entry.contractData().val()`). This reads either.
 */
export function get(o: any, k: string): any {
  if (o === undefined || o === null) return undefined;
  const v = o[k];
  return typeof v === "function" ? v.call(o) : v;
}

export function hexToBytes(h: string): Uint8Array {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error(`not a hex string: ${h.slice(0, 20)}`);
  return Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
}

export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const sha256 = (b: Uint8Array): Uint8Array => new Uint8Array(hash(b as any));

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

/** Bytes the SDK's XDR builders accept (they want a Buffer-like; a Uint8Array works in both runtimes). */
export const asXdrBytes = (b: Uint8Array): any => b;

export const scAddress = (a: string) => nativeToScVal(Address.fromString(a));
export const scI128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const scU32 = (v: number) => nativeToScVal(v, { type: "u32" });
export const scSymbol = (s: string) => xdr.ScVal.scvSymbol(s);
export const scBytes = (b: Uint8Array) => xdr.ScVal.scvBytes(asXdrBytes(b));
export const scVec = (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
export const scBool = (b: boolean) => xdr.ScVal.scvBool(b);

/** JSON.stringify that writes bigints as strings and byte arrays as hex. */
export function toJson(v: unknown, space?: number): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Uint8Array ? bytesToHex(x) : x), space);
}

/** Display a 7-decimal token amount (stroops for XLM): 120500000n -> "12.05". */
export function units(v: bigint | number | string, decimals = 7): string {
  const n = BigInt(v);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const base = 10n ** BigInt(decimals);
  const frac = (a % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${a / base}${frac ? `.${frac}` : ""}`;
}

/** Parse "12.05" (display units) into the token's smallest unit. */
export function parseUnits(s: string, decimals = 7): bigint {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s.trim());
  if (!m) throw new Error(`not an amount: ${s}`);
  const frac = (m[3] ?? "").padEnd(decimals, "0");
  if (frac.length > decimals) throw new Error(`too many decimals: ${s}`);
  const v = BigInt(m[2]) * 10n ** BigInt(decimals) + BigInt(frac || "0");
  return m[1] ? -v : v;
}

export const isContractId = (s: string) => StrKey.isValidContract(s);
export const isAccountId = (s: string) => StrKey.isValidEd25519PublicKey(s);

/** Contract id that `deployer` gets for `salt` (Runner, Launcher and factory deploys). */
export function contractIdFor(deployer: string, salt: Uint8Array, passphrase: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: asXdrBytes(sha256(new TextEncoder().encode(passphrase))),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt: asXdrBytes(salt) }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()) as any);
}

/** Raw 32 bytes of an XDR `Hash` / `ContractId` field, in either XDR object style. */
export function hashBytes(h: any): Uint8Array {
  if (h instanceof Uint8Array) return h;
  const v = get(h, "value");
  if (v instanceof Uint8Array) return v;
  throw new Error("not an XDR hash");
}
