"""Shared helpers for the run-9 judge-path rows (attack/r9/*.py, and emit.sh for the shell rows).

A row writes one JSON line per check to $R9_OUT (stdout when unset):
  {"row": 35, "sub": "readme", "must": true, "result": "PASS", "evidence": "<file>", "note": "..."}
result is PASS, FAIL, INCONCLUSIVE or SKIP. $R9_EVID is the folder for evidence files (logs, dumps);
attack/r9/run.sh sets both. A row's exit status is 1 if any must-pass check failed, else 0.
"""
import json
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
