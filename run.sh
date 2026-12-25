#!/usr/bin/env bash
# run.sh: the Comet story on Stellar testnet, from a clean clone, in about two to four minutes (about two with a warm build cache or --prebuilt).
#
#   ./run.sh              build, deploy a fresh stack, and play the story; asserts only deterministic outcomes:
#                         the unprotected twin is drained; the protected pool is armed, frozen and paid by the size
#                         of its loss with its balance unchanged; a thief's pre-signed attack is refused with Comet's
#                         own error; a one-round exploit is paid a different (smaller) amount
#   ./run.sh --race       also 16 freeze-first trials (the thief's run, signed before the arm, sent with the reveal)
#                         and 16 baseline trials (the same thief against a plain sealed claim with no arm); prints
#                         both tallies, never fails on them; writes deployments/evidence/race-<date>.json
#   ./run.sh --full       also the DeFindex drill (an unmodified DeFindex vault behind our Guard) and the OZ vault
#   ./run.sh --oz         only the OZ vaults, on a fresh stack: a share vault on OpenZeppelin Pausable with our Guard as
#                         its pauser; its planted bug drains the twin for real; the protected vault is armed (paused at
#                         once), paid and stays paused; a thief's pre-signed run is refused with OZ's EnforcedPause.
#                         Then the same on OZ AccessControl (a has_role Guard), where the bug takes one holder's
#                         position at an unchanged share price and the claim is paid by the verifier's canary
#   ./run.sh --prebuilt   no Rust: fetch every Wasm by its hash from testnet (or BG_RELEASE_URL for our own files);
#                         Comet's Wasm is only ever fetched from testnet, never stored in this repository
#   ./run.sh --tests      also run the contract tests (cargo test) before the story
#
# Needs: node >= 22.18 and npm; for a build also stellar (CLI 30) and cargo. Keys: bg-* identities in the stellar
# CLI (created and funded by Friendbot when missing), or BG_KEYS=ephemeral for throwaway keys without the CLI.
# Each run writes target/runs/run-<time>.json and .md (every transaction, fee and explorer link).
set -euo pipefail
cd "$(dirname "$0")"
# rustup installs into ~/.cargo/bin, which non-login shells often leave off PATH
[ -d "$HOME/.cargo/bin" ] && case ":$PATH:" in *":$HOME/.cargo/bin:"*) ;; *) PATH="$HOME/.cargo/bin:$PATH" ;; esac
T0=$(date +%s)
PREBUILT=0 TESTS=0 OZ=0 STORY=()
for a in "$@"; do
  case "$a" in
    --prebuilt) PREBUILT=1; STORY+=(--prebuilt) ;;
    --tests) TESTS=1 ;;
    --race|--full) STORY+=("$a") ;;
    --oz) OZ=1 ;;
    -h|--help) sed -n '2,/^[^#]/p' "$0" | sed -n 's/^# \{0,1\}//p'; exit 0 ;;
    *) echo "run.sh: unknown option $a (see ./run.sh --help)" >&2; exit 2 ;;
  esac
done

die() { echo "run.sh: $*" >&2; exit 1; }
step() { echo; echo "== $* ($(( $(date +%s) - T0 )) s)"; }

# ---------- tools: fail fast with what to install ----------
command -v node >/dev/null || die "node is missing: install Node.js 22.18 or newer (https://nodejs.org)"
NODE_V=$(node -p 'process.versions.node')
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' \
  || die "node $NODE_V is too old: Node.js 22.18 or newer is needed"
command -v npm >/dev/null || die "npm is missing (it ships with Node.js)"
if [ "$PREBUILT" = 0 ] || [ "$TESTS" = 1 ]; then
  command -v cargo >/dev/null || die "cargo is missing: install Rust (https://rustup.rs), or run ./run.sh --prebuilt"
fi
if [ "$PREBUILT" = 0 ]; then
  command -v stellar >/dev/null || die "stellar is missing: install the Stellar CLI 30 (cargo install --locked stellar-cli), or run ./run.sh --prebuilt"
fi
if ! command -v stellar >/dev/null && [ "${BG_KEYS:-}" != ephemeral ]; then
  echo "run.sh: no stellar CLI, so throwaway keys are used (BG_KEYS=ephemeral)"; export BG_KEYS=ephemeral
fi
curl -fsS -m 15 -o /dev/null -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "${RPC_URL:-https://soroban-testnet.stellar.org}" \
  || die "the testnet RPC (${RPC_URL:-https://soroban-testnet.stellar.org}) does not answer; try again, or set RPC_URL"

# ---------- build ----------
if [ "$PREBUILT" = 0 ]; then
  step "build: Comet at the exploited commit (cached after the first run)"
  scripts/fetch-comet.sh
  step "build: our contracts"
  stellar contract build --quiet 2>/dev/null || stellar contract build
fi
if [ "$TESTS" = 1 ]; then
  step "contract tests"
  cargo test --workspace --quiet
fi

step "SDK: install, build, unit tests"
( cd sdk
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --no-audit --no-fund --silent; fi
  npx tsc -p tsconfig.json
  node --test --test-reporter=dot "dist/sdk/test/*.test.js" )

# ---------- the story ----------
set +e
if [ "$OZ" = 1 ]; then
  step "OZ vault story on testnet"
  node sdk/dist/scripts/bg-oz.js $([ "$PREBUILT" = 1 ] && echo --prebuilt)
else
  step "story on testnet"
  # ${X[@]+"${X[@]}"}: an empty array under set -u is an error on bash 3.2 (macOS)
  node sdk/dist/scripts/bg-story.js ${STORY[@]+"${STORY[@]}"}
fi
rc=$?
set -e
case $rc in
  0) echo; echo "run.sh: all checks passed in $(( $(date +%s) - T0 )) s" ;;
  3) die "Friendbot is rate-limiting this address (HTTP 429). Wait a few minutes and run again; the accounts already funded are kept" ;;
  *) die "the story failed (exit $rc); the last report in target/runs/ has every transaction" ;;
esac
