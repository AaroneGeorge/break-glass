#!/usr/bin/env python3
"""Merge the per-bucket scans into the live mainnet contract set at the checkpoint ledger,
read every Wasm's exported functions and contract spec, and count the pause surfaces
that Break Glass's shipped Guard shapes can hold.

Usage: python3 -I analyze.py <has.json> <scan_dir> <out_dir>

Shapes (decided on the Wasm's function list, spec first, export section as fallback):
  comet      : set_freeze_status + get_controller + set_controller
  pauser     : pause + unpause + pauser            (a getter naming one pause address)
  role       : pause + unpause + has_role + grant_role   (OpenZeppelin AccessControl surface)
  pause_any  : pause + unpause                     (any gating; superset of pauser and role)
"""
import gzip
import hashlib
import json
import os
import pickle
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xdrlib_min as X  # noqa: E402

has_path, scan_dir, out_dir = sys.argv[1:4]
has = json.load(open(has_path))
LEDGER = has["currentLedger"]
os.makedirs(out_dir, exist_ok=True)
os.makedirs(os.path.join(out_dir, "wasm"), exist_ok=True)


def order(kind, name):
    tags = []
    for level, l in enumerate(has[name]):
        for which in ("curr", "snap"):
            if set(l[which]) != {"0"}:
                tags.append(f"{kind}-{level:02d}-{which}")
    return tags


def merge(kind, name):
    codes, insts = {}, {}
    counts = Counter()
    records = 0
    problems = []
    for tag in order(kind, name):
        d = pickle.load(open(os.path.join(scan_dir, tag + ".pkl"), "rb"))
        records += d["records"]
        if d["gzip_rc"] != 0 or d["leftover_bytes"] != 0:
            problems.append((tag, d["gzip_rc"], d["leftover_bytes"]))
        for k, v in d["counts"].items():
            counts[k] += v
        # newest bucket first: the first record seen for a key is the current one.
        for h in d["dead_code"]:
            codes.setdefault(h, None)
        for h, lastmod, code in d["codes"]:
            codes.setdefault(h, (lastmod, code))
        for c in d["dead_inst"]:
            insts.setdefault(c, None)
        for c, lastmod, et, wh, raw in d["insts"]:
            insts.setdefault(c, (lastmod, et, wh, raw))
    codes = {k: v for k, v in codes.items() if v is not None}
    insts = {k: v for k, v in insts.items() if v is not None}
    return codes, insts, counts, records, problems


live_codes, live_insts, live_counts, live_records, problems = merge("live", "currentBuckets")
hot_codes, hot_insts, hot_counts, hot_records, hot_problems = merge("hot", "hotArchiveBuckets")
print("live codes", len(live_codes), "live instances", len(live_insts), "problems", problems, hot_problems)
print("hot codes", len(hot_codes), "hot instances", len(hot_insts))

# check: sha256(code) == hash for every code entry
bad_hash = [h.hex() for h, (lm, code) in live_codes.items() if hashlib.sha256(code).digest() != h]
print("code entries whose sha256 does not match their key:", len(bad_hash))

# ---------- TTL ----------
def inst_keyhash(c):
    return hashlib.sha256(b"\x00\x00\x00\x06\x00\x00\x00\x01" + c + b"\x00\x00\x00\x14\x00\x00\x00\x01").digest()


def code_keyhash(h):
    return hashlib.sha256(b"\x00\x00\x00\x07" + h).digest()


need = {}
for c in live_insts:
    need[inst_keyhash(c)] = ("i", c)
for h in live_codes:
    need[code_keyhash(h)] = ("c", h)
ttl = {}
ttl_total = 0
for tag in order("live", "currentBuckets"):
    with open(os.path.join(scan_dir, tag + ".ttl"), "rb") as f:
        while True:
            blk = f.read(36 * 100000)
            if not blk:
                break
            for o in range(0, len(blk), 36):
                ttl_total += 1
                kh = blk[o:o + 32]
                if kh in need and kh not in ttl:
                    ttl[kh] = int.from_bytes(blk[o + 32:o + 36], "big")
inst_ttl = {v[1]: ttl.get(k) for k, v in need.items() if v[0] == "i"}
code_ttl = {v[1]: ttl.get(k) for k, v in need.items() if v[0] == "c"}
print("ttl records scanned", ttl_total)

# ---------- wasm analysis ----------
wasm = {}
for h, (lastmod, code) in live_codes.items():
    info = {"size": len(code), "lastmod": lastmod}
    try:
        exports, custom = X.wasm_sections(code)
    except Exception as e:
        info["error"] = "wasm: %r" % (e,)
        exports, custom = [], {}
    info["exports"] = sorted(x for x in exports if x not in ("_", "__data_end", "__heap_base"))
    spec = None
    if "contractspecv0" in custom:
        try:
            spec = X.spec_functions(custom["contractspecv0"])
        except Exception as e:
            info["spec_error"] = "%r" % (e,)
    info["spec"] = spec
    info["meta"] = X.meta_entries(custom.get("contractmetav0", b""))
    names = set(spec) if spec is not None else set(info["exports"])
    info["names"] = names
    # a spec function with no matching export cannot be called: keep only callable ones when both exist
    if spec is not None and info["exports"]:
        info["names"] = names & set(info["exports"]) if names & set(info["exports"]) else names
    wasm[h] = info


def shapes(n):
    s = []
    if {"set_freeze_status", "get_controller", "set_controller"} <= n:
        s.append("comet")
    if {"pause", "unpause"} <= n:
        s.append("pause_any")
        if "pauser" in n:
            s.append("pauser")
        if {"has_role", "grant_role"} <= n:
            s.append("role")
    return s


PAUSE_WORDS = ("pause", "freeze", "frozen", "kill", "halt", "emergency", "shutdown")
for h, info in wasm.items():
    info["shapes"] = shapes(info["names"])
    info["pause_like"] = sorted(x for x in info["names"] if any(w in x for w in PAUSE_WORDS))
    n = info["names"]
    info["vault_like"] = bool({"deposit", "withdraw"} <= n or {"total_assets"} <= n or {"deposit", "redeem"} <= n)
    info["token_like"] = bool({"transfer", "balance", "decimals"} <= n)

# ---------- instances ----------
by_wasm = defaultdict(list)
n_sac = 0
missing_code = Counter()
for c, (lastmod, et, wh, raw) in live_insts.items():
    if et == 1:
        n_sac += 1
        continue
    by_wasm[wh].append(c)
    if wh not in live_codes:
        missing_code["in_hot_archive" if wh in hot_codes else "nowhere"] += 1


def live_now(c):
    t = inst_ttl.get(c)
    wh = live_insts[c][2]
    ct = code_ttl.get(wh)
    return t is not None and t >= LEDGER and ct is not None and ct >= LEDGER


summary = {
    "checkpoint_ledger": LEDGER,
    "archive": "https://history.stellar.org/prd/core-live/core_live_001",
    "stellar_core": has["server"],
    "bucket_records_scanned": {"live": live_records, "hot_archive": hot_records},
    "scan_problems": problems + hot_problems,
    "live_contract_code_entries": len(live_codes),
    "live_contract_instances_total": len(live_insts),
    "live_contract_instances_wasm": len(live_insts) - n_sac,
    "live_contract_instances_stellar_asset": n_sac,
    "wasm_instances_whose_code_is_not_live": dict(missing_code),
    "hot_archive_contract_code_entries": len(hot_codes),
    "hot_archive_contract_instances": len(hot_insts),
    "code_entries_with_sha256_mismatch": len(bad_hash),
    "wasm_with_spec_parse_error": sum(1 for i in wasm.values() if "spec_error" in i),
    "wasm_without_spec_section": sum(1 for i in wasm.values() if i["spec"] is None and "spec_error" not in i),
    "ttl_records_scanned": ttl_total,
    "live_bucket_entry_counts": {f"{a}:{b}": v for (a, b), v in sorted(live_counts.items(), key=lambda kv: str(kv[0]))},
}

shape_stats = {}
rows = []
for shape in ("comet", "pauser", "role", "pause_any"):
    hashes = [h for h, i in wasm.items() if shape in i["shapes"]]
    cs = [c for h in hashes for c in by_wasm.get(h, [])]
    shape_stats[shape] = {
        "wasm_hashes_live": len(hashes),
        "wasm_hashes_with_at_least_one_instance": sum(1 for h in hashes if by_wasm.get(h)),
        "instances_in_live_state": len(cs),
        "instances_ttl_not_expired": sum(1 for c in cs if live_now(c)),
        "instances_vault_like": sum(1 for h in hashes if wasm[h]["vault_like"] for c in by_wasm.get(h, [])),
        "instances_vault_like_ttl_not_expired": sum(
            1 for h in hashes if wasm[h]["vault_like"] for c in by_wasm.get(h, []) if live_now(c)),
    }
narrow = set()
for h, i in wasm.items():
    if {"comet", "pauser", "role"} & set(i["shapes"]):
        narrow.add(h)
ncs = [c for h in narrow for c in by_wasm.get(h, [])]
shape_stats["comet_or_pauser_or_role"] = {
    "wasm_hashes_live": len(narrow),
    "wasm_hashes_with_at_least_one_instance": sum(1 for h in narrow if by_wasm.get(h)),
    "instances_in_live_state": len(ncs),
    "instances_ttl_not_expired": sum(1 for c in ncs if live_now(c)),
}
any_pl = [h for h, i in wasm.items() if i["pause_like"]]
shape_stats["any_pause_like_name"] = {
    "wasm_hashes_live": len(any_pl),
    "instances_in_live_state": sum(len(by_wasm.get(h, [])) for h in any_pl),
}
summary["shapes"] = shape_stats
summary["all_wasm_instances_ttl_not_expired"] = sum(1 for c, v in live_insts.items() if v[1] == 0 and live_now(c))

json.dump(summary, open(os.path.join(out_dir, "census_summary.json"), "w"), indent=1)
print(json.dumps(summary["shapes"], indent=1))

# full wasm table
with gzip.open(os.path.join(out_dir, "wasm_table.jsonl.gz"), "wt") as f:
    for h, i in sorted(wasm.items(), key=lambda kv: -len(by_wasm.get(kv[0], []))):
        f.write(json.dumps({
            "wasm": h.hex(), "size": i["size"], "instances": len(by_wasm.get(h, [])),
            "code_live_until": code_ttl.get(h), "shapes": i["shapes"], "pause_like": i["pause_like"],
            "vault_like": i["vault_like"], "token_like": i["token_like"],
            "functions": sorted(i["names"]), "spec_ok": i["spec"] is not None,
            "meta": i["meta"]}) + "\n")

# full instance list (contract, wasm, last modified, live until)
with gzip.open(os.path.join(out_dir, "instances.csv.gz"), "wt") as f:
    f.write("contract,wasm,last_modified_ledger,live_until_ledger\n")
    for c, (lastmod, et, wh, raw) in sorted(live_insts.items()):
        f.write("%s,%s,%d,%s\n" % (X.c_addr(c), wh.hex() if wh else "stellar_asset", lastmod, inst_ttl.get(c)))

# pause-surface wasm table (readable) + instance list + wasm files + decoded instance storage
ps = [h for h, i in wasm.items() if i["shapes"] or i["pause_like"]]
with open(os.path.join(out_dir, "pause_surface_wasm.jsonl"), "w") as f:
    for h in sorted(ps, key=lambda h: -len(by_wasm.get(h, []))):
        i = wasm[h]
        sig = {}
        if i["spec"]:
            role_getters = {fn for fn, (ins, outs) in i["spec"].items()
                            if not ins and ("pauser" in fn or "guardian" in fn)}
            for fn in set(i["pause_like"]) | role_getters | (
                    {"pauser", "set_pauser", "has_role", "grant_role", "get_controller", "set_controller", "paused",
                     "owner", "admin", "get_admin", "upgrade"} & set(i["spec"])):
                if fn in i["spec"]:
                    ins, outs = i["spec"][fn]
                    sig[fn] = "(%s) -> %s" % (", ".join("%s: %s" % a for a in ins), ",".join(outs) or "()")
        f.write(json.dumps({
            "wasm": h.hex(), "size": i["size"], "instances": len(by_wasm.get(h, [])),
            "instances_ttl_not_expired": sum(1 for c in by_wasm.get(h, []) if live_now(c)),
            "shapes": i["shapes"], "vault_like": i["vault_like"], "token_like": i["token_like"],
            "signatures": sig, "functions": sorted(i["names"]), "meta": i["meta"]}) + "\n")

with open(os.path.join(out_dir, "pause_surface_instances.csv"), "w") as f:
    f.write("contract,wasm,shapes,vault_like,token_like,last_modified_ledger,live_until_ledger,ttl_not_expired\n")
    for h in sorted(ps, key=lambda h: -len(by_wasm.get(h, []))):
        i = wasm[h]
        if not i["shapes"]:
            continue
        for c in sorted(by_wasm.get(h, [])):
            f.write("%s,%s,%s,%s,%s,%d,%s,%s\n" % (
                X.c_addr(c), h.hex(), "+".join(i["shapes"]), i["vault_like"], i["token_like"],
                live_insts[c][0], inst_ttl.get(c), live_now(c)))

n_dump = 0
with open(os.path.join(out_dir, "narrow_shape_instances_storage.jsonl"), "w") as f:
    for h in sorted(narrow, key=lambda h: -len(by_wasm.get(h, []))):
        if by_wasm.get(h):
            open(os.path.join(out_dir, "wasm", h.hex() + ".wasm"), "wb").write(live_codes[h][1])
        for c in sorted(by_wasm.get(h, [])):
            try:
                addr, val = X.decode_instance_record(live_insts[c][3])
                st = val["storage"]
            except Exception as e:
                addr, st = X.c_addr(c), "decode error %r" % (e,)
            f.write(json.dumps({"contract": addr, "wasm": h.hex(), "shapes": wasm[h]["shapes"],
                                "last_modified_ledger": live_insts[c][0], "live_until_ledger": inst_ttl.get(c),
                                "ttl_not_expired": live_now(c), "instance_storage": st}, default=str) + "\n")
            n_dump += 1
print("narrow-shape instances dumped", n_dump)

# keep the merged state for follow-up scripts
pickle.dump({"by_wasm": {h: cs for h, cs in by_wasm.items()},
             "wasm": {h: {k: v for k, v in i.items()} for h, i in wasm.items()},
             "inst_ttl": inst_ttl, "code_ttl": code_ttl, "narrow": narrow,
             "inst_meta": {c: v[:3] for c, v in live_insts.items()}},
            open(os.path.join(scan_dir, "merged.pkl"), "wb"), protocol=4)
