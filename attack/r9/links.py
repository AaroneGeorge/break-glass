#!/usr/bin/env python3
"""Row 37, links resolve: every link and image a judge meets, and (nice-to-have) every link in docs/.

  python3 attack/r9/links.py --repo . [--submission FILE] [--rendered FILE] [--ref REV] [--no-deep] [--no-red]

Judge-facing (must): README.md, the site's pages (the docs: site/index.html and site/<page>/index.html; the live demo:
site/demo/index.html), SECURITY.md, the DoraHacks text and the rendered page (any text or HTML dump of the demo; its
URLs are read with a pattern). Deep docs (nice): docs/**/*.md.
- relative links name a file tracked at --ref (default HEAD) and, with #anchor, a heading (GitHub's slugs) or an id;
- images exist and are tracked;
- external links answer 200 after redirects (two tries, 20 s each); 403 or 429 is INCONCLUSIVE;
- stellar.expert transaction links carry a hash of the evidence set (deployments/**/*.json); when row 35 wrote its
  token results ($R9_EVID/r35-tokens.json) the hash must also have passed there;
- no localhost, private host or placeholder; links to this project on GitHub name AaroneGeorge/break-glass and a path
  that exists at --ref.
Red control first: a copy of README with one broken relative link and one placeholder link must fail.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from r9lib import Rows, evid_path, git  # noqa: E402

REPO_SLUG = "AaroneGeorge/break-glass"
MD_LINK = re.compile(r"(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
HTML_LINK = re.compile(r"<(a|img|link|script|source)\b[^>]*?\b(href|src)=\"([^\"]*)\"", re.I)
BARE = re.compile(r"(?<![(\"'=<])\bhttps?://[^\s)\]>\"'`|]+")
PLACEHOLDER = re.compile(r"\bTODO\b|\bTBD\b|example\.(com|org)|\bXXX\b|<[a-z-]+>|^#?$", re.I)
PRIVATE = re.compile(r"^https?://(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^/]*\.local\b|[^/]*\.ts\.net\b|[^/]*\.internal\b)", re.I)


def slug(heading):
    """GitHub's heading anchor: lower case, drop punctuation except - and _, spaces to -."""
    h = re.sub(r"<[^>]+>", "", heading).strip().lower()
    h = re.sub(r"[`*_~]", lambda m: "_" if m.group(0) == "_" else "", h)
    h = re.sub(r"[^\w\- ]", "", h)
    return h.replace(" ", "-")


def anchors_of(path):
    text = open(path, encoding="utf-8", errors="replace").read()
    out, seen = set(), {}
    if path.endswith(".md"):
        in_code = False
        for line in text.splitlines():
            if line.startswith("```"):
                in_code = not in_code
            if in_code:
                continue
            m = re.match(r"#{1,6}\s+(.*?)\s*#*\s*$", line)
            if m:
                s = slug(m.group(1))
                n = seen.get(s, 0)
                seen[s] = n + 1
                out.add(s if n == 0 else f"{s}-{n}")
    out |= set(re.findall(r"\b(?:id|name)=\"([^\"]+)\"", text))
    return out


def links_in(name, text, base_dir):
    """(kind, url, line, base_dir) for every link and image in a text."""
    found = []
    for m in MD_LINK.finditer(text):
        found.append(("image" if m.group(1) else "link", m.group(3), text.count("\n", 0, m.start()) + 1))
    for m in HTML_LINK.finditer(text):
        found.append(("image" if m.group(1).lower() in ("img", "source") else "link", m.group(3), text.count("\n", 0, m.start()) + 1))
    spans = [(m.start(), m.end()) for m in MD_LINK.finditer(text)] + [(m.start(), m.end()) for m in HTML_LINK.finditer(text)]
    # a URL in a code span or a code block is text to copy, not a link
    spans += [(m.start(), m.end()) for m in re.finditer(r"```.*?```|`[^`\n]+`|<code>.*?</code>|<pre>.*?</pre>", text, re.S)]
    for m in BARE.finditer(text):
        if any(a <= m.start() < b for a, b in spans):
            continue
        found.append(("link", m.group(0).rstrip(".,;:"), text.count("\n", 0, m.start()) + 1))
    return [(k, u, f"{name}:{ln}", base_dir) for k, u, ln in found]


def fetch(url):
    last = ""
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (link check)"})
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.geturl()
        except urllib.error.HTTPError as e:
            if e.code in (403, 405, 429) or attempt == 1:
                return e.code, url
            last = str(e.code)
        except Exception as e:  # network: retried once
            last = type(e).__name__ + ": " + str(e)[:80]
        time.sleep(2)
    return last, url


def evidence_hashes(repo):
    """(hashes of deployments/**/*.json, hashes only an unsigned evidence extra of claims.json holds)."""
    import glob
    out = set()
    for root, _, files in os.walk(os.path.join(repo, "deployments")):
        for f in files:
            if f.endswith(".json"):
                out |= set(re.findall(r"\b[0-9a-f]{64}\b", open(os.path.join(root, f)).read()))
    extra, unsigned = set(), set()
    cfg = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "claims.json")))
    for e in cfg.get("evidence_extra", []):
        for f in glob.glob(os.path.join(repo, e["glob"])):
            hs = set(re.findall(r"\b[0-9a-f]{64}\b", open(f).read()))
            extra |= hs
            if not e.get("signed"):
                unsigned |= hs
    return out | extra, unsigned - out


def horizon_has(h):
    try:
        with urllib.request.urlopen(f"https://horizon-testnet.stellar.org/transactions/{h}", timeout=20) as r:
            return r.status == 200
    except urllib.error.HTTPError as e:
        return False if e.code == 404 else None
    except Exception:
        return None


def check(repo, ref, sources, net=True, deep=False):
    """Returns a list of {where, url, kind, result, note}."""
    files_at_ref = set(git(repo, "ls-tree", "-r", "--name-only", ref).split("\n")) - {""}
    ev_hashes, unsigned_hashes = evidence_hashes(repo)
    deep_tx = []
    r35 = {}
    p35 = evid_path("r35-tokens.json")
    if os.path.isfile(p35):
        try:
            r35 = {t["token"]: t["ok"] for t in json.load(open(p35)) if t.get("class") == "A"}
        except Exception:
            r35 = {}
    results, external = [], {}
    for name, text, base in sources:
        for kind, url, where, base_dir in links_in(name, text, base):
            res = {"where": where, "url": url, "kind": kind}
            results.append(res)
            if PLACEHOLDER.search(url) and not url.startswith("#"):
                res.update(result="FAIL", note="placeholder")
                continue
            if url in ("#", ""):
                res.update(result="FAIL", note="empty link")
                continue
            if PRIVATE.match(url):
                res.update(result="FAIL", note="local or private host")
                continue
            if url.startswith("data:"):
                res.update(result="PASS", note="inline data")
                continue
            if url.startswith("mailto:"):
                res.update(result="PASS", note="mail link")
                continue
            if re.match(r"https?://", url):
                m = re.match(r"https?://(www\.)?github\.com/([^/]+)/([^/#?]+)(/(blob|tree)/([^/]+)/([^#?]*))?(#.*)?", url)
                if m and m.group(3).removesuffix(".git").lower() == "break-glass":
                    if f"{m.group(2)}/{m.group(3).removesuffix('.git')}" != REPO_SLUG:
                        res.update(result="FAIL", note=f"names {m.group(2)}/{m.group(3)}, not {REPO_SLUG}")
                        continue
                    if m.group(7) is not None:
                        path = m.group(7).rstrip("/")
                        if path and path not in files_at_ref and not any(f.startswith(path + "/") for f in files_at_ref):
                            res.update(result="FAIL", note=f"{path} is not in {ref}")
                            continue
                        if m.group(8) and path.endswith(".md") and path in files_at_ref:
                            if m.group(8)[1:] not in anchors_of(os.path.join(repo, path)):
                                res.update(result="FAIL", note=f"no heading {m.group(8)} in {path}")
                                continue
                tx = re.match(r"https://stellar\.expert/explorer/(testnet|public)/tx/([0-9a-f]+)", url)
                if tx:
                    h = tx.group(2)
                    if len(h) == 64 and h not in ev_hashes and deep:
                        deep_tx.append((res, h))  # deep docs: the attack runs' own transactions, checked on Horizon
                        continue
                    if len(h) != 64 or h not in ev_hashes:
                        res.update(result="FAIL", note="transaction hash not in the evidence set")
                        continue
                    if h in unsigned_hashes:
                        res.update(result="INCONCLUSIVE", note="hash held only by an evidence extra awaiting its signature (claims.json)")
                        continue
                    if h in r35 and not r35[h]:
                        res.update(result="FAIL", note="hash did not pass row 35")
                        continue
                external.setdefault(url.split("#")[0], []).append(res)
                continue
            # relative
            target, _, anchor = url.partition("#")
            if not target:
                path = base_dir
            elif target.startswith("/") and base_dir.startswith("site/"):
                path = os.path.normpath(os.path.join("site", target.lstrip("/").split("?")[0]))  # the site's root
            else:
                path = os.path.normpath(os.path.join(os.path.dirname(base_dir), target.split("?")[0]))
            if path.startswith(".."):
                res.update(result="FAIL", note="points outside the repository")
                continue
            if target and path not in files_at_ref and not any(f.startswith(path + "/") for f in files_at_ref):
                res.update(result="FAIL", note=f"{path} is not tracked at {ref}")
                continue
            if anchor:
                full = os.path.join(repo, path)
                if os.path.isfile(full) and anchor not in anchors_of(full):
                    res.update(result="FAIL", note=f"no heading or id #{anchor} in {path}")
                    continue
            res.update(result="PASS", note=f"{path} tracked" + (f", #{anchor} found" if anchor else ""))
    if net and deep_tx:
        with ThreadPoolExecutor(8) as ex:
            for (res, h), ok in zip(deep_tx, ex.map(horizon_has, [h for _, h in deep_tx])):
                res.update(result="PASS" if ok else ("FAIL" if ok is False else "INCONCLUSIVE"),
                           note="a transaction on testnet (Horizon)" if ok else "not on testnet (Horizon 404)" if ok is False else "Horizon did not answer")
    if net:
        with ThreadPoolExecutor(8) as ex:
            for url, (code, final) in zip(external, ex.map(fetch, list(external))):
                for res in external[url]:
                    if code == 200:
                        res.update(result="PASS", note="200" + (f" via {final}" if final != url else ""))
                    elif code in (403, 405, 429):
                        res.update(result="INCONCLUSIVE", note=f"{code}: the host refuses scripts; open it once in a browser")
                    elif isinstance(code, int):
                        res.update(result="FAIL", note=f"HTTP {code}")
                    else:
                        res.update(result="INCONCLUSIVE", note=f"network: {code}")
    else:
        for url in external:
            for res in external[url]:
                res.update(result="SKIP", note="not fetched")
    return results


def summarize(rows, sub, must, results, ev):
    bad = [r for r in results if r["result"] == "FAIL"]
    inc = [r for r in results if r["result"] == "INCONCLUSIVE"]
    note = f"{len(results)} links, {len(bad)} broken, {len(inc)} inconclusive"
    if bad:
        note += ": " + "; ".join(f"{r['where']} {r['url']} ({r['note']})" for r in bad[:8])
    elif inc:
        note += ": " + "; ".join(f"{r['url']} ({r['note']})" for r in inc[:5])
    rows.emit(sub, "FAIL" if bad else ("INCONCLUSIVE" if inc else "PASS"), ev, note, must=must)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=".")
    ap.add_argument("--submission")
    ap.add_argument("--rendered")
    ap.add_argument("--ref", default="HEAD")
    ap.add_argument("--no-deep", action="store_true")
    ap.add_argument("--no-red", action="store_true")
    a = ap.parse_args()
    repo = os.path.abspath(a.repo)
    rows = Rows(37)
    rd = lambda p: open(os.path.join(repo, p), encoding="utf-8").read()

    if not a.no_red:
        planted = rd("README.md") + "\n[gone](docs/no-such-file.md) [later](TODO) [bad anchor](docs/cli.md#no-such-heading)\n"
        res = check(repo, a.ref, [("planted:README.md", planted, "README.md")], net=False)
        caught = [r for r in res if r["result"] == "FAIL" and r["where"].startswith("planted:")]
        ev = evid_path("r37-red.json")
        json.dump(caught, open(ev, "w"), indent=1)
        rows.emit("red-control", "PASS" if len(caught) >= 3 else "FAIL", ev,
                  f"a README copy with a missing file, a TODO link and a bad anchor: {len(caught)} of 3 caught")

    judge = []
    pages = sorted(f for f in git(repo, "ls-files", "site").split("\n") if re.fullmatch(r"site/(?:[\w-]+/)?index\.html", f))
    for p in ("README.md", *pages, "SECURITY.md"):
        if os.path.isfile(os.path.join(repo, p)):
            judge.append((p, rd(p), p))
    if a.submission and os.path.isfile(a.submission):
        judge.append(("submission:" + os.path.basename(a.submission), open(a.submission).read(), "README.md"))
    if a.rendered and os.path.isfile(a.rendered):
        judge.append(("rendered:" + os.path.basename(a.rendered), open(a.rendered).read(), "site/demo/index.html"))
    res = check(repo, a.ref, judge)
    ev = evid_path("r37-judge.json")
    json.dump(res, open(ev, "w"), indent=1)
    summarize(rows, "judge-facing", True, res, ev)
    if not a.rendered:
        rows.emit("rendered-page", "SKIP", "", "no rendered page dump given (row 40 writes it)")

    if not a.no_deep:
        files = sorted(f for f in git(repo, "ls-files", "docs").split("\n") if f.endswith(".md"))
        deep = [(f, rd(f), f) for f in files if os.path.isfile(os.path.join(repo, f))]
        res = check(repo, a.ref, deep, deep=True)
        ev = evid_path("r37-docs.json")
        json.dump(res, open(ev, "w"), indent=1)
        summarize(rows, "docs", False, res, ev)
    rows.exit()


if __name__ == "__main__":
    main()
