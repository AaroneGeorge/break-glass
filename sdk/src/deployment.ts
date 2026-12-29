// The shape of deployments/testnet.json (written by deploy.sh) and the network defaults. The site, the CLI,
// run.sh and the README read only this file for contract ids. Field names follow the first deployment file
// (the first minimal deploy); everything after `deployTxs` was added by deploy.sh.
import { Networks } from "@stellar/stellar-sdk";

export const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
  explorer: "https://stellar.expert/explorer/testnet",
} as const;

/** One spare pair for the site: a protected Comet pool and its unprotected twin, ready on page load. */
export type DeployedPair = {
  id: string;
  /** Comet pool with the Guard as controller, registered with a bounty. */
  protected: string;
  guard: string;
  verifier: string;
  /** Unprotected Comet twin with the same starting balances. */
  twin: string;
  /** Runner salt (hex, 32 bytes) whose deploy address holds the attack capital for the real run on the twin. */
  twinSalt: string;
  /** Runner salt with capital for the thief's attempt on the frozen protected pool (it fails, so it stays funded). */
  stealSalt: string;
  spawnTx?: string;
  /** Deploy transactions by step (OZ vault pairs: vault, seed, verifier, guard, setPauser, register, twin, twinSeed). */
  txs?: Record<string, string>;
};

export type DeployedContract = { id: string; wasm: string };

export type Deployment = {
  network: "testnet";
  /** ISO date-time of the deploy, and the ledger it started at (a testnet reset restarts ledger numbers). */
  date: string;
  ledger: number;
  rpcUrl: string;
  passphrase: string;
  friendbotUrl: string;
  /** A funded account, used only as the source of read-only simulations (the deployer, issuer of the test tokens). */
  viewSource: string;
  /** The deployer: issuer of TUSDC and TBLND, protocol of the Comet kit. */
  owner: string;
  /** Flat contract ids (the site's adapter reads these names). */
  contracts: {
    registry: string;
    sandbox: string;
    launcher: string;
    runner: string;
    factory: string;
    cometkit: string;
    xlm: string;
    tusdc: string;
    tblnd: string;
  };
  /** Where each demo attack runs inside a claim on this kit; each is pre-funded with the attack capital. */
  inlineExploitAddress: Record<string, string>;
  /** The demo attack: file name and sha256. */
  exploitWasm: string;
  exploitSha256: string;
  /** sha256 of every Wasm the deployment uses, by short name (registry, cometkit, comet_ef4cbfad, ...). */
  wasmSha256: Record<string, string>;
  /** Terms of the Comet pairs, in display units. */
  terms: { bountyXlm: number; bondXlm: number; fullAtBps: number; minLossBps: number; armWindow: number; noticeLedgers: number; graceLedgers?: number; weightA: number; docSha256?: string; docUrl?: string };
  /** Attack capital per run and each pool's starting balances, in display units. */
  capital: { perRunTusdc: number; poolTusdc: number; poolTblnd: number };
  /** Spare pairs for the site's visitors. */
  pairs: DeployedPair[];
  deployTxs?: Record<string, string>;

  // ---- added by deploy.sh ----
  /** File format version (2 = deploy.sh). */
  version?: number;
  explorer?: string;
  /** Git commit the Wasm was built from. */
  commit?: string;
  /** Every deployed contract instance and the Wasm hash it must run (the health check compares both). */
  instances: Record<string, DeployedContract>;
  /** Kits from the factory, by protocol name. */
  kits?: Record<string, { protocol: string; registry: string; sandbox: string }>;
  /** The canonical pair (README, canonical run); never handed to visitors. */
  canonical?: DeployedPair;
  /** The DeFindex drill: an unmodified DeFindex vault behind our Guard (absent if DeFindex's factory was gone). */
  defindex?: { factory: string; strategy: string; router: string; vault: string; guard: string; floorVerifier: string; exploit: string; registry: string; sandbox: string; bountyXlm: number; floorXlm: number; depositXlm: number };
  /**
   * The OZ vault pairs: an OzVault (contracts/examples/oz-vault, on OpenZeppelin Pausable, the Guard as its pauser)
   * and an unprotected twin, on a kit of their own (protocol = the deployer). `pairs[0]` is the one the README and
   * run.sh --oz cite; the rest are spares. `exploitAddress` is where bg_exploit_oz_vault runs in a claim on this kit.
   * `rolePairs`: OzRoleVault pairs (contracts/examples/oz-role-vault, OZ AccessControl) on the same kit, each with a
   * `has_role` Guard (new_role_guard) granted OZ role `pauser`; their verifier's canary is what bg_exploit_oz_steal
   * takes.
   */
  oz?: { registry: string; sandbox: string; kitTxs?: Record<string, string>; exploitAddress: string; exploitSha256: string; seedTusdc: number; capitalTusdc: number; canaryTusdc?: number; bountyXlm: number; pairs: DeployedPair[]; rolePairs?: DeployedPair[] };
  /** TTL extension done at deploy time. */
  ttl?: { extendedTo: number; liveUntilLedger: number; entries: number; at: string };
  /** What the deploy cost, in XLM. */
  cost?: Record<string, any>;
};
