#!/usr/bin/env python3
"""Scan every bucket of one Stellar mainnet history-archive checkpoint and pull out
the Soroban entries needed for the Break Glass market count.

Read-only. Input: the History Archive State (HAS) json and a folder holding the
bucket-<hash>.xdr.gz files it names (downloaded from the public SDF archive).
Each bucket's sha256 (of the unpacked XDR) is checked against the hash in its name.
Output (one pickle per bucket, in out_dir): contract code entries, contract
instance entries, dead keys for both, and a flat file of TTL entries.

Usage: python3 -I scan_buckets.py <has.json> <bucket_dir> <out_dir> [workers]

XDR layout used (stellar-xdr, protocol 30):
  record        = uint32 (high bit set | length) + payload
  BucketEntry   = int32 type (-1 META, 0 LIVE, 1 DEAD, 2 INIT) + LedgerEntry | LedgerKey
  HotArchiveBucketEntry = int32 type (-1 META, 0 ARCHIVED -> LedgerEntry, 1 LIVE -> LedgerKey)
  LedgerEntry   = uint32 lastModifiedLedgerSeq + int32 type + body + ext
  types         : 6 CONTRACT_DATA, 7 CONTRACT_CODE, 9 TTL
  ContractDataEntry = ext(4) + SCAddress + SCVal key + int32 durability + SCVal val
  a contract instance: SCAddress type 1 (contract, 32 bytes), key SCVal type 20
      (LEDGER_KEY_CONTRACT_INSTANCE), val SCVal type 19 (CONTRACT_INSTANCE) =
      ContractExecutable (0 WASM + 32-byte hash | 1 STELLAR_ASSET) + optional SCMap storage
  ContractCodeEntry = ext (int32 v; v=1 adds 4 + 44 bytes of cost inputs) + hash(32) + opaque code
  TTLEntry      = keyHash(32) + uint32 liveUntilLedgerSeq
"""
import hashlib
import json
import os
import pickle
import struct
import subprocess
import sys
from multiprocessing import Pool

HDR = struct.Struct(">IiII")
U32 = struct.Struct(">I")
I32 = struct.Struct(">i")
CHUNK = 32 * 1024 * 1024


def scan(args):
    kind, level, which, bhash, bucket_dir, out_dir = args
    path = os.path.join(bucket_dir, f"bucket-{bhash}.xdr.gz")
    tag = f"{kind}-{level:02d}-{which}"
    counts = {}  # (bucket entry type, ledger entry type) -> n
    codes = []  # (hash, lastmod, code bytes)
    insts = []  # (contract, lastmod, exec_type, wasm_hash|None, raw record payload)
    dead_code = []
    dead_inst = []
    n_rec = 0
    ttl_path = os.path.join(out_dir, tag + ".ttl")
    ttl_f = open(ttl_path, "wb")
    ttl_buf = []
    p = subprocess.Popen(["gzip", "-dc", path], stdout=subprocess.PIPE, bufsize=CHUNK)
    buf = b""
    sha = hashlib.sha256()
    unpack = HDR.unpack_from
    while True:
        chunk = p.stdout.read(CHUNK)
        if not chunk:
            break
        sha.update(chunk)
        buf = buf + chunk if buf else chunk
        n = len(buf)
        pos = 0
        while pos + 16 <= n:
            hdr, bet, a, b = unpack(buf, pos)
            ln = hdr & 0x7FFFFFFF
            end = pos + 4 + ln
            if end > n:
                break
            n_rec += 1
            if bet == 0 or bet == 2:  # LIVE / INIT (or hot-archive ARCHIVED): a=lastmod b=type
                t = b
                k = (bet, t)
                counts[k] = counts.get(k, 0) + 1
                if t == 9:
                    ttl_buf.append(buf[pos + 16:pos + 52])
                elif t == 7:
                    o = pos + 16
                    v = I32.unpack_from(buf, o)[0]
                    o += 4
                    if v == 1:
                        o += 48
                    h = buf[o:o + 32]
                    cl = U32.unpack_from(buf, o + 32)[0]
                    codes.append((h, a, bytes(buf[o + 36:o + 36 + cl])))
                elif t == 6:
                    o = pos + 16  # ext
                    if U32.unpack_from(buf, o + 4)[0] == 1 and U32.unpack_from(buf, o + 40)[0] == 20:
                        contract = buf[o + 8:o + 40]
                        vt = U32.unpack_from(buf, o + 48)[0]
                        if vt == 19:
                            et = U32.unpack_from(buf, o + 52)[0]
                            wh = buf[o + 56:o + 88] if et == 0 else None
                            insts.append((contract, a, et, wh, bytes(buf[pos + 4:end])))
            elif bet == 1:  # DEAD (or hot-archive LIVE marker): a = key type
                t = a
                k = (bet, t)
                counts[k] = counts.get(k, 0) + 1
                if t == 9:
                    ttl_buf.append(buf[pos + 12:pos + 44] + b"\x00\x00\x00\x00")
                elif t == 7:
                    dead_code.append(buf[pos + 12:pos + 44])
                elif t == 6:
                    # LedgerKey: type(4) addr_type(4) [contract(32)] key SCVal type(4)
                    if b == 1 and U32.unpack_from(buf, pos + 48)[0] == 20:
                        dead_inst.append(buf[pos + 16:pos + 48])
            else:
                k = (bet, None)
                counts[k] = counts.get(k, 0) + 1
            pos = end
        buf = buf[pos:]
        if len(ttl_buf) > 200000:
            ttl_f.write(b"".join(ttl_buf))
            ttl_buf = []
    ttl_f.write(b"".join(ttl_buf))
    ttl_f.close()
    rc = p.wait()
    leftover = len(buf)
    out = dict(kind=kind, level=level, which=which, bucket=bhash, records=n_rec, counts=counts,
               codes=codes, insts=insts, dead_code=dead_code, dead_inst=dead_inst,
               gzip_rc=rc, leftover_bytes=leftover,
               sha256_matches_bucket_name=(sha.hexdigest() == bhash))
    with open(os.path.join(out_dir, tag + ".pkl"), "wb") as f:
        pickle.dump(out, f, protocol=4)
    return tag, bhash[:12], n_rec, len(codes), len(insts), rc, leftover, sha.hexdigest() == bhash


def main():
    has_path, bucket_dir, out_dir = sys.argv[1:4]
    workers = int(sys.argv[4]) if len(sys.argv) > 4 else 6
    has = json.load(open(has_path))
    os.makedirs(out_dir, exist_ok=True)
    jobs = []
    for kind, name in (("live", "currentBuckets"), ("hot", "hotArchiveBuckets")):
        for level, l in enumerate(has[name]):
            if l["next"].get("state", 0) != 0:
                print("WARNING: level", level, "of", name, "has a pending merge (next.state != 0)")
            for which in ("curr", "snap"):
                b = l[which]
                if set(b) == {"0"}:
                    continue
                jobs.append((kind, level, which, b, bucket_dir, out_dir))
    jobs.sort(key=lambda j: -os.path.getsize(os.path.join(bucket_dir, f"bucket-{j[3]}.xdr.gz")))
    with Pool(workers) as pool:
        for r in pool.imap_unordered(scan, jobs):
            print(*r, flush=True)


if __name__ == "__main__":
    main()
