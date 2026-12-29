#!/usr/bin/env python3
"""Row 44: write site/tests/fixtures-hostile/canonical.json, the recorded run with hostile strings in every field
the page shows or links (explorer, every hash, date, time, steal.error, commit, pool ids, the claimed event's
fields), from tests/fixtures/canonical.json. The numbers stay valid, so the page reads the file and shows it.

    python3 attack/r9/hostile_fixture.py [--check]    (--check: exit 1 if the committed file differs)
"""
import json, pathlib, sys

root = pathlib.Path(__file__).resolve().parents[2]
src = root / "site/tests/fixtures/canonical.json"
dst = root / "site/tests/fixtures-hostile/canonical.json"

IMG = '<img src=x onerror="window.__pwned=1">'
SCRIPT = '"><script>window.__pwned=2</script>'
JS = "javascript:window.__pwned=3//"
RTL = "\u202eevil\u202c"
LONG = "L" * 5000
ALL = IMG + SCRIPT + JS + RTL


def hostile(raw):
    r = json.loads(json.dumps(raw))
    r["explorer"] = JS
    r["date"] = IMG + "2026-12-25"
    r["time"] = ALL + LONG
    r["commit"] = SCRIPT + "385ed054"
    r["registry"] = IMG
    r["pair"]["protected"] = IMG
    r["pair"]["twin"] = JS
    r["twin"]["pool"] = JS
    r["twin"]["tx"] = JS + IMG
    r["twin"]["url"] = JS
    r["protected"]["pool"] = IMG
    c = r["claim"]
    c["tx"] = IMG
    c["armTx"] = SCRIPT
    c["url"] = c["armUrl"] = JS
    c["text"] = ALL
    for ev in (c["event"], r["events"]["claimed"]):
        ev["contract"] = SCRIPT
        ev["pool"] = IMG
        ev["payee"] = JS
        ev["kind"] = ALL
        ev["info"]["name"] = IMG
        ev["info"]["text"] = ALL + LONG
    r["events"]["disarmed"]["reason"] = ALL
    s = r["steal"]
    s["tx"] = JS
    s["url"] = JS
    s["error"] = ALL + " Error(Contract, #14) " + LONG
    s["detail"] = ALL
    r["hashes"] = {k: (JS if i % 2 else IMG) for i, k in enumerate(r.get("hashes", {}))}
    r["about"] = "Row 44 (run 9): hostile strings in every shown or linked field; numbers from tests/fixtures/canonical.json."
    return r


text = json.dumps(hostile(json.loads(src.read_text())), indent=2, ensure_ascii=False) + "\n"
if "--check" in sys.argv:
    sys.exit(0 if dst.exists() and dst.read_text() == text else 1)
dst.write_text(text)
print(f"wrote {dst.relative_to(root)} ({len(text)} bytes)")
