#!/usr/bin/env python3
"""Row 36, honesty lint: forbidden claims, tool and process words, local traces, and required text.

  python3 attack/r9/honesty_lint.py --repo . [--submission FILE] [--video-script FILE] [--rendered FILE]
                                    [--since b731b49] [--no-red]

Reads the current files every run (nothing about the page is fixed here). Word rules: attack/r9/forbidden.json.
Prose (Markdown, HTML, the DoraHacks text, the rendered page) is read whole; the site's HTML is every page: the docs
(site/index.html and site/<page>/index.html) and the live demo (site/demo/index.html), as source and as built; source files under site/src, sdk/src,
cli/src and scripts, and the built JS, only for their comments and string literals. Commit messages, authors and
trailers since --since are read from git. Red control first: "detects attacks" planted in a copy of README must fail.
"""
import argparse
import glob
import html
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from r9lib import Rows, evid_path, git, tracked  # noqa: E402

CODE_EXT = (".ts", ".tsx", ".js", ".mjs", ".cjs")
SCRIPT_EXT = (".sh", ".py")


def js_strings_and_comments(src):
    """Comments and string literals of a JS/TS file, each as (offset, text). A small scanner, good enough for lint."""
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith("//", i):
            j = src.find("\n", i)
            j = n if j < 0 else j
            out.append((i, src[i:j]))
            i = j
        elif src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out.append((i, src[i:j]))
            i = j
        elif c in "'\"`":
            j = i + 1
            while j < n and src[j] != c:
                if src[j] == "\\":
                    j += 1
                elif c != "`" and src[j] == "\n":
                    break
                j += 1
            out.append((i, src[i + 1:j]))
            i = j + 1
        elif c == "/" and re.match(r"[=(,:!&|?{};\[\s]", src[i - 1] if i else " ") and not src.startswith("/ ", i):
            # a regex literal: skip it so its quotes do not open a string
            m = re.compile(r"/(\\.|\[(\\.|[^\]\\\n])*\]|[^/\\\n\[])+/[a-z]*").match(src, i)
            i = m.end() if m else i + 1
        else:
            i += 1
    return out


def sh_py_strings_and_comments(src):
    out = []
    for m in re.finditer(r"#[^\n]*|\"(\\.|[^\"\\])*\"|'[^'\n]*'", src):
        out.append((m.start(), m.group(0)))
    return out


def html_text(src):
    """Visible text and attribute values of an HTML file, offsets kept (tags blanked, not removed)."""
    def blank(m):
        tag = m.group(0)
        attrs = " ".join(v for v in re.findall(r"(?:title|alt|aria-label|content|placeholder)=\"([^\"]*)\"", tag))
        return (" " + attrs).ljust(len(tag)) if attrs and len(attrs) < len(tag) else " " * len(tag)
    no_script = re.sub(r"<(script|style)\b.*?</\1>", lambda m: " " * len(m.group(0)), src, flags=re.S | re.I)
    return re.sub(r"<[^>]+>", blank, no_script)


class Doc:
    """One text to lint: its name, its text, and the pieces of it to search (offset, text)."""

    def __init__(self, name, text, pieces=None, kind="prose"):
        self.name, self.text, self.kind = name, text, kind
        self.pieces = pieces if pieces is not None else [(0, text)]

    def line(self, off):
        return self.text.count("\n", 0, off) + 1


def SITE_PAGES(files):
    """The site's pages among tracked files: site/index.html (the docs' home), site/<page>/index.html (the other docs
    pages and the live demo, site/demo/index.html)."""
    return sorted(f for f in files if re.fullmatch(r"site/(?:[\w-]+/)?index\.html", f))


def collect(repo, a):
    files = tracked(repo)
    docs = []

    def add_file(rel, kind):
        p = os.path.join(repo, rel)
        if not os.path.isfile(p):
            return
        text = open(p, encoding="utf-8", errors="replace").read()
        if kind == "code":
            pieces = js_strings_and_comments(text) if rel.endswith(CODE_EXT) else sh_py_strings_and_comments(text)
            docs.append(Doc(rel, text, pieces, "code"))
        elif rel.endswith(".html"):
            docs.append(Doc(rel, text, [(0, html_text(text))], "html"))
        else:
            docs.append(Doc(rel, text))

    prose = ["README.md", "SECURITY.md", *SITE_PAGES(files), "site/README.md", "sdk/README.md"]
    prose += sorted(f for f in files if (f.startswith("docs/") and f.endswith(".md")) or re.fullmatch(r"site/[^/]+\.md", f))
    for f in dict.fromkeys(prose):
        if f in files:
            add_file(f, "prose")
    for f in sorted(files):
        if f.startswith(("site/src/", "sdk/src/", "cli/src/", "scripts/")) and f.endswith(CODE_EXT + SCRIPT_EXT):
            add_file(f, "code")
    if "film/cards.mjs" in files:
        add_file("film/cards.mjs", "code")
    # the built site as it would be served
    dist = a.dist or os.path.join(repo, "site", "dist")
    for page in sorted(glob.glob(os.path.join(dist, "index.html")) + glob.glob(os.path.join(dist, "*", "index.html"))):
        t = open(page, encoding="utf-8").read()
        docs.append(Doc("site/dist/" + os.path.relpath(page, dist), t, [(0, html_text(t))], "html"))
    for js in sorted(glob.glob(os.path.join(dist, "assets", "*.js"))):
        t = open(js, encoding="utf-8", errors="replace").read()
        # the bundled Stellar SDK is third-party code: only the pages' own modules are linted (the demo's, the docs')
        if os.path.basename(js).startswith(("main-", "docs-")):
            docs.append(Doc("site/dist/assets/" + os.path.basename(js), t, js_strings_and_comments(t), "code"))
    for label, p in (("submission", a.submission), ("video-script", a.video_script), ("rendered", a.rendered)):
        if p and os.path.isfile(p):
            docs.append(Doc(label + ":" + os.path.basename(p), open(p, encoding="utf-8").read()))
    # commit messages, authors, trailers
    log = git(repo, "log", "--format=@@@%h%n%an <%ae>%n%B", f"{a.since}..HEAD")
    for chunk in log.split("@@@")[1:]:
        h, _, body = chunk.partition("\n")
        docs.append(Doc("commit:" + h, body))
    return docs


def sentence_at(text, start, end):
    """The sentence (or table cell, list item) around [start, end)."""
    b = max(text.rfind(s, 0, start) for s in (". ", "\n\n", "|", "\n- ", "? ", "! ", "\n#", "<li>", "<p>", "<td>"))
    e_cands = [text.find(s, end) for s in (". ", "\n\n", "|", "\n- ", "? ", "! ", "</li>", "</p>", "</td>")]
    e = min([x for x in e_cands if x >= 0] or [len(text)])
    return text[b + 1 if b >= 0 else 0:e]


def in_url(text, pos):
    for m in re.finditer(r"https?://[^\s)\]>\"'`]+", text[max(0, pos - 300):pos + 100]):
        if m.start() <= pos - max(0, pos - 300) < m.end():
            return True
    return False


def lint(docs, rules, allow):
    hits = []
    for d in docs:
        for off, piece in d.pieces:
            for tier, rs in (("tier1", rules["tier1"]), ("tier2", rules["tier2"])):
                for r in rs:
                    flags = re.I if "i" in r.get("flags", "") else 0
                    for m in re.finditer(r["re"], piece, flags):
                        word = m.group(0)
                        sent = sentence_at(piece, m.start(), m.end())
                        if r.get("unless_match") and re.match(r["unless_match"], word):
                            continue
                        if r.get("skip_in_url") and in_url(piece, m.start()):
                            continue
                        if r.get("only_sentence") and not re.search(r["only_sentence"], sent):
                            continue
                        if r.get("and_sentence") and not re.search(r["and_sentence"], sent):
                            continue
                        if r.get("unless_sentence") and re.search(r["unless_sentence"], sent):
                            continue
                        # a commit's own author line is checked by the email rule only for a non-noreply address
                        line = d.line(off + m.start())
                        text_line = d.text.splitlines()[line - 1] if d.text else ""
                        h = {"tier": tier, "rule": r["id"], "where": f"{d.name}:{line}", "match": word,
                             "text": " ".join(text_line.split())[:200]}
                        if tier == "tier2":
                            h["allowed"] = allowed(h, allow)
                        hits.append(h)
    return hits


def allowed(h, allow):
    """'signed' when a signed allowlist entry covers the hit, 'unsigned' for an entry still awaiting its signature."""
    found = None
    for a in allow:
        if a["file"] + ":" + str(a["line"]) == h["where"] and a["text"].lower() in h["text"].lower():
            a["_used"] = True
            found = found or ("signed" if a.get("signed") else "unsigned")
    return found


def required(docs, rules, repo):
    """Required text. Returns (id, ok, note)."""
    by = {}
    for d in docs:
        key = d.name.split(":")[0] if ":" in d.name else d.name
        by.setdefault(key, []).append(d)
    page = re.compile(r"site/(?:dist/)?(?:[\w-]+/)?index\.html$")
    site = [d for d in docs if page.match(d.name) or d.name.startswith(("site/src/", "rendered:"))]
    site_text = "\n".join(p for d in site for _, p in d.pieces)
    # the first screens: the docs' home (the site's root) and the live demo (the replay); each must hold the text
    first = [d for d in docs if d.name in ("site/index.html", "site/demo/index.html")]
    first_text = "\n".join(p for d in first for _, p in d.pieces)
    demo = [d for d in docs if d.name == "site/demo/index.html"]
    raw_index = demo[0].text if demo else ""
    buttons = " ".join(html_text(b) for b in re.findall(r"<button\b.*?</button>", raw_index, re.S | re.I))
    out = []
    for r in rules["required"]:
        flags = re.I if "i" in r.get("flags", "") else 0
        w = r["where"]
        if w == "first-screen":
            texts = ["\n".join(p for _, p in d.pieces) for d in first]
            if not texts:
                out.append((r["id"], None, "no text read for first-screen"))
                continue
            ok = all(re.search(r["re"], t, flags) for t in texts)
            out.append((r["id"], ok, "site/index.html and site/demo/index.html" if ok else "missing in " + ", ".join(d.name for d, t in zip(first, texts) if not re.search(r["re"], t, flags))))
            continue
        elif w == "first-screen-button":
            hay = buttons
        elif w == "site":
            hay = site_text
        elif w == "submission":
            hay = "\n".join(d.text for d in docs if d.name.startswith("submission:"))
        else:
            hay = "\n".join(d.text for d in by.get(w, []))
        if not hay.strip():
            out.append((r["id"], None, f"no text read for {w}"))
            continue
        out.append((r["id"], bool(re.search(r["re"], hay, flags)), w))
    # "test" beside token amounts on the first screen: within 40 characters before, or the unit is TUSDC
    bad = []
    for m in re.finditer(r"(?<![$\w.,])\d[\d,]*(\.\d+)?\s*(TUSDC|USDC|BLND)\b", first_text):
        before = first_text[max(0, m.start() - 60):m.start()]
        if m.group(2) != "TUSDC" and not re.search(r"\btest\b", before, re.I):
            bad.append(" ".join(first_text[max(0, m.start() - 30):m.end()].split()))
    out.append(("test-beside-amounts", not bad, "; ".join(bad[:5]) or "site/index.html, site/demo/index.html"))
    # "before the bug is public" only where the same text says "when a finder freezes first"
    for d in docs:
        if d.kind == "code":
            continue
        if re.search(r"before the bug is public", d.text, re.I) and not re.search(r"when a finder freezes first", d.text, re.I):
            out.append(("before-public-has-condition", False, d.name))
    return out


def run(repo, a, rules, plant=None):
    docs = collect(repo, a)
    if plant:
        docs.append(Doc("planted:README.md", open(os.path.join(repo, "README.md")).read() + "\n" + plant + "\n"))
    return docs, lint(docs, rules, rules.get("allow", [])), required(docs, rules, repo)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=".")
    ap.add_argument("--submission")
    ap.add_argument("--video-script")
    ap.add_argument("--rendered")
    ap.add_argument("--since", default="b731b49")
    ap.add_argument("--dist", help="the built site to read (default site/dist)")
    ap.add_argument("--propose-allow", action="store_true", help="print unsigned allowlist entries for the tier-2 hits")
    ap.add_argument("--no-red", action="store_true")
    a = ap.parse_args()
    repo = os.path.abspath(a.repo)
    rules = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "forbidden.json")))
    rows = Rows(36)

    if not a.no_red:
        _, hits, _ = run(repo, a, rules, plant="Break Glass detects attacks before they land.")
        planted = [h for h in hits if h["where"].startswith("planted:") and h["rule"] == "detect"]
        ev = evid_path("r36-red.json")
        json.dump(planted, open(ev, "w"), indent=1)
        rows.emit("red-control", "PASS" if planted else "FAIL", ev,
                  "planted 'detects attacks' in a copy of README: " + ("FAIL as it should" if planted else "not caught"))

    docs, hits, req = run(repo, a, rules)
    ev = evid_path("r36-hits.json")
    json.dump({"sources": [d.name for d in docs], "hits": hits, "required": req}, open(ev, "w"), indent=1)
    t1 = [h for h in hits if h["tier"] == "tier1"]
    t2 = [h for h in hits if h["tier"] == "tier2" and not h.get("allowed")]
    t2u = [h for h in hits if h["tier"] == "tier2" and h.get("allowed") == "unsigned"]
    unused = [x for x in rules.get("allow", []) if not x.get("_used")]
    if a.propose_allow:
        print(json.dumps([{"file": h["where"].rsplit(":", 1)[0], "line": int(h["where"].rsplit(":", 1)[1]),
                           "text": h["match"], "reason": "", "signed": None} for h in t2], indent=1))
    fmt = lambda hs: "; ".join(f"{h['where']} '{h['match']}'" for h in hs[:12]) + (" ..." if len(hs) > 12 else "")
    rows.emit("tier1", "PASS" if not t1 else "FAIL", ev, f"{len(t1)} hits" + (": " + fmt(t1) if t1 else "") + f" ({len(docs)} texts)")
    note2 = f"{len(t2)} hits outside the allowlist" + (": " + fmt(t2) if t2 else "")
    if t2u:
        note2 += f"; {len(t2u)} hits covered by allowlist entries still awaiting a signature"
    if unused:
        note2 += f"; {len(unused)} allowlist entries match nothing"
    rows.emit("tier2", "FAIL" if t2 or unused else ("INCONCLUSIVE" if t2u else "PASS"), ev, note2)
    missing = [(i, n) for i, ok, n in req if ok is False]
    unread = [(i, n) for i, ok, n in req if ok is None]
    note = f"{len(req) - len(missing) - len(unread)} of {len(req)} present"
    if missing:
        note += "; missing: " + "; ".join(f"{i} ({n})" for i, n in missing)
    if unread:
        note += "; not read: " + "; ".join(f"{i} ({n})" for i, n in unread)
    rows.emit("required", "FAIL" if missing else ("INCONCLUSIVE" if unread else "PASS"), ev, note)
    for h in t1 + t2:
        print(f"   {h['tier']} {h['rule']}: {h['where']}: {h['text']}", file=sys.stderr)
    rows.exit()


if __name__ == "__main__":
    main()
