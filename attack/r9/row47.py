#!/usr/bin/env python3
"""Row 47 (run 9): `protect` state file misuse.

Runs attack/r9/sdk/protect_state.test.ts three times and writes one line per test to $R9_OUT:
  red-old      against the SDK and CLI built from the commit before the fix (RED_BASE, default the parent of
               55aba03): the cases the fix is for must fail there;
  red-planted  against this checkout's build with five checks taken out (the key check, the dry-run check, the
               role-held skip, the verifier's code hash; see planted.diff): the cases that held before the fix
               must fail there;
  real         against this checkout's build (sdk/dist): every test must pass.
A test is PASS only if it passes on the real build and fails on at least one red build; passing with no red
failure is INCONCLUSIVE (the test could not fail). With --testnet it then runs attack/r9/protect_state.ts (cases 3,
4 and 9 on a throwaway vault, the pre-fix CLI as the on-chain red control), which writes its own lines.

Usage: attack/r9/row47.py [--testnet]   (needs sdk/dist built: cd sdk && npm run build)
"""
import os
import re
import shutil
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from r9lib import Rows, evid_dir, redact  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../.."))
TEST = os.path.join(HERE, "sdk/protect_state.test.ts")
SCRATCH = os.environ.get("R47_SCRATCH", "/data/scratch/hackathons/bg-r9k")
RED_BASE = os.environ.get("RED_BASE", "55aba03^")


def sh(*a, **k):
    return subprocess.run(a, check=True, capture_output=True, text=True, **k).stdout


def build_old(dest):
    """The SDK and CLI from RED_BASE, built into dest (node_modules linked from this checkout)."""
    rev = sh("git", "-C", ROOT, "rev-parse", RED_BASE).strip()
    if os.path.exists(os.path.join(dest, "COMMIT")) and open(os.path.join(dest, "COMMIT")).read().strip() == rev:
        return rev
    shutil.rmtree(dest, ignore_errors=True)
    os.makedirs(dest)
    tar = subprocess.run(["git", "-C", ROOT, "archive", rev, "sdk/src", "sdk/test", "sdk/tsconfig.json", "sdk/package.json", "cli", "scripts", "deployments"], check=True, capture_output=True).stdout
    subprocess.run(["tar", "-x", "-C", dest], input=tar, check=True)
    os.symlink(os.path.join(ROOT, "sdk/node_modules"), os.path.join(dest, "sdk/node_modules"))
    subprocess.run(["npx", "tsc", "-p", "tsconfig.json"], cwd=os.path.join(dest, "sdk"), check=True, capture_output=True)
    open(os.path.join(dest, "COMMIT"), "w").write(rev + "\n")
    return rev


PLANTS = [
    (r"if \(protocol !== expect\.protocol\)", "if (false)"),
    (r"if \(status === \"dry-run\"\)", "if (false)"),
    (r"if \(r0\.protocol !== me\)", "if (false)"),
    (r"if \(holds\)\n", "if (false)\n"),
    (r"wasmHash: hexToBytes\(wasm\)", 'wasmHash: hexToBytes("bb".repeat(32))'),
]


def build_planted(dest):
    """This checkout's dist with the PLANTS applied to protect.js; the diff goes to the evidence folder."""
    shutil.rmtree(dest, ignore_errors=True)
    os.makedirs(dest)
    shutil.copytree(os.path.join(ROOT, "sdk/dist"), os.path.join(dest, "dist"), symlinks=True)
    os.symlink(os.path.join(ROOT, "sdk/node_modules"), os.path.join(dest, "node_modules"))
    f = os.path.join(dest, "dist/sdk/src/node/protect.js")
    s = orig = open(f).read()
    for a, b in PLANTS:
        n = len(re.findall(a, s))
        if n != 1:
            raise SystemExit(f"row 47: plant {a!r} matched {n} times in protect.js")
        s = re.sub(a, b, s)
    open(f, "w").write(s)
    open(f + ".orig", "w").write(orig)
    diff = subprocess.run(["diff", "-u", f + ".orig", f], capture_output=True, text=True).stdout
    return diff


def run(dist, log):
    env = {**os.environ, "BG_SDK_DIST": dist, "R9_SCRATCH": os.path.join(SCRATCH, "work")}
    p = subprocess.run(["node", "--test", "--test-reporter=tap", TEST], cwd=ROOT, env=env, capture_output=True, text=True, timeout=1800)
    open(log, "w").write(redact(p.stdout + p.stderr))
    res = {}
    for m in re.finditer(r"^(not ok|ok) \d+ - (.+)$", p.stdout, re.M):
        res[m.group(2).strip()] = m.group(1) == "ok"
    return res


def main():
    rows = Rows(47)
    ev = evid_dir()
    commit = sh("git", "-C", ROOT, "rev-parse", "--short", "HEAD").strip()
    old = os.path.join(SCRATCH, "red-old")
    rev = build_old(old)
    diff = build_planted(os.path.join(SCRATCH, "red-planted"))
    open(os.path.join(ev, "row47-planted.diff"), "w").write(redact(diff))
    logs = {k: os.path.join(ev, f"row47-{k}.tap") for k in ("red-old", "red-planted", "real")}
    r_old = run(os.path.join(old, "sdk/dist"), logs["red-old"])
    r_pl = run(os.path.join(SCRATCH, "red-planted/dist"), logs["red-planted"])
    r_real = run(os.path.join(ROOT, "sdk/dist"), logs["real"])
    if not r_real:
        rows.emit("offline", "FAIL", "row47-real.tap", "the test file did not run")
    for name, ok in r_real.items():
        m = re.match(r"(CLI )?case (\d+)([a-z]?)", name)
        sub = ("cli-" if m and m.group(1) else "") + (f"case{m.group(2)}{m.group(3)}" if m else re.sub(r"\W+", "-", name)[:30])
        red = [k for k, r in (("before-fix " + rev[:7], r_old), ("planted", r_pl)) if r.get(name) is False]
        ev_files = "row47-real.tap, row47-red-old.tap, row47-red-planted.tap"
        if not ok:
            rows.emit(sub, "FAIL", ev_files, f"{name} (commit {commit})")
        elif not red:
            rows.emit(sub, "INCONCLUSIVE", ev_files, f"{name}: passes, but no red build made it fail")
        else:
            rows.emit(sub, "PASS", ev_files, f"{name}; red: fails on {' and '.join(red)}; commit {commit}")
    if "--testnet" in sys.argv:
        cli = os.path.join(old, "sdk/dist/cli/src/bg.js")
        p = subprocess.run(["node", os.path.join(HERE, "protect_state.ts"), "--red-cli", cli], cwd=ROOT, env={**os.environ, "R9_EVID": ev}, text=True, capture_output=True, timeout=1800)
        open(os.path.join(ev, "row47-testnet.log"), "w").write(redact(p.stdout + p.stderr))
        if p.returncode != 0:
            rows.emit("testnet", "INCONCLUSIVE", "row47-testnet.log", f"exit {p.returncode}")
    rows.exit()


if __name__ == "__main__":
    main()
