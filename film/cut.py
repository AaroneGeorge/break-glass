#!/usr/bin/env python3
"""film/cut.py: edit the Break Glass submission video from the raw takes (ffmpeg only).

    python3 film/cut.py WORK_DIR [2min|30s|all]

WORK_DIR holds raw/ (film/rec.mjs and film/term.sh output), caps/ (film/cards.mjs output: cap-*.png, endcard.png)
and audio/ (the voice-over, split per line: audio/vo2/lineNN.wav, audio/vo30/lineNN.wav, with vo2.words.json,
vo2.lines.json, vo30.*). Writes WORK_DIR/out/break-glass-2min.mp4, break-glass-30s.mp4 and their .srt files.
Each segment is rendered on its own (WORK_DIR/seg/), so the end card can be re-rendered alone and the cut re-run.
"""
import json
import os
import re
import subprocess
import sys

W = os.path.abspath(sys.argv[1])
WHICH = sys.argv[2] if len(sys.argv) > 2 else "all"
FPS = 30
RAW, CAPS, AUD, SEG, OUT = (os.path.join(W, d) for d in ("raw", "caps", "audio", "seg", "out"))
os.makedirs(SEG, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

# A piece: (raw file, from s, to s, options). Options: speed, hold_before, hold_after (seconds of a cloned frame).
# A segment: name, duration, pieces (or "card"), captions [(cap id, from, to)], voice-over line (number, offset).
LIVE = "take1/live.mkv"
CUTS = {
    "2min": {
        "vo": "vo2",
        "segments": [
            ("a-intro", 13.2, [("intro.mkv", 0.3, 13.5, {})], [], (1, 0.3)),
            ("b-cards", 15.5, [(LIVE, 0.3, 3.4, {"hold_before": 5.9}), (LIVE, 7.2, 13.7, {})], [], (2, 0.2)),
            ("c-attack", 6.8, [(LIVE, 13.7, 16.0, {}), (LIVE, 18.9, 23.4, {})], [("live-cut", 0, None)], (3, 0.2)),
            ("d-freeze", 23.5, [(LIVE, 23.4, 43.8, {"hold_after": 3.1})], [("live-real", 0, None)], (4, 0.2)),
            ("e-thief", 7.7, [(LIVE, 43.8, 51.5, {})], [("live-real", 0, None)], (5, 0.2)),
            ("f-races", 15.3, [("races.mkv", 0.4, 15.7, {})], [], (6, 0.2)),
            ("g-oz", 12.9, [("oz.mkv", 0.4, 13.3, {})], [("oz", 0, None)], (7, 0.2)),
            ("h-report", 10.4, [("report.mkv", 3.3, 11.8, {"hold_after": 1.9})], [], (8, 0.2)),
            ("i-runit", 8.2, [("readme.mkv", 0.4, 3.4, {}), ("term/term.mkv", 0.3, 156.0, {"speed": 155.7 / 2.6, "hold_after": 2.6})],
             [("term", 3.0, None)], (9, 0.2)),
            ("j-endcard", 4.4, "card", [], (10, 0.2)),
        ],
    },
    "30s": {
        "vo": "vo30",
        "segments": [
            ("a-intro", 5.2, [("intro.mkv", 0.3, 5.5, {})], [], (1, 0.2)),
            ("b-replay", 9.6, [("replay.mkv", 2.2, 17.75, {"speed": 15.55 / 9.6})], [("recorded", 0, None)], (2, 0.2)),
            ("c-thief", 3.5, [("replay.mkv", 17.9, 21.4, {})], [("recorded-plain", 0, None)], (3, 0.15)),
            ("d-races", 5.6, [("races.mkv", 1.5, 7.1, {})], [], (4, 0.2)),
            ("e-endcard", 6.0, "card", [], None),
        ],
    },
}


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.stderr.write(r.stderr[-3000:])
        raise SystemExit(f"ffmpeg failed: {' '.join(cmd[:6])} ...")


ENC = ["-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-r", str(FPS), "-an"]


def render_segment(cut, name, dur, pieces, caps):
    out = os.path.join(SEG, f"{cut}-{name}.mp4")
    inputs, chains = [], []
    if pieces == "card":
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur}", "-i", os.path.join(CAPS, "endcard.png")]
        # The end card arrives with a short dip from black (0.25 s) and then holds.
        chains.append(f"[0:v]scale=1920:1080,format=yuv420p,fade=t=in:st=0:d=0.25[v0]")
        last = "v0"
        n = 1
    else:
        for i, (src, a, b, o) in enumerate(pieces):
            inputs += ["-i", os.path.join(RAW, src)]
            f = f"[{i}:v]trim=start={a}:end={b},setpts=PTS-STARTPTS"
            if o.get("speed"):
                f += f",setpts=PTS/{o['speed']}"
            f += f",fps={FPS},scale=1920:1080,format=yuv420p"
            if o.get("hold_before"):
                f += f",tpad=start_mode=clone:start_duration={o['hold_before']}"
            if o.get("hold_after"):
                f += f",tpad=stop_mode=clone:stop_duration={o['hold_after']}"
            chains.append(f + f"[p{i}]")
        n = len(pieces)
        chains.append("".join(f"[p{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0,tpad=stop_mode=clone:stop_duration=5,trim=duration={dur}[v0]")
        last = "v0"
    for j, (cid, c0, c1) in enumerate(caps):
        c1 = dur if c1 is None else c1
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur}", "-i", os.path.join(CAPS, f"cap-{cid}.png")]
        k = n + j
        fin = 0.25
        chains.append(f"[{k}:v]format=rgba,fade=t=in:st={c0}:d={fin}:alpha=1,fade=t=out:st={max(c0, c1 - fin)}:d={fin}:alpha=1[c{j}]")
        chains.append(f"[{last}][c{j}]overlay=0:0:enable='between(t,{c0},{c1})'[o{j}]")
        last = f"o{j}"
    run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(chains), "-map", f"[{last}]", "-t", f"{dur}", *ENC, out])
    return out


def srt_time(t):
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def build(cut):
    spec = CUTS[cut]
    vo = spec["vo"]
    words = json.load(open(os.path.join(AUD, f"{vo}.words.json")))
    lines = json.load(open(os.path.join(AUD, f"{vo}.lines.json")))
    index = {x["i"]: x for x in json.load(open(os.path.join(AUD, vo, "lines.index.json")))}
    segs, t, placed = [], 0.0, []
    for name, dur, pieces, caps, voline in spec["segments"]:
        segs.append(render_segment(cut, name, dur, pieces, caps))
        if voline:
            placed.append((voline[0], t + voline[1]))
        t += dur
    total = round(t, 3)
    # Picture: concatenate the segments (same codec settings, so a stream copy).
    lst = os.path.join(SEG, f"{cut}.txt")
    open(lst, "w").write("".join(f"file '{s}'\n" for s in segs))
    pic = os.path.join(SEG, f"{cut}-picture.mp4")
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", pic])
    # Sound: each voice-over line at its place, then loudness to -16 LUFS.
    ain, mix = [], []
    for k, (num, at) in enumerate(placed):
        ain += ["-i", os.path.join(AUD, vo, f"line{num:02d}.wav")]
        d = int(round(at * 1000))
        mix.append(f"[{k}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={d}|{d}[a{k}]")
    mix.append("".join(f"[a{k}]" for k in range(len(placed))) + f"amix=inputs={len(placed)}:normalize=0,apad,atrim=duration={total},loudnorm=I=-16:TP=-1.5:LRA=11[aout]")
    snd = os.path.join(SEG, f"{cut}-sound.wav")
    run(["ffmpeg", "-v", "error", "-y", *ain, "-filter_complex", ";".join(mix), "-map", "[aout]", "-ar", "48000", snd])
    final = os.path.join(OUT, f"break-glass-{cut}.mp4")
    run(["ffmpeg", "-v", "error", "-y", "-i", pic, "-i", snd, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
         "-t", f"{total}", "-movflags", "+faststart", final])
    # Captions file: the voice-over, one cue per sentence (split at commas when long), timed from the word timings.
    cues = []
    for num, at in placed:
        L = lines[num - 1]
        lead = index[num]["lead"]
        ws = [w for w in words if w["start"] >= L["start"] - 0.05 and w["end"] <= L["end"] + 0.4]
        chunk = []
        for w in ws:
            chunk.append(w)
            text = " ".join(x["word"] for x in chunk)
            end_sentence = re.search(r"[.?!:]$", w["word"]) is not None
            if end_sentence or (len(text) > 70 and w["word"].endswith(",")) or w is ws[-1]:
                s = at + lead + (chunk[0]["start"] - L["start"])
                e = at + lead + (chunk[-1]["end"] - L["start"])
                cues.append((s, e, text))
                chunk = []
    with open(os.path.join(OUT, f"break-glass-{cut}.srt"), "w") as f:
        for i, (s, e, text) in enumerate(cues, 1):
            nxt = cues[i][0] if i < len(cues) else total
            f.write(f"{i}\n{srt_time(s)} --> {srt_time(min(e + 0.25, nxt - 0.02, total))}\n{text}\n\n")
    print(f"{final}: {total} s, {len(segs)} segments, {len(cues)} caption cues")


for c in (["2min", "30s"] if WHICH == "all" else [WHICH]):
    build(c)
