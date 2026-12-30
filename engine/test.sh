#!/usr/bin/env bash
# End-to-end checks: bash test.sh path/to/raven [path/to/ffmpeg]
set -euo pipefail
raven=$(realpath "$1")
export RAVEN_FFMPEG=${2:-$(command -v ffmpeg)}
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
export RAVEN_CACHE=$dir/cache
ff() { "$RAVEN_FFMPEG" -v error -nostdin -y "$@"; }
get() { grep -o "\"$1\":[0-9]*" | head -1 | cut -d: -f2; }
fails() {
  local want=$1 code=0
  shift
  "$@" >out.txt 2>err.txt || code=$?
  [[ $code == "$want" ]] || { echo "expected exit $want, got $code: $*"; cat out.txt err.txt; exit 1; }
}
render() { "$raven" render "$@" 2>/dev/null; }

ff -f lavfi -i color=black:s=64x64:r=10:d=1 -f lavfi -i color=white:s=64x64:r=10:d=1 \
  -filter_complex "overlay=enable='gte(n,5)'" -c:v libx264 cut.mp4
analysis=$("$raven" analyze cut.mp4)
[[ $(get frames <<<"$analysis") == 10 && $analysis == *'"cut_candidates":[5]'* ]]

ff -f lavfi -i testsrc2=s=640x360:r=30:d=12 -f lavfi -i sine=440:d=12 -c:v libx264 -preset ultrafast -c:a aac a.mp4
ff -f lavfi -i mandelbrot=s=480x640:r=25 -t 6 -c:v libx264 -preset ultrafast b.mp4
echo '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#0a7"/></svg>' >logo.svg

job() {
  cat <<J
{"version": 1, "size": [480, 270], "fps": 24,
 "shots": [
  {"src": "a.mp4", "in": 1, "duration": 6.5, "zoom": [1, 1.2]},
  {"src": "b.mp4", "duration": 2, "speed": [2, 0.5], "look": "film", "transition": {"type": "whip-left", "duration": 0.5}},
  {"src": "a.mp4", "in": 9, "duration": 1, "reverse": true, "flip": true, "hit": "slam"},
  {"color": "#102030", "duration": 1, "transition": {"type": "fade", "duration": 0.25}}],
 "layers": [
  {"text": "Đà Lạt & bạn", "at": 0.5, "duration": 2},
  {"text": "$1", "at": 5.5, "duration": 1, "style": "caption", "enter": "slide"},
  {"text": "Mít\nHướng dẫn viên", "at": 7, "duration": 1.5, "style": "lower-third"},
  {"image": "logo.svg", "at": 9.5, "duration": 1, "size": 0.2}],
 "audio": [{"src": "a.mp4", "gain_db": -6, "fade_in": 0.2}, {"src": "a.mp4", "at": 3, "duration": 1}]}
J
}

"$raven" doctor
job "first caption" >one.json
job "second caption" >two.json

render one.json one.mp4 | tee result.txt
[[ $(get frames <result.txt) == 252 ]]
ff -i one.mp4 -map 0:v -f framemd5 frames.txt
[[ $(grep -vc '^#' frames.txt) == 252 ]]
grep -v '^#' frames.txt | awk -F, '{ if ($3 + 0 != NR - 1) { print "timestamp gap at", NR; exit 1 } }'

# A closing logo is still there on the last frame.
[[ $(ff -i one.mp4 -vf "trim=start_frame=251,crop=2:2:240:134,format=rgb24" -f rawvideo - | od -An -tu1 | awk 'NR == 1 { print ($2 > 120) }') == 1 ]]

"$raven" probe one.mp4 | grep -q '"frames":252'

# Unchanged work is reused and gives the same bytes.
render one.json again.mp4 >result.txt
[[ $(get encoded <result.txt) == 0 ]]
cmp one.mp4 again.mp4

# One caption touches one segment, and the result equals a clean render.
render two.json two.mp4 >result.txt
[[ $(get encoded <result.txt) == 1 ]]
render two.json clean.mp4 --cache clean-cache --jobs 1 >/dev/null
cmp two.mp4 clean.mp4

# A damaged cache entry is made again.
for f in cache/data/*.mp4; do printf x | dd of="$f" bs=1 seek=900 conv=notrunc status=none; done
render two.json healed.mp4 >result.txt
[[ $(get encoded <result.txt) -gt 3 ]]
cmp two.mp4 healed.mp4

# Size limit, draft size, review sheets.
render one.json small.mp4 --max-bytes 400K >/dev/null
[[ $(wc -c <small.mp4) -le 409600 ]]
render one.json draft.mp4 --preview >/dev/null
"$raven" review one.mp4 review | grep -q '"frames":252'
[[ -s review/sheet-001.png && $(tail -1 review/frames.tsv) == $'frames\t252' ]]

# Stable failures.
fails 2 "$raven" render one.json one.mp4
sed 's/"in": 1,/"in": 11,/' one.json >late.json
fails 2 "$raven" render late.json x.mp4
grep -q 'shots\[0\] needs source' out.txt
sed 's/"look"/"lok"/' one.json >typo.json
fails 2 "$raven" check typo.json
sed 's/"a.mp4", "in": 1,/"logo.svg",/' one.json >svg.json
fails 2 "$raven" check svg.json
fails 3 "$raven" doctor --ffmpeg /nowhere/ffmpeg
fails 4 "$raven" render one.json x.mp4 --memory 10 --cache empty
fails 4 "$raven" render one.json x.mp4 --max-bytes 9K
[[ ! -e x.mp4 ]]

# A layer comes on its own frame, also where 85/30 rounds down.
ff -f lavfi -i color=black:s=64x64:r=30000/1001:d=5 -c:v libx264 -preset ultrafast odd.mp4
echo '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="#fff"/></svg>' >white.svg
echo '{"version":1,"size":[64,64],"fps":30,"shots":[{"src":"odd.mp4","in":0.3,"duration":4}],"layers":[{"image":"white.svg","at":2.8333333333333335,"duration":0.2,"size":1,"enter":"none","exit":"none"}]}' >odd.json
"$raven" render odd.json odd-out.mp4
# One byte a frame.
ff -i odd-out.mp4 -vf scale=1:1,format=gray -f rawvideo odd.raw
[[ $(od -An -v -tu1 odd.raw | tr -s ' ' '\n' | grep . | awk '$1 > 128 { print NR - 1 }' | xargs) == "85 86 87 88 89 90" ]]

# Several sounds one after another must always finish.
# macOS has no timeout; there the job limit of CI ends a hang.
if command -v timeout >/dev/null; then limit="timeout -k 2 30"; else limit=; fi
for i in $(seq 20); do
  printf '{"version":1,"size":[64,64],"fps":30,"shots":[{"color":"#000000","duration":21}],"audio":[{"src":"a.mp4","duration":10},{"src":"a.mp4","in":0.%02d,"at":10,"duration":5},{"src":"a.mp4","at":15,"duration":3},{"src":"a.mp4","at":18,"duration":3}]}' "$i" >sounds.json
  $limit "$raven" render sounds.json "sounds-$i.mp4" >out.txt 2>&1 || { echo "sounds stuck at $i"; exit 1; }
done

# Stopping kills encoders and leaves nothing behind.
ff -f lavfi -i testsrc2=s=1920x1080:r=60:d=20 -c:v libx264 -preset ultrafast big.mp4
echo '{"version":1,"size":[1920,1080],"fps":60,"shots":[{"src":"big.mp4","duration":19,"look":"film"}]}' >big.json
"$raven" render big.json big-out.mp4 >out.txt 2>err.txt &
pid=$!
until grep -q plan err.txt; do sleep 0.05; done
sleep 0.3
kill -TERM $pid
code=0
wait $pid || code=$?
[[ $code == 143 ]]
[[ ! -e big-out.mp4 && -z $(ls -d cache/tmp-* 2>/dev/null) ]]
! pgrep -f "$dir" >/dev/null

"$raven" gc --cache-max 100K | tee result.txt
[[ $(get bytes <result.txt) -le 102400 ]]
echo ok
