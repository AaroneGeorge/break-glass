// Where the page's contract ids come from. Order: the repo's `deployments/testnet.json` (written by deploy.sh,
// bundled at build time) if it is there and has spare pairs; otherwise the spike's round-3 contracts with the E0
// spare pairs (`src/data/e0-pairs.json`). The page shows which source it uses.
import { Networks } from "@stellar/stellar-sdk";
import e0Pairs from "./data/e0-pairs.json";

export type Pair = {
  id: string;
  /** Comet pool with the Guard as controller, registered with a bounty. */
  protected: string;
  guard?: string;
  verifier?: string;
  /** Unprotected Comet twin, same starting balances. */
  twin: string;
  /** Runner salt whose deploy address holds the attack capital for the real run on the twin (hex, 32 bytes). */
  twinSalt: string;
  /** Runner salt with capital for the thief's attempt on the frozen pool (it fails, so the capital stays). */
  stealSalt: string;
};

export type Deployment = {
  source: "deployments/testnet.json" | "spike round 3 (E0)";
  date: string;
  rpcUrl: string;
  friendbotUrl: string;
  passphrase: string;
  explorer: string;
  /** Any funded testnet account, used only as the source of read-only simulations before the visitor has keys. */
  viewSource: string;
  contracts: { registry: string; sandbox: string; launcher: string; runner: string; xlm: string; tusdc: string; tblnd: string; factory?: string; cometkit?: string };
  exploitWasm: string;
  exploitSha256?: string;
  terms: { bountyXlm: number; bondXlm: number; fullAtBps: number; armWindow: number; weightA: number };
  pairs: Pair[];
};

export const DEFAULT_RPC = "https://soroban-testnet.stellar.org";

const SPIKE_R3: Omit<Deployment, "pairs"> = {
  source: "spike round 3 (E0)",
  date: "2026-12-20",
  rpcUrl: DEFAULT_RPC,
  friendbotUrl: "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
  explorer: "https://stellar.expert/explorer/testnet",
  viewSource: "GCA77SMCV6G3HQE4VCRQ3FEIMTHWYIBRRXR47TIAB4DOZFLI35U2WDEM",
  contracts: {
    registry: "CBIXTIOMU42ZG2Q3A22MXEXL7B7BS4PP4APPGTPTGUKJ4UB72KZ2LHJO",
    sandbox: "CBLVJPQDUTIXH3D7OBIWWPVKBM2R2SWSKLIBX7GO56MAPHB3D5B3FPWS",
    launcher: "CDDKA72RG5EHFXTS3NQASYZZLWYDITPK4GPW37QYOQGDM7623FDQGOZV",
    runner: "CA3WGB6D24JMMQLKXC3K4AJZRM3LN3PJUD2NOLVNB4YTT64BELIM4SRR",
    xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    tusdc: "CA7CIRFXARMNYA4ZVZQFMDH4PAK56GAD62SE6WIODHUUQOAJTCD7U5T5",
    tblnd: "CDRSLQMI32TL534XC4UKVNFOIKB54S4DNIPC7YSMHXU7IFUJZUUHFTDE",
    factory: "CC67J3AOTGKX2FET2CZXELMW6XFVCUPIILZ5HG2WSGWFLS4Y62VAH36I",
    cometkit: "CD5XQHFEQTSFNQTORVVNCW2ZXMZY7KZOQ56W4NFOR5QMAA23WPC3GTKL",
  },
  exploitWasm: "exploit_comet.wasm",
  exploitSha256: "1c467c4045b1600adf719266fc94d1197a94e736c34eb763f3bec4ff4408fe34",
  terms: { bountyXlm: 50, bondXlm: 5, fullAtBps: 1000, armWindow: 6, weightA: 0.2 },
};

const pick = (o: any, ...names: string[]) => names.map((n) => n.split(".").reduce((v, k) => v?.[k], o)).find((v) => v !== undefined && v !== null);

/**
 * Map track C's deployments/testnet.json onto the page's shape. Its exact field names are not frozen yet, so a
 * few spellings are accepted; anything missing falls back to the spike value only where that is safe (network
 * settings), never for contract ids.
 */
export function normalizeDeployment(raw: any): Deployment | undefined {
  const c = raw?.contracts ?? raw?.ids ?? raw;
  const registry = pick(c, "registry", "kit.registry", "canonical.registry");
  const pairsRaw: any[] = pick(raw, "pairs", "sparePairs", "spare_pairs", "spares") ?? [];
  if (!registry || !pairsRaw.length) return undefined;
  const pairs: Pair[] = pairsRaw
    .map((p, i) => ({
      id: String(pick(p, "id", "name") ?? `pair-${i}`),
      protected: pick(p, "protected", "pool", "protectedPool", "protected.pool"),
      guard: pick(p, "guard", "protected.guard"),
      verifier: pick(p, "verifier", "protected.verifier"),
      twin: pick(p, "twin", "twinPool", "twin.pool"),
      twinSalt: pick(p, "twinSalt", "twin_salt", "twin.salt", "thiefSalt"),
      stealSalt: pick(p, "stealSalt", "steal_salt", "steal.salt"),
    }))
    .filter((p) => p.protected && p.twin && p.twinSalt && p.stealSalt);
  if (!pairs.length) return undefined;
  return {
    source: "deployments/testnet.json",
    date: String(pick(raw, "date", "deployedAt", "runDate") ?? "").slice(0, 10),
    rpcUrl: pick(raw, "rpcUrl", "network.rpcUrl") ?? DEFAULT_RPC,
    friendbotUrl: pick(raw, "friendbotUrl", "network.friendbotUrl") ?? SPIKE_R3.friendbotUrl,
    passphrase: pick(raw, "passphrase", "network.passphrase") ?? Networks.TESTNET,
    explorer: SPIKE_R3.explorer,
    viewSource: pick(raw, "viewSource", "owner", "protocol", "kit.protocol") ?? SPIKE_R3.viewSource,
    contracts: {
      registry,
      sandbox: pick(c, "sandbox", "kit.sandbox"),
      launcher: pick(c, "launcher"),
      runner: pick(c, "runner"),
      xlm: pick(c, "xlm", "xlmSac", "native") ?? SPIKE_R3.contracts.xlm,
      tusdc: pick(c, "tusdc", "TUSDC", "tokens.TUSDC"),
      tblnd: pick(c, "tblnd", "TBLND", "tokens.TBLND"),
      factory: pick(c, "factory", "kitFactory"),
      cometkit: pick(c, "cometkit", "cometKit"),
    },
    exploitWasm: pick(raw, "exploitWasm", "wasm.exploit_comet") ?? SPIKE_R3.exploitWasm,
    exploitSha256: pick(raw, "exploitSha256", "hashes.exploit_comet"),
    terms: { ...SPIKE_R3.terms, ...(raw.terms ?? {}) },
    pairs,
  };
}

const bundledTestnet = import.meta.glob("../../deployments/testnet.json", { eager: true, import: "default" }) as Record<string, any>;

/** Bundled at build time: no network call. `rpcOverride` is the visitor's RPC setting. */
export function loadDeployment(rpcOverride?: string): Deployment {
  const d: Deployment = normalizeDeployment(Object.values(bundledTestnet)[0]) ?? { ...SPIKE_R3, pairs: (e0Pairs as any).pairs ?? [] };
  if (rpcOverride) d.rpcUrl = rpcOverride;
  return d;
}
