#!/usr/bin/env bash
# Directs a small film with made-up tools and stand-in clips: bash tests/direct.sh NEW_DIR
# No video service is called. Needs raven and ffmpeg.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir "$1"
out=$(realpath "$1")
film() { node film/film.mjs "$@"; }
make() { # PICTURE SECONDS FILE
  ffmpeg -v error -f lavfi -i "$1" -f lavfi -i "sine=f=300:d=$2" -t "$2" \
    -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac "$3"
}
has() { # EXPRESSION over the JSON on stdin: o is all of it, u its units by name
  node -e '
const o = JSON.parse(require("fs").readFileSync(0));
const u = Object.fromEntries((o.units ?? []).map((v) => [v.unit, v]));
if (!new Function("o", "u", "return " + process.argv[1])(o, u)) {
  console.error("not true: " + process.argv[1], JSON.stringify(o, null, 1));
  process.exit(1);
}' "$1"
}

make testsrc2=s=640x360:r=24 4 "$out/a.mp4"
make "color=0x884422:s=640x360:r=24,noise=alls=40:allf=t" 6 "$out/b.mp4"
printf "file a.mp4\nfile b.mp4\n" >"$out/both.txt"
ffmpeg -v error -f concat -i "$out/both.txt" -c copy "$out/both.mp4"
for name in lan cup shop; do
  ffmpeg -v error -f lavfi -i testsrc2=s=600x600 -frames:v 1 "$out/$name.png"
done
cat >"$out/movie.json" <<'JSON'
{ "recipe": "scripted-ai", "look": "warm evening light", "size": [1280, 720],
  "tools": {
    "small": { "via": "own key", "ways": ["text", "first"], "seconds": [4, 8] },
    "large": { "via": "mcp", "ways": ["text", "refs", "extend"], "seconds": [4, 30], "images": 9, "videos": 1, "faces": false, "multi": true, "cost_per_second": 2 } },
  "assets": {
    "lan": { "is": "person", "files": "lan.png", "about": "Lan, a shop owner" },
    "cup": { "is": "product", "files": ["cup.png"], "about": "the paper cup" },
    "shop": { "is": "place", "files": "shop.png", "about": "a small coffee shop" } },
  "shots": [
    { "id": "hook", "scene": "night", "seconds": 4, "show": "{lan} pushes {cup} away.", "uses": ["shop"], "text": "23:40",
      "block": { "camera": [{ "at": [2.5, 1.6, 3.5], "look": [0, 1.2, 0] }, { "t": 4, "at": [1.2, 1.5, 2.2], "look": [0, 1.4, 0] }],
        "things": [{ "is": "person", "at": [0, 0, -0.4] }, { "is": "box", "size": [1.6, 0.8, 0.7], "at": [0, 0, 0.4] }] } },
    { "id": "want", "scene": "night", "seconds": 6, "show": "Close on {lan}. She breathes out.", "say": "Lại thêm một đơn nữa.",
      "block": { "camera": [{ "at": [0.6, 1.6, 1.1], "look": [0, 1.55, -0.4], "fov": 30 }], "things": [{ "is": "person", "at": [0, 0, -0.4] }] } },
    { "id": "after", "scene": "morning", "seconds": 5, "show": "{lan} opens the door of {shop}." },
    { "id": "last", "scene": "morning", "seconds": 3, "show": "The street wakes up.", "continues": true },
    { "id": "end", "seconds": 3, "way": "graphics", "show": "Name and address", "text": { "text": "Mộc Coffee", "at": 0.5 } } ] }
JSON
film direct "$out/movie.json" >"$out/plan.json"
# One scene is one order, references are numbered as attached, the layout clip comes along.
has 'u["hook+want"].state === "order" && u["hook+want"].tool === "large" && u["hook+want"].cost === 20' <"$out/plan.json"
has 'u["hook+want"].attach.map((a) => a.as).join() === "@Image 1,@Image 2,@Image 3,@Video 1"' <"$out/plan.json"
has 'u["hook+want"].prompt.includes("4-10 s: Close on Lan, a shop owner (@Image 1)")' <"$out/plan.json"
has 'u["hook+want"].not.small.length && u.last.state === "waits" && u.end.state === "make"' <"$out/plan.json"
raven probe "$out/movie.raven/previs/hook+want.mp4" | grep -q '"frames":240'
film cut "$out/movie.json" "$out/draft.mp4" --draft | has 'o.missing.length === 4 && o.seconds === 21'
if film cut "$out/movie.json" "$out/no.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q 'no kept take for hook+want' "$out/error.txt"

film take "$out/movie.json" hook+want "$out/both.mp4" --cost 20 |
  has 'o.take === 1 && !o.warnings.some((w) => /cuts/.test(w))'
film keep "$out/movie.json" hook+want 1
film take "$out/movie.json" after "$out/a.mp4" | has 'o.warnings.some((w) => w.includes("needs 5 s"))'
film keep "$out/movie.json" after 1 --no "the door is another door"
film direct "$out/movie.json" | has 'u["hook+want"].state === "kept" && u.after.misses[0].includes("door")'
film take "$out/movie.json" after "$out/b.mp4" >/dev/null
# The sheet: three references on top, ten moments of the clip below, no empty cell among them.
ffmpeg -v error -i "$out/movie.raven/sheets/after-2.png" -vf scale=5:3:flags=area,format=gray -f rawvideo - |
  node -e 'const c = [...require("fs").readFileSync(0)]; if (c.filter((v) => v > 45).length !== 13) throw Error("empty cells: " + c)'
film keep "$out/movie.json" after 2 --in 0.5
film direct "$out/movie.json" | has 'u.last.state === "order" && u.last.attach[0].file.includes("after-2")'
film take "$out/movie.json" last "$out/b.mp4" >/dev/null
film keep "$out/movie.json" last 1
film take "$out/movie.json" end "$out/a.mp4" >/dev/null
film keep "$out/movie.json" end 1
film cut "$out/movie.json" "$out/film.mp4" | has 'o.seconds === 21 && !o.missing.length'
raven probe "$out/film.mp4" | grep -q '"frames":630,'

# Someone else's tools: the plan bends to what they can do, or says why not.
sed 's/"faces": false/"faces": false, "sound": false/' "$out/movie.json" >"$out/mute.json"
film direct "$out/mute.json" | has 'u.want.state === "blocked" && u.want.why.large[0].includes("no sound")'
sed 's/"videos": 1, //; s/, "extend"//' "$out/movie.json" >"$out/still.json"
film direct "$out/still.json" | has 'u["hook+want"].attach.length === 3 && u["hook+want"].warnings.some((w) => w.includes("block"))'
sed 's/"is": "person", "files"/"is": "person", "real": true, "files"/' "$out/movie.json" >"$out/real.json"
film direct "$out/real.json" | has 'u.hook.why.large[0].includes("real people")'

# Every starter is a movie that `direct` accepts once the shots are written.
for name in $(film recipes | node -p 'Object.keys(JSON.parse(require("fs").readFileSync(0))).join(" ")'); do
  film recipes "$name" "$out/$name.json" >/dev/null
  sed -i 's/"show": ""/"show": "x"/' "$out/$name.json"
  film direct "$out/$name.json" | has 'o.warnings.every((w) => !w.includes("suits"))'
done
if compgen -G "$out/.edit-*" >/dev/null; then exit 1; fi
