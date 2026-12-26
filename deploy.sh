#!/usr/bin/env bash
# deploy.sh: the public testnet deployment the site and the README use, written to deployments/testnet.json.
#
#   ./deploy.sh                  the stack, a canonical pair, 30 spare pairs for site visitors (each with its own
#                                funded Runner salts), the DeFindex drill, and every entry extended to the maximum TTL
#   PAIRS=40 ./deploy.sh         more spare pairs; CHANNELS (default 4) sets how many are spawned at once
#   ./deploy.sh --prebuilt       deploy Wasm fetched by hash from testnet instead of a local build
#   ./deploy.sh --no-drill       skip the DeFindex drill
#   ./deploy.sh --keepalive      only extend the TTL of the deployment in deployments/testnet.json (cli/bg keepalive)
#
# It also places standing SDEX offers from bg-owner (the issuer) selling TUSDC and TBLND for XLM, so anyone can buy
# an exploit's capital with `cli/bg faucet`; a redeploy keeps or refreshes them (found through Horizon; HORIZON_URL to
# use another) and records them in the file's `sdex` field.
#
# Needs node >= 22.18, and for a build the stellar CLI and cargo. The deployer is the stellar CLI identity bg-owner
# (created and funded when missing; topped up from Friendbot as the cost needs). The cost of the run (fees, TTL
# rent, escrow) is recorded in the file's `cost` field; every transaction goes to target/runs/deploy-<time>.json.
set -euo pipefail
cd "$(dirname "$0")"
# rustup installs into ~/.cargo/bin, which non-login shells often leave off PATH
[ -d "$HOME/.cargo/bin" ] && case ":$PATH:" in *":$HOME/.cargo/bin:"*) ;; *) PATH="$HOME/.cargo/bin:$PATH" ;; esac
ARGS=() PREBUILT=0
for a in "$@"; do
  case "$a" in
    --prebuilt) PREBUILT=1; ARGS+=("$a") ;;
    --no-drill) ARGS+=("$a") ;;
    --keepalive) exec cli/bg keepalive --source bg-owner ;;
    -h|--help) sed -n '2,/^[^#]/p' "$0" | sed -n 's/^# \{0,1\}//p'; exit 0 ;;
    *) echo "deploy.sh: unknown option $a" >&2; exit 2 ;;
  esac
done
die() { echo "deploy.sh: $*" >&2; exit 1; }
command -v node >/dev/null || die "node is missing: install Node.js 22.18 or newer"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' || die "Node.js 22.18 or newer is needed"
command -v stellar >/dev/null || die "the stellar CLI holds the deployer key (bg-owner): install Stellar CLI 30"
if [ "$PREBUILT" = 0 ]; then
  command -v cargo >/dev/null || die "cargo is missing: install Rust, or use --prebuilt"
  scripts/fetch-comet.sh
  stellar contract build --quiet 2>/dev/null || stellar contract build
fi
( cd sdk
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --no-audit --no-fund --silent; fi
  npx tsc -p tsconfig.json )
set +e
node sdk/dist/scripts/bg-deploy.js --pairs "${PAIRS:-30}" --channels "${CHANNELS:-4}" ${ARGS[@]+"${ARGS[@]}"} # empty-safe under set -u on bash 3.2 (macOS)
rc=$?
set -e
[ $rc = 3 ] && die "Friendbot is rate-limiting (HTTP 429); wait a few minutes and run again"
[ $rc = 0 ] || die "the deploy failed (exit $rc); target/runs/ has the transactions sent so far"
cli/bg health || true
