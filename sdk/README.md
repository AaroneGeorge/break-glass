# break-glass

The Break Glass client for Stellar testnet: claims (sealed and freeze-first), probes, events, outcomes and health
checks for the Break Glass contracts. The core (`break-glass`) is browser-safe; `break-glass/node` adds
the Node helpers (keys, deployment, keepalive keys).

From the [v0.1.0 GitHub Release](https://github.com/AaroneGeorge/break-glass/releases/tag/v0.1.0):

```sh
npm install https://github.com/AaroneGeorge/break-glass/releases/download/v0.1.0/break-glass-0.1.0.tgz
```

From npm (once published to npm):

```sh
npm install break-glass
```

Or from the repository: build a tarball and install it anywhere.

```sh
cd sdk && npm pack            # runs the build first (prepack); writes break-glass-0.1.0.tgz
cd /some/project && npm install /path/to/break-glass-0.1.0.tgz
```

```js
import { BreakGlass, describeCode } from "break-glass";

const bg = new BreakGlass({ rpcUrl: "https://soroban-testnet.stellar.org", registry: "C...", viewSource: "G..." });
console.log(await bg.pools());                  // registered pools, read-only
console.log(await bg.probe(pool, exploitWasm)); // would this claim pay? simulated, nothing sent
console.log(describeCode(1003).text);
```

The contract ids of the public testnet deployment are in the repository's `deployments/testnet.json`. The API is
described in `docs/API.md`.

## The command line (`break-glass`)

The package ships the CLI (`cli/src/bg.ts`, run as `cli/bg` in the repository) as its `bin`. The command is
`break-glass`, not `bg`: `bg` is a shell builtin, so `npx bg` would run the builtin instead.

```sh
mkdir try && cd try && npm init -y
npm install https://github.com/AaroneGeorge/break-glass/releases/download/v0.1.0/break-glass-0.1.0.tgz
# or: npm install break-glass (once published to npm), or a tarball packed in sdk/: npm install /path/to/break-glass-0.1.0.tgz
npx break-glass --help
npx break-glass health                               # the deployment's contracts are live
npx break-glass list --pairs                         # spare pairs to try a claim on
npx break-glass probe <pool> --wasm exploit_comet    # simulated, nothing sent
```

Outside the repository:

- **Deployment.** It reads the copy of `deployments/testnet.json` bundled when the package was packed. After a
  redeploy, pass the new file: `--deployment <file>` or `--deployment https://...` (fetched once and cached).
- **Wasm.** A demo name (`exploit_comet`, `exploit_oz_vault`, ...) with no local build is fetched from testnet by the
  sha256 the deployment file records, checked, and cached in `~/.cache/break-glass/` (`$XDG_CACHE_HOME`). Your own
  exploit is a path.
- **Keys.** Signing commands take `--source env:VAR` (a secret key in that variable) or a Stellar CLI identity name.
  `probe`, `status`, `list`, `watch` and `health` need no key; `fund-exploit`, `faucet`, `keepalive` and `end-grace`
  use a throwaway Friendbot key when none is given.
- **Claim files** (the salts of open arms) and `protect`'s ids go in `.bg/` in the working directory.

The finder's walkthrough is `docs/try-your-own-exploit.md`; `break-glass protect <vault|pool>` is the protocol side
in one command (`--help` lists every command).
