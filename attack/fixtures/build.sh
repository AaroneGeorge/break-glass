#!/usr/bin/env bash
# Rebuild the attack fixtures and copy their Wasm into attack/fixtures/wasm/ (committed, so `cargo test
# --workspace` works on a clean checkout without this step). `CHECK=1` fails if the committed Wasm is stale.
set -euo pipefail
cd "$(dirname "$0")/../.."
CARGO_TARGET_DIR=target/attack-fixtures stellar contract build --quiet --manifest-path attack/fixtures/Cargo.toml
mkdir -p attack/fixtures/wasm
for f in target/attack-fixtures/wasm32v1-none/release/bg_attack_*.wasm; do
  cp "$f" attack/fixtures/wasm/
done
if [ "${CHECK:-0}" = 1 ]; then
  git diff --exit-code -- attack/fixtures/wasm/ || { echo "attack fixtures are stale: run attack/fixtures/build.sh"; exit 1; }
fi
