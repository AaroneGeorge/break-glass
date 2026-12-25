#!/usr/bin/env bash
# Regenerate the TypeScript bindings in bindings/ from the built Wasm (run `stellar contract build` first).
set -euo pipefail
cd "$(dirname "$0")/.."
SDK_VERSION=17.4.0
for c in registry sandbox guard launcher kit_factory cometkit verifier_comet; do
  d="bindings/${c//_/-}"
  stellar contract bindings typescript --wasm "target/wasm32v1-none/release/bg_$c.wasm" --output-dir "$d" --overwrite -q
  # Scoped package name and the SDK version the rest of the repo uses.
  # (-i.bak then rm: the one in-place form GNU and BSD/macOS sed both accept)
  sed -i.bak "s/\"name\": \"[a-z_-]*\"/\"name\": \"@break-glass\/${c//_/-}\"/; s/\"@stellar\/stellar-sdk\": \"[^\"]*\"/\"@stellar\/stellar-sdk\": \"$SDK_VERSION\"/" "$d/package.json" && rm -f "$d/package.json.bak"
done
echo "bindings regenerated in bindings/"
