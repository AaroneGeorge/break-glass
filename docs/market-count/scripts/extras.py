#!/usr/bin/env python3
"""Extra checks for the report:
  1. the same shape test on ARCHIVED contracts (hot archive bucket list), for context;
  2. tier 1 detail: Comet controller status, OZ-role contracts with a pause-named role on chain;
  3. a cross-check of every tier 1 contract against a public Stellar RPC (getLedgerEntries, read-only).

Usage: python3 -I extras.py <has.json> <scan_dir> <raw_dir> [rpc_url]
"""
import base64
import csv
import json
import os
import pickle
import re
import subprocess
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xdrlib_min as X  # noqa: E402

has_path, scan_dir, raw = sys.argv[1:4]
rpc = sys.argv[4] if len(sys.argv) > 4 else "https://mainnet.sorobanrpc.com"
has = json.load(open(has_path))
out = {}

# ---------- 1. hot archive ----------
def load(kind, name):
    codes, insts = {}, {}
    for level, l in enumerate(has[name]):
        for which in ("curr", "snap"):
            if set(l[which]) == {"0"}:
                continue
            d = pickle.load(open(os.path.join(scan_dir, f"{kind}-{level:02d}-{which}.pkl"), "rb"))
            for h in d["dead_code"]:
                codes.setdefault(h, None)
            for h, lm, code in d["codes"]:
                codes.setdefault(h, code)
            for c in d["dead_inst"]:
                insts.setdefault(c, None)
            for c, lm, et, wh, rawrec in d["insts"]:
                insts.setdefault(c, (et, wh))
    return {k: v for k, v in codes.items() if v is not None}, {k: v for k, v in insts.items() if v is not None}


live_codes, live_insts = load("live", "currentBuckets")
hot_codes, hot_insts = load("hot", "hotArchiveBuckets")
allcodes = dict(hot_codes)
allcodes.update(live_codes)


def names_of(code):
    try:
        exports, custom = X.wasm_sections(code)
        spec = X.spec_functions(custom["contractspecv0"]) if "contractspecv0" in custom else None
    except Exception:
        return set(), None
    ex = {x for x in exports if x not in ("_", "__data_end", "__heap_base")}
    if spec is None:
        return ex, None
    return (set(spec) & ex) or set(spec), spec


cache = {}
arch = Counter()
for c, (et, wh) in hot_insts.items():
    if c in live_insts:
        arch["also_in_live_state(restored)"] += 1
        continue
    if et == 1:
        arch["stellar_asset"] += 1
        continue
    arch["wasm_instances"] += 1
    if wh not in allcodes:
        arch["code_not_found"] += 1
        continue
    if wh not in cache:
        cache[wh] = names_of(allcodes[wh])[0]
    n = cache[wh]
    if {"set_freeze_status", "get_controller", "set_controller"} <= n:
        arch["comet_shape"] += 1
    if {"pause", "unpause"} <= n:
        arch["pause_and_unpause"] += 1
        if {"has_role", "grant_role"} <= n:
            arch["pause_and_unpause_with_has_role"] += 1
        if "pauser" in n:
            arch["pause_and_unpause_with_pauser_getter"] += 1
out["archived_contracts_hot_archive"] = dict(arch)

# ---------- 2. tier 1 detail ----------
lay = {}
for l in open(os.path.join(raw, "storage_layout.jsonl")):
    r = json.loads(l)
    lay[r["contract"]] = r
acc = json.load(open(os.path.join(raw, "accounts.json")))
wasm = {}
for l in open(os.path.join(raw, "pause_surface_wasm.jsonl")):
    r = json.loads(l)
    wasm[r["wasm"]] = r
tiers = list(csv.DictReader(open(os.path.join(raw, "tier_contracts.csv"))))


def label(L, w):
    s = json.dumps(L["instance"]["storage"])
    m = re.search(r'":name", "([^"]*)"', s) or re.search(r'\[\[":Name"\], "([^"]*)"', s)
    if m:
        return m.group(1)
    f = set(w["functions"])
    if {"lz_receive", "oapp_version", "oft_type"} <= f:
        return "LayerZero OFT endpoint (%s)" % (w["meta"].get("bldopt", "").replace("--package=", "") or "oft")
    return ""


detail = []
comet = Counter()
ozrole = Counter()
for t in tiers:
    if not t["tier"].startswith("1-"):
        continue
    L = lay[t["contract"]]
    w = wasm[t["wasm"]]
    row = {"tier": t["tier"], "contract": t["contract"], "wasm": t["wasm"], "label": label(L, w),
           "balance_entries": L["key_variants"].get("P::Balance", 0), "storage_entries": L["entries"],
           "has_upgrade": t["has_upgrade"]}
    if t["tier"] == "1-comet":
        st = {json.dumps(k): v for k, v in L["instance"]["storage"]}
        ctrl = st.get('[":Controller"]')
        row["controller"] = ctrl
        row["frozen_now"] = bool(st.get('[":Freeze"]', False))
        if ctrl.startswith("C"):
            row["controller_status"] = "contract (smart account), not checked further"
            comet["controller_is_contract"] += 1
        elif ctrl not in acc:
            row["controller_status"] = "account not in live state"
            comet["controller_cannot_sign"] += 1
        elif acc[ctrl]["can_reach_medium_threshold"]:
            row["controller_status"] = "account can sign (master weight %d, medium threshold %d)" % (
                acc[ctrl]["master_weight"], acc[ctrl]["med"])
            comet["controller_account_can_sign"] += 1
        else:
            row["controller_status"] = "account cannot sign (master weight %d, %d signers)" % (
                acc[ctrl]["master_weight"], len(acc[ctrl]["signers"]))
            comet["controller_cannot_sign"] += 1
        if row["frozen_now"]:
            comet["frozen_now"] += 1
    else:
        roles = set()
        for k, v in L["role_or_pause_entries"]:
            for m in re.findall(r'":([A-Za-z_0-9]+)"', json.dumps([k, v])):
                if m not in ("ExistingRoles", "HasRole", "RoleAccounts", "RoleAccountsCount", "RoleAccountToIndex",
                             "RoleIndexToAccount", "RoleAdmin", "index", "role", "Admin", "Owner", "PendingAdmin",
                             "PendingOwner", "Paused"):
                    roles.add(m)
        row["roles_on_chain"] = " ".join(sorted(roles))
        pr = [r for r in roles if "paus" in r.lower()]
        row["pause_named_role_on_chain"] = bool(pr)
        ozrole["with_pause_named_role_granted" if pr else "no_pause_named_role_granted"] += 1
        f = set(w["functions"])
        kind = ("LayerZero OFT endpoint" if {"lz_receive", "oft_type"} <= f else
                "token" if w["token_like"] else "other")
        row["kind"] = kind
        ozrole["kind:" + kind] += 1
    detail.append(row)
out["tier1_comet"] = dict(comet)
out["tier1_ozrole"] = dict(ozrole)

# ---------- 3. RPC cross-check (read-only) ----------
def key_b64(caddr):
    c = X.strkey_decode(caddr)[1]
    return base64.b64encode(b"\x00\x00\x00\x06\x00\x00\x00\x01" + c + b"\x00\x00\x00\x14\x00\x00\x00\x01").decode()


keys = {key_b64(d["contract"]): d for d in detail}
body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getLedgerEntries", "params": {"keys": list(keys)}})
try:
    res = json.loads(subprocess.run(["curl", "-s", "-m", "40", "-X", "POST", "-H", "Content-Type: application/json",
                                     "-d", body, rpc], capture_output=True, text=True).stdout)["result"]
    same = 0
    for e in res["entries"]:
        d = keys[e["key"]]
        x = base64.b64decode(e["xdr"])  # LedgerEntryData: type(4) ext(4) addr(4+32) key(4) durability(4) val type(4) exec type(4) hash
        wh = x[4 + 4 + 36 + 4 + 4 + 4 + 4:][:32].hex()
        d["rpc_wasm_matches"] = (wh == d["wasm"])
        d["rpc_live_until_ledger"] = e.get("liveUntilLedgerSeq")
        same += wh == d["wasm"]
    out["rpc_cross_check"] = {"rpc": rpc, "rpc_latest_ledger": res["latestLedger"], "asked": len(keys),
                              "returned": len(res["entries"]), "same_wasm_hash": same}
except Exception as e:
    out["rpc_cross_check"] = {"error": repr(e)}

json.dump(out, open(os.path.join(raw, "extras.json"), "w"), indent=1)
cols = ["tier", "contract", "label", "kind", "wasm", "balance_entries", "storage_entries", "has_upgrade", "controller",
        "controller_status", "frozen_now", "roles_on_chain", "pause_named_role_on_chain", "rpc_wasm_matches",
        "rpc_live_until_ledger"]
with open(os.path.join(raw, "tier1_detail.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=cols, restval="")
    w.writeheader()
    w.writerows(detail)
print(json.dumps(out, indent=1))
