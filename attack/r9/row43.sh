#!/usr/bin/env bash
# Row 43: CSP and the page policy, on the commit checked out here (attack/r9/run.sh runs it in its clone).
#
#   attack/r9/row43.sh [--url URL] [--no-live]
#
# 1. The site built as .github/workflows/pages.yml builds it (vite build, same config) into scratch, then
#    attack/r9/csp_check.py on that build: red control first (a copy with planted violations must FAIL each check),
#    then the policy of site/csp.txt in the <meta> of every page (GitHub Pages sends no custom headers), every page
#    (index.html, the docs pages, demo/index.html: no inline script or style, no on*= or style=), the bundle (no
#    outside font, script or style host, no source map); and the live URL's pages and files (the live result holds
#    for the bytes it serves).
# 2. site/tests/r9-csp.spec.ts with tests/r9-web.config.ts: the pages carry the meta policy and the preview sends no
#    CSP header; the page loads and replays with no CSP report and nothing from another host; no source map served;
#    the policy is enforced (inline script, eval, a script from another host, style=; a framed page is blanked); its
#    red control weakens the page in transit.
# 3. Rows 39 to 42 (their page tests fail on any CSP report, tests/helpers.ts watchPage): any CSP line in their
#    results or logs in this run is a FAIL; no result of theirs on record yet is INCONCLUSIVE.
# Lines go to $R9_OUT (default $R9_EVID/r9.json); exit 1 if a must check of row 43 failed.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
url=https://aaronegeorge.github.io/break-glass/ live=1
while [ $# -gt 0 ]; do
  case $1 in
    --url) url=$2; shift ;;
    --no-live) live=0 ;;
    *) echo "row43.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
export R9_EVID=${R9_EVID:-$root/target/r9}
mkdir -p "$R9_EVID"
export R9_OUT=${R9_OUT:-$R9_EVID/r9.json}
touch "$R9_OUT"
python3 -c 'import json,sys; p=sys.argv[1]; k=[l for l in open(p) if l.strip() and json.loads(l)["row"]!=43]; open(p,"w").writelines(k)' "$R9_OUT"
scratch=${BG_R9_SCRATCH:-/data/scratch/hackathons/bg-r9}/r43
rm -rf "$scratch" && mkdir -p "$scratch"
emit() { "$root/attack/r9/emit.sh" "$@"; }
port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

echo "== row 43: build into $scratch/dist" >&2
if ! (cd "$root/site" && npx vite build --outDir "$scratch/dist" --emptyOutDir) >"$R9_EVID/r43-build.log" 2>&1; then
  emit 43 build true FAIL "$R9_EVID/r43-build.log" "the site does not build: $(tail -2 "$R9_EVID/r43-build.log" | tr '\n' ' ' | cut -c1-200)"
  exit 1
fi
live_args=(); [ "$live" = 1 ] && live_args=(--url "$url")
python3 -I "$root/attack/r9/csp_check.py" --policy "$root/site/csp.txt" --dist "$scratch/dist" --red "${live_args[@]}" || true

echo "== row 43: page test (site/tests/r9-csp.spec.ts)" >&2
if port_free 4185 && port_free 4186; then
  (cd "$root/site" && npx playwright test -c tests/r9-web.config.ts tests/r9-csp.spec.ts) >"$R9_EVID/r43-page.log" 2>&1 || true
  grep -E "^   row 43 " "$R9_EVID/r43-page.log" >&2 || true
  grep -qE '"row": ?43, ?"sub": ?"43' "$R9_OUT" || emit 43 page true FAIL "$R9_EVID/r43-page.log" "the page test wrote no line: $(tail -3 "$R9_EVID/r43-page.log" | tr '\n' ' ' | cut -c1-200)"
else
  emit 43 page true INCONCLUSIVE "" "a server already listens on 127.0.0.1:4185 or 4186 (tests/r9-web.config.ts would not start its own)"
fi

python3 - "$R9_OUT" "$R9_EVID" <<'PY'
import glob, json, os, re, subprocess, sys
out, evid = sys.argv[1:]
lines = [json.loads(l) for l in open(out) if l.strip()]
other = [l for l in lines if 39 <= l["row"] <= 42]
csp = [f"row {l['row']} {l['sub']}: {l['note'][:80]}" for l in other if re.search(r"csp:|Content Security Policy|Refused to", l["note"])]
for f in sorted(glob.glob(os.path.join(evid, "r39*.log")) + glob.glob(os.path.join(evid, "r4[0-2]*.log"))):
    for n, t in enumerate(open(f, errors="replace"), 1):
        if re.search(r"csp: |Content Security Policy directive", t):
            csp.append(f"{os.path.basename(f)}:{n}: {t.strip()[:80]}")
rows = sorted({l["row"] for l in other})
if csp:
    res, note = "FAIL", "; ".join(csp)[:300]
elif not rows:
    res, note = "INCONCLUSIVE", "rows 39 to 42 have no result in this run yet: run them, then row 43 again"
else:
    res, note = "PASS", f"rows {', '.join(map(str, rows))} on record ({len(other)} lines): no CSP report in their results or logs (their page tests fail on one)"
line = {"row": 43, "sub": "rows-39-42-no-report", "must": True, "result": res, "evidence": out, "note": note}
open(out, "a").write(json.dumps(line, ensure_ascii=False) + "\n")
print(f"   row 43 rows-39-42-no-report: {res} ({note})", file=sys.stderr)
bad = [l for l in lines + [line] if l["row"] == 43 and l["must"] and l["result"] == "FAIL" and l["sub"] != "red-control"]
red = [l for l in lines if l["row"] == 43 and l["sub"] == "red-control"]
if any(l["result"] != "PASS" for l in red):
    bad.append("red control")
sys.exit(1 if bad else 0)
PY
