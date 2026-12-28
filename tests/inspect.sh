#!/usr/bin/env bash
# Inspector acceptance: equal-luma cut, one-frame flash, fractional rate, visual contact, deterministic output.
set -euo pipefail
rav=${1:-build/rav}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ffmpeg -hide_banner -loglevel error -y -filter_threads 1 -f lavfi \
  -i 'nullsrc=s=160x90:r=30000/1001' -vf "geq=lum='if(eq(N,17),220,96)':cb='if(gte(N,49),200,60)':cr=124" \
  -frames:v 90 -c:v libx264 -qp 0 -threads 1 -pix_fmt yuv420p "$tmp/test.mp4"
"$rav" inspect "$tmp/test.mp4" "$tmp/a.json" "$tmp/a"
"$rav" inspect "$tmp/test.mp4" "$tmp/b.json" "$tmp/b"
cmp "$tmp/a.json" "$tmp/b.json"
cmp "$tmp/a/contact.ppm" "$tmp/b/contact.ppm"
python3 - "$tmp/a.json" "$tmp/a/contact.ppm" <<'PY'
import json,pathlib,sys
r=json.load(open(sys.argv[1],encoding="utf8"))
assert r["frames"]==90 and r["fps"]=={"num":30000,"den":1001}
assert [c["frame"] for c in r["cuts"]]==[49],r["cuts"]
assert abs(r["cuts"][0]["time_s"]-49*1001/30000)<1e-9
assert [(e["frame"],e.get("return_frame")) for e in r["non_cuts"]]==[(17,18)],r["non_cuts"]
assert [(s["start_frame"],s["end_exclusive"]) for s in r["shots"]]==[(0,49),(49,90)]
assert [x["frame"] for x in r["contacts"]]==[24,69]
f=pathlib.Path(sys.argv[2]).read_bytes().split(b"\n",3)
assert f[:3]==[b"P6",b"448 126",b"255"] and len(f[3])==448*126*3
def rgb(x,y):
    o=(448*y+x)*3;return f[3][o:o+3]
assert rgb(112,63)!=rgb(336,63) # genuinely different scene pixels, not two blank tiles
print("inspect: PASS, one chroma-only cut; one excluded flash; fractional timing; deterministic RGB sheet")
PY
