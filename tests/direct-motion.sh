#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/index.html" <<'HTML'
<body style="margin:0;background:red">
<main data-composition-id="test" data-width="1920" data-height="1080" data-duration="1" data-fps="4"></main>
<script>
let initialized=false;
window.__timelines={test:{paused:()=>true,seek(t){
  if(t>0)initialized=true;
  if(initialized)document.body.style.background=t<0.5?'black':'white';
}}};
</script>
HTML
ffmpeg -v error -f lavfi -i anullsrc=r=48000:cl=mono -t 0.3 "$tmp/audio.wav"
render() {
  node tools/motion-check/render.mjs "$tmp/index.html" "$tmp/out.mp4" "$tmp/audio.wav"
}
render
ffmpeg -v error -i "$tmp/out.mp4" -map 0:v -vsync 0 -vf scale=2:2 -pix_fmt gray -f rawvideo - |
  node -e 'const b=require("fs").readFileSync(0);require("assert").deepStrictEqual([...b].map(x=>Math.round(x/255)),[...Array(8).fill(0),...Array(8).fill(1)])'
if render 2>"$tmp/err"; then exit 1; fi
grep -q 'NEW.mp4' "$tmp/err"
node tools/motion-check/render.mjs --review "$tmp/index.html" "$tmp/review.mp4"
test "$(ffprobe -v error -select_streams v -show_entries stream=width,height,nb_frames -of csv=p=0 "$tmp/review.mp4")" = "640,360,4"
printf 'review\t2\nflat\t2\nframes\t4\n' > "$tmp/selection.tsv"
node tools/motion-check/render.mjs --inspect "$tmp/index.html" "$tmp/stills" "$tmp/selection.tsv"
test "$(ffprobe -v error -show_entries stream=width,height -of csv=p=0 "$tmp/stills/000002.png")" = "1920,1080"
test "$(find "$tmp/stills" -name '*.png' | wc -l)" -eq 1

# The cache must respect edit boundaries and invalidate on source changes.
sed 's#</main>#<span id="caption" style="color:red;font-size:180px">A</span></main>#' "$tmp/index.html" > "$tmp/title.html"
echo '{"id":"caption","text":"B","from":1,"to":3}' > "$tmp/patch.json"
cached() {
  local name=$1
  shift
  node tools/motion-check/render.mjs --review --cache "$tmp/cache" "$@" "$tmp/title.html" "$tmp/$name.mp4" > "$tmp/$name.json"
}
cached original
cached revised --patch "$tmp/patch.json"
cached repeated --patch "$tmp/patch.json"
node tools/motion-check/render.mjs --review --patch "$tmp/patch.json" "$tmp/title.html" "$tmp/reference.mp4"
cmp "$tmp/revised.mp4" "$tmp/reference.mp4"
cmp "$tmp/revised.mp4" "$tmp/repeated.mp4"
if cmp -s "$tmp/revised.mp4" "$tmp/original.mp4"; then exit 1; fi
echo '<!-- changed source -->' >> "$tmp/title.html"
cached invalidated
node - "$tmp" <<'JS'
const dir = process.argv[2];
const hits = ["original","revised","repeated","invalidated"].map(name => require(dir+"/"+name+".json").reused);
require("node:assert/strict").deepEqual(hits,[0,2,4,0]);
JS
