#!/usr/bin/env bash
# Row 46, doomed reveal guard: the stubbed SDK checks (attack/r9/sdk/refuse.test.ts), their red control (the same
# tests against copies of the built SDK with a planted violation), and the testnet run (attack/r9/doomed_reveal.ts).
# Writes one JSON line per check to $R9_OUT (stdout when unset) and evidence to $R9_EVID. Exit 1 if a must-pass
# check failed.
#
# Usage: attack/r9/row46.sh [--no-testnet] [--testnet-json FILE]
#   --testnet-json  read a finished doomed_reveal.ts result instead of running it (a testnet run takes ~10 min
#                   and spends a few transactions of fresh Friendbot keys)
# Needs sdk/dist built (npm --prefix sdk run build).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
EVID=${R9_EVID:-/data/scratch/hackathons/bg-r9k/row46}
mkdir -p "$EVID"
export R9_EVID=$EVID
DIST=${BG_SDK_DIST:-$ROOT/sdk/dist}
testnet=1
tjson=""
while [ $# -gt 0 ]; do
  case $1 in
    --no-testnet) testnet=0 ;;
    --testnet-json) tjson=$2; shift ;;
    *) echo "row46.sh: unknown $1" >&2; exit 2 ;;
  esac
  shift
done
failed=0
emit() {
  [ "$3" = FAIL ] && [ "$2" = true ] && failed=1
  "$ROOT/attack/r9/emit.sh" 46 "$@"
}

# ---- red control: copies of the built SDK with one planted violation each (never in the repository)
plant=$EVID/planted
rm -rf "$plant" && mkdir -p "$plant"
ln -sfn "$ROOT/sdk/node_modules" "$plant/node_modules"
c=sdk/src/client.js
for p in novet alwaysrefuse simerr truthy; do cp -r "$DIST" "$plant/$p"; done
VET='return force === true ? undefined : (v) => claimVerdict(decodeOutcome(v), kind);'
# novet: the claim helpers skip the verdict (and the sealed probe): every doomed claim is sent.
sed -i "s/$VET/return undefined;/; s/if (opts.force !== true) {/if (false) {/" "$plant/novet/$c"
# alwaysrefuse: every claim is refused, forced or paying: the controls must catch it.
sed -i "s/$VET/return (v) => ({ ...claimVerdict(decodeOutcome(v), kind), send: false, reason: \"refused: the simulated outcome is NotPaid(planted)\" });/" "$plant/alwaysrefuse/$c"
# truthy: force and allowPinChange read as truthy (the code before F22): "false", "true", 1 and {} force.
sed -i 's/force === true ? undefined/force ? undefined/; s/if (opts.force !== true) {/if (!opts.force) {/; s/if (allow === true)/if (allow)/' "$plant/truthy/$c"
# simerr: a simulation error comes back as a refusal.
python3 - "$plant/simerr/$c" <<'EOF'
import sys
p = sys.argv[1]; s = open(p).read()
old = "if (rpc.Api.isSimulationError(sim))\n            return { ok: false, error: errorText(sim.error), errorCode: parseError(sim.error)?.code, t0 };"
assert old in s, "simerr: pattern not found"
s = s.replace(old, old.replace("code, t0 }", "code, refused: { send: false, kind: \"armed\", reason: \"planted\" }, t0 }"), 1)
open(p, "w").write(s)
EOF
for p in novet alwaysrefuse simerr truthy; do
  cmp -s "$DIST/$c" "$plant/$p/$c" && { echo "row46.sh: plant $p did not apply" >&2; exit 1; }
  (cd "$ROOT" && BG_SDK_DIST="$plant/$p" node --test --test-reporter=tap attack/r9/sdk/refuse.test.ts >"$EVID/stub-planted-$p.tap" 2>&1) || true
done
(cd "$ROOT" && BG_SDK_DIST="$DIST" node --test --test-reporter=tap attack/r9/sdk/refuse.test.ts >"$EVID/stub-real.tap" 2>&1) || true

python3 - "$EVID" <<'EOF' >"$EVID/stub-lines.tsv"
import re, sys
ev = sys.argv[1]
def tap(name):
    res = {}
    for line in open(f"{ev}/{name}.tap"):
        m = re.match(r"^(not ok|ok) \d+ - (.*)$", line.rstrip())
        if m: res[m.group(2)] = m.group(1) == "ok"
    return res
real, plants = tap("stub-real"), {p: tap(f"stub-planted-{p}") for p in ("novet", "alwaysrefuse", "simerr", "truthy")}
groups = {
    "sdk-stub-not-forced": lambda n: ("force absent" in n or "force false" in n or "force undefined" in n or "force 0" in n),
    "sdk-stub-force-string-false": lambda n: 'force "false"' in n,
    "sdk-stub-force-not-boolean-true": lambda n: ('force "true"' in n or "force 1" in n or "force {}" in n),
    "sdk-stub-allow-pin-change-not-boolean-true": lambda n: n.startswith("allowPinChange: only"),
    "sdk-stub-simulation-error": lambda n: n.startswith("a simulation that errors"),
    "sdk-stub-control-force": lambda n: n.startswith("control: force true"),
    "sdk-stub-control-pay-1007": lambda n: n.startswith("control: a paying reveal"),
}
for sub, f in groups.items():
    names = [n for n in real if f(n)]
    ok = bool(names) and all(real[n] for n in names)
    # red control: some plant makes every test of the group fail
    red = bool(names) and all(any(not plants[p].get(n, True) for p in plants) for n in names)
    failed = [n for n in names if not real[n]]
    note = f"{sum(real[n] for n in names)} of {len(names)} tests pass on the built SDK; red control: {'each fails under a planted violation' if red else 'NOT every test fails under a plant'}"
    if failed: note += f"; failing: {failed[0]}" + (f" (+{len(failed)-1})" if len(failed) > 1 else "")
    res = "PASS" if ok and red else ("FAIL" if not ok else "INCONCLUSIVE")
    print("\t".join([sub, res, f"{ev}/stub-real.tap", note]))
EOF
while IFS=$'\t' read -r sub res file note; do emit "$sub" true "$res" "$file" "$note"; done <"$EVID/stub-lines.tsv"

# ---- testnet
if [ -z "$tjson" ] && [ $testnet = 1 ]; then
  (cd "$ROOT" && BG_SDK_DIST="$DIST" node attack/r9/doomed_reveal.ts >"$EVID/testnet.log" 2>&1) || true
  tjson=$EVID/row46-testnet.json
fi
if [ -n "$tjson" ]; then
  if [ ! -f "$tjson" ]; then
    emit testnet true INCONCLUSIVE "$EVID/testnet.log" "the testnet run did not finish (see the log)"
  else
    python3 - "$tjson" "$ROOT" <<'EOF' >"$EVID/testnet-lines.tsv"
import json, re, sys
f, root = sys.argv[1], sys.argv[2]
j = json.load(open(f))
for a in j["attempts"]:
    note = f"exit {a.get('exit', '-')}, seq {a['seqBefore']} -> {a['seqAfter']}, arm {'open' if a['armOpen'] else 'GONE'}" + (f"; {a['note']}" if a.get("note") else "")
    print("\t".join([f"testnet-{a['sub']}", "PASS" if a["pass"] else "FAIL", f, note]))
s = j["stringFalse"]
print("\t".join(["testnet-sdk-claimArmed-force-string-false", "FAIL" if s["sent"] else "PASS", f, f"force \"false\": {'SENT' if s['sent'] else 'not sent'}, seq {s['seqBefore']} -> {s['seqAfter']}, tx {s.get('hash')}, code {s.get('code')}, {s.get('disarmed')}"]))
fc = j["force"]
print("\t".join(["testnet-control-force", "PASS" if fc.get("pass") else "FAIL", f, f"--force sent tx {fc.get('tx')}: NotPaid({fc.get('code')}), arm {fc.get('disarmed')}, bond {fc.get('bond')}"]))
gap = fc.get("ledgersBetweenSimulationAndInclusion")
tm = open(f"{root}/docs/threat-model.md").read()
says = bool(re.search(r"between (the )?(simulation|simulating)[^.]{0,80}(ledger|lands|included)", tm, re.I))
print("\t".join(["stated-limit-sim-to-ledger", "PASS" if says and gap is not None else "FAIL", f, f"measured once: {gap} ledger(s) between the reveal's simulation and its ledger; docs/threat-model.md {'says' if says else 'does NOT say'} that a change in that window is not caught"]))
EOF
    while IFS=$'\t' read -r sub res file note; do emit "$sub" true "$res" "$file" "$note"; done <"$EVID/testnet-lines.tsv"
  fi
fi
exit $failed
