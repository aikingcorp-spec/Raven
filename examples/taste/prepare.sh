#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
bash ../interview/prepare.sh
mkdir -p media
cd media
while read -r hash name; do
  case "$name" in
    9046232*) spec=720_1280_24 ;;
    854008*|3571264*) spec=1280_720_30 ;;
    *) spec=1280_720_25 ;;
  esac
  id=${name%.mp4}
  if [[ ! -f "$name" ]]; then
    curl --retry 2 -fsSL "https://videos.pexels.com/video-files/$id/$id-hd_${spec}fps.mp4" -o "$name.part"
    echo "$hash  $name.part" | sha256sum -c -
    mv "$name.part" "$name"
  fi
  echo "$hash  $name" | sha256sum -c -
done < ../sources.sha256
