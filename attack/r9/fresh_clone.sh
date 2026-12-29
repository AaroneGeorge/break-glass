#!/usr/bin/env bash
# Row 48: a fresh clone runs `./run.sh --prebuilt` with an empty HOME and only node, npm, git, curl and coreutils.
#
#   attack/r9/fresh_clone.sh [--source URL_OR_PATH] [--final REV] [--no-red] [--space]
#
# --source   what to clone (default the public remote, https://github.com/AaroneGeorge/break-glass); a local path is
#            cloned as file://PATH, so --depth 1 applies (its checked-out branch). Sub names get a "local-" prefix.
# --final    the commit the clone must be at (default this checkout's HEAD)
# --space    also one run from a clone whose path has a space in it (nice-to-have)
#
# Every step runs as `env -i HOME=<new empty dir> PATH=<bin>` inside bubblewrap: the whole file system is read-only
# except the clone and that HOME, and /tmp, /var/tmp and /dev/shm are empty folders of our own that must still be
# empty at the end. A write anywhere else fails with "Read-only file system", which the logs are searched for.
# TMPDIR is HOME/tmp: npm keeps Node's compile cache in the temp folder (/tmp/node-compile-cache by default); the
# writes-default-tmp line (nice-to-have) shows what lands in /tmp without it. <bin> holds symlinks to node, npm, npx,
# git, curl, every coreutils program, bash (run.sh's interpreter) and sh (npm runs package scripts with it); no
# cargo, no stellar, no BG_KEYS, so run.sh uses throwaway keys (BG_KEYS=ephemeral, Friendbot-funded).
# Checks: the clone's HEAD is --final; run 1 exits 0, prints every check of the story as PASS ("N/N checks
# passed", N as the README states), writes target/runs/run-*.json and .md, within the README's fresh-clone time
# (with a quarter's margin) and never over 6 minutes; run 2 in the same clone passes too; nothing written outside.
# One retry per run, only for a network cause (Friendbot, RPC 429/5xx, timeout, DNS), recorded as "PASS (retried)".
# The red control first, on a local clone: no node on PATH must fail the run check, a write to /tmp must fail the
# write check, and a different --final must fail the HEAD check.
# Clones, HOMEs and logs are under $BG_R9_SCRATCH (default /data/scratch/hackathons/bg-r9); the logs are copied to
# $R9_EVID (default target/r9). Lines go to $R9_OUT through emit.sh. Exit 1 if a must check failed.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
emit=$root/attack/r9/emit.sh
source_=https://github.com/AaroneGeorge/break-glass final=HEAD red=1 space=0
while [ $# -gt 0 ]; do
  case $1 in
    --source) source_=$2; shift ;;
    --final) final=$2; shift ;;
    --no-red) red=0 ;;
    --space) space=1 ;;
    *) echo "fresh_clone.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
evid=${R9_EVID:-$root/target/r9}
mkdir -p "$evid"
scratch=${BG_R9_SCRATCH:-/data/scratch/hackathons/bg-r9}
pre="" label=remote url=$source_
case $source_ in
  http://*|https://*|git@*|ssh://*|file://*) ;;
  *) url=file://$(cd "$source_" && pwd); pre=local- label=local ;;
esac
final_sha=$(git -C "$root" rev-parse "$final")
failed=0
note() { echo "== row 48 ($label): $*" >&2; }
put() { # put SUB MUST RESULT EVIDENCE NOTE
  "$emit" 48 "$1" "$2" "$3" "$4" "$5"
  if [ "$3" = FAIL ] && [ "$2" = true ]; then failed=1; fi
}
rel() { case $1 in "$root"/*) echo "${1#"$root"/}" ;; *) echo "$1" ;; esac; }

# ---------- PATH: node, npm, npx, git, curl, coreutils, bash ----------
bin=$scratch/fresh-bin
mk_bin() { # mk_bin DIR [skip-node]
  rm -rf "$1" && mkdir -p "$1"
  local t
  for t in node npm npx git curl bash sh; do
    [ "${2:-}" = skip-node ] && [ "$t" = node ] && continue
    ln -s "$(readlink -f "$(command -v "$t")")" "$1/$t"
  done
  if [ -d /usr/lib/cargo/bin/coreutils ]; then
    for t in /usr/lib/cargo/bin/coreutils/*; do ln -sf "$t" "$1/$(basename "$t")"; done
  else
    dpkg -L coreutils 2>/dev/null | grep -E '^/(usr/)?bin/[^/]+$' | while read -r t; do ln -sf "$(readlink -f "$t")" "$1/$(basename "$t")"; done
  fi
  [ -e "$1/ls" ] && [ -e "$1/env" ] || { echo "fresh_clone.sh: no coreutils found to link" >&2; exit 2; }
}

# box DIR CMD...: run CMD in DIR (the clone) with HOME=DIR/../home; only DIR, that HOME and the fake temp folders
# are writable. Uses $box_bin for PATH, and TMPDIR=HOME/tmp unless box_tmpdir is empty.
box_tmpdir=1
box() {
  local d=$1; shift
  local top; top=$(dirname "$d")
  mkdir -p "$top/home/tmp" "$top/fake-tmp" "$top/fake-var-tmp" "$top/fake-shm"
  env -i HOME="$top/home" PATH="$box_bin" ${box_tmpdir:+TMPDIR="$top/home/tmp"} /usr/bin/bwrap --die-with-parent \
    --ro-bind / / --dev /dev --proc /proc \
    --bind "$top/fake-tmp" /tmp --bind "$top/fake-var-tmp" /var/tmp --bind "$top/fake-shm" /dev/shm \
    --bind "$d" "$d" --bind "$top/home" "$top/home" --chdir "$d" -- "$@"
}

# outside TOP: files written to the fake temp folders, one per line
outside() { find "$1/fake-tmp" "$1/fake-var-tmp" "$1/fake-shm" -mindepth 1 2>/dev/null | sed "s|^$1/fake-tmp|/tmp|; s|^$1/fake-var-tmp|/var/tmp|; s|^$1/fake-shm|/dev/shm|"; }

# fresh TOP: a new top folder with an empty clone dir and an empty HOME
fresh() { rm -rf "$1" && mkdir -p "$1/clone" "$1/home"; }

clone() { # clone TOP URL LOG
  box "$1/clone" git clone -q --depth 1 "$2" "$1/clone" >"$3" 2>&1
}

# What the clone's own README states: the story's check count and the --prebuilt time from a fresh clone
# ("N s from a fresh clone" or "about N min from a fresh clone"); without a figure, "about two minutes".
readme_facts() { # readme_facts README
  readme_checks=$(grep -oE '\(([0-9]+) checks, about' "$1" | grep -oE '[0-9]+' | head -1 || true)
  [ -n "$readme_checks" ] || readme_checks=$(grep -E '^\| `\./run\.sh --prebuilt`' "$1" | grep -oE '([0-9]+) of ([0-9]+)' | head -1 | cut -d' ' -f3 || true)
  readme_secs=$(grep -oE '([0-9]+) s from a fresh clone' "$1" | grep -oE '^[0-9]+' | head -1 || true)
  if [ -z "$readme_secs" ]; then
    local min; min=$(grep -oE 'about ([0-9.]+) min from a fresh clone' "$1" | grep -oE '[0-9.]+' | head -1 || true)
    [ -n "$min" ] && readme_secs=$(awk "BEGIN { printf \"%d\", $min * 60 }")
  fi
  readme_checks=${readme_checks:-19} readme_secs=${readme_secs:-120}
  limit=$(( readme_secs * 5 / 4 )); [ "$limit" -gt 360 ] && limit=360
  return 0
}
readme_facts "$root/README.md"

# story_ok LOG CLONE BEFORE: 0 if the log shows every check passed and new run reports exist; prints why not
story_ok() {
  local log=$1 c=$2 before=$3 n m passes fails after
  read -r n m < <(grep -oE '^([0-9]+)/([0-9]+) checks passed' "$log" | tail -1 | tr '/' ' ' | awk '{print $1, $2}') || true
  passes=$(grep -cE '^\s+PASS ' "$log" || true)
  fails=$(grep -cE '^\s+FAIL ' "$log" || true)
  after=$(ls "$c"/target/runs/run-*.json 2>/dev/null | wc -l)
  local mds; mds=$(ls "$c"/target/runs/run-*.md 2>/dev/null | wc -l)
  if ! grep -q '^run.sh: all checks passed' "$log"; then echo "no 'all checks passed' line: $(grep -E '^run.sh: ' "$log" | tail -1)"; return 1; fi
  if [ -z "${n:-}" ] || [ "$n" != "$m" ]; then echo "summary ${n:-?}/${m:-?}"; return 1; fi
  if [ "$m" != "$readme_checks" ]; then echo "$m checks, README says $readme_checks"; return 1; fi
  if [ "$passes" != "$m" ] || [ "$fails" != 0 ]; then echo "$passes PASS lines and $fails FAIL lines for $m checks"; return 1; fi
  if [ "$after" -le "$before" ] || [ "$mds" -lt "$after" ]; then echo "no new target/runs/run-*.json and .md"; return 1; fi
  echo "$m/$m checks, every one printed as PASS; target/runs/$(basename "$(ls -t "$c"/target/runs/run-*.json | head -1)") and .md"
}

network_cause() { grep -qiE 'HTTP 429|rate-limiting|\b5[0-9][0-9]\b.*(status|http)|(status|http).*\b5[0-9][0-9]\b|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|fetch failed|socket hang up|timed out|does not answer' "$1"; }

# run_story TOP NAME: one run of ./run.sh --prebuilt in TOP/clone, one retry for a network cause.
# Sets run_rc, run_secs, run_why, run_retried, run_logs.
run_story() {
  local top=$1 name=$2 try log before t0
  run_retried=0 run_logs=""
  for try in 1 2; do
    log=$scratch/fresh-$label-$name-try$try.log
    before=$(ls "$top"/clone/target/runs/run-*.json 2>/dev/null | wc -l)
    t0=$(date +%s)
    set +e
    box "$top/clone" timeout 420 ./run.sh --prebuilt >"$log" 2>&1
    run_rc=$?
    set -e
    run_secs=$(( $(date +%s) - t0 ))
    cp "$log" "$evid/$(basename "$log")"
    run_logs="${run_logs:+$run_logs }$(rel "$evid/$(basename "$log")")"
    if [ "$run_rc" = 0 ] && run_why=$(story_ok "$log" "$top/clone" "$before"); then return 0; fi
    [ "$run_rc" = 0 ] || run_why="exit $run_rc: $(grep -E '^run.sh: ' "$log" | tail -1)${run_why:+; }"
    if [ "$try" = 1 ] && [ "$run_rc" != 0 ] && ! grep -qE '^\s+FAIL ' "$log" && network_cause "$log"; then
      note "run $name: network failure, one retry"; run_retried=1; continue
    fi
    return 1
  done
  return 1
}

# ---------- red control ----------
if [ "$red" = 1 ]; then
  note "red control"
  top=$scratch/fresh-red
  fresh "$top"
  mk_bin "$bin"
  box_bin=$bin
  clone "$top" "file://$root" "$scratch/fresh-red-clone.log"
  rlog=$evid/r9-fresh-red-control.log
  : >"$rlog"
  # 1. no node on PATH: the run check must fail
  mk_bin "$scratch/fresh-bin-nonode" skip-node
  box_bin=$scratch/fresh-bin-nonode
  set +e; box "$top/clone" timeout 60 ./run.sh --prebuilt >"$top/nonode.log" 2>&1; rc1=$?; set -e
  box_bin=$bin
  { echo "## 1. PATH without node: ./run.sh --prebuilt exit $rc1"; cat "$top/nonode.log"; } >>"$rlog"
  if [ "$rc1" != 0 ] || ! story_ok "$top/nonode.log" "$top/clone" 0 >/dev/null; then c1=caught; else c1=missed; fi
  # 2. a planted write to /tmp: the write check must fail
  box "$top/clone" bash -c 'echo planted > /tmp/r9-planted' >>"$rlog" 2>&1 || true
  w=$(outside "$top")
  { echo "## 2. planted write to /tmp; written outside: ${w:-nothing}"; } >>"$rlog"
  [ -n "$w" ] && c2=caught || c2=missed
  # 3. a planted write to the real HOME must be refused (read-only)
  set +e; box "$top/clone" bash -c "echo planted > '$HOME/.r9-planted'" >>"$rlog" 2>&1; rc3=$?; set -e
  { echo "## 3. planted write to the real HOME: exit $rc3"; } >>"$rlog"
  [ "$rc3" != 0 ] && [ ! -e "$HOME/.r9-planted" ] && c3=caught || c3=missed
  rm -f "$HOME/.r9-planted"
  # 4. a different --final: the HEAD check must fail
  other=$(git -C "$root" rev-parse HEAD~1)
  [ "$(git -C "$top/clone" rev-parse HEAD)" != "$other" ] && c4=caught || c4=missed
  echo "## 4. clone HEAD $(git -C "$top/clone" rev-parse --short HEAD) against --final $(git -C "$root" rev-parse --short HEAD~1): $c4" >>"$rlog"
  if [ "$c1$c2$c3$c4" = caughtcaughtcaughtcaught ]; then
    put red-control true PASS "$(rel "$rlog")" "planted: no node on PATH (run FAILs: $(grep -E '^run.sh: ' "$top/nonode.log" | tail -1)); a write to /tmp (write check FAILs); a write to the real HOME (refused, read-only); --final HEAD~1 (HEAD check FAILs)"
  else
    put red-control true FAIL "$(rel "$rlog")" "missed: no-node $c1, /tmp write $c2, HOME write $c3, HEAD $c4"
  fi
  rm -rf "$top"
fi

# ---------- the clone ----------
mk_bin "$bin"
box_bin=$bin
top=$scratch/fresh-$label
fresh "$top"
note "clone $url"
clog=$evid/r9-fresh-$label-clone.log
t0=$(date +%s)
set +e; clone "$top" "$url" "$clog"; rc=$?; set -e
if [ "$rc" != 0 ]; then
  sleep 10; set +e; clone "$top" "$url" "$clog"; rc=$?; set -e
fi
if [ "$rc" != 0 ]; then
  put "${pre}clone" true FAIL "$(rel "$clog")" "git clone --depth 1 $url failed (exit $rc, after one retry)"
  exit 1
fi
head=$(git -C "$top/clone" rev-parse HEAD)
readme_facts "$top/clone/README.md"
put "${pre}clone" true PASS "$(rel "$clog")" "git clone --depth 1 $url in $(( $(date +%s) - t0 )) s with HOME empty and PATH = $(ls "$bin" | grep -cv '^$') links (node, npm, npx, git, curl, bash, sh, coreutils)"
if [ "$head" = "$final_sha" ]; then
  put "${pre}head-is-final" true PASS "$(rel "$clog")" "clone HEAD ${head:0:7} = --final ${final_sha:0:7}"
else
  put "${pre}head-is-final" true FAIL "$(rel "$clog")" "clone HEAD ${head:0:7} is not --final ${final_sha:0:7} ($final): $url does not serve the final commit yet (push it, then run again)"
fi

# ---------- runs ----------
for name in run1 run2; do
  note "$name: ./run.sh --prebuilt in $top/clone"
  res=FAIL
  if run_story "$top" "$name"; then
    res=PASS; [ "$run_retried" = 1 ] && res_note=" (retried)" || res_note=""
    put "${pre}$name" true PASS "$run_logs" "PASS$res_note at ${head:0:7}: exit 0, $run_why; ${run_secs} s"
  else
    put "${pre}$name" true FAIL "$run_logs" "at ${head:0:7}: $run_why ($run_secs s)"
    [ "$run_retried" = 1 ] && [ "$run_rc" != 0 ] && network_cause "$scratch/fresh-$label-$name-try2.log" && \
      echo "   two network failures in a row: INCONCLUSIVE by the dispute rules" >&2
  fi
  if [ "$name" = run1 ]; then
    if [ "$res" != PASS ]; then
      put "${pre}time" true FAIL "$run_logs" "run 1 did not pass, so there is no passing run to time ($run_secs s)"
    elif [ "$run_secs" -le "$limit" ]; then
      put "${pre}time" true PASS "$run_logs" "run 1 took $run_secs s; limit $limit s (the clone's README: $readme_secs s from a fresh clone, plus a quarter; never over 360 s)"
    else
      put "${pre}time" true FAIL "$run_logs" "run 1 took $run_secs s; limit $limit s (the clone's README: $readme_secs s from a fresh clone, plus a quarter; never over 360 s)"
    fi
  fi
done

w=$(outside "$top")
ro=$(grep -l 'Read-only file system' "$scratch"/fresh-$label-run*-try*.log 2>/dev/null || true)
if [ -z "$w" ] && [ -z "$ro" ]; then
  put "${pre}writes" true PASS "$run_logs" "the clone and its HOME were the only writable places; /tmp, /var/tmp and /dev/shm stayed empty; no 'Read-only file system' in the logs"
else
  echo "$w" >"$evid/r9-fresh-$label-outside.txt"
  put "${pre}writes" true FAIL "$(rel "$evid/r9-fresh-$label-outside.txt")" "written outside: $(echo "$w" | head -3 | tr '\n' ' ')${ro:+; Read-only file system in $(basename -a $ro | tr '\n' ' ')}"
fi

# Without TMPDIR (env -i HOME PATH only), what node and npm write to /tmp on their own
dtop=$scratch/fresh-$label-tmpcheck
fresh "$dtop"
box_tmpdir=
box "$dtop/clone" bash -c 'npm --version && npx --version && node -e 0' >"$evid/r9-fresh-$label-default-tmp.log" 2>&1 || true
box_tmpdir=1
dw=$(outside "$dtop")
echo "${dw:-nothing written to /tmp, /var/tmp or /dev/shm}" >>"$evid/r9-fresh-$label-default-tmp.log"
if [ -z "$dw" ]; then
  put "${pre}writes-default-tmp" false PASS "$(rel "$evid/r9-fresh-$label-default-tmp.log")" "with TMPDIR unset, npm --version, npx --version and node write nothing to /tmp"
else
  put "${pre}writes-default-tmp" false FAIL "$(rel "$evid/r9-fresh-$label-default-tmp.log")" "with TMPDIR unset, npm itself writes $(echo "$dw" | head -1) (Node's compile cache, npm's doing, not the repo's); the runs above use TMPDIR=HOME/tmp"
fi
rm -rf "$dtop"

# ---------- nice-to-have: a path with a space ----------
if [ "$space" = 1 ]; then
  stop="$scratch/fresh $label space"
  fresh "$stop"
  if clone "$stop" "$url" "$evid/r9-fresh-$label-space-clone.log" && run_story "$stop" space; then
    put "${pre}space" false PASS "$run_logs" "from \"$stop/clone\": $run_why; ${run_secs} s"
  else
    put "${pre}space" false FAIL "$run_logs" "from \"$stop/clone\": ${run_why:-clone failed}"
  fi
fi

exit "$failed"
