# Command line

`cli/bg` talks to the deployment in `deployments/testnet.json` and builds the SDK on first use. Outside the
repository, the SDK package ships the same CLI as the command `break-glass` (`bg` is a shell builtin):
`cd sdk && npm pack`, install the tarball anywhere, then `npx break-glass --help`
([sdk/README.md](../sdk/README.md#the-command-line-break-glass)). `cli/bg --help` lists every command and option.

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
and its bond goes back. A paid `probe` or `claim` says whether the freeze blocks the attack. `fund-exploit` without
`--source` buys the capital from a throwaway Friendbot key; with your key, `--buy` does. The capital is locked at the
in-claim address for good. The full finder's walkthrough, from changing the demo attack to the claim, is
[try-your-own-exploit.md](try-your-own-exploit.md).

## Protocol

```sh
cli/bg protect <vault|pool> --source <owner> --bounty 50 --bond 5   # kit, verifier with canary, Guard, role, register
cli/bg hold <pool>             # freeze through the Guard and hold it
cli/bg release <pool>          # lift any freeze (the only way after a payout; ends a grace early)
cli/bg register ... --grace <ledgers>   # the grace after a slashed or expired arm (0 to 17,280)
cli/bg end-grace <pool>        # after a grace, anyone may end it
cli/bg expire <pool>           # after the arm window: bond to the protocol, the freeze becomes a grace hold
```

`protect` reads the target's shape (an OZ `pauser()` getter, OZ `AccessControl`, or a Comet controller) and does the
whole set-up in one run: the team's own kit, the verifier with its canary, the Guard, the role handed to the Guard and
`register`. A bond, when set, must be at least 1% of the bounty, and `window + grace + 1` at most 4,320 ledgers; both
are checked before anything is sent.

## Watching a pool

`cli/bg watch <pool>` (or `--all`) prints every `armed`, `claimed`, `disarmed`, `grace_held`, `pins_changed` and
withdrawal event of the Registry, and the Guard's `freeze_held`, as it lands; with `--webhook URL` it also POSTs each one
as JSON, so a team hears about an arm within seconds and can call `expire` or release a grace it judges harmless.
[docs/monitor/](monitor/README.md) has an OpenZeppelin Monitor v1.7.0 configuration for the same events, run on testnet
against this deployment (test ledgers and captured webhooks in its README).

## If the ids do not resolve

Testnet is reset from time to time, and unused entries are archived. Then the ids stop resolving.

```sh
cli/bg health                 # OK, EXPIRING, ARCHIVED, RESET or RPC_DOWN
cli/bg keepalive --restore    # restore and extend archived entries
./deploy.sh                   # deploy a new public stack; rewrites deployments/testnet.json
```

`./deploy.sh` needs the Stellar CLI. Rebuild the site afterwards. `./run.sh` deploys its own stack and does not depend
on the recorded ids (`--prebuilt` does need the recorded Wasm to still be on testnet, so use a normal build after a
reset).
