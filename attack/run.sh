#!/usr/bin/env bash
# The whole attack suite on one commit, then docs/attack-report.md.
#
#   attack/run.sh [--commit <rev>] [--run <n>] [--testnet] [--fuzz-secs <s>] [--sm-cases <n>] [--no-libfuzzer]
#
# 1. Export the commit (git archive) into RUN_DIR/src-<commit>: the run never sees uncommitted changes.
# 2. Build the contracts there (`stellar contract build`; Comet's Wasm is copied from target/comet, see
#    scripts/fetch-comet.sh) and check the committed attack fixtures are current.
# 3. `cargo test -p bg-attack -- --include-ignored`: every row, the state machine and the proptest fuzzers.
#    Tests marked ignored (open findings) run too and count as FAIL.
# 4. The libFuzzer codec target for --fuzz-secs (needs cargo-fuzz and nightly; --no-libfuzzer skips it).
# 5. With --testnet: attack/scripts/testnet.ts (rows 3, 4, 6, 11, 12) on a stack deployed from the export.
# 6. attack/report.py writes docs/attack-report.md in this checkout (the Scout part is read from docs/scout/).
# Exit status: 0 only if every row passes.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
rev=HEAD run=adhoc testnet=0 fuzz_secs=${BG_FUZZ_SECS:-60} sm_cases=${BG_SM_CASES:-100} libfuzzer=1
while [ $# -gt 0 ]; do
  case $1 in
    --commit) rev=$2; shift ;;
    --run) run=$2; shift ;;
    --testnet) testnet=1 ;;
    --fuzz-secs) fuzz_secs=$2; shift ;;
    --sm-cases) sm_cases=$2; shift ;;
    --no-libfuzzer) libfuzzer=0 ;;
    *) echo "unknown option $1"; exit 2 ;;
  esac
  shift
done
export PATH=$HOME/.cargo/bin:$PATH
commit=$(git -C "$root" rev-parse --short "$rev")
base=${RUN_DIR:-$HOME/.cache/bg-attack}
src=$base/src-$commit
out=$base/run-$run-$commit
mkdir -p "$out"
rm -f "$out"/{results.txt,tests.log,libfuzzer.txt,testnet.json}
echo "== attack run $run on $commit (export $src, outputs $out)"

if [ ! -d "$src" ]; then
  mkdir -p "$src"
  git -C "$root" archive "$commit" | tar -x -C "$src"
fi
mkdir -p "$src/target/comet"
cp "$root/target/comet/comet_ef4cbfad.wasm" "$src/target/comet/" 2>/dev/null || (cd "$src" && ./scripts/fetch-comet.sh)

echo "== build"
(cd "$src" && stellar contract build >"$out/build.log" 2>&1) || { tail -30 "$out/build.log"; exit 1; }
rm -rf "$out/fixtures-committed" && cp -r "$src/attack/fixtures/wasm" "$out/fixtures-committed"
(cd "$src" && attack/fixtures/build.sh >"$out/fixtures.log" 2>&1) || { tail -20 "$out/fixtures.log"; exit 1; }
if diff -rq "$out/fixtures-committed" "$src/attack/fixtures/wasm" >/dev/null; then
  echo "   attack fixtures: rebuilt, identical to the committed Wasm"
else
  echo "   attack fixtures: the committed Wasm differs from a rebuild (the tests use the rebuild)"
fi

echo "== unit rows, state machine, proptest fuzzers (fuzz ${fuzz_secs} s per target, ${sm_cases} sequences)"
set +e
(cd "$src" && BG_FUZZ_SECS=$fuzz_secs BG_SM_CASES=$sm_cases cargo test -p bg-attack -- --include-ignored --nocapture \
  --test-threads=4 --logfile "$out/results.txt" >"$out/tests.log" 2>&1)
st=$?
set -e
grep -E "^test result|^error" "$out/tests.log" | tail -3 || true
[ -s "$out/results.txt" ] || { echo "no test results (build failed?): $out/tests.log"; tail -30 "$out/tests.log"; exit 1; }

if [ "$libfuzzer" = 1 ]; then
  echo "== cargo-fuzz codec (${fuzz_secs} s)"
  if command -v cargo-fuzz >/dev/null; then
    (cd "$src" && attack/fuzz/run.sh "$fuzz_secs" | tail -1 | tee "$out/libfuzzer.txt") || st=1
  else
    echo "   cargo-fuzz not installed: skipped" | tee "$out/libfuzzer.txt"
  fi
fi

if [ "$testnet" = 1 ]; then
  echo "== testnet rows (stack from $commit)"
  ln -sfn "$root/sdk/node_modules" "$src/sdk/node_modules"
  ln -sfn ../../sdk/node_modules "$src/attack/scripts/node_modules"
  (cd "$src/sdk" && npm run build >"$out/sdk-build.log" 2>&1) || { tail -20 "$out/sdk-build.log"; exit 1; }
  set +e
  (cd "$src" && BG_COMMIT=$commit node attack/scripts/testnet.ts 2>&1 | tee "$out/testnet.log")
  set -e
  cp "$src/target/attack/testnet-latest.json" "$out/testnet.json" 2>/dev/null || echo "   no testnet result"
fi

cat >"$out/meta.json" <<EOF
{"run": "$run", "commit": "$commit", "date": "$(date -u +%Y-%m-%dT%H:%MZ)", "rustc": "$(cd "$src" && rustc --version | cut -d' ' -f2)",
 "stellar": "$(stellar --version | head -1 | cut -d' ' -f2)", "fuzz_secs": $fuzz_secs, "sm_cases": $sm_cases}
EOF
python3 "$root/attack/report.py" "$out" "$root" || st=1
exit $st
