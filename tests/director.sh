#!/usr/bin/env bash
# Runs the whole director way with stand-in providers: bash tests/director.sh NEW_DIR
# Needs raven and ffmpeg on PATH. Nothing is paid for and nothing leaves the machine.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir "$1"
out=$(realpath "$1")
director() { node director/director.mjs "$@"; }
node --test director/test.mjs
director board examples/story/story.json "$out/board" | tee "$out/board.json"
test -s "$out/board/sheet.png"
raven probe "$out/board/animatic.mp4" | grep -q '"seconds":24'

# The picture provider copies the layout. The one that looks is wrong once, then right.
cat >"$out/look.mjs" <<JS
import fs from "node:fs";
import { load } from "$PWD/director/story.mjs";
import { exam } from "$PWD/director/prompt.mjs";
const [prompt, picture] = process.argv.slice(2);
if (/want/.test(prompt)) throw Error("the answers leaked into the questions");
const story = load("$PWD/examples/story/story.json");
const id = /\/(s\d)-/.exec(picture)[1];
const answers = Object.fromEntries(exam(story, story.shots.find((s) => s.id === id)).map((q) => [q.id, q.want]));
if (id === "s2" && picture.endsWith("s2-picture-1.png")) answers.left = "lan";
console.log("Here you go:", JSON.stringify(answers));
JS
cat >"$out/media.json" <<JSON
{ "picture": "copy", "video": "clip", "answers": "look", "providers": {
  "copy": { "kind": "command", "makes": "picture", "price": 0.1, "run": ["cp", "$out/board/layout/s1.png", "{out}"] },
  "clip": { "kind": "command", "makes": "video", "price_per_second": 0.05, "run": ["ffmpeg", "-v", "error", "-loop", "1", "-i", "{first}", "-t", "{seconds}", "-r", "24", "-pix_fmt", "yuv420p", "{out}"] },
  "look": { "kind": "command", "makes": "answers", "price": 0.01, "run": ["node", "$out/look.mjs", "{prompt}", ["{picture}"]] } } }
JSON
if director draw "$out/board" --media "$out/media.json" 2>"$out/error.txt"; then exit 1; fi
grep -q 'give --budget' "$out/error.txt"
director draw "$out/board" --media "$out/media.json" --dry | grep -q '"spent": 0'
director cast "$out/board" --media "$out/media.json" --dry | grep -q person-lan
# Money for four tries only: s1, s2 twice, s3.
director draw "$out/board" --media "$out/media.json" --budget 0.45 | tee "$out/poor.json"
grep -q '"spent": 0.44' "$out/poor.json"
grep -q 'stopped' "$out/poor.json"
director draw "$out/board" --media "$out/media.json" --budget 2 | tee "$out/draw.json"
grep -q '"spent": 0.77' "$out/draw.json"
node --input-type=module -e "
import fs from 'node:fs';
import { repair } from '$PWD/director/prompt.mjs';
console.log(repair(JSON.parse(fs.readFileSync('$out/board/takes.json')).shots.s2.takes[0].wrong));" |
  grep -q 'TUAN must be on the left'
director film "$out/board" --media "$out/media.json" --budget 9 --shots s1,s2 | tee "$out/film.json"
grep -q '"accepted": "s1-video-1.mp4"' "$out/film.json"

# A shot made somewhere else.
director take "$out/board" s3 "$out/board/layout/s3.png"
director ask "$out/board" s3 | tee "$out/ask.json"
if grep -q '"want"' "$out/ask.json"; then exit 1; fi
echo '{"count":"1"}' >"$out/answers.json"
director answer "$out/board" s3 "$out/answers.json" | grep -q '"pass": false'
director cut "$out/board"
raven render "$out/board/job.json" "$out/film.mp4"
raven probe "$out/film.mp4" | grep -q '"frames":576'
