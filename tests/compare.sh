#!/usr/bin/env bash
set -euo pipefail
source_clip=${1:?Pass the VNBot brand clip, or a 30 fps test clip}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for round in 1 2 3; do
  order=(build build-blood)
  if [[ "$round" = 2 ]]; then order=(build-blood build); fi
  for backend in "${order[@]}"; do
    echo "$backend round $round"
    "$backend/rav" analyze "$source_clip" "$tmp/$backend.json"
    "$backend/rav" render "$source_clip" examples/recolor.json "$tmp/$backend.mp4"
  done
  cmp "$tmp/build.json" "$tmp/build-blood.json"
  cmp "$tmp/build.mp4" "$tmp/build-blood.mp4"
  echo "identical JSON and MP4"
  rm "$tmp/"*.json "$tmp/"*.mp4
done
