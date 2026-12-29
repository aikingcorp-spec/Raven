#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p fonts
fetch() {
  local file=$1 url=$2 sha=$3
  if [[ ! -f "$file" ]]; then
    curl -fLsS --retry 2 "$url" -o "$file.part"
    echo "$sha  $file.part" | sha256sum -c -
    mv "$file.part" "$file"
  else
    echo "$sha  $file" | sha256sum -c -
  fi
}
font=https://raw.githubusercontent.com/notofonts/noto-fonts/main/hinted/ttf/NotoSans
fetch fonts/NotoSans-Bold.ttf "$font/NotoSans-Bold.ttf" c976e4b1b99edc88775377fcc21692ca4bfa46b6d6ca6522bfda505b28ff9d6a
base=https://assets.science.nasa.gov/content/dam/science/cds/svs/a010000/a012800/a012825
fetch Sarah_Jones.mp4 "$base/Sarah_Jones.mp4" 2303fca001f7810ad2e5dab04cca1024cd97af06ed1a8b6995e07591f1df65fa
fetch ISS_Airglow.mp4 "$base/ISS_Airglow.mp4" f3b58d1fe469bf5bd74973a76f7213cf6d353b599805290e0ee9c22944e5232d
