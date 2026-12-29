#!/usr/bin/env bash
# Row 50 (nice-to-have): missing tools and a bad environment get one clear line, not a stack trace.
#
#   attack/r9/bad_env.sh [--no-red]
#
# Each case runs in a local clone (git clone --depth 1 of this checkout's HEAD, or $R9_COMMIT) as
# `env -i HOME=<new empty dir> PATH=<bin>`, where <bin> holds only node, npm, npx, git, curl, bash, sh and coreutils:
#   no-node        ./run.sh with no node on PATH
#   old-node       ./run.sh with Node.js 22.11.0 (the official build, checked against nodejs.org's SHASUMS256.txt)
#   dead-rpc       RPC_URL=http://127.0.0.1:9 ./run.sh --prebuilt
#   unknown-flag   ./run.sh --frobnicate
#   bg-help        cli/bg --help (after one warm-up call that builds the SDK, timed apart)
#   bg-health      cli/bg health
#   bg-list        cli/bg list --pairs
#   bg-dead-rpc    cli/bg health --rpc http://127.0.0.1:9
#   bg-unknown     cli/bg frobnicate
# Pass: the expected exit status (non-zero for every error case), within 20 s (a case is stopped at 60 s), no stack trace (a line "at f (file:1:2)",
# node:internal, Traceback, panicked, Uncaught), and each error case prints a line of the tool's own ("run.sh: ..." or
# "bg: ...") that says what to do (or is followed by the usage text). The note gives the line count and that line. The red control first: a case whose message is
# replaced by a stack trace, and one that takes 21 s, must both FAIL.
# Lines go to $R9_OUT through emit.sh (must = false: the row is nice-to-have); evidence to $R9_EVID (default
# target/r9). Exit 1 only if a must check failed, so always 0 here unless the setup itself fails.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
emit=$root/attack/r9/emit.sh
red=1
while [ $# -gt 0 ]; do
  case $1 in
    --no-red) red=0 ;;
    *) echo "bad_env.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
evid=${R9_EVID:-$root/target/r9}
mkdir -p "$evid"
scratch=${BG_R9_SCRATCH:-/data/scratch/hackathons/bg-r9}/bad-env
rev=$(git -C "$root" rev-parse "${R9_COMMIT:-HEAD}")
OLD_NODE=v22.11.0
mkdir -p "$scratch"
log=$evid/r9-bad-env.log
: >"$log"
rel() { case $1 in "$root"/*) echo "${1#"$root"/}" ;; *) echo "$1" ;; esac; }

mk_bin() { # mk_bin DIR NODE (NODE empty: no node)
  rm -rf "$1" && mkdir -p "$1"
  local t
  for t in npm npx git curl bash sh; do ln -s "$(readlink -f "$(command -v "$t")")" "$1/$t"; done
  [ -n "$2" ] && ln -s "$2" "$1/node"
  if [ -d /usr/lib/cargo/bin/coreutils ]; then
    for t in /usr/lib/cargo/bin/coreutils/*; do ln -sf "$t" "$1/$(basename "$t")"; done
  else
    dpkg -L coreutils 2>/dev/null | grep -E '^/(usr/)?bin/[^/]+$' | while read -r t; do ln -sf "$(readlink -f "$t")" "$1/$(basename "$t")"; done
  fi
}

# An official older Node.js, kept in the scratch folder between runs
old_node() {
  local d=$scratch/node-$OLD_NODE f=node-$OLD_NODE-linux-x64.tar.xz
  if [ ! -x "$d/bin/node" ]; then
    curl -fsS -m 120 -o "$scratch/$f" "https://nodejs.org/dist/$OLD_NODE/$f"
    curl -fsS -m 30 -o "$scratch/SHASUMS256-$OLD_NODE.txt" "https://nodejs.org/dist/$OLD_NODE/SHASUMS256.txt"
    ( cd "$scratch" && grep " $f\$" "SHASUMS256-$OLD_NODE.txt" | sha256sum -c --quiet - ) || { echo "bad_env.sh: $f does not match SHASUMS256.txt" >&2; return 1; }
    rm -rf "$d" && mkdir -p "$d" && tar -xJf "$scratch/$f" -C "$d" --strip-components 1 && rm -f "$scratch/$f"
  fi
  echo "$d/bin/node"
}

TRACE='^\s+at .+[:(].*[0-9]+:[0-9]+\)?$|node:internal|Traceback \(most recent call last\)|panicked at|^Uncaught |^\s+at (async )?[A-Za-z_.<>]+ \('
ACTION='install|run |set |try|wait|see |use |needed|--help|usage|Usage'

# case_ NAME EXPECT(nonzero|zero) BIN CMD...: run CMD in the clone; prints "RESULT|note"
case_() {
  local name=$1 expect=$2 b=$3; shift 3
  local out=$scratch/case-$name.out t0 rc secs lines last tool why=""
  t0=$(date +%s%N)
  set +e
  ( cd "$clone" && env -i HOME="$home" PATH="$b" ${CASE_ENV:-} timeout 60 "$@" ) >"$out" 2>&1
  rc=$?
  set -e
  secs=$(( ($(date +%s%N) - t0) / 1000000 ))
  lines=$(grep -c . "$out" || true)
  last=$(grep . "$out" | tail -1 || true)
  # the tool's error line: the first of its own lines that names a problem, else its last own line
  # (also `bg health`'s own STATE: lines, its documented output, docs/cli.md)
  own='^(run\.sh|bg|RPC_DOWN|RESET|ARCHIVED|EXPIRING): '
  tool=$(grep -E "$own" "$out" | grep -iE 'unknown|missing|too old|does not|not |cannot|fail|error|refused' | head -1 || true)
  [ -n "$tool" ] || tool=$(grep -E "$own" "$out" | tail -1 || true)
  { echo "## $name: ${CASE_ENV:+$CASE_ENV }$*  (exit $rc, $secs ms, $lines lines)"; cat "$out"; echo; } >>"$log"
  if [ "$rc" = 124 ]; then why="still running after 60 s"
  elif [ "$secs" -gt 20000 ]; then why="took $(( secs / 1000 )) s"
  elif grep -qP "$TRACE" "$out"; then why="stack trace: $(grep -P "$TRACE" "$out" | head -1 | cut -c1-100)"
  elif [ "$expect" = nonzero ] && [ "$rc" = 0 ]; then why="exit 0 for an error"
  elif [ "$expect" = zero ] && [ "$rc" != 0 ]; then why="exit $rc: $(echo "$last" | cut -c1-120)"
  elif [ "$expect" = nonzero ] && [ -z "$tool" ]; then why="no line of the tool's own (run.sh: or bg:); last: $(echo "$last" | cut -c1-120)"
  elif [ "$expect" = nonzero ] && ! echo "$tool" | grep -qE "$ACTION" && ! grep -q '^Usage' "$out"; then why="the line does not say what to do: $(echo "$tool" | cut -c1-120)"
  fi
  [ "$expect" = nonzero ] && [ -n "$tool" ] && last=$tool
  if [ -n "$why" ]; then echo "FAIL|$why (exit $rc, $secs ms, $lines line$([ "$lines" = 1 ] || echo s))${last:+; last: $(echo "$last" | cut -c1-140)}"
  else echo "PASS|exit $rc in $(awk "BEGIN { printf \"%.1f\", $secs / 1000 }") s, $lines line$([ "$lines" = 1 ] || echo s), no stack trace; $([ "$expect" = nonzero ] && echo "line" || echo "last"): $(echo "$last" | cut -c1-140)"
  fi
}

put() { # put SUB "RESULT|note"
  "$emit" 50 "$1" false "${2%%|*}" "$(rel "$log")" "${2#*|}"
}

# ---------- setup: a clone and an empty HOME ----------
rm -rf "$scratch/clone" "$scratch/home"
mkdir -p "$scratch/home"
clone=$scratch/clone home=$scratch/home
git clone -q --no-local --depth 1 "file://$root" "$clone" 2>>"$log"
git -C "$clone" fetch -q --depth 1 origin "$rev" 2>>"$log" && git -C "$clone" checkout -q "$rev" 2>>"$log" || true
node_now=$(readlink -f "$(command -v node)")
mk_bin "$scratch/bin" "$node_now"
mk_bin "$scratch/bin-nonode" ""
echo "clone $(git -C "$clone" rev-parse --short HEAD); PATH: node, npm, npx, git, curl, bash, sh, coreutils; HOME empty" >>"$log"

# ---------- red control ----------
if [ "$red" = 1 ]; then
  r1=$(case_ red-trace nonzero "$scratch/bin" node -e 'console.error("run.sh: install Node.js"); require("./no-such-module")')
  r2=$(case_ red-slow nonzero "$scratch/bin" bash -c 'sleep 21; echo "run.sh: try again" >&2; exit 1')
  if [ "${r1%%|*}" = FAIL ] && [ "${r2%%|*}" = FAIL ]; then
    put red-control "PASS|planted: a case whose message is a stack trace (${r1#*|}) and one that takes 21 s (${r2#*|}): both FAIL"
  else
    put red-control "FAIL|the checker passed a planted case: trace ${r1%%|*}, slow ${r2%%|*}"
  fi
fi

# ---------- run.sh ----------
put no-node "$(case_ no-node nonzero "$scratch/bin-nonode" ./run.sh)"
if old=$(old_node); then
  mk_bin "$scratch/bin-old" "$old"
  put old-node "$(case_ old-node nonzero "$scratch/bin-old" ./run.sh)"
else
  "$emit" 50 old-node false INCONCLUSIVE "$(rel "$log")" "could not fetch Node.js $OLD_NODE from nodejs.org"
fi
put dead-rpc "$(CASE_ENV=RPC_URL=http://127.0.0.1:9 case_ dead-rpc nonzero "$scratch/bin" ./run.sh --prebuilt)"
put unknown-flag "$(case_ unknown-flag nonzero "$scratch/bin" ./run.sh --frobnicate)"

# ---------- cli/bg with an empty HOME ----------
t0=$(date +%s)
( cd "$clone" && env -i HOME="$home" PATH="$scratch/bin" cli/bg --help ) >"$scratch/warm.out" 2>&1 || true
{ echo "## warm-up: cli/bg --help builds the SDK on first use ($(( $(date +%s) - t0 )) s)"; tail -3 "$scratch/warm.out"; echo; } >>"$log"
put bg-help "$(case_ bg-help zero "$scratch/bin" cli/bg --help)"
put bg-health "$(case_ bg-health zero "$scratch/bin" cli/bg health)"
put bg-list "$(case_ bg-list zero "$scratch/bin" cli/bg list --pairs)"
put bg-dead-rpc "$(case_ bg-dead-rpc nonzero "$scratch/bin" cli/bg health --rpc http://127.0.0.1:9)"
put bg-unknown "$(case_ bg-unknown nonzero "$scratch/bin" cli/bg frobnicate)"
exit 0
