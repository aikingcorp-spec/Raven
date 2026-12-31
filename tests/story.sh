#!/usr/bin/env bash
# One real clip directed phrase by phrase: bash tests/story.sh NEW_DIR
# Downloads a NASA interview. Needs film, raven and ffmpeg on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir "$1"
out=$(realpath "$1")
bash examples/reel/prepare.sh
film reel examples/reel/story.json "$out/beats.jpg" | tee "$out/beats.txt"
grep -q '"warnings": \[\]' "$out/beats.txt"
start=$SECONDS
film reel examples/reel/story.json "$out/story.mp4" | tee "$out/story.txt"
echo "story took $((SECONDS - start)) s" | tee -a "$out/story.txt"
raven probe "$out/story.mp4" | tee "$out/probe.txt"
grep -q '"size":\[1080,1920\]' "$out/probe.txt"
# The picture is as long as the sound.
node -e '
const [a, b] = process.argv.slice(1).map((f) => JSON.parse(require("fs").readFileSync(f, "utf8").replace(/\nstory took.*/, "")));
if (Math.abs(a.seconds - b.seconds) > 0.05) throw Error(a.seconds + " is not " + b.seconds);' "$out/story.txt" "$out/probe.txt"
ffmpeg -v error -i "$out/story.mp4" -vf "fps=1.1,scale=270:-2,tile=9x4:padding=4" -frames:v 1 "$out/story.png"
# Mistakes name themselves.
fails() {
  node -e '
const fs = require("fs"), j = JSON.parse(fs.readFileSync("examples/reel/story.json"));
new Function("j", process.argv[1])(j);
fs.writeFileSync("examples/reel/bad.json", JSON.stringify(j));' "$1"
  if film reel examples/reel/bad.json "$out/bad.jpg" 2>"$out/error.txt"; then exit 1; fi
  grep -q "$2" "$out/error.txt" || { cat "$out/error.txt"; exit 1; }
}
fails 'j.beats[2].at = "bão mặt trời"' 'beats\[2\].at: nobody says "bão mặt trời"'
fails 'j.beats[0].show.who = "ai"' 'beats\[0\].show: "ai" is not in cast'
fails 'j.beats[0].show.kind = "magic"' 'beats\[0\].show.kind is crowd'
fails 'j.look = "poster"' 'a story has no look'
rm examples/reel/bad.json
