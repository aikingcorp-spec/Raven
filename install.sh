#!/usr/bin/env bash
# Installs raven for the current user on Linux.
#   bash install.sh        raven alone
#   bash install.sh reel   also the film command, enough for reels and speech
#   bash install.sh film   also a browser, which films are drawn with
# Uses the Node and the Chrome or Chromium of this computer and downloads only what is missing.
# RAVEN_BROWSER=/path/to/chrome picks one, RAVEN_BROWSER=own downloads one anyway.
# No root needed. Every download has a fixed version and a checked SHA-256.
# Programs go to ~/.cache/raven-app, commands to ~/.local/bin. Running it again is quick and safe.
set -euo pipefail

version=0.7.0
node=24.24.0
chrome=159.0.8154.112
skia=0.1.80
release=${RAVEN_RELEASE_URL:-https://github.com/tonynak04-source/Raven/releases/download/v$version}
root=$HOME/.cache/raven-app
app=$root/$version
bin=$HOME/.local/bin

fail() {
  echo "raven install: $*" >&2
  exit 1
}
[ "$(uname -s)" = Linux ] || fail "this installer is for Linux"
case $(uname -m) in
  x86_64)
    arch=amd64 node_arch=x64 chrome_arch=linux64
    node_sha=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
    chrome_sha=698e182d4e1144476a76e1453057a7cd8b4a5532270ff8813942df620b02a802
    skia_sha=ecc8e67c4ffc3973bac790a743c359fbc6edb3a3d46cc2cb32916ed3a58b4d00
    ;;
  aarch64)
    arch=arm64 node_arch=arm64 chrome_arch=linux-arm64
    node_sha=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8
    chrome_sha=c9133d3f2ab193c266b6b5611e65d30813c8168896e15d00440df4030757bd00
    skia_sha=262a75ae3135d98b9eb3f33912692867f64f9922fd4dacebb54a23b3d6b9d3a8
    ;;
  *) fail "no build for $(uname -m)" ;;
esac
want=${1:-}
case $want in "" | reel | film) ;; *) fail "unknown part $want: use reel or film" ;; esac
for tool in curl tar sha256sum; do
  command -v "$tool" >/dev/null || fail "$tool is missing"
done
mkdir -p "$app" "$bin"
# Another bot on the same computer may install at the same time.
work=$(mktemp -d "$app/.new-XXXXXX")
trap 'rm -rf "$work"' EXIT

fetch() { # URL FILE SHA256
  echo "downloading ${1##*/}"
  curl -fsSL --retry 3 --connect-timeout 20 -o "$2" "$1" || fail "cannot download $1"
  echo "$3  $2" | sha256sum -c --quiet - >&2 || fail "wrong checksum for $1"
}
listed() { # NAME: its checksum in the release
  [ -s "$work/sums" ] || curl -fsSL --retry 3 -o "$work/sums" "$release/SHA256SUMS" ||
    fail "cannot download $release/SHA256SUMS"
  awk -v n="$1" '$2 == n { print $1; found = 1 } END { exit !found }' "$work/sums" ||
    fail "$1 is not in SHA256SUMS"
}
room() { # MEGABYTES
  [ "$(df -Pm "$root" | awk 'NR == 2 { print $4 }')" -gt "$1" ] || fail "$1 MB of free disk are needed"
}
place() { # NEW TARGET: whole folder or nothing
  mv -T "$1" "$2" 2>/dev/null || [ -d "$2" ] || fail "cannot write $2"
}
command_file() { # NAME: reads the script from stdin
  cat >"$work/$1.sh"
  chmod 755 "$work/$1.sh"
  mv -f "$work/$1.sh" "$bin/$1"
}

if [ ! -d "$app/raven" ]; then
  name=raven-linux-$arch.tar.gz
  sha=$(listed "$name")
  fetch "$release/$name" "$work/raven.tgz" "$sha"
  tar xzf "$work/raven.tgz" -C "$work"
  "$work/raven/raven" doctor >/dev/null || fail "raven does not run here"
  place "$work/raven" "$app/raven"
fi
command_file raven <<END
#!/bin/sh
exec "$app/raven/raven" "\$@"
END

# Node and the browser stay the same over many versions, so versions share them.
if [ -n "$want" ]; then
  if [ ! -d "$app/film" ]; then
    room 100
    sha=$(listed raven-film.tar.gz)
    fetch "$release/raven-film.tar.gz" "$work/film.tgz" "$sha"
    mkdir "$work/film"
    tar xzf "$work/film.tgz" -C "$work/film"
    place "$work/film" "$app/film"
  fi
  node_bin=$(command -v node || true)
  if [ -n "$node_bin" ] && "$node_bin" -e 'process.exit(parseInt(process.versions.node) < 24 ? 1 : 0)' 2>/dev/null; then
    echo "using $node_bin"
  else
    node_bin=$root/node-$node/bin/node
    if [ ! -d "$root/node-$node" ]; then
      room 300
      name=node-v$node-linux-$node_arch
      fetch "https://nodejs.org/dist/v$node/$name.tar.gz" "$work/node.tgz" "$node_sha"
      mkdir "$work/node"
      tar xzf "$work/node.tgz" -C "$work/node" --strip-components=1 "$name/bin/node" "$name/LICENSE"
      place "$work/node" "$root/node-$node"
    fi
  fi
  command_file film <<END
#!/bin/sh
export PATH="$app/raven:$(dirname "$node_bin"):\$PATH"
[ ! -f "$root/browser" ] || . "$root/browser"
for skia in "$root/skia-$skia"/*.node; do
  [ ! -f "\$skia" ] || export NAPI_RS_NATIVE_LIBRARY_PATH="\$skia"
done
exec "$node_bin" "$app/film/film/film.mjs" "\$@"
END
fi

if [ "$want" = film ]; then
  # Draws films that are one canvas, without a browser. Where it does not run, the browser does it.
  if [ ! -d "$root/skia-$skia" ]; then
    room 100
    name=canvas-linux-$node_arch-gnu
    fetch "https://registry.npmjs.org/@napi-rs/$name/-/$name-$skia.tgz" "$work/skia.tgz" "$skia_sha"
    mkdir "$work/skia"
    tar xzf "$work/skia.tgz" -C "$work/skia" --strip-components=1
    place "$work/skia" "$root/skia-$skia"
  fi
  # All other films and stills need a browser. One that is already here saves 280 MB.
  flags=
  opens() { # BROWSER: as film does it, without its sandbox if a container forbids that. Films load local files only.
    local flag
    for flag in "" --no-sandbox; do
      if PUPPETEER_EXECUTABLE_PATH=$1 FILM_CHROME_FLAGS=$flag timeout 60 "$node_bin" "$app/film/film/try-browser.mjs" \
        >"$work/browser.log" 2>&1 </dev/null; then
        flags=$flag
        return
      fi
    done
    echo "$1 does not start: $(grep -m 3 . "$work/browser.log")"
    return 1
  }
  recent() { # BROWSER: version 120 or later
    local major
    major=$(timeout 20 "$1" --version 2>/dev/null </dev/null | grep -oE '[0-9]+\.[0-9.]+' | head -1 | cut -d. -f1)
    [ "${major:-0}" -ge 120 ]
  }
  own=$root/chrome-$chrome
  browser=
  # Headless Shell first: it draws films faster than a full browser.
  if [ "${RAVEN_BROWSER:-}" != own ]; then
    for found in "${RAVEN_BROWSER:-}" "${PUPPETEER_EXECUTABLE_PATH:-}" \
      "$(command -v chrome-headless-shell || true)" \
      "$HOME"/.cache/puppeteer/chrome-headless-shell/*/*/chrome-headless-shell \
      "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/*/*headless*shell \
      "$own/chrome-headless-shell" \
      "$(command -v google-chrome-stable || true)" "$(command -v google-chrome || true)" \
      "$(command -v chromium || true)" "$(command -v chromium-browser || true)"; do
      [ -x "$found" ] && [ ! -d "$found" ] && recent "$found" && opens "$found" || continue
      browser=$found
      echo "using $browser"
      break
    done
  fi
  if [ -z "$browser" ]; then
    if [ ! -d "$own" ]; then
      command -v unzip >/dev/null || fail "unzip is missing"
      room 600
      name=chrome-headless-shell-$chrome_arch
      fetch "https://storage.googleapis.com/chrome-for-testing-public/$chrome/$chrome_arch/$name.zip" \
        "$work/chrome.zip" "$chrome_sha"
      unzip -q "$work/chrome.zip" -d "$work"
      place "$work/$name" "$own"
    fi
    browser=$own/chrome-headless-shell
    opens "$browser" || fail "no browser works here"
  fi
  printf 'export PUPPETEER_EXECUTABLE_PATH="%s" FILM_CHROME_FLAGS="%s"\n' "$browser" "$flags" >"$work/browser.txt"
  mv -f "$work/browser.txt" "$root/browser"
fi

# Older versions, once no render can still be using them.
find "$root" -mindepth 1 -maxdepth 1 -type d -mtime +1 \
  ! -name "$version" ! -name "node-$node" ! -name "chrome-$chrome" \
  ! -name "skia-$skia" -exec rm -rf {} +
echo "ready: $bin/raven${want:+ and $bin/film}"
