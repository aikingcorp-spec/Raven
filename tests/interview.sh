#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dir=examples/interview
node "$dir/edit.mjs" "$dir/Sarah_Jones.mp4" "$dir/ISS_Airglow.mp4" "$work/render.mp4"
"${RAVEN:-raven}" analyze "$work/render.mp4" >"$work/timeline.json"
ffprobe -v error -show_entries stream=codec_type,duration -of json "$work/render.mp4" > "$work/streams.json"
node - "$work" <<'JS'
const assert = require('node:assert/strict');
const root = process.argv[2];
const timeline = require(root + '/timeline.json');
const { streams } = require(root + '/streams.json');
assert.equal(timeline.frames, 600);
assert.deepEqual(timeline.cut_candidates, [123, 291, 411, 555]);
assert.deepEqual(streams.map(s => s.codec_type), ['video', 'audio']);
for (const stream of streams) assert.ok(Math.abs(Number(stream.duration) - 20) < 1 / 30);
JS
