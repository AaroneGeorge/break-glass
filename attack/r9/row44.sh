#!/usr/bin/env bash
# Row 44: injection through shown strings, on the commit checked out here (attack/r9/run.sh runs it in its clone).
#
#   attack/r9/row44.sh
#
# 1. static: site/src has no HTML or script sink (innerHTML, outerHTML, insertAdjacentHTML, document.write,
#    createContextualFragment, DOMParser, setHTMLUnsafe, srcdoc, eval, new Function, a string to setTimeout, an on*
#    attribute), and no href, src, action or location set from anything but a string literal or, inside a function
#    that calls safeHref, its result. Red control first: a copy of site/src with a planted innerHTML and a planted
#    href from location.search must give exactly those two hits.
# 2. fixture: site/tests/fixtures-hostile/canonical.json is what attack/r9/hostile_fixture.py writes.
# 3. page: site/tests/r9-injection.spec.ts with tests/r9-web.config.ts (its own red control: the browser's sink
#    census sees a planted innerHTML and insertAdjacentHTML).
# Lines go to $R9_OUT (default $R9_EVID/r9.json); exit 1 if a must check of row 44 failed.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
export R9_EVID=${R9_EVID:-$root/target/r9}
mkdir -p "$R9_EVID"
export R9_OUT=${R9_OUT:-$R9_EVID/r9.json}
touch "$R9_OUT"
python3 -c 'import json,sys; p=sys.argv[1]; k=[l for l in open(p) if l.strip() and json.loads(l)["row"]!=44]; open(p,"w").writelines(k)' "$R9_OUT"
scratch=${BG_R9_SCRATCH:-/data/scratch/hackathons/bg-r9}/r44
rm -rf "$scratch" && mkdir -p "$scratch"
emit() { "$root/attack/r9/emit.sh" "$@"; }
port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# ---------- 1. static
cp -r "$root/site/src" "$scratch/src-red"
cat >>"$scratch/src-red/main.ts" <<'TS'
function plantedOne(el: HTMLElement, x: string) {
  el.innerHTML = x;
}
function plantedTwo(a: HTMLAnchorElement) {
  a.href = location.search.slice(1);
}
TS
python3 -I - "$root/site/src" "$scratch/src-red" "$R9_EVID" <<'PY'
import json, os, re, sys
src, red, evid = sys.argv[1:]
sys.path.insert(0, os.path.join(os.path.dirname(src), "..", "attack", "r9"))
SINK = re.compile(r"\.(innerHTML|outerHTML|srcdoc)\s*[+]?=(?!=)|insertAdjacentHTML|document\.write|createContextualFragment|DOMParser|setHTMLUnsafe|parseHTMLUnsafe|\beval\s*\(|new\s+Function\b|set(Timeout|Interval)\(\s*[\"'`]|setAttribute\(\s*[\"'`](on\w+|srcdoc)")
URLSET = re.compile(r"\.(href|src|action|formAction)\s*=(?!=)\s*(.+?);?\s*$|setAttribute\(\s*[\"'`](href|src|action|formaction)[\"'`]\s*,\s*(.+?)\)|\b(?:window\.)?location(?:\.href)?\s*=(?!=)\s*(.+?);?\s*$|location\.(assign|replace)\(|window\.open\(")
LITERAL = re.compile(r"^([\"'])[^\"'`$]*\1$|^`[^`$]*`$")
FUNC = re.compile(r"^(export\s+)?(async\s+)?function\s+\w+|^(export\s+)?const\s+\w+\s*=")

def scan(d):
    hits = []
    for dp, _, fs in os.walk(d):
        for f in sorted(fs):
            if not f.endswith((".ts", ".js", ".mjs")):
                continue
            path = os.path.join(dp, f)
            lines = open(path, encoding="utf-8").read().split("\n")
            start = 0
            for i, line in enumerate(lines):
                if FUNC.match(line):
                    start = i
                code = re.sub(r"//.*$", "", line)
                rel = f"site/src/{os.path.relpath(path, d)}:{i + 1}"
                if SINK.search(code):
                    hits.append(f"{rel}: {line.strip()[:100]}")
                    continue
                m = URLSET.search(code)
                if not m:
                    continue
                rhs = (m.group(2) or m.group(4) or m.group(5) or "").strip().rstrip(";")
                if rhs and LITERAL.match(rhs):
                    continue
                end = next((j for j in range(i + 1, len(lines)) if FUNC.match(lines[j])), len(lines))
                body = "\n".join(lines[start:end])
                if rhs and re.fullmatch(r"\w+", rhs) and re.search(rf"\b{rhs}\s*=\s*safeHref\(", body):
                    continue
                hits.append(f"{rel}: {line.strip()[:100]}")
    return hits

def emit(sub, res, ev, note):
    line = {"row": 44, "sub": sub, "must": True, "result": res, "evidence": ev, "note": note}
    open(os.environ["R9_OUT"], "a").write(json.dumps(line, ensure_ascii=False) + "\n")
    print(f"   row 44 {sub}: {res} ({note})", file=sys.stderr)

r = scan(red)
ev = os.path.join(evid, "r44-static.txt")
planted = [h for h in r if "planted" in open(os.path.join(red, h.split(":")[0].replace("site/src/", ""))).read() and h.split(": ", 1)[1].startswith(("el.innerHTML", "a.href = location"))]
ok_red = len(planted) == 2 and len(r) == len(scan(src)) + 2
real = scan(src)
with open(ev, "w") as f:
    f.write("red control (a copy of site/src with two planted lines):\n" + "".join(f"  {h}\n" for h in r))
    f.write("site/src:\n" + ("".join(f"  {h}\n" for h in real) or "  no hit\n"))
emit("red-control", "PASS" if ok_red else "FAIL", ev, f"a copy of site/src with a planted innerHTML and an href from location.search: {len(planted)} of 2 found" + ("" if ok_red else f"; hits: {r[:4]}"))
emit("static", "FAIL" if real else "PASS", ev, "; ".join(real)[:300] if real else "site/src: no HTML or script sink, no eval or new Function, no on* attribute; every href, src or location set is a string literal or safeHref's result")
PY

# ---------- 2. the hostile fixture is the generator's
if python3 -I "$root/attack/r9/hostile_fixture.py" --check; then
  emit 44 fixture true PASS "site/tests/fixtures-hostile/canonical.json" "the hostile recorded run is what attack/r9/hostile_fixture.py writes from tests/fixtures/canonical.json"
else
  emit 44 fixture true FAIL "site/tests/fixtures-hostile/canonical.json" "the committed hostile fixture differs from attack/r9/hostile_fixture.py's output: run it and commit"
fi

# ---------- 3. page
echo "== row 44: page test (site/tests/r9-injection.spec.ts)" >&2
if port_free 4185 && port_free 4186; then
  (cd "$root/site" && npx playwright test -c tests/r9-web.config.ts tests/r9-injection.spec.ts) >"$R9_EVID/r44-page.log" 2>&1 || true
  grep -E "^   row 44 " "$R9_EVID/r44-page.log" >&2 || true
  grep -qE '"row": ?44, ?"sub": ?"44' "$R9_OUT" || emit 44 page true FAIL "$R9_EVID/r44-page.log" "the page test wrote no line: $(tail -3 "$R9_EVID/r44-page.log" | tr '\n' ' ' | cut -c1-200)"
else
  emit 44 page true INCONCLUSIVE "" "a server already listens on 127.0.0.1:4185 or 4186 (tests/r9-web.config.ts would not start its own)"
fi

python3 - "$R9_OUT" <<'PY'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip() and json.loads(l)["row"] == 44]
bad = [l for l in lines if l["must"] and l["result"] == "FAIL"]
red = [l for l in lines if l["sub"].startswith("red-control")]
sys.exit(1 if bad or len(red) < 2 or any(l["result"] != "PASS" for l in red) else 0)
PY
