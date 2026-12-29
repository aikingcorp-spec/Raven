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
