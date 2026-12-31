# Command line

`cli/bg` talks to the deployment in `deployments/testnet.json` and builds the SDK on first use. Outside the
repository, the SDK package ships the same CLI as the command `break-glass` (`bg` is a shell builtin):
`npm install https://github.com/AaroneGeorge/break-glass/releases/download/v0.1.0/break-glass-0.1.0.tgz` (the
[v0.1.0 GitHub Release](https://github.com/AaroneGeorge/break-glass/releases/tag/v0.1.0)),
`npm install break-glass` (once published to npm), or `cd sdk && npm pack` and install the tarball anywhere, then
`npx break-glass --help` ([sdk/README.md](../sdk/README.md#the-command-line-break-glass)). `cli/bg --help` lists every
command and option.

## Finder

```sh
cli/bg health                  # are all entries alive?
cli/bg list --pairs            # the spare pool pairs
cli/bg status <pool>           # escrow, pins, freeze, arm budget, the bond now, balances
cli/bg probe <pool> --wasm exploit_comet    # would a claim pay, and would the freeze block it? nothing is sent
cli/bg outcomes                # every result code in plain words, for a sealed claim and under an arm
cli/bg faucet --amount 2000    # buy test TUSDC (or --token tblnd) with XLM from the deployment's SDEX offer
cli/bg fund-exploit --wasm my_exploit.wasm --buy   # buy the attack's capital and send it to its in-claim address
```

To claim, make a funded identity (`stellar keys generate bg-alice --network testnet --fund`), then
`cli/bg arm <pool> --wasm exploit_comet` and `cli/bg claim <pool> --wasm exploit_comet`. This uses up a spare pair.
Without the Stellar CLI, give the key as `--source env:VAR`. `arm` probes first and refuses an exploit whose reveal
would be slashed (`--no-probe` skips that). It is refused on a pool that is already frozen (Frozen, 29) and when the
pool's arm budget for the period is spent (ArmBudget, 33; `status` shows when it resets). `claim` under someone else's
arm goes ahead as a sealed claim only with a commitment no newer than the arm; if it is paid, that arm ends Superseded
and its bond goes back. `claim` simulates the reveal first and does not send it when the simulated outcome would
neither pay nor return the bond (under an arm: 1002, 1004, 1005 and unknown codes; sealed: anything but a payout or
1003). It prints the simulated outcome and why, and exits 3; nothing is sent, so the attack stays private. `--force`
sends it anyway. This matters when the pool changed after the arm, for example a donation
([threat model](threat-model.md#changes-between-arm-and-reveal)). A paid `probe` or `claim` says whether the freeze
blocks the attack. `fund-exploit` without
`--source` buys the capital from a throwaway Friendbot key; with your key, `--buy` does. The capital is locked at the
in-claim address for good. The full finder's walkthrough, from changing the demo attack to the claim, is
[try-your-own-exploit.md](try-your-own-exploit.md).

## Protocol

```sh
cli/bg protect <vault|pool> --source <identity|env:VAR> --bounty 50 --bond 5 [--dry-run]   # kit, canary, verifier, Guard, role, register
cli/bg hold <pool>             # freeze through the Guard and hold it
cli/bg release <pool>          # lift any freeze (the only way after a payout; ends a grace early)
cli/bg register ... --grace <ledgers>   # the grace after a slashed or expired arm (0 to 17,280)
cli/bg end-grace <pool>        # after a grace, anyone may end it
cli/bg expire <pool>           # after the arm window: bond to the protocol, the freeze becomes a grace hold
```

`protect` reads the target's shape (an OZ `pauser()` getter, OZ `AccessControl`, or a Comet controller) and does the
whole set-up in one run: the team's own kit, the verifier with its canary, the Guard, the role handed to the Guard and
`register`. A bond, when set, must be at least 1% of the bounty, and `window + grace + 1` at most 4,320 ledgers; both
are checked before anything is sent. `--dry-run` lists every step, the role hand-over and `register` included, and
sends nothing. The role goes to the Guard before `register`, because `register` checks that the Guard holds it; so
the run is resumable: the ids are saved after each step (`--out`, default `.bg/protect/<target>.json`), and if a step
fails, the same command run again checks the finished steps on chain, skips them and sends the rest. The state file
is not trusted: a file for another target, key or network, or one that is not a state file, is refused and left as it
is; a recorded Registry must be the caller's own kit from the deployment's KitFactory, and a recorded Guard must run
that Registry's Guard code with the caller as owner, this target, and the getter and calls `protect` gives it, or the
run stops before it signs anything (no role is handed to a Guard it has not checked). A stock OZ
`Pausable` vault whose `pause` is gated by its Owner is refused with the supported shapes named. Details and a
recorded testnet run: [integration guide](integration-guide.md#the-one-command-protect).

## Following a pool's events

`cli/bg watch <pool>` (or `--all`) prints every `armed`, `claimed`, `disarmed`, `grace_held`, `pins_changed` and
withdrawal event of the Registry, and the Guard's `freeze_held`, as it lands; with `--webhook URL` it also POSTs each one
as JSON, so a team hears about an arm within seconds and can call `expire` or release a grace it judges harmless.
[docs/monitor/](monitor/README.md) has an OpenZeppelin Monitor v1.7.0 configuration for the same events, run on testnet
against this deployment (test ledgers and captured webhooks in its README).

## If the ids do not resolve

Testnet is reset from time to time, and unused entries are archived. Then the ids stop resolving.

```sh
cli/bg health                 # OK, EXPIRING, ARCHIVED, RESET, RPC_DOWN or WRONG_NETWORK (the RPC serves another network)
cli/bg keepalive --restore    # restore and extend archived entries
./deploy.sh                   # deploy a new public stack; rewrites deployments/testnet.json
```

`./deploy.sh` needs the Stellar CLI. Rebuild the site afterwards. `./run.sh` deploys its own stack and does not depend
on the recorded ids (`--prebuilt` does need the recorded Wasm to still be on testnet, so use a normal build after a
reset).
