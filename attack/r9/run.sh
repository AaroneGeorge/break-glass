#!/usr/bin/env bash
# The run-9 judge-path rows (35 and up) on one commit; results in RUN_DIR/run-<n>-<commit>/r9.json, beside the
# contract suite's outputs (attack/run.sh), one JSON line per check: {row, sub, must, result, evidence, note}.
#
#   attack/r9/run.sh [--commit <rev>] [--run <n>] [--rows 35,36,...] [--url URL] [--submission FILE]
#                    [--rendered FILE] [--gate0 DIR] [--tested <rev>] [--recount] [--testnet] [--keep]
#
# 1. Clone the commit (a local clone, so git history is there; the run never sees uncommitted changes) and build the
#    site there (npm ci, npm run build): the rows read that build and those files, never this working tree.
# 2. Run each row asked for (default: every row but 49, which runs after the redeploy). A row's own driver,
#    attack/r9/row<NN>.sh or .py, wins when it exists; otherwise the built-in command below. A driver writes its
#    own lines; one that writes none gets a line from its exit status. A row whose files are not written yet: SKIP.
# 3. --recount: `cargo test --workspace` in the contract suite's export of --tested (src-<T>, built by attack/run.sh) and
#    `npm test` in sdk/, for the counts row 35 checks (236, 71). --testnet: also the rows that send on testnet
#    (41c, 46, 47 on throwaway keys). --gate0: the attack run directory whose counts the texts state (default: this
#    run's own directory when attack/run.sh has written results.txt there).
# Exit status: 0 only if no must-pass line is FAIL.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
rev=HEAD run=9 rows="" url=https://aaronegeorge.github.io/break-glass/ submission="" rendered="" gate0="" tested="" recount=0 testnet=0 keep=0
default_submission=$(cd "$root/.." && pwd)/submission/dorahacks-buidl.md
while [ $# -gt 0 ]; do
  case $1 in
    --commit) rev=$2; shift ;;
    --run) run=$2; shift ;;
    --rows) rows=$2; shift ;;
    --url) url=$2; shift ;;
    --submission) submission=$2; shift ;;
    --rendered) rendered=$2; shift ;;
    --gate0) gate0=$2; shift ;;
    --tested) tested=$2; shift ;;
    --recount) recount=1 ;;
    --testnet) testnet=1 ;;
    --keep) keep=1 ;;
    -h|--help) sed -n '2,/^[^#]/p' "$0" | sed -n 's/^# \{0,1\}//p'; exit 0 ;;
    *) echo "r9/run.sh: unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$submission" ] || submission=$default_submission
[ -f "$submission" ] || { echo "r9/run.sh: no DoraHacks text at $submission (--submission FILE)" >&2; submission=""; }
all="35 36 37 38 39 40 41 42 43 44 45 46 47 48 50 51 52"
rows=${rows//,/ }
[ -n "$rows" ] || rows=$all

commit=$(git -C "$root" rev-parse --short "$rev")
full=$(git -C "$root" rev-parse "$rev")
if [ -n "${RUN_DIR:-}" ]; then base=$RUN_DIR
elif [ -d "$HOME/.cache/bg-attack/run-$run-$commit" ]; then base=$HOME/.cache/bg-attack
else base=/data/scratch/hackathons/bg-attack; fi
out=$base/run-$run-$commit
src=$base/r9src-$commit
mkdir -p "$out/r9"
export R9_OUT=$out/r9.json R9_EVID=$out/r9 R9_COMMIT=$commit R9_SITE_TEXT=$out/site-text.txt
[ -n "$tested" ] || tested=$commit
[ -n "$gate0" ] || { [ -f "$out/results.txt" ] && gate0=$out; } || true
[ -n "$rendered" ] || { [ -f "$R9_SITE_TEXT" ] && rendered=$R9_SITE_TEXT; } || true
echo "== judge-path rows ($rows) on $commit; results $R9_OUT"

# keep other rows' lines (tracks run their rows separately), drop the lines of the rows run now
touch "$R9_OUT"
python3 - "$R9_OUT" $rows <<'EOF'
import json, sys
p, rows = sys.argv[1], {int(r) for r in sys.argv[2:]}
keep = [l for l in open(p) if l.strip() and json.loads(l)["row"] not in rows]
open(p, "w").writelines(keep)
EOF

# ---------- 1. the commit, cloned, and its site built
if [ ! -d "$src/.git" ]; then
  rm -rf "$src"
  git clone -q --no-checkout "$root" "$src"
fi
git -C "$src" fetch -q "$root" "$full" 2>/dev/null || true
git -C "$src" checkout -q --force "$full"
git -C "$src" clean -qfdx -e site/node_modules -e sdk/node_modules -e sdk/dist
# the remote and its default branch, as in this checkout (links and parity read them)
git -C "$src" remote set-url origin "$(git -C "$root" remote get-url origin)"
[ -d "$src/sdk/node_modules" ] || ln -sfn "$root/sdk/node_modules" "$src/sdk/node_modules"
echo "== site build at $commit"
if (cd "$src/site" && npm ci --no-audit --no-fund --silent && npm run build) >"$R9_EVID/site-build.log" 2>&1; then
  dist=$src/site/dist
  echo "   built: $(ls "$dist/assets" | grep -c .) asset files"
else
  dist=""; echo "   the site does not build at $commit: $R9_EVID/site-build.log"; tail -5 "$R9_EVID/site-build.log"
fi

# ---------- helpers
lines_of() { grep -c "\"row\": *$1[,}]" "$R9_OUT" 2>/dev/null || true; }
emit() { "$root/attack/r9/emit.sh" "$@"; }
must_of() { case $1 in 50|51|52) echo false ;; *) echo true ;; esac; }
# run_row ROW LOG CMD...: run a row's command in the clone; a command that wrote no line gets one from its status
run_row() {
  local row=$1 log=$2; shift 2
  local before; before=$(lines_of "$row")
  echo "== row $row: $*"
  set +e
  (cd "$src" && "$@") >"$log" 2>&1
  local st=$?
  set -e
  grep -E "^   row $row " "$log" || true
  if [ "$(lines_of "$row")" = "$before" ]; then
    if [ $st = 0 ]; then emit "$row" exit "$(must_of "$row")" PASS "$log" "exit 0 (the driver wrote no line of its own)"
    else emit "$row" exit "$(must_of "$row")" FAIL "$log" "exit $st: $(tail -3 "$log" | tr '\n' ' ' | cut -c1-240)"; fi
  fi
}
skip() { emit "$1" not-run "$(must_of "$1")" SKIP "" "$2"; }
port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
port_holders() { ss -ltnpH 2>/dev/null | grep -E ':417[34]\b' | grep -oE 'pid=[0-9]+' | sort -u | while read -r p; do echo "${p#pid=} $(ps -o args= -p "${p#pid=}" | sed "s|$root/||g" | cut -c1-100)"; done | paste -sd';' -; }
# 4173 and 4174 free, waiting up to R9_PORT_WAIT seconds (default 180) for a preview another run left to stop
ports_free() {
  local t=0
  while ! port_free 4173 || ! port_free 4174; do
    [ "$t" = 0 ] && echo "   127.0.0.1:4173 or 4174 is taken ($(port_holders)); waiting up to ${R9_PORT_WAIT:-180} s" >&2
    [ "$t" -ge "${R9_PORT_WAIT:-180}" ] && return 1
    sleep 5; t=$((t + 5))
  done
}
# a Playwright spec with the site's default config reuses a server already on 4173/4174: that would test other bytes
pw() {
  local row=$1 spec=$2
  [ -f "$src/site/tests/$spec" ] || { skip "$row" "site/tests/$spec is not written at $commit"; return; }
  if ! ports_free; then
    emit "$row" "$spec" "$(must_of "$row")" INCONCLUSIVE "" "a server still listens on 127.0.0.1:4173 or 4174 after ${R9_PORT_WAIT:-180} s ($(port_holders)); the default Playwright config would reuse it and test another build"
    return
  fi
  run_row "$row" "$R9_EVID/r$row-$spec.log" bash -c "cd site && npx playwright test tests/$spec"
}
driver() {  # the row's own driver, when there is one; prints its command
  if [ -x "$src/attack/r9/row$1.sh" ]; then echo "attack/r9/row$1.sh"
  elif [ -f "$src/attack/r9/row$1.py" ]; then echo "python3 attack/r9/row$1.py"; fi
}
sub_args=(); [ -n "$submission" ] && sub_args=(--submission "$submission")
ren_args=(); [ -n "$rendered" ] && ren_args=(--rendered "$rendered")
dist_args=(); [ -n "$dist" ] && dist_args=(--dist "$dist")

# ---------- --recount: the test counts the texts state
counts=$R9_EVID/counts.json
if [ "$recount" = 1 ]; then
  echo "== recount: cargo test --workspace and the SDK tests"
  ws=$base/src-$(git -C "$root" rev-parse --short "$tested")  # the suite export of T (--tested): FINAL differs from T only outside the suite paths (row 38)
  if [ -d "$ws/target" ]; then
    (cd "$ws" && PATH=$HOME/.cargo/bin:$PATH cargo test --workspace >"$R9_EVID/workspace-tests.log" 2>&1) || echo "   cargo test --workspace failed: $R9_EVID/workspace-tests.log"
  else
    echo "   no built export at $ws (attack/run.sh --commit $tested makes it): workspace count not recomputed"
  fi
  (cd "$src/sdk" && npm test >"$R9_EVID/sdk-tests.log" 2>&1) || echo "   the SDK tests failed: $R9_EVID/sdk-tests.log"
  python3 - "$R9_EVID" "$counts" <<'EOF'
import json, os, re, sys
d, out = sys.argv[1], sys.argv[2]
c = {}
w = os.path.join(d, "workspace-tests.log")
if os.path.isfile(w):
    t = open(w).read()
    if not re.search(r"^test result: FAILED", t, re.M):
        c["workspace"] = sum(int(n) for n in re.findall(r"^test result: ok\. (\d+) passed", t, re.M))
        c["log"] = w
s = os.path.join(d, "sdk-tests.log")
if os.path.isfile(s):
    t = open(s).read()
    m = re.findall(r"^# pass (\d+)", t, re.M)
    f = re.findall(r"^# fail (\d+)", t, re.M)
    if m and (not f or f[-1] == "0"):
        c["sdk"] = int(m[-1])
json.dump(c, open(out, "w"))
print("   counts:", {k: v for k, v in c.items() if k != "log"})
EOF
fi
cnt_args=(); [ -f "$counts" ] && cnt_args=(--counts "$counts")
g0_args=(); [ -n "$gate0" ] && g0_args=(--gate0 "$gate0")

# ---------- 2. the rows; the page rows first (row 40 writes the rendered text that rows 35 and 37 read)
for row in 38 39 40 43 44 52 41 42 45 46 47 35 36 37 51 48 50 49; do
  case " $rows " in *" $row "*) ;; *) continue ;; esac
  d=$(driver "$row")
  if [ -n "$d" ] && [ "$row" != 46 ] && [ "$row" != 47 ]; then run_row "$row" "$R9_EVID/r$row.log" $d; continue; fi
  case $row in
    35) run_row 35 "$R9_EVID/r35.log" python3 attack/r9/claims_audit.py --repo . "${sub_args[@]}" "${ren_args[@]}" "${dist_args[@]}" "${g0_args[@]}" "${cnt_args[@]}" ;;
    36) run_row 36 "$R9_EVID/r36.log" python3 attack/r9/honesty_lint.py --repo . "${sub_args[@]}" "${ren_args[@]}" "${dist_args[@]}" \
          --video-script "$(dirname "${submission:-/nonexistent/x}")/video-script.md" ;;
    37) run_row 37 "$R9_EVID/r37.log" python3 attack/r9/links.py --repo . "${sub_args[@]}" "${ren_args[@]}" ;;
    38) [ -f "$src/attack/r9/parity.sh" ] || { skip 38 "attack/r9/parity.sh is not written at $commit"; continue; }
        run_row 38 "$R9_EVID/r38.log" attack/r9/parity.sh --repo "$root" --tested "$tested" --final "$commit" --url "$url" ${dist:+--dist "$dist"} ;;
    39) pw 39 r9-first-screen.spec.ts ;;
    40) pw 40 r9-replay.spec.ts ;;
    43) pw 43 r9-csp.spec.ts ;;
    44) # the static half: no HTML sinks and no eval in site/src (the dynamic half is the spec)
        sinks='innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|setAttribute\(["'"'"']on'
        # red control: the same grep on a copy of site/src with one planted sink must find it
        redd=$(mktemp -d -p "$base"); cp -r "$src/site/src" "$redd/src"
        f=$(ls "$redd"/src/*.ts | head -1); echo 'document.body.innerHTML = String(location.hash);' >>"$f"
        if grep -rqE "$sinks" "$redd/src"; then emit 44 red-control true PASS "$R9_EVID/r44-static.txt" "planted an innerHTML write in a copy of $(basename "$f"): found"
        else emit 44 red-control true FAIL "$R9_EVID/r44-static.txt" "a planted innerHTML write was not found"; fi
        rm -rf "$redd"
        hits=$(cd "$src" && grep -rnE "$sinks" site/src || true)
        echo "$hits" >"$R9_EVID/r44-static.txt"
        if [ -z "$hits" ]; then emit 44 static true PASS "$R9_EVID/r44-static.txt" "site/src: no innerHTML, outerHTML, insertAdjacentHTML, document.write, eval, new Function or on* attribute"
        else emit 44 static true FAIL "$R9_EVID/r44-static.txt" "$(echo "$hits" | head -3 | tr '\n' ' ' | cut -c1-240)"; fi
        pw 44 r9-injection.spec.ts ;;
    52) pw 52 r9-small.spec.ts ;;
    41) if [ -f "$src/site/tests/r9-pairs.spec.ts" ]; then
          run_row 41 "$R9_EVID/r41.log" bash -c "cd site && npx playwright test -c tests/r9.config.ts tests/r9-pairs.spec.ts"
        else skip 41 "site/tests/r9-pairs.spec.ts is not written at $commit"; fi
        if [ "$testnet" = 1 ] && [ -n "${BG_R9_STACK_URL:-}" ]; then
          run_row 41 "$R9_EVID/r41c.log" bash -c "cd site && BG_R9_STACK_URL=$BG_R9_STACK_URL npx playwright test -c tests/r9.config.ts tests/r9-grief.spec.ts"
        else skip 41 "41c (private stack) needs --testnet and BG_R9_STACK_URL"; fi ;;
    42) if [ -f "$src/site/tests/r9-outage.spec.ts" ]; then
          run_row 42 "$R9_EVID/r42.log" bash -c "cd site && npx playwright test -c tests/r9.config.ts tests/r9-outage.spec.ts"
        else skip 42 "site/tests/r9-outage.spec.ts is not written at $commit"; fi
        if [ -f "$src/attack/r9/network.test.ts" ]; then run_row 42 "$R9_EVID/r42-cli.log" node --test attack/r9/network.test.ts
        else skip 42 "attack/r9/network.test.ts (the CLI half) is not written at $commit"; fi ;;
    45) [ -f "$src/attack/r9/secrets.sh" ] && run_row 45 "$R9_EVID/r45.log" attack/r9/secrets.sh --url "$url" || skip 45 "attack/r9/secrets.sh is not written at $commit" ;;
    46|47) [ -n "$d" ] || { skip "$row" "no row driver at $commit"; continue; }
        (cd "$src/sdk" && [ -f dist/sdk/src/index.js ] || npm run build >"$R9_EVID/sdk-build.log" 2>&1) || true
        if [ "$row" = 46 ]; then flag=$([ "$testnet" = 1 ] || echo --no-testnet); else flag=$([ "$testnet" = 1 ] && echo --testnet || true); fi
        run_row "$row" "$R9_EVID/r$row.log" $d $flag ;;
    48) [ -f "$src/attack/r9/fresh_clone.sh" ] && run_row 48 "$R9_EVID/r48.log" attack/r9/fresh_clone.sh --final "$full" || skip 48 "attack/r9/fresh_clone.sh is not written at $commit" ;;
    50) [ -f "$src/attack/r9/bad_env.sh" ] && run_row 50 "$R9_EVID/r50.log" attack/r9/bad_env.sh || skip 50 "attack/r9/bad_env.sh is not written at $commit" ;;
    51) run_row 51 "$R9_EVID/r51.log" attack/r9/images.sh --repo . ;;
    49) pw 49 r9-deployed.spec.ts ;;
  esac
done

# ---------- summary (row_verdict in r9lib.py, the same test as attack/report.py)
python3 - "$R9_OUT" "$root" "$commit" <<'EOF'
import json, os, sys
sys.path.insert(0, os.path.join(sys.argv[2], "attack", "r9"))
from r9lib import red_controls, red_label, row_verdict
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
recorded = red_controls(sys.argv[2], sys.argv[3])
by = {}
for l in lines:
    by.setdefault(l["row"], []).append(l)
bad = 0
for row in sorted(by):
    rs = by[row]
    must = any(l["must"] for l in rs)
    worst, why = row_verdict(rs, recorded.get(row, ()))
    bad += worst == "FAIL" and any(l["must"] and l["result"] == "FAIL" for l in rs)
    print(f"   row {row:>2} {'must' if must else 'nice'}: {worst:<12} {len(rs)} lines; red control: {red_label(rs, recorded.get(row, ()))}"
          + (f"; {why}" if why else ""))
print(f"== {len(lines)} lines in {sys.argv[1]}; rows with a must-pass FAIL: {bad}")
sys.exit(1 if bad else 0)
EOF
st=$?
[ "$keep" = 1 ] || true
exit $st
