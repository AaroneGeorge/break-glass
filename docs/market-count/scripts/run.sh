#!/bin/sh
# Reproduces the Break Glass market count. Read-only: public HTTPS downloads and one read-only RPC call.
# Needs: curl, gzip, python3 (standard library only), about 7 GB of scratch space, about 20 minutes.
# Usage: sh run.sh <scratch_dir> <out_dir>
#   To re-run the exact checkpoint of the report, put the saved raw/has-core_live_001.json at
#   <out_dir>/has-core_live_001.json first and skip the first curl: bucket files are content-addressed
#   (named by sha256) and stay in the archive.
set -eu
S=$1; OUT=$2; HERE=$(cd "$(dirname "$0")" && pwd)
A=https://history.stellar.org/prd/core-live/core_live_001
mkdir -p "$S/buckets" "$S/scan" "$OUT"
[ -f "$OUT/has-core_live_001.json" ] || curl -sS -f -o "$OUT/has-core_live_001.json" "$A/.well-known/stellar-history.json"
python3 -I -c '
import json,sys
h=json.load(open(sys.argv[1])); seen=set()
for name in ("currentBuckets","hotArchiveBuckets"):
    for l in h[name]:
        for k in ("curr","snap"):
            b=l[k]
            if set(b)=={"0"} or b in seen: continue
            seen.add(b); print("%s/bucket/%s/%s/%s/bucket-%s.xdr.gz" % (sys.argv[2],b[0:2],b[2:4],b[4:6],b))
' "$OUT/has-core_live_001.json" "$A" > "$S/urls.txt"
(cd "$S/buckets" && xargs -P 6 -n 1 curl -sS -f -O --retry 5 --retry-delay 2 < "$S/urls.txt")
python3 -I "$HERE/scan_buckets.py" "$OUT/has-core_live_001.json" "$S/buckets" "$S/scan" 7 | tee "$OUT/scan.log"
python3 -I "$HERE/analyze.py" "$OUT/has-core_live_001.json" "$S/scan" "$OUT" | tee "$OUT/analyze.log"
# second pass: storage of the pause-surface contracts, and the Comet controller accounts
python3 -I -c '
import csv,json,re,sys
out=sys.argv[1]; cs=set(); accts=set()
for row in csv.DictReader(open(out+"/pause_surface_instances.csv")): cs.add(row["contract"])
for l in open(out+"/narrow_shape_instances_storage.jsonl"):
    r=json.loads(l); s=json.dumps(r["instance_storage"])
    accts.update(re.findall(r"G[A-Z2-7]{55}", s))
    if "comet" in r["shapes"]:
        cs.update(re.findall(r"\"(C[A-Z2-7]{55})\"", json.dumps([x for x in r["instance_storage"] if x[0]==[":Controller"]])))
open(out+"/pass2_contracts.txt","w").write("\n".join(sorted(cs))+"\n")
open(out+"/pass2_accounts.txt","w").write("\n".join(sorted(accts))+"\n")
' "$OUT"
python3 -I "$HERE/scan_pass2.py" "$OUT/has-core_live_001.json" "$S/buckets" "$S/scan" "$OUT/pass2_contracts.txt" "$OUT/pass2_accounts.txt" 7 | tee "$OUT/pass2.log"
python3 -I "$HERE/roles.py" "$OUT/has-core_live_001.json" "$S/scan" "$OUT"
python3 -I "$HERE/tiers.py" "$OUT" | tee "$OUT/tiers.log"
python3 -I "$HERE/extras.py" "$OUT/has-core_live_001.json" "$S/scan" "$OUT" | tee "$OUT/extras.log"
