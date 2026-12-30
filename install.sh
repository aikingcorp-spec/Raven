#!/usr/bin/env bash
# Installs raven, and with "film" also the film and director tools, for the current user on Linux.
#   bash install.sh [film]
# No root needed. Every download has a fixed version and a checked SHA-256.
# Programs go to ~/.cache/raven-app, commands to ~/.local/bin. Running it again is quick and safe.
set -euo pipefail

version=0.2.0
node=24.24.0
chrome=159.0.8154.112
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
    ;;
  aarch64)
    arch=arm64 node_arch=arm64 chrome_arch=linux-arm64
    node_sha=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8
    chrome_sha=c9133d3f2ab193c266b6b5611e65d30813c8168896e15d00440df4030757bd00
    ;;
  *) fail "no build for $(uname -m)" ;;
esac
want_film=${1:-}
for tool in curl tar sha256sum ${want_film:+unzip}; do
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

if [ -n "$want_film" ]; then
  if [ ! -d "$app/film" ] || [ ! -d "$app/node" ] || [ ! -d "$app/chrome" ]; then
    free=$(df -Pk "$app" | awk 'NR == 2 { print $4 }')
    [ "$free" -gt 1000000 ] || fail "film needs 1 GB of free disk"
  fi
  if [ ! -d "$app/film" ]; then
    sha=$(listed raven-film.tar.gz)
    fetch "$release/raven-film.tar.gz" "$work/film.tgz" "$sha"
    mkdir "$work/film"
    tar xzf "$work/film.tgz" -C "$work/film"
    place "$work/film" "$app/film"
  fi
  if [ ! -d "$app/node" ]; then
    name=node-v$node-linux-$node_arch
    fetch "https://nodejs.org/dist/v$node/$name.tar.gz" "$work/node.tgz" "$node_sha"
    mkdir "$work/node"
    tar xzf "$work/node.tgz" -C "$work/node" --strip-components=1 "$name/bin/node" "$name/LICENSE"
    place "$work/node" "$app/node"
  fi
  if [ ! -d "$app/chrome" ]; then
    name=chrome-headless-shell-$chrome_arch
    fetch "https://storage.googleapis.com/chrome-for-testing-public/$chrome/$chrome_arch/$name.zip" \
      "$work/chrome.zip" "$chrome_sha"
    unzip -q "$work/chrome.zip" -d "$work"
    place "$work/$name" "$app/chrome"
  fi
  # Containers usually forbid the browser's own sandbox. Films load local files only.
  shell=$app/chrome/chrome-headless-shell
  opens() {
    timeout 60 "$shell" --user-data-dir="$work/profile" "$@" --dump-dom about:blank \
      >"$work/page" 2>"$work/browser.log" && grep -q '<html' "$work/page"
  }
  flags=
  if ! opens; then
    opens --no-sandbox || fail "the browser does not start: $(tail -3 "$work/browser.log")"
    flags=--no-sandbox
  fi
  command_file film <<END
#!/bin/sh
export PATH="$app/raven:$app/node/bin:\$PATH"
export PUPPETEER_EXECUTABLE_PATH="$shell" FILM_CHROME_FLAGS="$flags"
exec node "$app/film/film/film.mjs" "\$@"
END
  command_file director <<END
#!/bin/sh
export PATH="$app/raven:$app/node/bin:\$PATH"
exec node "$app/film/director/director.mjs" "\$@"
END
fi

# Older versions, once no render can still be using them.
find "$root" -mindepth 1 -maxdepth 1 -type d -mtime +1 ! -name "$version" -exec rm -rf {} +
echo "ready: $bin/raven${want_film:+, $bin/film and $bin/director}"
[ -z "$want_film" ] || echo "examples: $app/film/examples/film/script.json and $app/film/examples/story/story.json"
