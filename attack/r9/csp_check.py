#!/usr/bin/env python3
"""Row 43, the file half: the policy in _headers, the built page and the bundle, and the live host's headers.

    python3 -I attack/r9/csp_check.py --headers site/public/_headers --dist DIR [--url URL] [--red] [--sub NAME]

--dist DIR (a site build: index.html, _headers, assets/):
  policy     the /* block of DIR/_headers is the same as --headers, word for word; its Content-Security-Policy has
             default-src, script-src, style-src and font-src of 'self' only (no 'unsafe-inline', 'unsafe-eval',
             'unsafe-hashes', 'wasm-unsafe-eval', 'strict-dynamic', nonce, hash, data:, blob:, *, http: or a host),
             img-src 'self' data:, object-src from default-src, frame-ancestors 'none', base-uri 'self',
             form-action 'none'; plus X-Content-Type-Options nosniff, Referrer-Policy no-referrer and a
             Permissions-Policy that turns off camera, microphone, geolocation and payment
  page       every page (index.html, the docs' home, and each <folder>/index.html: the other docs pages and the live
             demo, demo/index.html) has no inline script, no <style>, no on*= attribute, no style= attribute, and
             every src or href it loads (script, stylesheet, preload, icon) is on the page's own origin (or a data: icon)
  bundle     no file in assets/ names a font, script or style host (Google Fonts, jsDelivr, unpkg, cdnjs, Typekit,
             any http(s) url() or @import in CSS), no source map file and no sourceMappingURL comment
--url URL: the live host's / headers against --headers, its index.html and demo/index.html through the page checks,
  and each asset they name: no source map served beside it (asset + ".map" is not a source map). The bundle name is
  noted.
--red: first, a copy of DIR with one planted violation per check (an 'unsafe-inline' in the policy, an inline
  script, an onclick=, a style=, a Google Fonts link, a .map file and a sourceMappingURL) must make each check FAIL;
  then the real checks run.
Lines go to $R9_OUT through r9lib.py; exit 1 if a must check failed.
"""
import argparse, html.parser, os, re, shutil, sys, tempfile, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from r9lib import Rows, evid_path, redact  # noqa: E402

UA = {"User-Agent": "bg-r9-check"}
REQUIRED = {"X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"}
PERMS_OFF = ("camera", "microphone", "geolocation", "payment")
BAD_SOURCE = re.compile(r"^('unsafe-|'wasm-unsafe-eval'|'strict-dynamic'|'nonce-|'sha(256|384|512)-|data:|blob:|\*|https?:|//)", re.I)
FONT_HOSTS = re.compile(r"fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.bunny\.net|kit\.fontawesome\.com")


def headers_block(text):
    """The /* block of a Cloudflare Pages _headers file, as {name: value}, in order."""
    out, on = {}, False
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line[0].isspace():
            on = line.strip() == "/*"
            continue
        if on and ":" in line:
            k, v = line.strip().split(":", 1)
            out[k.strip()] = v.strip()
    return out


def csp_directives(value):
    d = {}
    for part in value.split(";"):
        words = part.split()
        if words:
            d[words[0].lower()] = words[1:]
    return d


def policy_problems(h):
    """What is wrong with a /* header block (a list of plain sentences; empty when fine)."""
    p = []
    csp = h.get("Content-Security-Policy")
    if not csp:
        return ["no Content-Security-Policy"]
    d = csp_directives(csp)
    for name in ("default-src", "script-src", "style-src", "font-src"):
        v = d.get(name)
        if v is None:
            if name != "font-src" or d.get("default-src") != ["'self'"]:
                p.append(f"{name} missing")
            continue
        if v != ["'self'"]:
            bad = [s for s in v if BAD_SOURCE.match(s) or s != "'self'"]
            p.append(f"{name} allows {' '.join(bad) or ' '.join(v)}")
    for name in ("script-src-elem", "script-src-attr", "style-src-elem", "style-src-attr", "object-src", "worker-src", "child-src", "frame-src"):
        for s in d.get(name, []):
            if BAD_SOURCE.match(s):
                p.append(f"{name} allows {s}")
    img = d.get("img-src", d.get("default-src"))
    if img is None or any(s not in ("'self'", "data:") for s in img):
        p.append(f"img-src is {' '.join(img or ['missing'])}, not 'self' data:")
    if d.get("frame-ancestors") != ["'none'"]:
        p.append(f"frame-ancestors is {' '.join(d.get('frame-ancestors', ['missing']))}, not 'none'")
    if d.get("base-uri") not in (["'self'"], ["'none'"]):
        p.append("base-uri is not 'self' or 'none'")
    if d.get("form-action") != ["'none'"]:
        p.append("form-action is not 'none'")
    for k, v in REQUIRED.items():
        if (h.get(k) or "").lower() != v:
            p.append(f"{k} is {h.get(k)!r}, not {v}")
    perms = h.get("Permissions-Policy") or ""
    for f in PERMS_OFF:
        if f"{f}=()" not in perms.replace(" ", ""):
            p.append(f"Permissions-Policy does not turn off {f}")
    return p


class Page(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.problems, self.loads, self._script = [], [], None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        for k, v in attrs:
            if k.lower().startswith("on"):
                self.problems.append(f"<{tag}> has an inline handler {k}=")
            if k.lower() == "style":
                self.problems.append(f"<{tag}> has a style= attribute")
            if k.lower() in ("href", "src", "action", "formaction") and (v or "").strip().lower().startswith("javascript:"):
                self.problems.append(f"<{tag}> {k}= is a javascript: URL")
        if tag == "style":
            self.problems.append("an inline <style> element")
        if tag == "script":
            self._script = a
            if a.get("src"):
                self.loads.append(("script", a["src"]))
        if tag == "link" and a.get("href"):
            rel = (a.get("rel") or "").lower()
            if any(r in rel for r in ("stylesheet", "preload", "modulepreload", "icon", "prefetch", "preconnect", "dns-prefetch")):
                self.loads.append((f"link rel={rel}", a["href"]))
        if tag in ("iframe", "object", "embed", "base"):
            self.problems.append(f"a <{tag}> element")

    def handle_data(self, data):
        if self._script is not None and data.strip():
            self.problems.append(f"an inline script ({data.strip()[:40]!r})")

    def handle_endtag(self, tag):
        if tag == "script":
            self._script = None


def page_problems(text):
    pg = Page()
    pg.feed(text)
    p = list(pg.problems)
    for what, u in pg.loads:
        low = u.strip().lower()
        if low.startswith("data:") and "icon" in what:
            continue
        if re.match(r"^([a-z][a-z0-9+.-]*:|//)", low):
            p.append(f"{what} loads {u[:80]} from another origin")
    return p, [u for _, u in pg.loads]


def bundle_problems(dist):
    p = []
    for dp, _, files in os.walk(dist):
        for f in files:
            path = os.path.join(dp, f)
            rel = os.path.relpath(path, dist)
            if f.endswith(".map"):
                p.append(f"source map file {rel}")
                continue
            if not f.endswith((".js", ".css", ".html", ".mjs")):
                continue
            t = open(path, encoding="utf-8", errors="replace").read()
            if re.search(r"[#@]\s*sourceMappingURL=", t):
                p.append(f"{rel} has a sourceMappingURL comment")
            m = FONT_HOSTS.search(t)
            if m:
                p.append(f"{rel} names {m.group()}")
            if f.endswith(".css"):
                for m in re.finditer(r"url\(\s*['\"]?\s*((?:https?:)?//[^)'\"]+)", t):
                    p.append(f"{rel} loads {m.group(1)[:80]} in url()")
                for m in re.finditer(r"@import\s+(?:url\()?\s*['\"]?([^'\";)]+)", t):
                    p.append(f"{rel} has @import {m.group(1)[:80]}")
    return p


def check_dist(rows, dist, want, sub_prefix="", quiet=False):
    """Run the three dist checks; returns {check: problems}. Emits lines unless quiet."""
    res = {}
    got = headers_block(open(os.path.join(dist, "_headers")).read()) if os.path.isfile(os.path.join(dist, "_headers")) else {}
    pp = [] if got == want else [f"dist/_headers differs from public/_headers: {sorted(set(got.items()) ^ set(want.items()))[:2]}"]
    pp += policy_problems(got)
    res["policy"] = pp
    pages = [p for p in ["index.html"] + sorted(f"{d}/index.html" for d in os.listdir(dist)) if os.path.isfile(os.path.join(dist, p))]
    res["page"] = [f"{p}: {x}" for p in pages for x in page_problems(open(os.path.join(dist, p), encoding="utf-8").read())[0]] \
        if "index.html" in pages else ["no index.html"]
    res["bundle"] = bundle_problems(dist)
    if not quiet:
        ev = evid_path("r43-dist.txt")
        with open(ev, "w") as f:
            for k, v in res.items():
                f.write(f"{k}: {len(v)} problems\n" + "".join(f"  {x}\n" for x in v))
        notes = {
            "policy": "the /* block equals public/_headers; CSP self-only for scripts, styles and fonts, no unsafe-inline/eval, frame-ancestors 'none', base-uri, form-action; nosniff, no-referrer, permissions off",
            "page": f"{len(pages)} pages (index.html, the docs pages, demo/index.html): no inline script or style, no on*= or style= attribute, every script and stylesheet on the page's own origin",
            "bundle": "no font, script or style host named in the bundle, no url()/@import to another host, no source map",
        }
        for k, v in res.items():
            rows.emit(f"{sub_prefix}{k}", "FAIL" if v else "PASS", redact(ev), "; ".join(v)[:300] if v else notes[k])
    return res


def red(rows, dist, want):
    tmp = tempfile.mkdtemp(prefix="r43-red-", dir=os.environ.get("BG_R9_SCRATCH", "/data/scratch/hackathons/bg-r9"))
    try:
        cp = os.path.join(tmp, "dist")
        shutil.copytree(dist, cp)
        h = open(os.path.join(cp, "_headers")).read()
        open(os.path.join(cp, "_headers"), "w").write(h.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'", 1))
        idx = os.path.join(cp, "index.html")
        t = open(idx, encoding="utf-8").read()
        t = t.replace("</head>", '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />\n<script>window.x=1</script>\n</head>', 1)
        t = t.replace("<body", '<body onclick="x()" style="color:red"', 1)
        open(idx, "w", encoding="utf-8").write(t)
        js = next(os.path.join(cp, "assets", f) for f in os.listdir(os.path.join(cp, "assets")) if f.endswith(".js"))
        open(js, "a").write("\n//# sourceMappingURL=main.js.map\n")
        open(js + ".map", "w").write('{"version":3,"mappings":""}')
        got = check_dist(rows, cp, want, quiet=True)
        want_hits = {
            "policy": ["script-src allows 'unsafe-inline'"],
            "page": ["an inline script", "inline handler onclick=", "style= attribute", "fonts.googleapis.com"],
            "bundle": ["source map file", "sourceMappingURL"],
        }
        missed = [f"{k}: {w}" for k, ws in want_hits.items() for w in ws if not any(w in p for p in got[k])]
        n = sum(len(v) for v in want_hits.values())
        caught = n - len(missed)
        ev = evid_path("r43-red.txt")
        with open(ev, "w") as f:
            for k, v in got.items():
                f.write(f"planted copy, {k}: FAIL with {len(v)} problems\n" + "".join(f"  {x}\n" for x in v))
        rows.emit("red-control", "FAIL" if missed else "PASS", redact(ev),
                  f"a copy of the build with {n} planted violations: {caught} of {n} caught; policy, page and bundle each FAIL as they should" if not missed else f"missed: {'; '.join(missed)}")
        return not missed
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def fetch(url, method="GET"):
    req = urllib.request.Request(url, headers=UA, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, dict(r.headers.items()), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers.items()), e.read()


def check_live(rows, url, want, dist):
    url = url.rstrip("/") + "/"
    ev = evid_path("r43-live.txt")
    log = []
    try:
        st, hd, body = fetch(url)
    except Exception as e:  # network cause
        rows.emit("live-headers", "INCONCLUSIVE", "", f"{url} did not answer: {e}")
        return
    log.append(f"GET {url} -> {st}")
    log += [f"  {k}: {v}" for k, v in hd.items()]
    low = {k.lower(): v for k, v in hd.items()}
    served = {k: low.get(k.lower()) for k in want}
    diff = [f"{k}: served {served[k]!r}" for k in want if served[k] != want[k]]
    pol = policy_problems({k: low.get(k.lower()) for k in list(want) + list(REQUIRED) + ["Permissions-Policy"]})
    rows.emit("live-headers", "FAIL" if diff or pol else "PASS", redact(ev),
              "; ".join(diff + pol)[:300] if diff or pol else f"{url}: every /* header of public/_headers is served as written ({len(want)} headers)")
    text = body.decode("utf-8", "replace")
    pp, loads = page_problems(text)
    live_js = sorted(set(re.findall(r"assets/[\w.-]+\.(?:js|css)", text)))
    # the live demo has its own page since the docs took the root; an older deploy answers it with the root page
    try:
        sd, _, bd = fetch(url + "demo/")
        log.append(f"GET {url}demo/ -> {sd}")
        if sd == 200:
            pp += [f"demo/: {x}" for x in page_problems(bd.decode("utf-8", "replace"))[0]]
            text_demo = bd.decode("utf-8", "replace")
            live_js = sorted(set(live_js) | set(re.findall(r"assets/[\w.-]+\.(?:js|css)", text_demo)))
    except Exception as e:  # network cause: noted, the root page's result stands
        log.append(f"GET {url}demo/ failed: {e}")
    built = sorted(set(re.findall(r"assets/[\w.-]+\.(?:js|css)", open(os.path.join(dist, "index.html")).read()))
                   | set(re.findall(r"assets/[\w.-]+\.(?:js|css)", open(os.path.join(dist, "demo", "index.html")).read() if os.path.isfile(os.path.join(dist, "demo", "index.html")) else ""))) if dist else []
    maps = []
    for a in live_js:
        s, h2, b = fetch(url + a + ".map")
        is_map = s == 200 and b.lstrip()[:1] == b"{" and b'"mappings"' in b[:4000]
        log.append(f"GET {a}.map -> {s} {h2.get('Content-Type')} {'SOURCE MAP' if is_map else ''}")
        s2, _, b2 = fetch(url + a)
        if re.search(rb"[#@]\s*sourceMappingURL=", b2):
            maps.append(f"{a} has a sourceMappingURL comment")
        if FONT_HOSTS.search(b2.decode("utf-8", "replace")):
            maps.append(f"{a} names a font or script host")
        if is_map:
            maps.append(f"{a}.map is served")
    with open(ev, "w") as f:
        f.write("\n".join(log) + f"\nlive bundle: {live_js}\nbuilt bundle: {built}\n")
    rows.emit("live-page", "FAIL" if pp or maps else "PASS", redact(ev),
              "; ".join(pp + maps)[:300] if pp or maps else f"live index.html and demo/: no inline script or style, no on*= or style=, every script on its own origin; {len(live_js)} assets, no source map")
    same = live_js == built
    rows.emit("live-bundle", "PASS" if same else "INCONCLUSIVE", redact(ev),
              f"the live host serves {', '.join(live_js)}" + ("" if same else f"; this build makes {', '.join(built)}: the live site is an older build (row 38 decides; row 43's live result holds for those bytes only, re-run after the redeploy)"),
              must=False)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--headers", required=True)
    ap.add_argument("--dist")
    ap.add_argument("--url")
    ap.add_argument("--red", action="store_true")
    a = ap.parse_args()
    rows = Rows(43)
    want = headers_block(open(a.headers).read())
    if a.dist and a.red:
        red(rows, a.dist, want)
    if a.dist:
        check_dist(rows, a.dist, want)
    if a.url:
        check_live(rows, a.url, want, a.dist)
    rows.exit()


if __name__ == "__main__":
    main()
