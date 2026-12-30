#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
base=https://assets.science.nasa.gov/content/dam/science/cds/svs/a010000/a012800/a012825
fetch() {
  [ -f "$1" ] || curl -fLsS --retry 2 "$base/$2" -o "$1"
  echo "$3  $1" | sha256sum -c -
}
fetch Sarah_Jones.mp4 Sarah_Jones.mp4 2303fca001f7810ad2e5dab04cca1024cd97af06ed1a8b6995e07591f1df65fa
fetch ISS_Airglow.mp4 ISS_Airglow.mp4 f3b58d1fe469bf5bd74973a76f7213cf6d353b599805290e0ee9c22944e5232d
fetch sarah.srt SarahJones-en_US.srt 6a2f50a9bda61dfcc4a469ce713a4d63e29b9e90c621e06d46615810583d5c7b
