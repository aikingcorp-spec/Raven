#!/usr/bin/env bash
# What tidying removes and, more important, what it leaves alone: bash tests/tidy.sh
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export RAVEN_STATE_DIR=$dir/state XDG_CACHE_HOME=$dir/cache
cd "$dir"
film() { node "$here/film/film.mjs" "$@"; }
made() { # KIND PATH
  node --input-type=module -e 'const { made } = await import(process.argv[1]); made(process.argv[2], process.argv[3]);' "$here/film/tidy.mjs" "$1" "$2"
}
old() { find "$@" -exec touch -h -d '9 days ago' {} +; }
aged() { # as if everything had been written down nine days ago
  node -e '
const fs = require("fs"), f = process.env.RAVEN_STATE_DIR + "/made.jsonl";
fs.writeFileSync(f, fs.readFileSync(f, "utf8").trim().split("\n").map((l) => { const e = JSON.parse(l); e.time -= 9 * 864e5; if (e.changed) e.changed = fs.statSync(e.path).mtimeMs; return JSON.stringify(e) + "\n"; }).join(""));'
}
echo mine >mine.txt
echo draft >draft.mp4 && made draft draft.mp4
echo draft >replaced.mp4 && made draft replaced.mp4
echo film >film.mp4 && made film film.mp4
mkdir study && echo x >study/a && made draft study
mkdir shown && ln -s "$dir/mine.txt" shown/link && made draft shown
mkdir full && echo film >full/film.mp4 && made draft full && made film full/film.mp4
film new project >/dev/null
mkdir .film-dead && made scratch .film-dead
old draft.mp4 replaced.mp4 film.mp4 study shown full project .film-dead
aged
echo 'edited by the user' >replaced.mp4

film tidy | tee state.txt | grep -q '"automatic": "off"'
grep -q 'draft.mp4' state.txt
if grep -q 'replaced.mp4\|full' state.txt; then exit 1; fi
# Switched off, only the folder of a killed run goes.
film blocks title >/dev/null
[ ! -e .film-dead ] && [ -e draft.mp4 ] && [ -e study ]
# Too young for thirty days.
film tidy on 30 | grep -q 'after 30 days'
film blocks title >/dev/null
[ -e draft.mp4 ]
film tidy on 7 >/dev/null
film blocks title >/dev/null
[ ! -e draft.mp4 ] && [ ! -e study ] && [ ! -e shown ]
[ -e mine.txt ] && [ -e replaced.mp4 ] && [ -e film.mp4 ] && [ -e full/film.mp4 ] && [ -e project/index.html ]
film tidy off | grep -q '"automatic": "off"'
echo draft >new.mp4 && made draft new.mp4
film tidy now | grep -q 'new.mp4'
[ ! -e new.mp4 ] && [ -e project ]
film tidy now --projects | grep -q project
[ ! -e project ] && [ -e film.mp4 ] && [ -e full/film.mp4 ] && [ -e mine.txt ]
if film tidy sometimes 2>/dev/null; then exit 1; fi
echo ok
