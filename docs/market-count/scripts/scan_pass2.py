#!/usr/bin/env python3
"""Second pass over the same buckets: for a given list of contracts, collect every
CONTRACT_DATA entry they own (role tables, flags), and for a given list of accounts,
their ACCOUNT entry (to see whether a controller account can still sign).

Usage: python3 -I scan_pass2.py <has.json> <bucket_dir> <out_dir> <contracts.txt> <accounts.txt> [workers]
Only the live bucket list is read. Newest bucket first; see merge in roles.py.
"""
import json
import os
import pickle
import struct
import subprocess
import sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xdrlib_min as X  # noqa: E402

HDR = struct.Struct(">IiII")
U32 = struct.Struct(">I")
CHUNK = 32 * 1024 * 1024
CONTRACTS = set()
ACCOUNTS = set()


def scan(args):
    level, which, bhash, bucket_dir, out_dir = args
    path = os.path.join(bucket_dir, f"bucket-{bhash}.xdr.gz")
    tag = f"live-{level:02d}-{which}"
    data = []  # (identity, lastmod, payload)   identity = contract + key scval bytes + durability
    dead = []
    accts = []  # (account, payload)
    dead_accts = []
    p = subprocess.Popen(["gzip", "-dc", path], stdout=subprocess.PIPE, bufsize=CHUNK)
    buf = b""
    unpack = HDR.unpack_from
    cset, aset = CONTRACTS, ACCOUNTS
    while True:
        chunk = p.stdout.read(CHUNK)
        if not chunk:
            break
        buf = buf + chunk if buf else chunk
        n = len(buf)
        pos = 0
        while pos + 16 <= n:
            hdr, bet, a, b = unpack(buf, pos)
            end = pos + 4 + (hdr & 0x7FFFFFFF)
            if end > n:
                break
            if bet == 0 or bet == 2:
                if b == 6:
                    o = pos + 16
                    if U32.unpack_from(buf, o + 4)[0] == 1 and buf[o + 8:o + 40] in cset:
                        rec = bytes(buf[pos + 4:end])
                        r = X.R(rec, 12 + 4 + 4 + 32)
                        X.scval(r)
                        ident = rec[20:52] + rec[52:r.o + 4]
                        data.append((ident, a, rec))
                elif b == 0:
                    acc = buf[pos + 20:pos + 52]
                    if acc in aset:
                        accts.append((bytes(acc), bytes(buf[pos + 4:end])))
            elif bet == 1:
                if a == 6:
                    if b == 1 and buf[pos + 16:pos + 48] in cset:
                        rec = bytes(buf[pos + 4:end])
                        dead.append(rec[12:44] + rec[44:])
                elif a == 0:
                    acc = buf[pos + 16:pos + 48]
                    if acc in aset:
                        dead_accts.append(bytes(acc))
            pos = end
        buf = buf[pos:]
    p.wait()
    with open(os.path.join(out_dir, tag + ".p2.pkl"), "wb") as f:
        pickle.dump(dict(data=data, dead=dead, accts=accts, dead_accts=dead_accts), f, protocol=4)
    return tag, len(data), len(dead), len(accts)


def _init(c, a):
    # Python 3.14 starts workers with forkserver, so the sets are handed over explicitly.
    global CONTRACTS, ACCOUNTS
    CONTRACTS, ACCOUNTS = c, a


def main():
    global CONTRACTS, ACCOUNTS
    has_path, bucket_dir, out_dir, cfile, afile = sys.argv[1:6]
    workers = int(sys.argv[6]) if len(sys.argv) > 6 else 6
    CONTRACTS = {X.strkey_decode(l.strip())[1] for l in open(cfile) if l.strip()}
    ACCOUNTS = {X.strkey_decode(l.strip())[1] for l in open(afile) if l.strip()}
    has = json.load(open(has_path))
    jobs = []
    for level, l in enumerate(has["currentBuckets"]):
        for which in ("curr", "snap"):
            if set(l[which]) != {"0"}:
                jobs.append((level, which, l[which], bucket_dir, out_dir))
    jobs.sort(key=lambda j: -os.path.getsize(os.path.join(bucket_dir, f"bucket-{j[2]}.xdr.gz")))
    with Pool(workers, initializer=_init, initargs=(CONTRACTS, ACCOUNTS)) as pool:
        for r in pool.imap_unordered(scan, jobs):
            print(*r, flush=True)


if __name__ == "__main__":
    main()
