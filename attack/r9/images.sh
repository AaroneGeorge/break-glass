#!/usr/bin/env bash
# Row 51, images match the site: docs/img/first-screen.png and docs/img/replay.gif were committed after the last
# commit that touched the pages: the docs' home, the site's first screen (site/index.html, site/src/docs/docs.css),
# and the live demo the replay shows (site/demo/index.html, site/src/style.css, site/src/main.ts); the PNG is 1366
# pixels wide; README references both. Reads git and the files as they are at the commit checked out.
#
#   attack/r9/images.sh [--repo DIR] [--no-red]
#
# Red control first: the same checks with a 1-pixel PNG and a README copy that drops one reference must fail.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=. red=1
while [ $# -gt 0 ]; do
  case $1 in
    --repo) repo=$2; shift ;;
    --no-red) red=0 ;;
    *) echo "images.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
repo=$(cd "$repo" && pwd)
evid=${R9_EVID:-$repo/target/r9}
mkdir -p "$evid"
emit() { "$here/emit.sh" 51 "$1" false "$2" "$3" "$4"; }
PAGE=(site/index.html site/src/docs/docs.css site/demo/index.html site/src/style.css site/src/main.ts)

png_width() { python3 -c 'import struct,sys; d=open(sys.argv[1],"rb").read(24); print(struct.unpack(">I", d[16:20])[0] if d[:8]==b"\x89PNG\r\n\x1a\n" else 0)' "$1"; }

# check PNG README: prints one line per problem (empty when all good)
check() {
  local png=$1 readme=$2
  local w; w=$(png_width "$png")
  [ "$w" = 1366 ] || echo "first-screen.png is $w pixels wide, not 1366"
  grep -q 'docs/img/first-screen.png' "$readme" || echo "README does not reference docs/img/first-screen.png"
  grep -q 'docs/img/replay.gif' "$readme" || echo "README does not reference docs/img/replay.gif"
}

if [ "$red" = 1 ]; then
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/r9-images.XXXXXX")
  python3 -c 'import struct,zlib,sys
def chunk(t,d): return struct.pack(">I",len(d))+t+d+struct.pack(">I",zlib.crc32(t+d))
open(sys.argv[1],"wb").write(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",1,1,8,0,0,0,0))+chunk(b"IDAT",zlib.compress(b"\0\0"))+chunk(b"IEND",b""))' "$tmp/one.png"
  grep -v 'docs/img/replay.gif' "$repo/README.md" >"$tmp/README.md" || true
  check "$tmp/one.png" "$tmp/README.md" >"$evid/r51-red.txt"
  if [ -s "$evid/r51-red.txt" ]; then
    emit red-control PASS "$evid/r51-red.txt" "a 1-pixel PNG and a README copy without the GIF: $(wc -l <"$evid/r51-red.txt") problems, as it should"
  else
    emit red-control FAIL "$evid/r51-red.txt" "the planted PNG and README passed"
  fi
  rm -rf "$tmp"
fi

{
  echo "commit $(git -C "$repo" rev-parse --short HEAD)"
  page_c=$(git -C "$repo" log -1 --format='%h %ct %cI' -- "${PAGE[@]}")
  echo "page last changed: $page_c (${PAGE[*]})"
  for img in docs/img/first-screen.png docs/img/replay.gif; do
    echo "$img last committed: $(git -C "$repo" log -1 --format='%h %ct %cI' -- "$img")"
  done
  echo "first-screen.png width: $(png_width "$repo/docs/img/first-screen.png")"
  git -C "$repo" status --short -- "${PAGE[@]}" docs/img | sed 's/^/uncommitted: /'
} >"$evid/r51.txt"

problems=$(check "$repo/docs/img/first-screen.png" "$repo/README.md")
page_ct=$(git -C "$repo" log -1 --format=%ct -- "${PAGE[@]}")
page_h=$(git -C "$repo" log -1 --format=%h -- "${PAGE[@]}")
for img in docs/img/first-screen.png docs/img/replay.gif; do
  img_h=$(git -C "$repo" log -1 --format=%h -- "$img")
  [ -n "$img_h" ] || { problems+=$'\n'"$img is not committed"; continue; }
  # "after" by ancestry, not clock: the page's last commit must be an ancestor of the image's last commit
  if [ "$img_h" != "$page_h" ] && ! git -C "$repo" merge-base --is-ancestor "$page_h" "$img_h"; then
    problems+=$'\n'"$img ($img_h) is older than the page's last change ($page_h)"
  fi
done
[ -z "$(git -C "$repo" status --short -- "${PAGE[@]}")" ] || problems+=$'\n'"the page has uncommitted changes"
problems=$(echo "$problems" | sed '/^$/d')
echo "$problems" | sed '/^$/d; s/^/problem: /' >>"$evid/r51.txt"
if [ -z "$problems" ]; then
  emit images PASS "$evid/r51.txt" "both images committed after the page's last change ($page_h); PNG 1366 wide; README references both"
else
  emit images FAIL "$evid/r51.txt" "$(echo "$problems" | paste -sd';' | sed 's/;/; /g')"
fi
# nice-to-have row: exit 0 unless a must-pass line failed (none here)
exit 0
