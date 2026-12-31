#!/usr/bin/env python3
"""Row 35, claims audit: every hash, id, amount, date and count a judge reads is backed by evidence or the ledger.

  python3 attack/r9/claims_audit.py --repo . [--submission FILE] [--rendered FILE] [--dist DIR]
                                    [--gate0 RUN_DIR] [--counts FILE] [--no-net] [--no-red]

Sources, read as they are at run time: README.md, the site's pages (site/index.html and every site/*/index.html: the
docs pages, and the live demo at site/demo/index.html), the built site (the same pages under DIR, and from
DIR/assets/main-*.js only ids and hashes), the DoraHacks text, and the rendered page text (row 40's dump).
The demo was site/index.html until the docs took the site's root: ledger entries written for site/index.html cover
site/demo/index.html too (ledger_for), and the SDF strip is read from the demo.
Evidence set: every value in deployments/*.json and deployments/evidence/*.json (plus any signed extra in
attack/r9/claims.json). The ledger (claims.json) backs what the evidence set cannot: derived, doc, external,
not-a-claim. Classes (ATTACK-R9.md row 35): A transaction hash, A2 Wasm hash, A3 commit, B contract or account id,
C number with a unit, D date, E count. Network checks: Horizon for transactions and accounts, the RPC
(attack/r9/chain.mjs) for contract instances, Wasm code entries and the live pool balances.
Red control first: one digit changed in a copy of README and of the DoraHacks text; both must fail.
"""
import argparse
import base64
import glob
import json
import os
import re
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from r9lib import Rows, evid_path, git  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
HORIZON = "https://horizon-testnet.stellar.org"
MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
UNITS = r"test (?:XLM|TUSDC|USDC|TBLND|BLND)|XLM|TUSDC|USDC|TBLND|BLND|%|bps|basis points?|ledgers?|tests?|rows?|pairs?|s|ms|seconds?|minutes?|min|hours?|h|days?|contracts?|checks?|trials?|races?|findings?|bugs?"
# evidence keys that may back a number with this unit (lower case substrings of the JSON path)
UNIT_KEYS = {
    "xlm": ("xlm", "bounty", "bond", "paid", "fee", "escrow", "stroop", "cost", "amount", "reward", "payout"),
    "usdc": ("usdc", "before", "after", "display", "profit", "balance", "amount", "capital", "donat", "tvl", "reserve", "loss"),
    "blnd": ("blnd", "before", "after", "balance", "amount"),
    "bps": ("bps",),
    "ledgers": ("ledger", "window", "grace", "budget", "period", "ttl", "notice"),
    "pairs": ("pair",),
    "checks": ("checks",),
    "time": ("ms", "secs", "seconds", "time", "duration", "elapsed", "took"),
    "trials": ("race", "trial", "wins", "thief", "finder"),
}

# ---------------------------------------------------------------- StrKey


def crc16(data):
    crc = 0
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return crc


def strkey_ok(s):
    try:
        raw = base64.b32decode(s)
    except Exception:
        return False
    body, chk = raw[:-2], raw[-2:]
    return int.from_bytes(chk, "little") == crc16(body) and body[0] in (6 << 3, 2 << 3)


# ---------------------------------------------------------------- evidence


def load_evidence(repo, extra):
    """[(file, path, value)] for every leaf of every evidence file."""
    files = sorted(glob.glob(os.path.join(repo, "deployments", "*.json")) + glob.glob(os.path.join(repo, "deployments", "evidence", "*.json")))
    for e in extra:
        files += sorted(glob.glob(os.path.join(repo, e["glob"])))
    leaves = []

    def walk(f, p, v):
        if isinstance(v, dict):
            for k, x in v.items():
                walk(f, f"{p}.{k}" if p else k, x)
        elif isinstance(v, list):
            for i, x in enumerate(v):
                walk(f, f"{p}[{i}]", x)
        else:
            leaves.append((f, p, v))

    docs = {}
    for f in files:
        rel = os.path.relpath(f, repo)
        try:
            d = json.load(open(f))
        except Exception:
            continue
        docs[rel] = d
        walk(rel, "", d)
    return leaves, docs


def evidence_numbers(leaves):
    """[(Decimal, file, path, text)]: numeric leaves, numeric strings, numbers inside evidence strings (with the
    words after them), and derived units: stroops / 10^7 and bps / 100."""
    out = []
    for f, p, v in leaves:
        if isinstance(v, bool) or v is None:
            continue
        if isinstance(v, (int, float)):
            vals = [(Decimal(str(v)), "")]
        elif isinstance(v, str) and re.fullmatch(r"-?\d+(\.\d+)?", v):
            vals = [(Decimal(v), "")]
        elif isinstance(v, str):
            vals = [(Decimal(m.group(1).replace(",", "")), v[m.end():m.end() + 20]) for m in re.finditer(r"(?<![\w.])(\d[\d,]*(?:\.\d+)?)", v)
                    if not re.fullmatch(r"[0-9a-f]{8,}", m.group(1))]
        else:
            continue
        for d, after in vals:
            out.append((d, f, p, after))
            if d == d.to_integral() and abs(d) >= 10000:
                out.append((d / Decimal(10_000_000), f, p + "/1e7", after))
            if "bps" in p.lower():
                out.append((d / 100, f, p + "/100", after))
            if re.search(r"ms$", p.split(".")[-1]) or p.lower().endswith("ms"):
                out.append((d / 1000, f, p + "/1000 (s)", after))
    return out


# ---------------------------------------------------------------- sources


def strip_html(src):
    """Visible text, line for line; a link becomes Markdown, [text](href), so it keeps its place and context;
    a table cell boundary becomes |."""
    src = re.sub(r"<(script|style)\b.*?</\1>", lambda m: "\n" * m.group(0).count("\n"), src, flags=re.S | re.I)
    src = re.sub(r"<a\b[^>]*?href=\"([^\"]*)\"[^>]*>(.*?)</a>", lambda m: f"[{m.group(2)}]({m.group(1)})", src, flags=re.S | re.I)
    src = re.sub(r"</t[dh]>", " | ", src, flags=re.I)
    src = re.sub(r"<tr\b[^>]*>", "| ", src, flags=re.I)
    text = re.sub(r"<[^>]+>", "", src)
    import html as H
    return H.unescape(text)


def site_pages(root):
    """The site's pages under `root` (site/ or a build): index.html and every <folder>/index.html, docs and demo."""
    if not os.path.isdir(root):
        return []
    pages = ["index.html"] if os.path.isfile(os.path.join(root, "index.html")) else []
    for d in sorted(os.listdir(root)):
        if d not in ("node_modules", "dist", "dist-fixture", "test-results", "public", "src", "tests", "tools", "e0", "smoke-runs") \
                and os.path.isfile(os.path.join(root, d, "index.html")):
            pages.append(f"{d}/index.html")
    return pages


def read_sources(repo, a, override=None):
    """{name: text}. `override` replaces a source's text (red control)."""
    src = {}
    rd = lambda p: open(p, encoding="utf-8", errors="replace").read()
    src["README.md"] = rd(os.path.join(repo, "README.md"))
    dist = a.dist or os.path.join(repo, "site", "dist")
    for page in site_pages(os.path.join(repo, "site")):
        src["site/" + page] = strip_html(rd(os.path.join(repo, "site", page)))
    for page in site_pages(dist):
        src["site/dist/" + page] = strip_html(rd(os.path.join(dist, page)))
    for js in sorted(glob.glob(os.path.join(dist, "assets", "main-*.js"))):
        t = rd(js)
        ids = re.findall(r"\b[0-9a-f]{64}\b|\b[CG][A-Z2-7]{55}\b", t)
        src["site/dist/assets/" + os.path.basename(js)] = "\n".join(dict.fromkeys(ids))
    if a.submission and os.path.isfile(a.submission):
        src["submission"] = rd(a.submission)
    if a.rendered and os.path.isfile(a.rendered):
        src["rendered"] = rd(a.rendered)
    if override:
        src.update(override)
    return src


# ---------------------------------------------------------------- tokens

HEX64 = re.compile(r"(?<![0-9a-fA-F])[0-9a-f]{64}(?![0-9a-fA-F])")
SHORTHEX = re.compile(r"(?<![0-9a-zA-Z/])([0-9a-f]{7,63})(…|\.\.\.)?(?![0-9a-zA-Z])")
IDFULL = re.compile(r"(?<![A-Z2-7])[CG][A-Z2-7]{55}(?![A-Z2-7])")
IDSHORT = re.compile(r"(?<![A-Z2-7])([CG][A-Z2-7]{3,14})(…|\.\.\.)([A-Z2-7]{2,14})?(?![A-Z2-7])")
NUM = re.compile(r"(?<![\w.#/-])(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\s?(?:" + UNITS + r"))(?![\w])")
OFN = re.compile(r"(?<![\d.,])\b(\d+) of (\d[\d,]*)\b(?![.,]\d)( [a-z-]+)?")
DATE = re.compile(r"\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b")
FRANGE = re.compile(r"\bF1 to F(\d+)\b|\b(twenty|twenty-one) findings\b", re.I)


def line_of(text, pos):
    return text.count("\n", 0, pos) + 1


def row_text(text, pos):
    """The table row, list item or sentence around pos (for context rules)."""
    a = text.rfind("\n", 0, pos)
    b = text.find("\n", pos)
    line = text[a + 1:b if b >= 0 else len(text)]
    if line.lstrip().startswith("|"):
        return line
    s = max(text.rfind(x, 0, pos) for x in (". ", "\n\n", "\n- ", "\n|"))
    e = [text.find(x, pos) for x in (". ", "\n\n", "\n- ")]
    e = min([x for x in e if x >= 0] or [len(text)])
    return text[s + 1 if s >= 0 else 0:e]


def near_text(text, pos):
    """What a reader takes as the label of a hash: in a table row, its first cell and its own cell; else the line
    from the end of the previous link (or the line's start) to the hash."""
    a = text.rfind("\n", 0, pos) + 1
    b = text.find("\n", pos)
    line = text[a:b if b >= 0 else len(text)]
    i = pos - a
    if line.lstrip().startswith("|"):
        cells = line.split("|")
        k = line[:i].count("|")
        return (cells[1] if len(cells) > 1 else "") + " | " + (cells[k] if k < len(cells) else "")
    cur = line.rfind("](", 0, i)
    head = line[:cur] if cur >= 0 else line[:i]
    ends = [m.end() for m in re.finditer(r"\]\([^)]*\)", head)]
    return line[ends[-1] if ends else 0:i]


def in_code_or_link(text, start, end):
    a = text.rfind("\n", 0, start)
    line_start = a + 1
    seg = text[line_start:start]
    if seg.count("`") % 2 == 1:
        return True
    b = text.rfind("[", line_start, start)
    if b >= 0 and "]" not in text[b:start]:
        return True
    if text[max(0, start - 60):start].rstrip().endswith(("tx", "transaction", "hash", "(")):
        return True
    return False


def tokens(name, text):
    out = []
    taken = []

    bundle = name.startswith("site/dist/assets/")

    def add(cls, tok, m_start, m_end, **kw):
        out.append(dict(cls=cls, token=tok, where=f"{name}:{line_of(text, m_start)}", source=name, ctx=row_text(text, m_start),
                        near=None if bundle else near_text(text, m_start), **kw))
        taken.append((m_start, m_end))

    for m in HEX64.finditer(text):
        add("A?", m.group(0), m.start(), m.end())
    for m in SHORTHEX.finditer(text):
        if any(a <= m.start() < b for a, b in taken):
            continue
        h = m.group(1)
        if not re.search(r"\d", h) or not re.search(r"[a-f]", h):
            continue
        before = text[max(0, m.start() - 40):m.start()].lower()
        if re.search(r"commits?\s*\**`?\s*$|from\s+`?$|recorded in\s+`?$|on\s+`?$|\(`?$", before) and len(h) <= 40:
            add("A3?", h, m.start(), m.end())
        elif m.group(2) or in_code_or_link(text, m.start(), m.end()):
            add("Ashort", h, m.start(), m.end())
    for m in IDFULL.finditer(text):
        add("B", m.group(0), m.start(), m.end())
    for m in IDSHORT.finditer(text):
        add("Bshort", m.group(0), m.start(), m.end(), prefix=m.group(1), suffix=m.group(3) or "")
    for m in FRANGE.finditer(text):
        add("E-findings", m.group(0), m.start(), m.end())
    for m in OFN.finditer(text):
        add("E-of", m.group(0).strip(), m.start(), m.end(), x=int(m.group(1)), y=int(m.group(2)), unit=(m.group(3) or "").strip())
    for m in DATE.finditer(text):
        if m.group(1):
            d = f"{m.group(3)}-{MONTHS[m.group(2).lower()]:02d}-{int(m.group(1)):02d}"
        else:
            d = f"{m.group(4)}-{m.group(5)}-{m.group(6)}"
        add("D", m.group(0), m.start(), m.end(), iso=d)
    for m in NUM.finditer(text):
        if any(a <= m.start() < b for a, b in taken):
            continue
        dollar, whole, frac, unit = m.group(1), m.group(2), m.group(3) or "", m.group(4).strip()
        tok = m.group(0).strip()
        try:
            val = Decimal(whole.replace(",", "") + frac)
        except InvalidOperation:
            continue
        add("C", tok, m.start(), m.end(), value=str(val), places=len(frac) - 1 if frac else 0, unit=unit, dollar=bool(dollar))
    # test counts written without the unit right after them: "runs 236 (", "the SDK's 71", "the attack suite's 139"
    for m in re.finditer(r"\b(?:runs|the SDK's|suite's)\s+(\d+)\b(?!\s?(?:" + UNITS + r"))", text):
        if any(a <= m.start(1) < b for a, b in taken):
            continue
        add("C", m.group(1) + " tests", m.start(1), m.end(1), value=m.group(1), places=0, unit="tests", dollar=False)
    for m in re.finditer(r"\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\s?(?:" + UNITS + r"))", text):
        if any(a <= m.start() < b for a, b in taken):
            continue
        frac = m.group(2) or ""
        add("C", m.group(0), m.start(), m.end(), value=str(Decimal(m.group(1).replace(",", "") + frac)),
            places=len(frac) - 1 if frac else 0, unit="$", dollar=True)
    return out


# ---------------------------------------------------------------- network


def http_json(url, timeout=20):
    for _ in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "bg-claims-audit"}), timeout=timeout) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return 404, None
            last = e.code
        except Exception as e:
            last = type(e).__name__
    return last, None


def horizon_txs(hashes):
    def one(h):
        code, d = http_json(f"{HORIZON}/transactions/{h}")
        return h, (code, d and {"successful": d["successful"], "ledger": d["ledger"], "created_at": d["created_at"]})
    with ThreadPoolExecutor(8) as ex:
        return dict(ex.map(one, sorted(hashes)))


def horizon_accounts(ids):
    def one(g):
        code, _ = http_json(f"{HORIZON}/accounts/{g}")
        return g, code
    with ThreadPoolExecutor(8) as ex:
        return dict(ex.map(one, sorted(ids)))


def rpc_lookup(contracts, wasm, balances):
    q = json.dumps({"contracts": sorted(contracts), "wasm": sorted(wasm), "balances": balances})
    r = subprocess.run(["node", os.path.join(HERE, "chain.mjs")], input=q, capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        raise RuntimeError("chain.mjs: " + r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "chain.mjs failed")
    return json.loads(r.stdout)


def fetch_text(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (claims audit)"}), timeout=30) as r:
            raw = r.read().decode("utf-8", "replace")
        import html as H
        return H.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"<(script|style)\b.*?</\1>", " ", raw, flags=re.S)))
    except Exception as e:
        return None


# ---------------------------------------------------------------- checks


def round_to(d, places):
    q = Decimal(1).scaleb(-places)
    return d.quantize(q, rounding=ROUND_HALF_UP)


def unit_family(u):
    u = u.lower().removeprefix("test ")
    if u in ("xlm",):
        return "xlm"
    if u in ("tusdc", "usdc", "$"):
        return "usdc"
    if u in ("tblnd", "blnd"):
        return "blnd"
    if u in ("%", "bps", "basis point", "basis points"):
        return "bps"
    if u.startswith("ledger"):
        return "ledgers"
    if u.startswith("pair"):
        return "pairs"
    if u.startswith("check"):
        return "checks"
    if u in ("s", "ms", "seconds", "second", "minutes", "minute", "min", "hours", "hour", "h", "days", "day"):
        return "time"
    if u.startswith(("trial", "race")):
        return "trials"
    return None


def evidence_backs_number(t, nums):
    fam = unit_family(t["unit"])
    if fam is None:
        return None
    v, places = Decimal(t["value"]), t["places"]
    keys = UNIT_KEYS.get(fam, ())
    cands = [v]
    if fam == "bps" and t["unit"] == "%":
        cands = [v, v * 100]  # 2.41% = 241 bps
    if fam == "time":
        # compare in seconds: evidence in ms (a key ending in ms) or in seconds (a key naming seconds)
        u = t["unit"].lower()
        factor = Decimal(3600) if u.startswith("h") else Decimal(60) if u.startswith("min") else Decimal(86400) if u.startswith("day") else Decimal("0.001") if u == "ms" else Decimal(1)
        for d, f, p, after in nums:
            last = re.split(r"[.\[]", p.split("/")[0])[-1]
            if p.endswith("/1000 (s)") or "/" in p:
                continue
            if re.search(r"ms$", last, re.I):
                secs = d / 1000
            elif re.search(r"sec|seconds", p, re.I):
                secs = d
            else:
                continue
            if round_to(secs / factor, places) == v:
                return f"{f}:{p} ({secs} s)"
        return None
    for d, f, p, after in nums:
        lp = p.lower()
        key_ok = any(k in lp for k in keys) or (after and re.match(r"\s*(" + UNITS + r")\b", after) and unit_family(re.match(r"\s*(" + UNITS + r")\b", after).group(1)) == fam)
        if not key_ok:
            continue
        for c in cands:
            try:
                if round_to(d, places) == c or (fam == "bps" and c != v and d == c):
                    return f"{f}:{p}"
            except InvalidOperation:
                continue
    return None


def eval_derived(expr, docs):
    def val(m):
        f, _, path = m.group(1).partition(":")
        path, _, mode = path.partition("#")
        d = docs[f]
        for part in re.findall(r"[^.\[\]]+|\[\d+\]", path):
            d = d[int(part[1:-1])] if part.startswith("[") else d[part]
        if mode == "ok":  # items of a checks list or object that passed
            items = list(d.values()) if isinstance(d, dict) else d
            d = sum(1 for i in items if i is True or (isinstance(i, dict) and (i.get("ok") or i.get("pass"))))
        elif isinstance(d, (dict, list)):
            d = len(d)
        return f"Decimal('{d}')"
    py = re.sub(r"\{([^}]+)\}", val, expr)
    if not re.fullmatch(r"[\sDecimal('\d.\-)+*/,round]*", py.replace("Decimal", "").replace("round", "")) and False:
        raise ValueError("bad expression")
    return eval(py, {"__builtins__": {}}, {"Decimal": Decimal, "round": round, "len": len, "sum": sum})


def count_checks(docs):
    """{(passed, total)} of every `checks` object in the evidence."""
    out = {}
    for f, d in docs.items():
        def walk(x, p):
            if isinstance(x, dict):
                for k, v in x.items():
                    if k == "checks" and isinstance(v, (dict, list)):
                        items = list(v.values()) if isinstance(v, dict) else v
                        ok = sum(1 for i in items if (i is True) or (isinstance(i, dict) and (i.get("ok") or i.get("pass"))))
                        out.setdefault((ok, len(items)), []).append(f"{f}:{p}{k}")
                    else:
                        walk(v, f"{p}{k}.")
            elif isinstance(x, list):
                for i, v in enumerate(x):
                    walk(v, f"{p}[{i}].")
        walk(d, "")
    return out


def gate0_counts(run_dir, repo):
    """(rows passed, rows total, tests ok, tests total, commit) from an attack run directory."""
    res = open(os.path.join(run_dir, "results.txt")).read().splitlines()
    ok = sum(1 for l in res if l.startswith("ok "))
    bad = sum(1 for l in res if l.startswith(("failed ", "ignored ")))
    sys.path.insert(0, os.path.join(repo, "attack"))
    import report  # noqa: E402
    meta = json.load(open(os.path.join(run_dir, "meta.json")))
    return (len(report.ROWS) if bad == 0 else None), len(report.ROWS), ok, ok + bad, meta.get("commit"), len(report.FINDINGS)


def audit(repo, a, ledger_cfg, override=None, net=True):
    """Returns (results, ledger_use). Each result: token dict + result PASS|FAIL|INCONCLUSIVE + note."""
    extra = [e for e in ledger_cfg.get("evidence_extra", [])]
    leaves, docs = load_evidence(repo, [e for e in extra])
    extra_files = {os.path.relpath(f, repo) for e in extra for f in glob.glob(os.path.join(repo, e["glob"]))}
    unsigned_extra = {os.path.relpath(f, repo) for e in extra if not e.get("signed") for f in glob.glob(os.path.join(repo, e["glob"]))}
    strings = [(f, p, v) for f, p, v in leaves if isinstance(v, str)]
    ev_hex = {}
    for f, p, v in strings:
        for h in re.findall(r"[0-9a-f]{64}", v):
            ev_hex.setdefault(h, []).append((f, p))
    ev_ids = {}
    for f, p, v in strings:
        for i in re.findall(r"[CG][A-Z2-7]{55}", v):
            ev_ids.setdefault(i, []).append((f, p))
    wasm_hashes = {v for f, p, v in strings if re.fullmatch(r"[0-9a-f]{64}", v)
                   and re.search(r"wasm|codehash|(^|\.)sha256$", p, re.I) and not re.search(r"doc|salt|terms", p, re.I)}
    other_hashes = {v: p for f, p, v in strings if re.fullmatch(r"[0-9a-f]{64}", v) and re.search(r"doc|salt|seed|digest|commitment|hash", p, re.I)}
    nums = evidence_numbers(leaves)
    ev_dates = {v[:10] for f, p, v in strings if re.match(r"\d{4}-\d{2}-\d{2}", v)}
    ev_dates |= {f.split("-", 1)[1][:10] for f in docs if re.search(r"\d{4}-\d{2}-\d{2}", f)}
    git_dates = set(git(repo, "log", "--all", "--format=%cs").split()) | set(git(repo, "log", "--all", "--format=%as").split())
    incidents = open(os.path.join(repo, "docs", "incidents.md")).read() if os.path.isfile(os.path.join(repo, "docs", "incidents.md")) else ""

    src = read_sources(repo, a, override)
    toks = []
    own = own_text(repo)
    vendor = []
    for name, text in src.items():
        for t in tokens(name, text):
            # from the bundle only what our own source or data holds: the rest is the bundled Stellar SDK's
            if name.startswith("site/dist/assets/") and t["token"] not in own:
                vendor.append(t["token"])
                continue
            toks.append(t)

    ledger = ledger_cfg.get("ledger", [])
    for e in ledger:
        e["_used"] = 0

    def ledger_for(t):
        # the built page is the same page: an entry for site/index.html covers site/dist/index.html; the demo was
        # site/index.html when the ledger was written, so those entries cover site/demo/index.html (and its build)
        tw = re.sub(r"^site/dist/(?=(?:[\w-]+/)?index\.html:)", "site/", t["where"]).replace("site/demo/index.html:", "site/index.html:")
        for e in ledger:
            w = e["where"]
            if e["token"] == t["token"] and (w == "*" or tw.startswith(w + ":") or tw == w):
                return e
        return None

    # classify 64-hex: transaction or Wasm
    hex64 = {t["token"] for t in toks if t["cls"] == "A?"}
    shorts = {t["token"] for t in toks if t["cls"] == "Ashort"}
    short_full = {}
    for s in shorts:
        m = [h for h in ev_hex if h.startswith(s)]
        short_full[s] = m
    tx_q = hex64 | {m[0] for m in short_full.values() if len(m) == 1}
    txs = horizon_txs(tx_q) if net else {}
    ids_full = {t["token"] for t in toks if t["cls"] == "B"}
    for t in toks:
        if t["cls"] == "Bshort":
            m = [i for i in ev_ids if i.startswith(t["prefix"]) and i.endswith(t["suffix"])]
            t["matches"] = m
            if len(m) == 1:
                ids_full.add(m[0])
    contracts = {i for i in ids_full if i.startswith("C") and strkey_ok(i)}
    accounts = {i for i in ids_full if i.startswith("G") and strkey_ok(i)}
    wasm_q = {h for h in hex64 if txs.get(h, (None,))[0] == 404}
    chain = {"contracts": {}, "wasm": {}, "balances": {}}
    if net:
        try:
            chain = rpc_lookup(contracts, wasm_q, [])
            missing = [c for c in contracts if not chain["contracts"].get(c)]
            if missing:
                tusdc = re.search(r'"tusdc":\s*"(C[A-Z2-7]{55})"', open(os.path.join(repo, "deployments", "testnet.json")).read()).group(1)
                b = rpc_lookup([], [], [[tusdc, c] for c in missing])["balances"]
                chain["held"] = {c: b.get(f"{tusdc}/{c}") for c in missing if b.get(f"{tusdc}/{c}") not in (None, "0")}
        except Exception as e:
            chain["error"] = str(e)
        accs = horizon_accounts(accounts)
    else:
        accs = {}

    checks = count_checks(docs)
    g0 = None
    if a.gate0 and os.path.isfile(os.path.join(a.gate0, "results.txt")):
        g0 = gate0_counts(a.gate0, repo)
    counts = json.load(open(a.counts)) if a.counts and os.path.isfile(a.counts) else {}
    docs = dict(docs)
    docs["counts"] = {k: v for k, v in counts.items() if isinstance(v, int)}
    if g0:
        docs["gate0"] = {"rows": g0[1], "tests": g0[2]}

    results = []

    def res(t, r, note):
        t = dict(t)
        t.pop("ctx", None)
        t.update(result=r, note=note)
        results.append(t)

    refused_words = re.compile(r"refused|refuses|fail|failed|error|rejected|txFailed|EnforcedPause|#14\b|#1000\b", re.I)
    for t in toks:
        tok = t["token"]
        led = ledger_for(t)
        if led:
            led["_used"] += 1
        if t["cls"] in ("A?", "Ashort"):
            full = tok if t["cls"] == "A?" else None
            if t["cls"] == "Ashort":
                m = short_full.get(tok, [])
                if len(m) != 1:
                    if led and led["kind"] == "external":
                        t["cls"] = "A3"
                        res(t, *ledger_check(t, led, docs, g0, counts))
                        continue
                    # a short commit in a code span is a commit
                    if git(repo, "cat-file", "-t", tok).strip() == "commit":
                        t["cls"] = "A3?"
                    else:
                        res(t, "FAIL", f"short hash matches {len(m)} evidence hashes")
                        continue
                else:
                    full = m[0]
            if t["cls"] == "A3?":
                pass
            else:
                hz = txs.get(full)
                if not (hz and hz[0] == 200) and full in other_hashes and full not in wasm_hashes:
                    t["cls"] = "A"
                    res(t, "PASS", f"an evidence value that is not a transaction or Wasm: {other_hashes[full]}")
                    continue
                if not (hz and hz[0] == 200) and (full in wasm_hashes or (hz and hz[0] == 404)):
                    t["cls"] = "A2"
                    if full not in wasm_hashes:
                        res(t, "FAIL", "not a transaction on testnet and not a sha256 or wasmSha256 of the evidence")
                    elif net and not chain["wasm"].get(full):
                        res(t, "FAIL" if "error" not in chain else "INCONCLUSIVE", "no code entry on testnet" if "error" not in chain else chain["error"])
                    else:
                        res(t, "PASS", "Wasm hash in the evidence" + ("; code entry on testnet" if net else ""))
                    continue
                t["cls"] = "A"
                ev = ev_hex.get(full, [])
                if not ev:
                    res(t, "FAIL", "transaction hash not in the evidence set")
                    continue
                only_extra = all(f in extra_files for f, _ in ev)
                if not net:
                    res(t, "PASS", "in the evidence (not checked on chain)")
                    continue
                if not hz or hz[0] != 200:
                    res(t, "INCONCLUSIVE", f"Horizon: {hz[0] if hz else 'no answer'}")
                    continue
                info = hz[1]
                want = not bool(refused_words.search(t["near"])) if t.get("near") is not None else info["successful"]
                # the evidence's own word wins where it records the outcome
                for f, p in ev:
                    obj = docs[f]
                    parts = re.findall(r"[^.\[\]]+|\[\d+\]", p)
                    for part in parts[:-1]:
                        obj = obj[int(part[1:-1])] if part.startswith("[") else obj[part]
                    if isinstance(obj, dict):
                        for k in ("successful", "success", "ok"):
                            if isinstance(obj.get(k), bool) and len([x for x in obj.values() if isinstance(x, str) and full in x]) == 1:
                                want = obj[k]
                notes = []
                if info["successful"] != want:
                    notes.append(f"Horizon successful={info['successful']}, the text implies {want}")
                led_nums = [int(x.replace(",", "")) for x in re.findall(r"ledger\s+(\d[\d,]{5,})", t["ctx"], re.I)]
                if led_nums and info["ledger"] not in led_nums and len(led_nums) == 1 and len(HEX64.findall(t["ctx"])) + len(SHORTHEX.findall(t["ctx"])) <= 1:
                    notes.append(f"ledger beside it {led_nums} but Horizon says {info['ledger']}")
                if notes:
                    res(t, "FAIL", "; ".join(notes))
                elif only_extra and any(f in unsigned_extra for f, _ in ev):
                    res(t, "INCONCLUSIVE", f"backed only by {ev[0][0]} (an evidence extra awaiting its signature); Horizon ledger {info['ledger']}")
                else:
                    res(t, "PASS", f"{ev[0][0]}:{ev[0][1]}; Horizon ledger {info['ledger']}, successful={info['successful']}")
                continue
        if t["cls"] == "A3?":
            t["cls"] = "A3"
            if led and led["kind"] == "external":
                res(t, *ledger_check(t, led, docs, g0, counts))
            elif git(repo, "cat-file", "-t", tok).strip() != "commit":
                res(t, "FAIL", "no such commit")
            else:
                on = subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", tok, a.ref], capture_output=True).returncode == 0
                res(t, "PASS" if on else "FAIL", f"commit on {a.ref}" if on else f"commit not an ancestor of {a.ref}")
            continue
        if t["cls"] in ("B", "Bshort"):
            if t["cls"] == "Bshort":
                m = t.get("matches", [])
                if len(m) != 1:
                    if led and led["kind"] == "external":
                        res(t, "PASS", f"external: {led['source']}")
                    else:
                        res(t, "FAIL", f"short id matches {len(m)} evidence ids")
                    continue
                full = m[0]
            else:
                full = tok
            if not strkey_ok(full):
                res(t, "FAIL", "checksum invalid")
                continue
            if full not in ev_ids:
                if led and led["kind"] == "external":
                    res(t, "PASS", f"external: {led['source']}")
                else:
                    res(t, "FAIL", "id not in the evidence set")
                continue
            if not net:
                res(t, "PASS", "in the evidence")
                continue
            if all(f in unsigned_extra for f, _ in ev_ids[full]):
                res(t, "INCONCLUSIVE", f"backed only by {ev_ids[full][0][0]} (an evidence extra awaiting its signature)")
                continue
            if full.startswith("C"):
                ok = chain["contracts"].get(full)
                bal = chain.get("held", {}).get(full)
                if not ok and bal:
                    res(t, "PASS", f"no instance by design (an in-claim address); holds {bal} TUSDC stroops on testnet")
                    continue
                res(t, "PASS" if ok else ("INCONCLUSIVE" if "error" in chain else "FAIL"),
                    "contract instance on testnet" if ok else chain.get("error", "no contract instance on testnet"))
            else:
                c = accs.get(full)
                res(t, "PASS" if c == 200 else ("FAIL" if c == 404 else "INCONCLUSIVE"), f"Horizon account: {c}")
            continue
        if t["cls"] == "D":
            if t["iso"] in ev_dates:
                res(t, "PASS", "a date of the evidence")
            elif t["iso"] in git_dates:
                res(t, "PASS", "a commit date")
            elif day_month_in(t["iso"], incidents) or (led and led["kind"] != "not-a-claim"):
                res(t, "PASS", "docs/incidents.md" if not led else f"ledger {led['kind']}: {led['source']}")
            elif led:
                res(t, "PASS", f"not a claim: {led.get('reason', '')}")
            else:
                res(t, "FAIL", "no evidence date, commit date or incidents line")
            continue
        if t["cls"] == "E-findings":
            n = int(re.findall(r"\d+", tok)[-1]) if re.search(r"\d+", tok) else {"twenty": 20, "twenty-one": 21}[tok.split()[0].lower()]
            sys.path.insert(0, os.path.join(repo, "attack"))
            import report  # noqa: E402
            have = len(report.FINDINGS)
            md = open(os.path.join(repo, "docs", "attack-report.md")).read() if os.path.isfile(os.path.join(repo, "docs", "attack-report.md")) else ""
            in_md = len(re.findall(r"^\| F\d+ \|", md, re.M))
            if in_md != have:
                res(t, "FAIL", f"attack/report.py lists {have} findings, docs/attack-report.md {in_md}: a regenerated report would differ")
                continue
            # "F1 to F20" with F21 and F22 named in the same paragraph is right too
            para = paragraph_at(src[t["source"]], t)
            rest = [f"F{k}" for k in range(n + 1, have + 1)]
            ok = n == have or (n < have and all(re.search(rf"\b{k}\b", para) for k in rest))
            res(t, "PASS" if ok else "FAIL", f"attack/report.py lists {have} findings" + (f"; {', '.join(rest)} named beside it" if ok and rest else ""))
            continue
        if t["cls"] == "E-of":
            x, y, unit = t["x"], t["y"], t["unit"]
            if led:
                res(t, *ledger_check(t, led, docs, g0, counts))
                continue
            if unit == "testnet" and a.gate0 and os.path.isfile(os.path.join(a.gate0, "testnet.json")):
                tn = json.load(open(os.path.join(a.gate0, "testnet.json")))
                have = (sum(1 for r in tn["rows"] if r["pass"]), len(tn["rows"]))
                res(t, "PASS" if (x, y) == have else "FAIL", f"testnet rows in {a.gate0}: {have[0]} of {have[1]}")
            elif unit.startswith("row") and g0:
                ok = (x, y) == (g0[0], g0[1])
                res(t, "PASS" if ok else "FAIL", f"run on {g0[4]}: {g0[0]} of {g0[1]} rows")
            elif unit.startswith("test") and g0:
                ok = (x, y) == (g0[2], g0[3])
                res(t, "PASS" if ok else "FAIL", f"run on {g0[4]}: {g0[2]} of {g0[3]} tests")
            elif (x, y) in checks:
                res(t, "PASS", "checks object: " + checks[(x, y)][0])
            else:
                res(t, "FAIL", "no count recomputed in this run equals it (no ledger entry)")
            continue
        if t["cls"] == "C":
            if led:
                res(t, *ledger_check(t, led, docs, g0, counts))
                continue
            unit = t["unit"].lower()
            v = Decimal(t["value"])
            if re.match(r"tests?$", unit) and (g0 or counts):
                have = {g0[2] if g0 else None, counts.get("workspace"), counts.get("sdk")} - {None}
                if int(v) not in have and not counts:
                    res(t, "INCONCLUSIVE", f"recomputed so far: {sorted(have)}; no workspace or SDK count given (--counts)")
                else:
                    res(t, "PASS" if int(v) in have else "FAIL", f"recomputed test counts: {sorted(have)}")
                continue
            if re.match(r"rows?$", unit) and g0:
                res(t, "PASS" if int(v) == g0[1] else "FAIL", f"report.py rows: {g0[1]}")
                continue
            if re.match(r"(findings?|bugs?)$", unit):
                sys.path.insert(0, os.path.join(repo, "attack"))
                import report  # noqa: E402
                res(t, "PASS" if int(v) == len(report.FINDINGS) else "FAIL", f"report.py findings: {len(report.FINDINGS)}")
                continue
            if re.match(r"checks?$", unit) and any(k[1] == int(v) for k in checks):
                res(t, "PASS", "checks object of that size: " + next(p for k, p in checks.items() if k[1] == int(v))[0])
                continue
            if unit_family(t["unit"]) == "time" and t["places"] == 0:
                res(t, "FAIL", "a whole-number time needs a ledger entry (too easy to match by chance)")
                continue
            b = evidence_backs_number(t, nums)
            if b and b.split(":")[0] in unsigned_extra:
                res(t, "INCONCLUSIVE", f"backed only by {b} (an evidence extra awaiting its signature)")
            elif b:
                res(t, "PASS", "evidence " + b)
            else:
                res(t, "FAIL", "no evidence value at this precision and no ledger entry")
            continue
    unused = [e for e in ledger if not e["_used"]]
    return results, unused, chain


def paragraph_at(text, t):
    ln = int(t["where"].rsplit(":", 1)[1])
    lines = text.splitlines()
    a = b = ln - 1
    while a > 0 and lines[a - 1].strip():
        a -= 1
    while b < len(lines) - 1 and lines[b + 1].strip():
        b += 1
    return "\n".join(lines[a:b + 1])


def own_text(repo):
    parts = []
    # data the page bundles (the deployment, the recorded runs); constants in code are not claims
    for f in git(repo, "ls-files", "deployments", "site/src/data").split("\n"):
        if f and os.path.isfile(os.path.join(repo, f)) and f.endswith(".json"):
            parts.append(open(os.path.join(repo, f), errors="replace").read())
    return "\n".join(parts)


FULLMONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def day_month_in(iso, text):
    y, m, d = iso.split("-")
    return bool(re.search(rf"\b{int(d)} {FULLMONTH[int(m) - 1]}\b|\b{int(d)} {FULLMONTH[int(m) - 1][:3]}\b|{iso}", text))


def ledger_check(t, led, docs, g0, counts):
    kind = led["kind"]
    if kind == "not-a-claim":
        if t["cls"] in ("A", "A2", "B", "Bshort", "A?", "Ashort"):
            return "FAIL", "a hash or id is never not-a-claim"
        return ("PASS", "not a claim: " + led["reason"]) if led.get("reason") else ("FAIL", "not-a-claim without a reason")
    if kind == "derived":
        try:
            v = eval_derived(led["source"], docs)
        except KeyError as e:
            return "INCONCLUSIVE", f"derived {led['source']}: {e} not recomputed in this run (--gate0, --counts)"
        except Exception as e:
            return "FAIL", f"derived expression failed: {e}"
        if t["cls"] == "E-of":
            ok = tuple(int(x) for x in v) == (t["x"], t["y"])
            return ("PASS" if ok else "FAIL"), f"derived {led['source']} = {tuple(v)}" + ("" if ok else f", text says {t['x']} of {t['y']}")
        want = Decimal(t.get("value") or re.search(r"[\d.]+", t["token"].replace(",", "")).group(0))
        if t.get("unit") == "%" and led.get("percent"):
            want = want / 100
        places = t.get("places", 0) + (2 if t.get("unit") == "%" and led.get("percent") else 0)
        got = round_to(Decimal(v), places)
        return ("PASS", f"derived {led['source']} = {v}") if got == want else ("FAIL", f"derived {led['source']} = {v}, text says {want}")
    if kind == "doc":
        f, _, ln = led["source"].partition(":")
        try:
            body = open(os.path.join(a_repo, f)).read()
            # file:line, or a file and the text that holds the number ("find"), for a file whose lines move
            line = body.splitlines()[int(ln) - 1] if ln else next((l for l in body.splitlines() if led.get("find", "\0") in l), "")
        except Exception:
            return "FAIL", f"cannot read {led['source']}"
        num = t.get("value") or t["token"]
        shown = t["token"].split()[0].lstrip("$")
        if shown not in line and num not in line.replace(",", ""):
            return "FAIL", f"{led['source']} does not hold {shown}"
        test = led.get("test")
        if not test:
            return "FAIL", "doc entry without the test that pins it"
        m9 = re.fullmatch(r"r9:row(\d+)", test)
        if m9:
            lines = [json.loads(l) for l in open(os.environ["R9_OUT"])] if os.environ.get("R9_OUT") and os.path.isfile(os.environ["R9_OUT"]) else []
            mine = [l for l in lines if l["row"] == int(m9.group(1)) and l["must"]]
            if not mine:
                return "INCONCLUSIVE", f"{led['source']}; row {m9.group(1)} has no result in this run yet"
            rs = [l["result"] for l in mine if l["sub"] != "red-control"]
            if "FAIL" in rs:
                return "FAIL", f"{led['source']}, pinned by row {m9.group(1)}, which FAILs"
            if not rs or any(r != "PASS" for r in rs):
                return "INCONCLUSIVE", f"{led['source']}; row {m9.group(1)} did not run to PASS ({', '.join(sorted(set(rs))) or 'no checks'})"
            return "PASS", f"{led['source']}, pinned by row {m9.group(1)} (all PASS)"
        if not g0_results:
            return "INCONCLUSIVE", f"{led['source']}; no Gate 0 results.txt to check {test}"
        ok = f"ok {test}" in g0_results or any(l.startswith("ok ") and l.endswith("::" + test) for l in g0_results.splitlines())
        if not ok and not workspace_log:
            return "INCONCLUSIVE", f"{led['source']}; {test} is not in Gate 0 and no workspace test log was given (--counts)"
        return ("PASS", f"{led['source']}, pinned by {test} (ok in Gate 0)") if ok else ("FAIL", f"{test} not ok in Gate 0")
    if kind == "external" and led.get("rpc"):
        full = led.get("full", "")
        if not (full.startswith(t.get("prefix", t["token"])) and full.endswith(t.get("suffix", ""))):
            return "FAIL", f"ledger id {full} does not match {t['token']}"
        if not strkey_ok(full):
            return "FAIL", f"{full}: checksum invalid"
        try:
            q = json.dumps({"contracts": [full]})
            r = subprocess.run(["node", os.path.join(HERE, "chain.mjs")], input=q, capture_output=True, text=True, timeout=90,
                               env={**os.environ, "RPC_URL": led["source"]})
            ok = json.loads(r.stdout)["contracts"].get(full)
        except Exception as e:
            return "INCONCLUSIVE", f"{led['source']}: {e}"
        return ("PASS", f"{full}: contract instance on {led['source']} ({led.get('network', 'another network')})") if ok else ("FAIL", f"{full}: no instance on {led['source']}")
    if kind == "external":
        page = external_cache.get(led["source"])
        if page is None:
            page = fetch_text(led["source"]) or ""
            external_cache[led["source"]] = page
        if not page:
            return "INCONCLUSIVE", f"could not fetch {led['source']}"
        needle = led.get("find") or t["token"].split()[0].lstrip("$")
        flat = " ".join(page.split())
        return ("PASS", f"found '{needle}' in {led['source']}") if needle in flat else ("FAIL", f"'{needle}' not found in {led['source']}")
    return "FAIL", f"unknown ledger kind {kind}"


external_cache = {}
workspace_log = False
a_repo = "."
g0_results = ""


def live_state(repo, docs_canon):
    """The canonical twin holds 885.443047 TUSDC; the protected pool holds 1,000 and is frozen; health exits 0 or 10."""
    out = []
    c = docs_canon
    dep = json.load(open(os.path.join(repo, "deployments", "testnet.json")))
    tusdc = dep.get("tokens", {}).get("tusdc") or re.search(r'"tusdc":\s*"(C[A-Z2-7]{55})"', open(os.path.join(repo, "deployments", "testnet.json")).read()).group(1)
    try:
        r = rpc_lookup([], [], [[tusdc, c["twin"]["pool"]], [tusdc, c["protected"]["pool"]]])
        tw = r["balances"].get(f"{tusdc}/{c['twin']['pool']}")
        pr = r["balances"].get(f"{tusdc}/{c['protected']['pool']}")
        out.append(("live-twin", tw == c["twin"]["after"], f"twin TUSDC {tw} stroops, canonical after {c['twin']['after']}"))
        out.append(("live-protected-balance", pr == c["protected"]["after"], f"protected TUSDC {pr} stroops, canonical {c['protected']['after']}"))
    except Exception as e:
        out.append(("live-twin", None, str(e)))
    st = subprocess.run([os.path.join(repo, "cli", "bg"), "status", c["protected"]["pool"]], capture_output=True, text=True, timeout=120, cwd=repo)
    out.append(("live-protected-frozen", "FROZEN" in st.stdout, " ".join(st.stdout.split())[:240] or st.stderr.strip()[:200]))
    h = subprocess.run([os.path.join(repo, "cli", "bg"), "health"], capture_output=True, text=True, timeout=180, cwd=repo)
    out.append(("live-health", h.returncode in (0, 10), f"cli/bg health exit {h.returncode}: {(h.stdout.strip().splitlines() or [''])[-1][:160]}"))
    return out


def sdf_strip(repo, src, url_hint):
    """README, the site and the DoraHacks text: every 'SDF asks' cell is in the cited SDF post word for word; every
    'Break Glass does' cell says Partly, and docs/sdf-standards.md marks the same item Partly."""
    norm = lambda x: re.sub(r"\s+([:;,.])", r"\1", " ".join(re.sub(r"[*_`]", "", x).split())).lower().replace("\u2014", "-")
    url = SDF_URL
    page = fetch_text(url)
    if not page:
        return [("sdf-strip", None, f"could not fetch {url}")]
    flat = norm(page)
    std_rows = []
    p = os.path.join(repo, "docs", "sdf-standards.md")
    for l in (open(p).read().splitlines() if os.path.isfile(p) else []):
        c = [x.strip() for x in l.strip().strip("|").split("|")]
        if l.startswith("| **") and len(c) >= 2:
            std_rows.append((set(re.findall(r"[a-z]{4,}", norm(c[0]))), c[1]))
    out = []
    for name in ("README.md", "site/demo/index.html", "submission"):
        text = src.get(name, "")
        m = re.search(r"SDF asks \| Break Glass does, partly \|?\s*\n(.*?)(?:\n\s*\n|$)", text, re.S)
        if not m:
            out.append((f"sdf-strip-{name}", None if name == "submission" and not text else False, f"no SDF strip found in {name}"))
            continue
        probs, n = [], 0
        for r in m.group(1).splitlines():
            cells = [c.strip() for c in r.strip().strip("|").split("|")]
            if len(cells) < 2 or set(cells[0]) <= set("-: "):
                continue
            n += 1
            ask, does = cells[0], cells[1]
            if norm(ask) not in flat:
                probs.append(f"'{ask}' is not in the SDF post word for word")
            if not does.lower().startswith("partly"):
                probs.append(f"'{does[:40]}' does not start with Partly")
            words = set(re.findall(r"[a-z]{4,}", norm(ask)))
            best = max(std_rows, key=lambda x: len(x[0] & words), default=(set(), ""))
            if not best[1].lower().startswith("partly"):
                probs.append(f"docs/sdf-standards.md marks the item of '{ask}' as '{best[1]}'")
        if n != 3:
            probs.append(f"{n} rows, not 3")
        out.append((f"sdf-strip-{name}", not probs, "; ".join(probs) or f"3 rows in SDF's own words ({url}); each Partly, as docs/sdf-standards.md"))
    return out


SDF_URL = "https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices"


def main():
    global a_repo, g0_results, workspace_log
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=".")
    ap.add_argument("--submission")
    ap.add_argument("--rendered")
    ap.add_argument("--dist")
    ap.add_argument("--gate0", help="an attack run directory (results.txt, meta.json) whose counts the text states")
    ap.add_argument("--counts", help="JSON {workspace: n, sdk: n}: test counts recomputed in this run")
    ap.add_argument("--ref", default="HEAD")
    ap.add_argument("--no-net", action="store_true")
    ap.add_argument("--no-red", action="store_true")
    ap.add_argument("--no-live", action="store_true")
    a = ap.parse_args()
    repo = a_repo = os.path.abspath(a.repo)
    cfg = json.load(open(os.path.join(HERE, "claims.json")))
    if a.gate0 and os.path.isfile(os.path.join(a.gate0, "results.txt")):
        g0_results = open(os.path.join(a.gate0, "results.txt")).read()
    if a.counts and os.path.isfile(a.counts):
        # the workspace test log of this run: "test <path> ... ok" lines count as passed tests too
        log = json.load(open(a.counts)).get("log")
        if log and os.path.isfile(log):
            workspace_log = True
            g0_results += "\n" + "\n".join("ok " + m.group(1) for m in re.finditer(r"^test (\S+) \.\.\. ok$", open(log).read(), re.M))
    rows = Rows(35)
    net = not a.no_net

    if not a.no_red:
        planted = {}
        readme = open(os.path.join(repo, "README.md")).read()
        planted["README.md"] = re.sub(r"\b12\.05\b", "12.06", readme, count=1)
        if a.submission and os.path.isfile(a.submission):
            sub = open(a.submission).read()
            m = HEX64.search(sub)
            planted["submission"] = sub[:m.end() - 1] + ("0" if sub[m.end() - 1] != "0" else "1") + sub[m.end():] if m else sub
        res, _, _ = audit(repo, a, json.loads(json.dumps(cfg)), override=planted, net=net)
        caught = {k: [r for r in res if r["result"] == "FAIL" and r["source"] == k and r["token"] not in open(os.path.join(repo, "README.md")).read() + (open(a.submission).read() if a.submission else "")] for k in planted}
        ev = evid_path("r35-red.json")
        json.dump(caught, open(ev, "w"), indent=1)
        ok = all(caught[k] for k in planted)
        rows.emit("red-control", "PASS" if ok else "FAIL", ev,
                  "one digit changed in a copy of " + " and ".join(planted) + ": " + ", ".join(f"{k} {len(v)} FAIL" for k, v in caught.items()))

    results, unused, chain = audit(repo, a, cfg, net=net)
    ev = evid_path("r35-tokens.json")
    json.dump([{"class": r["cls"], "token": r["token"], "where": r["where"], "ok": r["result"] == "PASS", "result": r["result"], "note": r["note"]} for r in results], open(ev, "w"), indent=1)
    by = {}
    for r in results:
        k = {"A": "A", "A2": "A2", "A3": "A3", "B": "B", "Bshort": "B", "C": "C", "D": "D"}.get(r["cls"], "E")
        by.setdefault(k, []).append(r)
    for k in ("A", "A2", "A3", "B", "C", "D", "E"):
        rs = by.get(k, [])
        bad = [r for r in rs if r["result"] == "FAIL"]
        inc = [r for r in rs if r["result"] == "INCONCLUSIVE"]
        note = f"{len(rs)} tokens, {len(bad)} FAIL, {len(inc)} INCONCLUSIVE"
        if bad:
            note += ": " + "; ".join(f"{r['where']} '{r['token']}' ({r['note']})" for r in bad[:10]) + (" ..." if len(bad) > 10 else "")
        elif inc:
            note += ": " + "; ".join(f"{r['where']} '{r['token']}' ({r['note']})" for r in inc[:5])
        rows.emit("class-" + k, "FAIL" if bad else ("INCONCLUSIVE" if inc else "PASS"), ev, note)
    rows.emit("ledger-unused", "PASS" if not unused else "FAIL", os.path.join(HERE, "claims.json"),
              f"{len(cfg.get('ledger', []))} entries, {len(unused)} unused" + (": " + "; ".join(f"{e['where']} '{e['token']}'" for e in unused[:10]) if unused else ""))
    if net and not a.no_live:
        _, docs = load_evidence(repo, [])
        for sub, ok, note in live_state(repo, docs["deployments/canonical.json"]):
            rows.emit(sub, "PASS" if ok else ("INCONCLUSIVE" if ok is None else "FAIL"), ev, note)
        for sub, ok, note in sdf_strip(repo, read_sources(repo, a), None):
            rows.emit(sub, "PASS" if ok else ("INCONCLUSIVE" if ok is None else "FAIL"), ev, note)
    if not a.gate0:
        rows.emit("gate0-counts", "INCONCLUSIVE", "", "no Gate 0 run directory given: counts checked against report.py only")
    rows.exit()


if __name__ == "__main__":
    main()
