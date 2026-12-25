# @break-glass/sdk

The Break Glass client for Stellar testnet: claims (sealed and freeze-first), probes, events, outcomes and health
checks for the Break Glass contracts. The core (`@break-glass/sdk`) is browser-safe; `@break-glass/sdk/node` adds
the Node helpers (keys, deployment, keepalive keys).

Not published to npm. Build a tarball and install it anywhere:

```sh
cd sdk && npm pack            # runs the build first (prepack); writes break-glass-sdk-0.1.0.tgz
cd /some/project && npm install /path/to/break-glass-sdk-0.1.0.tgz
```

```js
import { BreakGlass, describeCode } from "@break-glass/sdk";

const bg = new BreakGlass({ rpcUrl: "https://soroban-testnet.stellar.org", registry: "C...", viewSource: "G..." });
console.log(await bg.pools());                  // registered pools, read-only
console.log(await bg.probe(pool, exploitWasm)); // would this claim pay? simulated, nothing sent
console.log(describeCode(1003).text);
```

The contract ids of the public testnet deployment are in the repository's `deployments/testnet.json`. The API is
described in `docs/API.md`.
