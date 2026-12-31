#!/usr/bin/env bash
# Row 45: no secret in the bundle, the live site or the repository.
#
#   attack/r9/secrets.sh [--url URL] [--no-red] [--no-browser] [--no-live]
#
# Looks for checksum-valid Stellar secret seeds (S + 55 base32 characters whose StrKey CRC16 is right), token
# shapes (GitHub ghp_/gho_/ghs_/ghu_/ghr_ and github_pat_, sk- keys, Bearer tokens, a Cloudflare token assigned
# to a token-named variable), private key blocks and local home paths, in:
#   dist        site/dist/** (rebuilt first by the page test unless --no-browser)
#   live        the files the live URL serves: index.html with its response headers, every file index.html names,
#               every file those name in turn, and every file name in site/dist (a 404 there is not an error)
#   history     `git log -p --all` (every patch and commit message), and every binary blob reachable from any ref
#   tracked     every file of the commit ($R9_COMMIT, default HEAD) as committed
#   ignored     .env, .bg/ and identity/ are not tracked and are ignored
#   browser     site/tests/r9-secrets.spec.ts: a key pasted in Settings is never stored, shown or sent
# The red control comes first: a copy of site/dist with a planted checksum-valid seed and a ghp_ token, plus a
# throwaway git repository with a seed committed and then removed, must both be found; a planted seed with a wrong
# checksum must not be. Findings are written as S…ABCD (first character, last four) and file:line, never in full.
# Lines go to $R9_OUT through r9lib.py; evidence to $R9_EVID (default target/r9). Exit 1 if a must check failed.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
url=https://aaronegeorge.github.io/break-glass/ red=1 browser=1 live=1
while [ $# -gt 0 ]; do
  case $1 in
    --url) url=$2; shift ;;
    --no-red) red=0 ;;
    --no-browser) browser=0 ;;
    --no-live) live=0 ;;
    *) echo "secrets.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
evid=${R9_EVID:-$root/target/r9}
mkdir -p "$evid"
scratch=${BG_R9_SCRATCH:-/data/scratch/hackathons/bg-r9}/secrets
rm -rf "$scratch" && mkdir -p "$scratch"

# The page test runs first: its web server rebuilds site/dist from the current source, which the dist scan then reads.
pw_rc=skip
if [ "$browser" = 1 ]; then
  echo "== row 45: page test (site/tests/r9-secrets.spec.ts)" >&2
  set +e
  ( cd "$root/site" && R9_EVID="$evid" npx playwright test tests/r9-secrets.spec.ts --reporter=list ) >"$evid/r9-secrets-browser.log" 2>&1
  pw_rc=$?
  set -e
fi

echo "== row 45: scans" >&2
exec python3 -I - "$root" "$evid" "$scratch" "$url" "$red" "$live" "$pw_rc" <<'PY'
import base64, json, os, re, secrets, shutil, subprocess, sys, urllib.parse, urllib.request

root, evid, scratch, url, red, live, pw_rc = sys.argv[1:]
sys.path.insert(0, os.path.join(root, "attack", "r9"))
from r9lib import Rows, redact  # noqa: E402

rows = Rows(45)
commit = os.environ.get("R9_COMMIT") or "HEAD"
B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"


def crc16(data):
    crc = 0
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return crc


def valid_seed(s):
    try:
        raw = base64.b32decode(s)
    except Exception:
        return False
    return len(raw) == 35 and raw[0] == 18 << 3 and crc16(raw[:-2]) == int.from_bytes(raw[-2:], "little")


def make_seed(good=True):
    body = bytes([18 << 3]) + secrets.token_bytes(32)
    crc = crc16(body) ^ (0 if good else 1)
    return base64.b32encode(body + crc.to_bytes(2, "little")).decode()


# The patterns are spelled so that this file does not match itself.
SEED = re.compile(rb"(?<![A-Z2-7])S[A-Z2-7]{55}(?![A-Z2-7])")
SHAPES = [
    ("github token", re.compile(rb"\bgh[pousr]_[A-Za-z0-9]{36}\b")),
    ("github token", re.compile(rb"\bgithub_pat_[A-Za-z0-9_]{22,}")),
    ("sk- key", re.compile(rb"\bsk-[A-Za-z0-9_-]{20,}")),
    ("bearer token", re.compile(rb"Bearer [A-Za-z0-9._~+/-]{20,}=*")),
    ("cloudflare token", re.compile(rb"(?i)(?:cloudflare|cf)[_-]?(?:api[_-]?)?token[\"']?\s*[:=]\s*[\"']?[A-Za-z0-9_-]{37,}")),
    ("private key block", re.compile(rb"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")),
    # a path that starts at /home, not a folder named home inside another path ("$top/home/tmp")
    ("home path", re.compile(rb"(?<![\w})\]])/hom[e]/[A-Za-z0-9._-]+")),
]


def short(kind, m):
    m = m.decode("latin-1")
    if kind == "home path":
        return "/home/…"
    if kind == "private key block":
        return m
    return f"{m[:1]}…{m[-4:]}" if kind == "secret seed" else f"{m[:4]}…{m[-4:]}"


def scan(data):
    """(offset, kind, redacted) for every finding in a byte string."""
    out = []
    for m in SEED.finditer(data):
        if valid_seed(m.group().decode()):
            out.append((m.start(), "secret seed", short("secret seed", m.group())))
    for kind, rx in SHAPES:
        for m in rx.finditer(data):
            out.append((m.start(), kind, short(kind, m.group())))
    return out


def line_of(data, off):
    return data.count(b"\n", 0, off) + 1


def scan_tree(base):
    found = []
    for d, _, files in os.walk(base):
        for f in files:
            p = os.path.join(d, f)
            data = open(p, "rb").read()
            for off, kind, r in scan(data):
                found.append({"where": f"{os.path.relpath(p, base)}:{line_of(data, off)}", "kind": kind, "match": r})
    return found


def git(repo, *args, data=None):
    return subprocess.run(["git", "-C", repo, *args], input=data, capture_output=True, check=True).stdout


def scan_history(repo):
    """`git log -p --all`, located as commit:path:line (a removed line as :-line), plus every binary blob."""
    found = []
    log = git(repo, "log", "-p", "--all", "--no-color", "--no-ext-diff", "--format=commit %H%n%B")
    sha = path = "?"
    new = old = 0
    for raw in log.split(b"\n"):
        if raw.startswith(b"commit ") and len(raw) == 47:
            sha, path, new, old = raw[7:15].decode(), "(message)", 0, 0
            continue
        if raw.startswith(b"diff --git "):
            path = raw.split(b" b/", 1)[-1].decode("utf-8", "replace")
            continue
        h = re.match(rb"@@ -(\d+)(?:,\d+)? \+(\d+)", raw)
        if h:
            old, new = int(h.group(1)), int(h.group(2))
            continue
        where = f"{sha}:{path}"
        if raw.startswith(b"+") and not raw.startswith(b"+++ "):
            where, new = f"{where}:{new}", new + 1
        elif raw.startswith(b"-") and not raw.startswith(b"--- "):
            where, old = f"{where}:-{old}", old + 1
        elif raw.startswith(b" "):
            where, new, old = f"{where}:{new}", new + 1, old + 1
        for _, kind, r in scan(raw):
            found.append({"where": where, "kind": kind, "match": r})
    # Binary files show in the log only as "Binary files differ": read every reachable blob that holds a NUL byte.
    objs = git(repo, "rev-list", "--objects", "--all").decode().split("\n")
    names = {}
    for o in objs:
        if " " in o:
            k, n = o.split(" ", 1)
            names.setdefault(k, n)
    if names:
        out = git(repo, "cat-file", "--batch", data="\n".join(names).encode() + b"\n")
        i = 0
        while i < len(out):
            head_end = out.index(b"\n", i)
            parts = out[i:head_end].split()
            size = int(parts[2]) if len(parts) == 3 else 0
            body = out[head_end + 1 : head_end + 1 + size]
            i = head_end + 1 + size + 1
            if parts[1:2] == [b"blob"] and b"\0" in body:
                for off, kind, r in scan(body):
                    found.append({"where": f"blob {parts[0][:8].decode()} {names[parts[0].decode()]} @{off}", "kind": kind, "match": r})
    return found


def scan_commit(repo, rev):
    found = []
    for entry in git(repo, "ls-tree", "-r", "-z", rev).split(b"\0"):
        if not entry:
            continue
        meta, path = entry.split(b"\t", 1)
        if meta.split()[1] != b"blob":
            continue
        data = git(repo, "cat-file", "blob", meta.split()[2].decode())
        for off, kind, r in scan(data):
            found.append({"where": f"{path.decode()}:{line_of(data, off)}", "kind": kind, "match": r})
    return found


def save(name, obj):
    p = os.path.join(evid, name)
    with open(p, "w") as f:
        f.write(redact(json.dumps(obj, indent=2, ensure_ascii=False)) + "\n")
    return os.path.relpath(p, root) if p.startswith(root) else p


def summary(found):
    kinds = {}
    for f in found:
        kinds[f["kind"]] = kinds.get(f["kind"], 0) + 1
    first = "; ".join(f"{f['kind']} {f['match']} at {f['where']}" for f in found[:3])
    return ", ".join(f"{n} {k}" for k, n in kinds.items()) + (f": {first}" if first else "")


def result(sub, found, what, must=None, extra=""):
    ev = save(f"r9-secrets-{sub}.json", {"commit": commit, "scope": what, "findings": found})
    if found:
        rows.emit(sub, "FAIL", ev, redact(f"{summary(found)}{extra}"), must=must)
    else:
        rows.emit(sub, "PASS", ev, f"nothing found in {what}{extra}", must=must)


# ---------- red control ----------
if red == "1":
    good, bad = make_seed(True), make_seed(False)
    token = "gh" + "p_" + "".join(secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") for _ in range(36))
    copy = os.path.join(scratch, "dist")
    shutil.copytree(os.path.join(root, "site", "dist"), copy)
    js = sorted(f for f in os.listdir(os.path.join(copy, "assets")) if f.endswith(".js"))[0]
    with open(os.path.join(copy, "index.html"), "a") as f:
        f.write(f"\n<!-- {good} -->\n<!-- {bad} -->\n")
    with open(os.path.join(copy, "assets", js), "a") as f:
        f.write(f'\nconst t="{token}";\n')
    dist_found = scan_tree(copy)
    hist = os.path.join(scratch, "repo")
    os.makedirs(hist)
    env = {**os.environ, "GIT_AUTHOR_NAME": "r", "GIT_AUTHOR_EMAIL": "r@example.invalid", "GIT_COMMITTER_NAME": "r", "GIT_COMMITTER_EMAIL": "r@example.invalid"}
    subprocess.run(["git", "init", "-q", hist], check=True)
    open(os.path.join(hist, "keys.txt"), "w").write(f"one\nfinder = {good}\n")
    subprocess.run(["git", "-C", hist, "add", "."], check=True, env=env)
    subprocess.run(["git", "-C", hist, "commit", "-qm", "add"], check=True, env=env)
    open(os.path.join(hist, "keys.txt"), "w").write("one\n")
    subprocess.run(["git", "-C", hist, "commit", "-qam", "remove"], check=True, env=env)
    hist_found = scan_history(hist)
    head_found = scan_commit(hist, "HEAD")
    want = short("secret seed", good.encode())
    checks = {
        "dist copy: planted seed found": any(f["match"] == want and f["where"].startswith("index.html:") for f in dist_found),
        "dist copy: planted token found": any(f["kind"] == "github token" and f["where"].startswith(f"assets/{js}:") for f in dist_found),
        "dist copy: seed with a wrong checksum not counted": not any(f["match"] == short("secret seed", bad.encode()) for f in dist_found),
        "history: seed committed then removed found": any(f["match"] == want and f["where"].endswith("keys.txt:2") for f in hist_found),
        "history: removed line found as removed": any(f["match"] == want and f["where"].endswith("keys.txt:-2") for f in hist_found),
        "tracked: not in the commit after removal": not head_found,
    }
    ev = save("r9-secrets-red-control.json", {"planted": {"seed": want, "bad_checksum_seed": short("secret seed", bad.encode()), "token": f"{token[:4]}…{token[-4:]}", "files": ["index.html", f"assets/{js}", "repo keys.txt"]},
                                              "checks": checks, "dist_findings": dist_found, "history_findings": hist_found})
    ok = all(checks.values())
    rows.emit("red-control", "PASS" if ok else "FAIL", ev,
              "planted seed and ghp_ token in a copy of site/dist and a seed in a throwaway repo's history: all found (scan FAILs); a wrong-checksum seed not counted"
              if ok else "the scan missed: " + ", ".join(k for k, v in checks.items() if not v))
    shutil.rmtree(scratch, ignore_errors=True)

# ---------- the page test ----------
if pw_rc == "skip":
    rows.emit("browser", "SKIP", "", "--no-browser")
else:
    det = {}
    for name in ("red-control", "pasted", "made-keys"):
        p = os.path.join(evid, f"r9-secrets-browser-{name}.json")
        det[name] = json.load(open(p)) if os.path.exists(p) else None
    log = os.path.relpath(os.path.join(evid, "r9-secrets-browser.log"), root) if evid.startswith(root) else os.path.join(evid, "r9-secrets-browser.log")
    red_ok = bool(det["red-control"] and det["red-control"]["hits"])
    if pw_rc == "0" and red_ok:
        note = "pasted key: not in storage, cookies, IndexedDB, caches, URL, DOM or any request, after save, after use and after reload; made keys not stored; red control (seed planted in localStorage) found"
        if det["pasted"] and det["pasted"].get("fieldKeepsValueAfterSave"):
            note += "; the password field itself keeps the typed value until reload (not serialized in the DOM)"
        rows.emit("browser", "PASS", log, note)
    elif pw_rc == "0":
        rows.emit("browser", "INCONCLUSIVE", log, "the page test passed but its red control left no evidence")
    else:
        rows.emit("browser", "FAIL", log, f"site/tests/r9-secrets.spec.ts exited {pw_rc}; see the log and r9-secrets-browser-*.json")

# ---------- dist ----------
dist = os.path.join(root, "site", "dist")
if os.path.isdir(dist):
    mains = sorted(f for f in os.listdir(os.path.join(dist, "assets")) if f.startswith("main-") and f.endswith(".js"))
    result("dist", scan_tree(dist), "site/dist/**", extra=f" (bundle {', '.join(mains)})")
else:
    rows.emit("dist", "FAIL", "", "site/dist is missing: build the site first (cd site && npx vite build)")

# ---------- live ----------
if live == "1":
    fetched, found, errors = [], [], []
    base = url.rstrip("/") + "/"

    def get(u):
        req = urllib.request.Request(u, headers={"User-Agent": "break-glass-check"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, "".join(f"{k}: {v}\n" for k, v in r.headers.items()).encode(), r.read()

    # Names in markup, scripts and styles: src/href attributes, url(...), and quoted file names (the bundle's
    # chunks, fonts and the exploit Wasm), each resolved against the file that names it.
    REF = re.compile(rb"""(?:src|href)=["']([^"'#?]+)|url\(["']?([^"')#?]+)|["']((?:\.{0,2}/)?[\w./-]*[\w-]\.(?:js|css|wasm|woff2?|json))["']""")
    origin = urllib.parse.urlsplit(base)
    queue, seen, index_body = [(base + "index.html", 0)], set(), None
    # Also every file name the local build has (the exploit Wasm is named only in the deployment record).
    for d, _, files in os.walk(dist := os.path.join(root, "site", "dist")):
        for f in files:
            if f != "_headers":
                queue.append((base + os.path.relpath(os.path.join(d, f), dist), 2))
    while queue:
        u, depth = queue.pop(0)
        if u in seen or urllib.parse.urlsplit(u).netloc != origin.netloc:
            continue
        seen.add(u)
        # the path under the site's base (GitHub Pages serves it at /break-glass/)
        rel = urllib.parse.urlsplit(u).path[len(origin.path):].lstrip("/") or "index.html"
        try:
            st, hdr, body = get(u)
        except Exception as e:
            errors.append(f"{rel}: {e}")
            continue
        if rel == "index.html":
            index_body = body
        elif body == index_body:
            # a host that answers a missing file with index.html and 200 (GitHub Pages answers 404)
            fetched.append({"path": rel, "status": st, "bytes": len(body), "missing": "answered with index.html"})
            continue
        fetched.append({"path": rel, "status": st, "bytes": len(body)})
        for name, data in (("headers", hdr), ("body", body)):
            for off, kind, r in scan(data):
                found.append({"where": f"{rel} ({name}):{line_of(data, off)}", "kind": kind, "match": r})
        if depth < 2 and rel.endswith((".html", ".js", ".css")):
            for m in REF.finditer(body):
                ref = next(g for g in m.groups() if g).decode("latin-1")
                if not re.match(r"^[a-z]+:|^//", ref):
                    queue.append((urllib.parse.urljoin(u, ref), depth + 1))
    ev = save("r9-secrets-live.json", {"url": url, "fetched": fetched, "errors": errors, "findings": found})
    if errors and not fetched:
        rows.emit("live", "INCONCLUSIVE", ev, f"{url} did not answer: {errors[0]}")
    elif found:
        rows.emit("live", "FAIL", ev, summary(found))
    else:
        js = [f["path"] for f in fetched if f["path"].endswith(".js") and "missing" not in f]
        fetched_n = len([f for f in fetched if "missing" not in f])
        missing = [e for e in errors if "404" not in e]
        rows.emit("live", "PASS" if not missing else "INCONCLUSIVE", ev,
                  f"{fetched_n} files from {url} (index.html with its headers, {', '.join(js)}, styles, fonts, Wasm){'; not fetched: ' + '; '.join(missing) if missing else ''}: nothing found")
else:
    rows.emit("live", "SKIP", "", "--no-live")

# ---------- history and tracked files ----------
result("history", scan_history(root), "git log -p --all and every reachable binary blob")
result("tracked", scan_commit(root, commit), f"every file of {git(root, 'rev-parse', '--short', commit).decode().strip()}")

bad_paths = [p for p in git(root, "ls-files").decode().split("\n") if re.match(r"^(\.env(\..*)?|.*/\.env(\..*)?|\.bg/.*|.*/\.bg/.*|identity/.*|.*/identity/.*)$", p)]
probe = [".env", ".env.local", ".bg/x", "identity/x", "cli/.bg/x"]
unignored = [p for p in probe if subprocess.run(["git", "-C", root, "check-ignore", "-q", "--no-index", p]).returncode != 0]
ev = save("r9-secrets-ignored.json", {"tracked": bad_paths, "not_ignored": unignored})
if bad_paths or unignored:
    rows.emit("ignored", "FAIL", ev, f"tracked: {bad_paths}; not ignored: {unignored}")
else:
    rows.emit("ignored", "PASS", ev, ".env, .env.*, .bg/ and identity/ are ignored and none is tracked")

rows.exit()
PY
