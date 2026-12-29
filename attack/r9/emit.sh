#!/usr/bin/env bash
# emit.sh ROW SUB MUST RESULT EVIDENCE NOTE: append one judge-path result line to $R9_OUT (stdout when unset).
# MUST is true or false; RESULT is PASS, FAIL, INCONCLUSIVE or SKIP. See r9lib.py for the format.
set -euo pipefail
[ $# -eq 6 ] || { echo "usage: emit.sh ROW SUB MUST RESULT EVIDENCE NOTE" >&2; exit 2; }
case $4 in PASS|FAIL|INCONCLUSIVE|SKIP) ;; *) echo "emit.sh: bad result $4" >&2; exit 2 ;; esac
line=$(python3 -c 'import json,sys; r,s,m,res,e,n=sys.argv[1:]; print(json.dumps({"row":int(r),"sub":s,"must":m=="true","result":res,"evidence":e,"note":n}, ensure_ascii=False))' "$@")
if [ -n "${R9_OUT:-}" ]; then echo "$line" >>"$R9_OUT"; else echo "$line"; fi
echo "   row $1 $2: $4${6:+ ($6)}" >&2
