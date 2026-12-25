// Where the page's contract ids come from: the repo's deployments/testnet.json (written by deploy.sh), bundled at
// build time. Without it the page shows only the recorded run; the spike's ids are superseded and never used.
import type { Deployment } from "./chain";

export const DEFAULT_RPC = "https://soroban-testnet.stellar.org";

const bundled = import.meta.glob("../../deployments/testnet.json", { eager: true, import: "default" }) as Record<string, any>;

/** The deployment, or undefined if the build had no deployments/testnet.json with spare pairs. */
export function loadDeployment(): Deployment | undefined {
  const d = Object.values(bundled)[0] as Deployment | undefined;
  return d?.contracts?.registry && d.pairs?.length ? d : undefined;
}
