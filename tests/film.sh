#!/usr/bin/env bash
# Builds the example film, checks it and exports a short version: bash tests/film.sh NEW_DIR
set -euo pipefail
cd "$(dirname "$0")/.."
out=$1
mkdir "$out"
film() { node film/film.mjs "$@"; }
film blocks | grep -q '"type": "tour"'
film build examples/film/script.json "$out/scene" | tee "$out/build.json"
grep -q '"via": "shape"' "$out/build.json"
film still "$out/scene/index.html" "$out/sheet.png" --cols 4 1.5 3.5 6 8.5 11 14 17 20 21.5 24 26 28 | tee "$out/still.json"
grep -q '"problems": \[\]' "$out/still.json"
film check "$out/scene/index.html" | tee "$out/check.json"
if grep -q overlap "$out/check.json"; then exit 1; fi

# Mistakes name their field.
sed 's/"count"/"cuont"/' examples/film/script.json >"examples/film/broken.json"
trap 'rm -f examples/film/broken.json examples/film/short.json' EXIT
if film build examples/film/broken.json "$out/broken" 2>"$out/error.txt"; then exit 1; fi
grep -q 'scenes\[0\] rush: unknown field cuont' "$out/error.txt"

node -e '
const fs = require("fs");
const film = JSON.parse(fs.readFileSync("examples/film/script.json"));
film.scenes = [{ ...film.scenes[1], beats: 2 }, { ...film.scenes[5], beats: 3 },
  { type: "cast", line: "Quán nhỏ, trả lời nhanh", url: "moc.example", characters: ["be", "la"], beats: 4 }];
fs.writeFileSync("examples/film/short.json", JSON.stringify(film));'
film make examples/film/short.json "$out/short.mp4"
film study "$out/short.mp4" "$out/study" | tee "$out/study.json"
raven review "$out/short.mp4" "$out/review" | grep -q '"frames":180'

# A film of one's own: an icon turns into another shape, with sound from cues.
film new "$out/own" examples/film/la.svg examples/film/be.svg | grep -q '"la"'
node -e '
const fs = require("fs"), f = process.argv[1] + "/index.html";
fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/data-duration="10"/, "data-duration=\"2\"").replace("__shutter = []", "__shutter = [[0.5, 0.8, 6]]").replace("function draw(t) {}", `
const c = document.createElement("canvas");
c.width = 1920; c.height = 1080; film.append(c);
const g = c.getContext("2d");
const [a, b] = ["la", "be"].map((n) => outline(document.querySelector("#art [data-art=" + n + "] :is(path, rect, circle, ellipse)")));
function draw(t) {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 1920, 1080);
  g.save(); g.scale(8, 8); g.fillStyle = "#000";
  g.fill(new Path2D(line(morph(a, b, spring(t - 0.5))))); g.restore();
}`));
fs.writeFileSync(process.argv[1] + "/sound.json", JSON.stringify({ seconds: 2, sections: [[0, "silent"], [1, "groove"]], cues: [["whoosh", 0.2], ["hit", 0.5], ["bell", 1, { note: 76 }]] }));' "$out/own"
film sound "$out/own/sound.json" "$out/own/sound.wav"
film still "$out/own/index.html" "$out/own.png" 0.2 0.6 1.5 | grep -q '"problems": \[\]'
film final "$out/own/index.html" "$out/own.mp4" "$out/own/sound.wav"
raven probe "$out/own.mp4" | grep -q '"frames":60'
echo '{"seconds":1,"cues":[["boom",0]]}' >"$out/bad.json"
if film sound "$out/bad.json" "$out/bad.wav" 2>"$out/error.txt"; then exit 1; fi
grep -q 'boom is not' "$out/error.txt"
