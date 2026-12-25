#!/usr/bin/env bash
# Fetch CometDEX/comet-contracts-v1 at the commit that was exploited on 25 Aug 2026 (ef4cbfad, "prep wasm release",
# 2 May 2024) and build its pool contract. Comet is AGPL-3.0: its source is fetched into .cache/ (git-ignored) and
# only the built Wasm is used, at target/comet/comet_ef4cbfad.wasm. Nothing from it is copied into this repository.
#
# Toolchain: Comet pins soroban-sdk 20.5.0, whose soroban-env-common pins ethnum =1.5.0, which no longer compiles
# on current Rust (E0512 transmute). The mainnet pool's own Wasm metadata says it was built with rustc 1.77.2 and
# soroban-sdk 20.5.0, so we build with exactly that rustc (installed through rustup if missing) and the repo's
# own Cargo.lock, then run `stellar contract optimize` as a release build would.
set -euo pipefail
cd "$(dirname "$0")/.."
COMMIT=ef4cbfad0a35202ad267c14d163d2f362995a8d3
RUST=1.77.2
SRC=.cache/comet-ef4cbfad
OUT=target/comet/comet_ef4cbfad.wasm
EXPECT=d851d8f9
# sha256sum (GNU coreutils) or shasum (macOS); both print "<hash>  <file>"
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }
if [ -s "$OUT" ] && [ "${FORCE:-0}" != 1 ]; then echo "comet: cached $OUT ($(sha256 "$OUT" | cut -c1-16)...)"; exit 0; fi
if [ ! -d "$SRC/.git" ]; then
  mkdir -p .cache
  git clone -q https://github.com/CometDEX/comet-contracts-v1 "$SRC"
fi
git -C "$SRC" checkout -q "$COMMIT"
git -C "$SRC" diff --quiet || { echo "comet: $SRC has local changes, refusing" >&2; exit 1; }
rustup toolchain list | grep -q "^$RUST" || rustup toolchain install "$RUST" --profile minimal --target wasm32-unknown-unknown
rustup target list --toolchain "$RUST" --installed | grep -q wasm32-unknown-unknown || rustup target add --toolchain "$RUST" wasm32-unknown-unknown
( cd "$SRC" && cargo "+$RUST" build --locked --release --target wasm32-unknown-unknown -p contracts -q )
mkdir -p "$(dirname "$OUT")"
stellar contract optimize --wasm "$SRC/target/wasm32-unknown-unknown/release/contracts.wasm" --wasm-out "$OUT" >/dev/null 2>&1
echo "comet: built $OUT from $COMMIT with rustc $RUST: $(wc -c <"$OUT") B, sha256 $(sha256 "$OUT" | cut -d' ' -f1)"
case "$(sha256 "$OUT" | cut -d' ' -f1)" in "$EXPECT"*) ;; *) echo "comet: WARNING: hash differs from the recorded build ($EXPECT...)" >&2 ;; esac
