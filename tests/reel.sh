#!/usr/bin/env bash
# Makes reels from a synthetic speaker: bash tests/reel.sh NEW_DIR [clips]
# With "clips" it only writes the test material. Needs ffmpeg, and raven for the rest.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir "$1"
out=$(realpath "$1")
# "Speech" is a tone for 1.6 s, then 0.9 s of silence, five times.
if command -v ffmpeg >/dev/null; then make=ffmpeg; else make=${FFMPEG:?}; fi
"$make" -v error -f lavfi -i testsrc2=s=1280x720:r=30000/1001:d=12.5 \
  -f lavfi -i "sine=f=220:r=48000:d=12.5,volume='if(lt(mod(t,2.5),1.6),1,0)':eval=frame" \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac "$out/talk.mp4"
"$make" -v error -f lavfi -i mandelbrot=s=640x360:r=24 -t 5 -c:v libx264 -preset ultrafast -pix_fmt yuv420p "$out/broll.mp4"
cat >"$out/talk.srt" <<'SRT'
1
00:00:00,000 --> 00:00:01,600
Quán nhỏ cần ba điều.

2
00:00:02,500 --> 00:00:04,100
Một là giá rõ ràng.

3
00:00:05,000 --> 00:00:06,600
Hai là trả lời nhanh.

4
00:00:07,500 --> 00:00:09,100
Ba là nhớ khách quen.

5
00:00:10,000 --> 00:00:11,600
Bạn thử hôm nay nhé!
SRT
cat >"$out/host.json" <<'JSON'
{ "template": "host", "host": "talk.mp4", "words": "talk.srt", "hook": "Ba điều giữ khách",
  "broll": [{ "src": "broll.mp4", "at": "trả lời", "to": "nhanh" }], "end": { "text": "Lưu lại nhé", "note": "@moc.example" } }
JSON
[ "${2:-}" != clips ] || exit 0
film() { node film/film.mjs "$@"; }
film reel | grep -q '"split"'
film reel "$out/host.json" "$out/host.mp4" | tee "$out/host.txt"
# Four pauses of 0.9 s shrink to a breath of 0.2 s.
node -e '
const { seconds, removed_seconds: r } = JSON.parse(require("fs").readFileSync(process.argv[1]));
if (Math.abs(seconds - 9) > 0.4 || r < 3) throw Error("pauses are still there: " + seconds);' "$out/host.txt"
raven probe "$out/host.mp4" | grep -q '"size":\[1080,1920\]'

sed 's/"host"/"split"/; s/"template": "split"/"template": "split", "captions": "pop"/' "$out/host.json" |
  sed 's/"split": "talk.mp4"/"host": "talk.mp4"/' >"$out/split.json"
film reel "$out/split.json" "$out/split.mp4"
cat >"$out/list.json" <<'JSON'
{ "template": "list", "host": "talk.mp4", "words": "talk.srt", "captions": "clean", "music": false, "pauses": false,
  "points": [{ "text": "Giá rõ ràng", "at": "giá" }, { "text": "Trả lời nhanh", "at": "trả lời" }, { "text": "Nhớ khách quen", "at": "nhớ" }] }
JSON
film reel "$out/list.json" "$out/list.mp4" | grep -q '"seconds": 11'
cat >"$out/voice.json" <<'JSON'
{ "template": "voice", "voice": "talk.mp4", "words": "talk.srt", "from": 2.4, "to": 7, "broll": [{ "src": "broll.mp4" }, { "src": "broll.mp4", "in": 2 }] }
JSON
film reel "$out/voice.json" "$out/voice.mp4" --max-mb 2
test "$(stat -c %s "$out/voice.mp4")" -le 2000000

# A voice maker's times for every character, and a script without times.
node -e '
const text = "[vui] Quán nhỏ cần ba điều. Một là giá rõ ràng.", c = [...text];
const at = c.map((_, i) => 0.1 + i * 0.08);
require("fs").writeFileSync(process.argv[1] + "/voice-times.json", JSON.stringify({ alignment: { characters: c, character_start_times_seconds: at, character_end_times_seconds: at.map((v) => v + 0.08) } }));
require("fs").writeFileSync(process.argv[1] + "/words.txt", "Quán nhỏ cần ba điều. Một là giá rõ ràng.");' "$out"
for words in voice-times.json words.txt; do
  sed "s/talk.srt/$words/; s/\"at\": \"trả lời\", \"to\": \"nhanh\"/\"at\": \"giá\", \"seconds\": 1/" "$out/host.json" >"$out/tts.json"
  rm -f "$out/tts.mp4"
  film reel "$out/tts.json" "$out/tts.mp4"
done
sed 's/voice-times/words/; s/"at": "giá"/"at": "vui"/' "$out/tts.json" >"$out/tts-bad.json"
if film reel "$out/tts-bad.json" "$out/tts-bad.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q 'nobody says "vui"' "$out/error.txt"
# Only the named passages stay, and pictures still sit on the words.
cat >"$out/keep.json" <<'JSON'
{ "template": "host", "host": "talk.mp4", "words": "talk.srt", "music": false,
  "keep": [["Quán nhỏ", "điều"], ["Hai là", "nhanh"], ["Bạn thử", "nhé"]],
  "stickers": [{ "src": "dot.svg", "at": "trả lời", "to": "nhanh", "size": 0.1 }] }
JSON
echo '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><circle cx="4" cy="4" r="4" fill="red"/></svg>' >"$out/dot.svg"
film reel "$out/keep.json" "$out/keep.mp4" | tee "$out/keep.txt"
node -e '
const { seconds, said } = JSON.parse(require("fs").readFileSync(process.argv[1]));
if (Math.abs(seconds - 5.2) > 0.5 || said.length !== 3 || !said[1].endsWith("Hai là trả lời nhanh.")) throw Error(seconds + " " + said);' "$out/keep.txt"
sed 's/"Hai là", "nhanh"/"Hai là", "điều"/' "$out/keep.json" >"$out/keep-bad.json"
if film reel "$out/keep-bad.json" "$out/keep-bad.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q 'keep\[1\]: nobody says "điều" after "Hai là"' "$out/error.txt"
# A look needs somebody to cut out.
sed 's/"template": "host"/"template": "host", "look": "poster"/' "$out/host.json" >"$out/nobody.json"
if film reel "$out/nobody.json" "$out/nobody.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q 'needs a person' "$out/error.txt"

# The clock comes from the voice, the spelling from the text.
node --input-type=module -e '
import { align } from "./film/reel/words.mjs";
const heard = "a an gọi ba mươi khách nhé".split(" ").map((word, i) => ({ word, start: i, end: i + 0.8 }));
const { words, same } = align(heard, "An gọi 30 khách quen, nhé!");
const got = words.map((w) => w.word + "@" + w.start.toFixed(1)).join(" ");
if (!/^An@1.0 gọi@2.0 30@[34].0 khách@5.0 quen,@5.[0-9] nhé!@6.0$/.test(got)) throw Error(got);
if (same < 0.6 || words.some((w, i) => i && w.start < words[i - 1].start)) throw Error(got + " " + same);'

# Mistakes name themselves.
sed 's/trả lời/trả tiền/' "$out/host.json" >"$out/bad.json"
if film reel "$out/bad.json" "$out/bad.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q 'broll\[0\].at: nobody says "trả tiền"' "$out/error.txt"
test ! -e "$out/bad.mp4"
if compgen -G "$out/.reel-*" >/dev/null; then exit 1; fi
