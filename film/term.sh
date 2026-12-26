#!/usr/bin/env bash
# film/term.sh: record a real `./run.sh --prebuilt` in a terminal on a private virtual display, for the video.
#   film/term.sh RUN_DIR OUT_DIR
# RUN_DIR is a clean export of the repository (git archive HEAD | tar -x -C RUN_DIR), so a run's evidence file
# (deployments/evidence/story-<day>.json) is written there and not in this checkout. Keys are throwaway
# (BG_KEYS=ephemeral): no stellar CLI identity is used. Writes OUT_DIR/term.mkv, OUT_DIR/term.log, OUT_DIR/term.json.
set -euo pipefail
RUN_DIR=$(cd "$1" && pwd); OUT=$(mkdir -p "$2" && cd "$2" && pwd)
DISP=${BG_FILM_TERM_DISPLAY:-:118}
if [ ! -e "/tmp/.X11-unix/X${DISP#:}" ]; then
  Xvfb "$DISP" -screen 0 1920x1080x24 -nolisten tcp +extension GLX -noreset >/dev/null 2>&1 &
  XPID=$!; sleep 1
fi
# What the terminal runs: a visible command line, the real run, then a pause so the last lines stay on screen.
cat > "$OUT/term-inner.sh" <<EOF
#!/usr/bin/env bash
cd "$RUN_DIR"
printf '\033[1;32m\$\033[0m ./run.sh --prebuilt\n'
date +%s.%N > "$OUT/term.start"
BG_KEYS=ephemeral ./run.sh --prebuilt 2>&1 | tee "$OUT/term.log"
echo "\${PIPESTATUS[0]}" > "$OUT/term.rc"
date +%s.%N > "$OUT/term.end"
sleep 12
EOF
chmod +x "$OUT/term-inner.sh"
ffmpeg -v error -y -f x11grab -video_size 1920x1080 -framerate 30 -draw_mouse 0 -i "$DISP" \
  -c:v libx264 -preset veryfast -crf 14 -pix_fmt yuv420p "$OUT/term.mkv" </dev/null &
FPID=$!
date +%s.%N > "$OUT/term.rec0"
DISPLAY=$DISP env -i DISPLAY="$DISP" HOME="$HOME" PATH="/usr/local/bin:/usr/bin:/bin" TERM=xterm-256color LIBGL_ALWAYS_SOFTWARE=1 \
  alacritty -o 'window.decorations="None"' -o 'window.position={x=0,y=0}' \
  -o 'window.dimensions={columns=150,lines=38}' -o 'window.padding={x=28,y=24}' \
  -o 'font.size=17' -o 'colors.primary.background="#0d1117"' -o 'colors.primary.foreground="#e6edf3"' \
  -e "$OUT/term-inner.sh"
kill -INT $FPID; wait $FPID || true
[ -n "${XPID:-}" ] && kill $XPID || true
echo "{\"rc\": $(cat "$OUT/term.rc"), \"rec0\": $(cat "$OUT/term.rec0"), \"start\": $(cat "$OUT/term.start"), \"end\": $(cat "$OUT/term.end")}" > "$OUT/term.json"
cat "$OUT/term.json"
