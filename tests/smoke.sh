#!/usr/bin/env bash
set -euo pipefail
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
ctest --test-dir build -C Release --output-on-failure
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ffmpeg -loglevel error -f lavfi -i testsrc2=size=640x360:rate=30:duration=3 -f lavfi -i sine=frequency=440:duration=3 -c:v libx264 -pix_fmt yuv420p -c:a aac "$tmp/input.mp4"
build/rav transfer examples/vnbot.json "$tmp/timeline.json" 1 30 2 60
build/rav render "$tmp/input.mp4" "$tmp/timeline.json" "$tmp/output.mp4"
build/rav analyze "$tmp/output.mp4" "$tmp/check.json"
grep -q '"full_first": 30,' "$tmp/check.json"
grep -q '"full_first": 60,' "$tmp/check.json"
test "$(ffprobe -v error -select_streams v:0 -show_entries stream=nb_frames -of csv=p=0 "$tmp/output.mp4")" = 90
for file in input output; do
  ffmpeg -v error -i "$tmp/$file.mp4" -map 0:a:0 -c copy -f hash -hash sha256 - > "$tmp/$file.hash"
done
test "$(cat "$tmp/input.hash")" = "$(cat "$tmp/output.hash")"
if build/rav transfer examples/vnbot.json "$tmp/bad.json" 1 0; then exit 1; fi
echo 'Integration tests passed'
