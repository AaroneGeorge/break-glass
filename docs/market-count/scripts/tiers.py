#!/usr/bin/env python3
"""Final tiers for the Break Glass market count, from the files analyze.py and roles.py wrote.

Usage: python3 -I tiers.py <raw_dir>
Writes <raw_dir>/tiers.json and <raw_dir>/tier_contracts.csv and prints a summary.

Tier 1  exact interface the shipped Guards read, no code change on either side:
   comet   set_freeze_status(bool) + get_controller() -> address + set_controller
   pauser  pauser() -> address + pause(address) + unpause(address)
   ozrole  has_role(address, symbol) -> option<u32> + grant_role + pause(address) + unpause(address)
Tier 1b pause + unpause + a zero-argument address getter named like a narrow role (*pauser*, *guardian*) other
        than `pauser`: the getter Guard takes the getter's name as configuration; the meaning is NOT verified
Tier 2  pause + unpause + a has_role/grant_role view with another signature (bool, enum or string role, ...)
Tier 3  pause + unpause, no such getter and no has_role view on the contract (gate is an owner, an admin,
        or a role kept in another contract)
"""
import csv
import json
import os
import re
import sys
from collections import Counter, defaultdict

raw = sys.argv[1]
wasm = {}
for l in open(os.path.join(raw, "pause_surface_wasm.jsonl")):
    r = json.loads(l)
    wasm[r["wasm"]] = r


def args(sig):
    m = re.match(r"\((.*)\) -> (.*)$", sig)
    ins = [a.split(": ")[1] for a in m.group(1).split(", ")] if m.group(1) else []
    return ins, m.group(2)


def tier(r):
    f = set(r["functions"])
    s = r["signatures"]
    if {"set_freeze_status", "get_controller", "set_controller"} <= f:
        if args(s["set_freeze_status"]) == (["bool"], "()") and args(s["get_controller"]) == ([], "address"):
            return "1-comet"
    if not {"pause", "unpause"} <= f:
        return None
    one_addr = "pause" in s and "unpause" in s and args(s["pause"])[0] == ["address"] and args(s["unpause"])[0] == ["address"]
    if "pauser" in f and "pauser" in s and args(s["pauser"]) == ([], "address") and one_addr:
        return "1-pauser"
    if {"has_role", "grant_role"} <= f:
        if one_addr and "has_role" in s and args(s["has_role"]) == (["address", "symbol"], "option<u32>"):
            return "1-ozrole"
        return "2-role-other-signature"
    for fn, sig in s.items():
        if ("pauser" in fn or "guardian" in fn) and args(sig) == ([], "address"):
            return "1b-getter-other-name"
    return "3-pause-no-readable-role"


tiers = {h: tier(r) for h, r in wasm.items()}
inst = defaultdict(list)
for row in csv.DictReader(open(os.path.join(raw, "pause_surface_instances.csv"))):
    inst[row["wasm"]].append(row)

summary = {}
rows = []
for t in ("1-comet", "1-pauser", "1-ozrole", "1b-getter-other-name", "2-role-other-signature", "3-pause-no-readable-role"):
    hs = [h for h, x in tiers.items() if x == t]
    cs = [(h, c) for h in hs for c in inst.get(h, [])]
    summary[t] = {
        "wasm_hashes_live": len(hs),
        "wasm_hashes_with_instances": sum(1 for h in hs if inst.get(h)),
        "contracts": len(cs),
        "contracts_ttl_not_expired": sum(1 for h, c in cs if c["ttl_not_expired"] == "True"),
        "contracts_vault_like": sum(1 for h, c in cs if wasm[h]["vault_like"]),
        "contracts_token_like_not_vault": sum(1 for h, c in cs if wasm[h]["token_like"] and not wasm[h]["vault_like"]),
        "contracts_with_upgrade_fn": sum(1 for h, c in cs if "upgrade" in wasm[h]["functions"]),
    }
    for h, c in cs:
        rows.append({"tier": t, "contract": c["contract"], "wasm": h, "vault_like": wasm[h]["vault_like"],
                     "token_like": wasm[h]["token_like"], "has_upgrade": "upgrade" in wasm[h]["functions"],
                     "last_modified_ledger": c["last_modified_ledger"], "live_until_ledger": c["live_until_ledger"],
                     "ttl_not_expired": c["ttl_not_expired"]})
t1 = [r for r in rows if r["tier"].startswith("1-")]
summary["tier1_total"] = {"contracts": len(t1),
                          "contracts_ttl_not_expired": sum(1 for r in t1 if r["ttl_not_expired"] == "True"),
                          "contracts_vault_like": sum(1 for r in t1 if r["vault_like"])}
t12 = [r for r in rows if r["tier"][0] in "12"]  # includes 1b
summary["tier1_plus_tier2_total"] = {"contracts": len(t12),
                                     "contracts_ttl_not_expired": sum(1 for r in t12 if r["ttl_not_expired"] == "True"),
                                     "contracts_vault_like": sum(1 for r in t12 if r["vault_like"])}
summary["all_tiers_total"] = {"contracts": len(rows),
                              "contracts_ttl_not_expired": sum(1 for r in rows if r["ttl_not_expired"] == "True"),
                              "contracts_vault_like": sum(1 for r in rows if r["vault_like"])}
json.dump(summary, open(os.path.join(raw, "tiers.json"), "w"), indent=1)
with open(os.path.join(raw, "tier_contracts.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
    w.writeheader()
    w.writerows(rows)
print(json.dumps(summary, indent=1))
