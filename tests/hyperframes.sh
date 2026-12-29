#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -r examples/hf examples/hf-job.json "$work/"
cp "${1:?Pass the path to gsap.min.js}" "$work/hf/gsap.min.js"
render() {
  node tools/hyperframes.mjs "$work/hf-job.json" "$work/check.mp4"
}
render > "$work/result.json"
cat "$work/result.json"
node -e '
const {stream:s} = require(process.argv[1]);
if (s.width !== 640 || s.height !== 360 || +s.nb_frames !== 60 || +s.duration !== 2) process.exit(1);
' "$work/result.json"
ffmpeg -v error -i "$work/check.mp4" -f framemd5 - > "$work/frames"
test "$(grep -v '^#' "$work/frames" | cut -d, -f6 | sort -u | wc -l)" -gt 30
if render 2>"$work/error"; then exit 1; fi
grep -q 'Expected a new' "$work/error"
