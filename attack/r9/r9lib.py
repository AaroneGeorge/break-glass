"""Shared helpers for the run-9 judge-path rows (attack/r9/*.py, and emit.sh for the shell rows).

A row writes one JSON line per check to $R9_OUT (stdout when unset):
  {"row": 35, "sub": "readme", "must": true, "result": "PASS", "evidence": "<file>", "note": "..."}
result is PASS, FAIL, INCONCLUSIVE or SKIP. $R9_EVID is the folder for evidence files (logs, dumps);
attack/r9/run.sh sets both. A row's exit status is 1 if any must-pass check failed, else 0.
"""
import json
import re
import os
import subprocess
import sys

RESULTS = ("PASS", "FAIL", "INCONCLUSIVE", "SKIP")


def evid_dir():
    d = os.environ.get("R9_EVID") or os.path.join(os.getcwd(), "target", "r9")
    os.makedirs(d, exist_ok=True)
    return d


def evid_path(name):
    return os.path.join(evid_dir(), name)


class Rows:
    """Collects a row's checks and writes them as JSON lines."""

    def __init__(self, row, must=True):
        self.row = row
        self.must = must
        self.failed = False
        self.lines = []

    def emit(self, sub, result, evidence="", note="", must=None):
        assert result in RESULTS, result
        must = self.must if must is None else must
        line = {"row": self.row, "sub": sub, "must": must, "result": result, "evidence": evidence, "note": note}
        self.lines.append(line)
        if result == "FAIL" and must:
            self.failed = True
        out = os.environ.get("R9_OUT")
        text = json.dumps(line, ensure_ascii=False)
        if out:
            with open(out, "a") as f:
                f.write(text + "\n")
        print(f"   row {self.row} {sub}: {result}" + (f" ({note})" if note else ""), file=sys.stderr)
        return line

    def exit(self):
        sys.exit(1 if self.failed else 0)


def git(repo, *args):
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True).stdout


def tracked(repo):
    return set(git(repo, "ls-files", "-z").split("\0")) - {""}


def redact(s):
    """Keep evidence files free of local paths."""
    home = os.path.expanduser("~")
    return s.replace(home, "~")


RED_CONTROLS = "attack/r9/evidence/red-controls.json"


def red_controls(repo, commit, record=None):
    """{row: [(entry, spec_unchanged)]} from attack/r9/evidence/red-controls.json: red controls that are on record
    there and not as a red-control line of the run. An entry stands only while `git rev-parse <commit>:<spec>` is
    its spec_blob, `commit` being the commit the row ran on. The file is read at `record` when given (the report
    passes HEAD, so a control written down after the run counts for it), else at `commit`."""
    p = None
    for rev in ([record] if record else []) + [commit]:
        p = subprocess.run(["git", "-C", repo, "show", f"{rev}:{RED_CONTROLS}"], capture_output=True, text=True)
        if p.returncode == 0:
            break
    if p is None or p.returncode != 0:
        return {}
    out = {}
    for e in json.loads(p.stdout).get("controls", []):
        blob = git(repo, "rev-parse", "--verify", "-q", f"{commit}:{e['spec']}").strip()
        out.setdefault(int(e["row"]), []).append((e, bool(blob) and blob == e["spec_blob"]))
    return out


def row_verdict(ls, recorded=()):
    """(result, reason) of one row from its r9.json lines and its red-controls.json entries.

    FAIL if a counted check failed; SKIP if every counted check was skipped; INCONCLUSIVE if one was inconclusive,
    if one was skipped while others ran (a skipped check is not a pass), if a recorded red control's spec changed
    since it was run, or if no red control is on record (a red-control line, a red result in each check's note, or
    an entry in red-controls.json). Counted checks: the must-pass checks, or every check of a nice-to-have row."""
    checks = [x for x in ls if x["sub"] != "red-control"]
    reds = [x["result"] for x in ls if x["sub"] == "red-control"]
    res = [x["result"] for x in checks if x["must"]] or [x["result"] for x in checks]
    ran = [x for x in checks if x["result"] != "SKIP"]
    inline = bool(ran) and all(re.search(r"\bred\b|red control", x["note"], re.I) for x in ran)
    if "FAIL" in res:
        return "FAIL", ""
    if res and all(r == "SKIP" for r in res):
        return "SKIP", ""
    if "INCONCLUSIVE" in res:
        return "INCONCLUSIVE", ""
    if "SKIP" in res:
        return "INCONCLUSIVE", f"{res.count('SKIP')} check(s) skipped"
    stale = [e["sub"] for e, ok in recorded if not ok]
    if stale:
        return "INCONCLUSIVE", f"the spec changed since its red control ({', '.join(stale)})"
    if not ((reds and all(r == "PASS" for r in reds)) or inline or recorded):
        return "INCONCLUSIVE", "no red control on record"
    return "PASS", ""


def red_label(ls, recorded=()):
    """How the row's red control is on record, for the summary and the report."""
    checks = [x for x in ls if x["sub"] != "red-control"]
    ran = [x for x in checks if x["result"] != "SKIP"]
    parts = ["/".join(x["result"] for x in ls if x["sub"] == "red-control")]
    if bool(ran) and all(re.search(r"\bred\b|red control", x["note"], re.I) for x in ran):
        parts.append("in each check")
    if recorded:
        parts.append("recorded " + ", ".join(e["sub"] + ("" if ok else " (spec changed)") for e, ok in recorded))
    return "; ".join(p for p in parts if p) or "none on record"
