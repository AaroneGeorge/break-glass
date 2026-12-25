#!/usr/bin/env bash
# Run the libFuzzer codec target for a fixed time. Usage: attack/fuzz/run.sh [seconds] (default 60).
# Needs cargo-fuzz and a nightly toolchain (FUZZ_TOOLCHAIN, default nightly-2026-08-21). Prints one summary line.
set -euo pipefail
cd "$(dirname "$0")"
secs=${1:-60}
tc=${FUZZ_TOOLCHAIN:-nightly-2026-08-21}
export PATH=$HOME/.cargo/bin:$PATH
mkdir -p corpus/codec
log=$(mktemp)
if cargo +"$tc" fuzz run codec corpus/codec -- -max_total_time="$secs" -max_len=128 >"$log" 2>&1; then
  st=0
else
  st=$?
fi
runs=$(grep -oE 'Done [0-9]+ runs' "$log" | grep -oE '[0-9]+' | tail -1 || true)
cov=$(grep -oE 'cov: [0-9]+' "$log" | tail -1 | grep -oE '[0-9]+' || true)
if [ "$st" = 0 ]; then
  echo "[cargo-fuzz] codec: ${runs:-?} runs in ${secs} s, coverage ${cov:-?} edges, 0 crashes (toolchain $tc)"
else
  tail -40 "$log"
  echo "[cargo-fuzz] codec: CRASH after ${runs:-?} runs (exit $st); artifacts in attack/fuzz/artifacts/codec"
fi
rm -f "$log"
exit "$st"
