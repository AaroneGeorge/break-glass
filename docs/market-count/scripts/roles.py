#!/usr/bin/env python3
"""Merge the second pass (storage of pause-surface contracts, controller accounts) and write:
  storage_layout.jsonl   per contract: entry count, key variants, decoded instance storage,
                         every role/pause-related entry (capped)
  accounts.json          per account: master weight, thresholds, signers, whether it can sign

Usage: python3 -I roles.py <has.json> <scan_dir> <out_dir>
"""
import json
import os
import pickle
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xdrlib_min as X  # noqa: E402

has_path, scan_dir, out_dir = sys.argv[1:4]
has = json.load(open(has_path))
tags = []
for level, l in enumerate(has["currentBuckets"]):
    for which in ("curr", "snap"):
        if set(l[which]) != {"0"}:
            tags.append(f"live-{level:02d}-{which}")

seen = set()
entries = defaultdict(list)  # contract -> [(lastmod, rec)]
accounts = {}
acc_seen = set()
for tag in tags:  # newest first
    d = pickle.load(open(os.path.join(scan_dir, tag + ".p2.pkl"), "rb"))
    for ident in d["dead"]:
        seen.add(ident)
    for ident, lastmod, rec in d["data"]:
        if ident in seen:
            continue
        seen.add(ident)
        entries[ident[:32]].append((lastmod, rec))
    for a in d["dead_accts"]:
        acc_seen.add(a)
    for a, rec in d["accts"]:
        if a in acc_seen:
            continue
        acc_seen.add(a)
        accounts[a] = rec
del seen

WORDS = ("role", "paus", "admin", "owner", "controller", "freeze", "frozen", "guardian", "operator", "manager")


def variant(k):
    if isinstance(k, list) and k and isinstance(k[0], str):
        return k[0]
    if isinstance(k, str):
        return k
    return type(k).__name__


with open(os.path.join(out_dir, "storage_layout.jsonl"), "w") as f:
    for c, lst in sorted(entries.items(), key=lambda kv: X.c_addr(kv[0])):
        variants = Counter()
        interesting = []
        instance = None
        for lastmod, rec in lst:
            try:
                r = X.R(rec, 16)
                X.sc_address(r)
                k = X.scval(r)
                dur = r.u32()
                if k == "<instance-key>":
                    instance = X.scval(r)
                    continue
                v = variant(k)
                variants[("P:" if dur == 1 else "T:") + v] += 1
                if any(w in v.lower() for w in WORDS) and len(interesting) < 60:
                    interesting.append([k, X.scval(r)])
            except Exception as e:
                variants["decode_error"] += 1
        f.write(json.dumps({"contract": X.c_addr(c), "entries": len(lst), "key_variants": dict(variants.most_common(40)),
                            "instance": instance, "role_or_pause_entries": interesting}, default=str) + "\n")

out = {}
for a, rec in accounts.items():
    r = X.R(rec, 12)
    r.u32()
    r.fixed(32)
    bal = r.i64()
    r.i64()
    r.u32()
    if r.u32() == 1:
        r.u32()
        r.fixed(32)
    flags = r.u32()
    r.string()
    th = r.fixed(4)
    signers = []
    for _ in range(r.u32()):
        t = r.u32()
        key = r.fixed(32)
        if t == 3:
            r.opaque()
        signers.append({"type": t, "key": X.g_addr(key) if t == 0 else key.hex(), "weight": r.u32()})
    total = th[0] + sum(s["weight"] for s in signers)
    out[X.g_addr(a)] = {"balance_stroops": bal, "flags": flags, "master_weight": th[0], "low": th[1], "med": th[2],
                        "high": th[3], "signers": signers,
                        "can_reach_medium_threshold": total >= max(th[2], 1) and total > 0}
json.dump(out, open(os.path.join(out_dir, "accounts.json"), "w"), indent=1)
print("contracts with storage", len(entries), "accounts found", len(out))
