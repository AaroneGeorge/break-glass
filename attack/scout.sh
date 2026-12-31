#!/usr/bin/env bash
# CoinFabrik Scout over every product contract, on a clean export of one commit.
# Usage: attack/scout.sh [commit] (default HEAD). Writes docs/scout/<contract>.md; the triage is docs/scout/README.md.
# Needs cargo-scout-audit 0.3.19 (`cargo install cargo-scout-audit --version 0.3.19 --locked`) and its nightly.
# A fresh install needs cargo-platform 0.3.3 pinned for the dylint-link install in Scout's build script; the scout
# workflow (.github/workflows/scout.yml) shows how.
# Scout's build is large: TMPDIR and the export live under SCOUT_DIR (default ~/.cache/bg-scout), never /tmp.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
commit=$(git -C "$root" rev-parse --short "${1:-HEAD}")
dir=${SCOUT_DIR:-$HOME/.cache/bg-scout}
export PATH=$HOME/.cargo/bin:$PATH
export TMPDIR=$dir/tmp
mkdir -p "$TMPDIR" "$dir/out-$commit"
src=$dir/src-$commit
if [ ! -d "$src" ]; then
  mkdir -p "$src"
  git -C "$root" archive "$commit" | tar -x -C "$src"
fi
cd "$src"
fail=0
for c in registry sandbox guard launcher kit-factory cometkit verifiers/comet-value-per-share; do
  n=$(basename "$c")
  echo "== scout $n ($commit)"
  if cargo scout-audit -m "contracts/$c/Cargo.toml" -o md-gh --output-path "$dir/out-$commit/$n.md" >"$dir/out-$commit/$n.log" 2>&1; then
    cp "$dir/out-$commit/$n.md" "$root/docs/scout/$n.md"
  else
    echo "   scout failed on $n: see $dir/out-$commit/$n.log"
    fail=1
  fi
done
echo "$commit" >"$root/docs/scout/COMMIT"
exit $fail
