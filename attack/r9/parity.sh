#!/usr/bin/env bash
# Row 38, tested = shipped = deployed.
#
#   attack/r9/parity.sh --tested <T> --final <FINAL> [--url URL] [--repo DIR] [--dist DIR] [--no-red]
#
# - no difference between T and FINAL in the suite paths;
# - the contracts and crates at FINAL are the deployed stack's (deployments/testnet.json `commit`), or every
#   difference is test-only and listed;
# - the remote's default branch is FINAL and the working tree is clean;
# - a clean `npm ci && npm run build` of site/ at FINAL (or --dist, a build made that way) serves byte for byte what
#   the live URL serves: every page (index.html, the docs pages and demo/index.html), every file under assets/,
#   exploit_comet.wasm, frame-guard.js; and the live / and demo/ each carry FINAL's site/csp.txt policy in their
#   <meta> (GitHub Pages sends no custom headers, so the policy travels in the pages);
# - the attack run, commit and counts that SECURITY.md, README and the site state equal docs/attack-report.md's header.
# Red control first: the same comparisons with one planted change (a suite file differs, a served file differs)
# must fail.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd) tested="" final="" url=https://aaronegeorge.github.io/break-glass dist="" red=1
while [ $# -gt 0 ]; do
  case $1 in
    --tested) tested=$2; shift ;;
    --final) final=$2; shift ;;
    --url) url=${2%/}; shift ;;
    --repo) repo=$(cd "$2" && pwd); shift ;;
    --dist) dist=$2; shift ;;
    --no-red) red=0 ;;
    *) echo "parity.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$tested" ] && [ -n "$final" ] || { echo "usage: parity.sh --tested <T> --final <FINAL> [--url URL]" >&2; exit 2; }
evid=${R9_EVID:-$repo/target/r9}
mkdir -p "$evid"
failed=0
emit() { "$here/emit.sh" 38 "$1" true "$2" "$3" "$4"; [ "$2" != FAIL ] || failed=1; }
SUITE=(contracts crates attack/src attack/fixtures attack/fuzz attack/scripts attack/Cargo.toml attack/run.sh sdk/src
  sdk/package.json sdk/package-lock.json Cargo.toml Cargo.lock rust-toolchain.toml scripts deployments)
G() { git -C "$repo" "$@"; }
T=$(G rev-parse "$tested") F=$(G rev-parse "$final")

# compare_dirs LOCAL_DIST BASE_URL OUT: one line per served file that differs or is missing (empty when equal)
compare_dirs() {
  local d=$1 u=$2 o=$3
  : >"$o"
  local f
  for f in index.html $(cd "$d" && find . -mindepth 2 -maxdepth 2 -name index.html | sed 's|^\./||' | sort) exploit_comet.wasm frame-guard.js $(cd "$d" && find assets -type f | sort); do
    local want got
    want=$(sha256sum "$d/$f" | cut -d' ' -f1)
    got=$(curl -fsSL -m 30 "$u/$f" 2>/dev/null | sha256sum | cut -d' ' -f1) || got=missing
    [ "$want" = "$got" ] || echo "$f: built $want, served $got" >>"$o"
  done
  # the live index.html and the live demo (demo/) name only assets the build made
  { curl -fsSL -m 30 "$u/" 2>/dev/null; curl -fsSL -m 30 "$u/demo/" 2>/dev/null; } | grep -oE 'assets/[^"]+' | sort -u | while read -r a; do
    [ -f "$d/$a" ] || echo "$a: served by the live page, not in the build" >>"$o"
  done
}

# ---------- red control
if [ "$red" = 1 ]; then
  : >"$evid/r38-red.txt"
  # a suite path changed between T and a planted commit
  tmp=$(mktemp -d /data/scratch/hackathons/r9-parity.XXXXXX 2>/dev/null || mktemp -d)
  git clone -q --shared --no-checkout "$repo" "$tmp/c" && git -C "$tmp/c" checkout -q "$F"
  echo "// planted" >>"$tmp/c/sdk/src/index.ts"
  git -C "$tmp/c" -c user.name=x -c user.email=x@x commit -qam planted
  P=$(git -C "$tmp/c" rev-parse HEAD)
  if git -C "$tmp/c" diff --quiet "$T" "$P" -- "${SUITE[@]}"; then echo "suite diff: planted change not seen" >>"$evid/r38-red.txt"; fi
  # a served file differs: compare the live site against a copy of the build with one byte changed
  if [ -n "$dist" ] && [ -d "$dist" ]; then
    cp -r "$dist" "$tmp/dist" && printf ' ' >>"$tmp/dist/index.html"
    compare_dirs "$tmp/dist" "$url" "$tmp/cmp.txt"
    grep -q '^index.html' "$tmp/cmp.txt" || echo "served files: a changed index.html was not seen" >>"$evid/r38-red.txt"
  fi
  rm -rf "$tmp"
  if [ -s "$evid/r38-red.txt" ]; then emit red-control FAIL "$evid/r38-red.txt" "$(paste -sd';' "$evid/r38-red.txt")"
  else emit red-control PASS "$evid/r38-red.txt" "a planted sdk/src change and a planted index.html byte were both caught"; fi
fi

# ---------- T and FINAL
G diff --stat "$T" "$F" -- "${SUITE[@]}" >"$evid/r38-suite.txt"
if G diff --quiet "$T" "$F" -- "${SUITE[@]}"; then
  emit suite-paths PASS "$evid/r38-suite.txt" "$(G rev-parse --short "$T") to $(G rev-parse --short "$F"): no change in the suite paths"
else
  emit suite-paths FAIL "$evid/r38-suite.txt" "changed after T: $(G diff --name-only "$T" "$F" -- "${SUITE[@]}" | head -8 | paste -sd' ')"
fi

# ---------- the deployed stack's code
dep=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["commit"])' "$repo/deployments/testnet.json" 2>/dev/null || echo 882d526)
G diff --name-only "$dep" "$F" -- contracts crates >"$evid/r38-contracts.txt"
if [ ! -s "$evid/r38-contracts.txt" ]; then
  emit deployed-code PASS "$evid/r38-contracts.txt" "contracts and crates at FINAL equal the deployment's commit ${dep:0:7}"
else
  # test-only: test crates, test modules, test snapshots
  nontest=$(grep -vE '^crates/(tests|testkit)/|/tests?/|/test[^/]*\.rs$|_test\.rs$|test_snapshots/' "$evid/r38-contracts.txt" || true)
  # a file whose every changed line is a // comment does not change the Wasm (Gate 0 compares the Wasm hashes too)
  code=""
  for f in $nontest; do
    if G diff -U0 "$dep" "$F" -- "$f" | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' | grep -qvE '^[+-]\s*//'; then code+="$f "; fi
  done
  comments=$(for f in $nontest; do case " $code " in *" $f "*) ;; *) echo "$f" ;; esac; done | paste -sd' ')
  if [ -z "$nontest" ]; then
    emit deployed-code PASS "$evid/r38-contracts.txt" "differs from the deployment's commit ${dep:0:7} only in tests: $(paste -sd' ' "$evid/r38-contracts.txt" | cut -c1-200)"
  elif [ -z "$code" ]; then
    emit deployed-code PASS "$evid/r38-contracts.txt" "differs from ${dep:0:7} in tests and in comments only ($comments): every other changed line is a // comment"
  else
    emit deployed-code FAIL "$evid/r38-contracts.txt" "differs from ${dep:0:7} in code outside tests: $code"
  fi
fi

# ---------- pushed and clean
remote=$(timeout 30 git -C "$repo" ls-remote origin 2>/dev/null || true)
head_ref=$(echo "$remote" | awk '$2=="HEAD"{print $1}')
echo "$remote" >"$evid/r38-remote.txt"
if [ -z "$remote" ]; then emit pushed INCONCLUSIVE "$evid/r38-remote.txt" "git ls-remote origin gave no answer"
elif [ "$head_ref" = "$F" ]; then emit pushed PASS "$evid/r38-remote.txt" "the remote's default branch is FINAL ${F:0:7}"
else emit pushed FAIL "$evid/r38-remote.txt" "the remote's default branch is ${head_ref:0:7}, FINAL is ${F:0:7} (not pushed yet)"; fi
dirty=$(G status --porcelain --untracked-files=normal)
echo "$dirty" >"$evid/r38-status.txt"
if [ -z "$dirty" ] && [ "$(G rev-parse HEAD)" = "$F" ]; then emit clean-tree PASS "$evid/r38-status.txt" "working tree clean at FINAL"
else emit clean-tree FAIL "$evid/r38-status.txt" "HEAD $(G rev-parse --short HEAD), FINAL ${F:0:7}; $(echo "$dirty" | grep -c .) paths changed or untracked: $(echo "$dirty" | head -5 | paste -sd' ' | cut -c1-200)"; fi

# ---------- built = served
if [ -z "$dist" ]; then
  b=$(mktemp -d /data/scratch/hackathons/r9-site.XXXXXX 2>/dev/null || mktemp -d)
  git clone -q --shared --no-checkout "$repo" "$b/c" && git -C "$b/c" checkout -q "$F"
  ln -sfn "$repo/sdk/node_modules" "$b/c/sdk/node_modules"
  (cd "$b/c/site" && npm ci --no-audit --no-fund --silent && npm run build) >"$evid/r38-build.log" 2>&1 || { emit served FAIL "$evid/r38-build.log" "the site does not build at FINAL"; dist=""; }
  [ -d "$b/c/site/dist" ] && dist=$b/c/site/dist
fi
if [ -n "$dist" ]; then
  compare_dirs "$dist" "$url" "$evid/r38-served.txt"
  n=$( (cd "$dist" && find assets -type f | wc -l) )
  if [ ! -s "$evid/r38-served.txt" ]; then emit served PASS "$evid/r38-served.txt" "$url serves the FINAL build byte for byte (every page, exploit_comet.wasm, frame-guard.js, $n assets)"
  else emit served FAIL "$evid/r38-served.txt" "$(grep -c . "$evid/r38-served.txt") files differ: $(head -3 "$evid/r38-served.txt" | cut -c1-90 | paste -sd';')"; fi
  # the policy: GitHub Pages sends no custom headers, so each page carries it in a <meta> (site/tools/page-policy.ts)
  { curl -fsSI -m 30 "$url/"; curl -fsSL -m 30 "$url/"; curl -fsSL -m 30 "$url/demo/"; } >"$evid/r38-headers.txt" 2>/dev/null || true
  missing=$(G show "$F:site/csp.txt" | python3 -c '
import html, re, sys, urllib.request
want = " ".join(l for l in sys.stdin.read().splitlines() if l.strip() and not l.startswith("#")).strip()
out = []
for path in ("/", "/demo/"):
    try:
        body = urllib.request.urlopen(urllib.request.Request(sys.argv[1] + path, headers={"User-Agent": "bg-r9-check"}), timeout=30).read().decode("utf-8", "replace")
    except Exception as e:
        out.append(f"{path}: {e}"); continue
    m = re.findall(r"<meta http-equiv=\"Content-Security-Policy\" content=\"([^\"]*)\"", body[: body.find("</head>")])
    if [html.unescape(x) for x in m] != [want]:
        out.append(f"{path}: meta policy {m[:1]!r}, not csp.txt")
print("; ".join(out))
' "$url")
  if [ -z "$missing" ]; then emit headers PASS "$evid/r38-headers.txt" "the live / and demo/ each carry the policy of site/csp.txt in their <meta> (GitHub Pages sends no custom headers)"
  else emit headers FAIL "$evid/r38-headers.txt" "$missing"; fi
fi

# ---------- the stated run, commit and counts equal the report's header
python3 - "$repo" "$F" >"$evid/r38-report.txt" <<'EOF'
import re, subprocess, sys
repo, F = sys.argv[1], sys.argv[2]
show = lambda p: subprocess.run(["git", "-C", repo, "show", f"{F}:{p}"], capture_output=True, text=True).stdout
head = show("docs/attack-report.md")
m = re.search(r"Run \*\*(\d+)\*\* on commit \*\*([0-9a-f]+)\*\*", head)
r = re.search(r"(\d+) of (\d+) rows PASS; (\d+) of (\d+) tests pass(?:; testnet (\d+) of (\d+))?", head)
if not m or not r:
    print("FAIL no header in docs/attack-report.md"); sys.exit()
run, commit = m.group(1), m.group(2)
probs, seen = [], 0
pages = sorted(p for p in subprocess.run(["git", "-C", repo, "ls-tree", "-r", "--name-only", F, "site"], capture_output=True, text=True).stdout.split()
               if re.fullmatch(r"site/(?:[\w-]+/)?index\.html", p))
for f in ("SECURITY.md", "README.md", *pages):
    t = " ".join(show(f).split())
    for x in re.findall(r"(?:[Aa]ttack run|last run is run|[Rr]un) (\d+)(?= on commit| \(commit|,)", t):
        seen += 1
        if x != run: probs.append(f"{f}: run {x}, report says {run}")
    for x in re.findall(r"run \d+ (?:on commit|\(commit) `([0-9a-f]{7,40})`", t):
        seen += 1
        if not commit.startswith(x[:7]): probs.append(f"{f}: commit {x}, report says {commit}")
    for a, b in re.findall(r"(\d+) of (\d+) rows", t):
        seen += 1
        if (a, b) != (r.group(1), r.group(2)): probs.append(f"{f}: {a} of {b} rows, report {r.group(1)} of {r.group(2)}")
    for a, b in re.findall(r"(\d+) of (\d+) tests", t):
        seen += 1
        if (a, b) != (r.group(3), r.group(4)): probs.append(f"{f}: {a} of {b} tests, report {r.group(3)} of {r.group(4)}")
    for a, b in re.findall(r"(\d+) of (\d+) testnet rows", t):
        seen += 1
        if r.group(5) and (a, b) != (r.group(5), r.group(6)): probs.append(f"{f}: {a} of {b} testnet rows, report {r.group(5)} of {r.group(6)}")
print(("FAIL " + "; ".join(probs)) if probs else f"PASS {seen} statements of run {run}, commit {commit}, {r.group(0)}")
EOF
res=$(cut -d' ' -f1 "$evid/r38-report.txt")
emit report-header "$res" "$evid/r38-report.txt" "$(cut -d' ' -f2- "$evid/r38-report.txt" | cut -c1-300)"
exit $failed
