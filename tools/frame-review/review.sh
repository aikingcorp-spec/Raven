#!/usr/bin/env bash
set -euo pipefail
if (( $# < 2 || $# > 3 )); then
  echo 'Usage: review.sh input.mp4 NEW_DIRECTORY [frames-per-window]' >&2
  exit 1
fi
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -- "$2"
ffmpeg -v error -xerror -i "$1" -map 0:v:0 -vsync 0 \
  -vf 'scale=320:180:flags=fast_bilinear' -pix_fmt rgb24 -f rawvideo - |
  "$root/build/frame-review" "${3:-30}" 2>"$2/frames.tsv" |
  ffmpeg -v error -f rawvideo -s 320x180 -pix_fmt rgb24 -i - \
    -vf 'tile=4x4:padding=3:color=gray' -vsync 0 "$2/sheet-%03d.png"
