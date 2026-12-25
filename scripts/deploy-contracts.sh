#!/usr/bin/env bash
# Minimal testnet deploy of the final contracts: builds, then runs scripts/deploy-contracts.ts, which writes
# deployments/testnet.json. Needs the bg-owner identity in the stellar CLI (funded with friendbot if it is not).
#   PAIRS=4 ./scripts/deploy-contracts.sh     # number of spare pairs for the site
set -euo pipefail
cd "$(dirname "$0")/.."
command -v stellar >/dev/null || { echo "install stellar CLI 30.0.1" >&2; exit 1; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' \
  || { echo "Node 22.18 or newer needed (.nvmrc)" >&2; exit 1; }
for id in owner alice whitehat thief; do
  stellar keys address "bg-$id" >/dev/null 2>&1 || stellar keys generate "bg-$id" --network testnet --fund >/dev/null
done
./scripts/fetch-comet.sh
stellar contract build --quiet
( cd scripts && { [ -d node_modules ] || npm ci --no-audit --no-fund --silent; } && node deploy-contracts.ts )
