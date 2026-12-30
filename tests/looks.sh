#!/usr/bin/env bash
# One real clip in one look, with a picture sheet: bash tests/looks.sh LOOK NEW_DIR
# Downloads a NASA interview. Needs film, raven and ffmpeg on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir "$2"
out=$(realpath "$2")
bash examples/reel/prepare.sh
sed "s/\"look\": \"poster\"/\"look\": \"$1\"/" examples/reel/look.json >"examples/reel/$1.json"
start=$SECONDS
film reel "examples/reel/$1.json" "$out/$1.mp4" >"$out/$1.txt"
echo "$1 took $((SECONDS - start)) s" | tee -a "$out/$1.txt"
raven probe "$out/$1.mp4" | grep -q '"frames":583,'
ffmpeg -v error -i "$out/$1.mp4" -vf "fps=0.8,scale=360:-2,tile=8x2:padding=4" -frames:v 1 "$out/$1.png"
# The same speaker below a card.
sed 's/"at": "what we call"/"beside": true, "at": "what we call"/; s/"from": [0-9.]*/"from": 7.58/; s/"to": 27.6/"to": 14.1/' "examples/reel/$1.json" |
  node -e 'const m = JSON.parse(require("fs").readFileSync(0)); m.lines.length = 2; m.big = []; process.stdout.write(JSON.stringify(m))' >"examples/reel/beside.json"
film reel examples/reel/beside.json "$out/$1-beside.mp4"
ffmpeg -v error -i "$out/$1-beside.mp4" -vf "fps=1,scale=360:-2,tile=6x1:padding=4" -frames:v 1 "$out/$1-beside.png"
# Consecutive frames across a cut and at the start, where a bad edge shows first.
ffmpeg -v error -ss 1 -i "$out/$1.mp4" -vf "scale=540:-2,tile=4x1:padding=4" -frames:v 1 "$out/$1-near.png"
