#!/usr/bin/env bash
# Builds the example film, checks it and exports a short version: bash tests/film.sh NEW_DIR
set -euo pipefail
cd "$(dirname "$0")/.."
out=$1
mkdir "$out"
film() { node film/film.mjs "$@"; }
film blocks | grep -q '"type": "tour"'
film build examples/film/script.json "$out/scene" | tee "$out/build.json"
grep -q '"via": "shape"' "$out/build.json"
film still "$out/scene/index.html" "$out/sheet.png" --cols 4 1.5 3.5 6 8.5 11 14 17 20 21.5 24 26 28 | tee "$out/still.json"
grep -q '"problems": \[\]' "$out/still.json"
film check "$out/scene/index.html" | tee "$out/check.json"
if grep -q overlap "$out/check.json"; then exit 1; fi

# Mistakes name their field.
sed 's/"count"/"cuont"/' examples/film/script.json >"examples/film/broken.json"
trap 'rm -f examples/film/broken.json examples/film/short.json' EXIT
if film build examples/film/broken.json "$out/broken" 2>"$out/error.txt"; then exit 1; fi
grep -q 'scenes\[0\] rush: unknown field cuont' "$out/error.txt"

node -e '
const fs = require("fs");
const film = JSON.parse(fs.readFileSync("examples/film/script.json"));
film.scenes = [{ ...film.scenes[1], beats: 2 }, { ...film.scenes[5], beats: 3 },
  { type: "cast", line: "Quán nhỏ, trả lời nhanh", url: "moc.example", characters: ["be", "la"], beats: 4 }];
fs.writeFileSync("examples/film/short.json", JSON.stringify(film));'
film make examples/film/short.json "$out/short.mp4"
film study "$out/short.mp4" "$out/study" | tee "$out/study.json"
raven review "$out/short.mp4" "$out/review" | grep -q '"frames":180'

# A film of one's own: an icon turns into another shape, with sound from cues.
film new "$out/own" examples/film/la.svg examples/film/be.svg | grep -q '"la"'
node -e '
const fs = require("fs"), f = process.argv[1] + "/index.html";
fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/data-duration="10"/, "data-duration=\"2\"").replace("__shutter = []", "__shutter = [[0.5, 0.8, 6]]").replace("function draw(t) {}", `
const c = document.createElement("canvas");
c.width = 1920; c.height = 1080; film.append(c);
const g = c.getContext("2d");
const [a, b] = ["la", "be"].map((n) => outline(document.querySelector("#art [data-art=" + n + "] :is(path, rect, circle, ellipse)")));
function draw(t) {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 1920, 1080);
  g.save(); g.scale(8, 8); g.fillStyle = "#000";
  g.fill(new Path2D(line(morph(a, b, spring(t - 0.5))))); g.restore();
}`));
fs.writeFileSync(process.argv[1] + "/sound.json", JSON.stringify({ seconds: 2, sections: [[0, "silent"], [1, "groove"]], cues: [["whoosh", 0.2], ["hit", 0.5], ["bell", 1, { note: 76 }]] }));' "$out/own"
film sound "$out/own/sound.json" "$out/own/sound.wav"
film still "$out/own/index.html" "$out/own.png" 0.2 0.6 1.5 | grep -q '"problems": \[\]'
# Drawn without a browser, which must also agree with it.
FILM_CANVAS=only film final "$out/own/index.html" "$out/own.mp4" "$out/own/sound.wav"
PUPPETEER_EXECUTABLE_PATH= FILM_CANVAS=only film final "$out/own/index.html" "$out/alone.mp4"
raven probe "$out/alone.mp4" | grep -q '"frames":60'
# The strict viewer: a slide show is named, refused and possible on purpose; a moving film passes.
film new "$out/slides" >/dev/null
node -e '
const fs = require("fs"), dir = process.argv[1];
const page = fs.readFileSync(dir + "/index.html", "utf8").replace(/data-duration="10"/, "data-duration=\"8\"");
const film = (draw) => page.replace("function draw(t) {}", "const c = layer(); film.append(c); const g = c.getContext(\"2d\");\nfunction draw(t) { g.fillStyle = \"#123\"; g.fillRect(0, 0, 1920, 1080); g.fillStyle = \"#fff\"; " + draw + " }");
fs.writeFileSync(dir + "/index.html", film("g.font = \"22px Anton\"; for (let i = 0; i < Math.min(4, t); i++) g.fillText(\"Dòng chữ nhỏ số \" + i, 200, 200 + i * 60);"));
fs.writeFileSync(dir + "/lively.html", film("g.save(); camera(g, { x: 600 + t * 700, y: 540, zoom: 1.4 }); for (let i = 0; i < 9; i++) g.fillRect(i * 900, 200 + 80 * (i % 3), 520, 500); g.restore();"));' "$out/slides"
film review "$out/slides/index.html" "$out/slides.png" | tee "$out/slides.json"
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1]));
if (!r.slides || !/slide/.test(r.fix[0]) || !r.fix.some((f) => /Too small.*22 px/.test(f))) throw Error("not seen");' "$out/slides.json"
if film final "$out/slides/index.html" "$out/slides.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q 'still a slide show' "$out/error.txt" && test ! -e "$out/slides.mp4"
film review "$out/slides/lively.html" "$out/lively.png" | grep -q '"slides": false'
film review "$out/slides/lively.html" "$out/lively.png" | grep -q lively-2.png
film new "$out/empty" >/dev/null
if film review "$out/empty/index.html" "$out/empty.png" 2>"$out/error.txt"; then exit 1; fi
grep -q "no canvas yet" "$out/error.txt"
sed -i 's/data-duration="8"/data-duration="5"/' "$out/slides/index.html"
film final "$out/slides/index.html" "$out/still.mp4" --as-is
raven probe "$out/still.mp4" | grep -q '"frames":150'
# Cues may be written as objects; what makes no sound is refused.
echo '{"seconds":1,"cues":[["pop",0.2,{"n":2}]]}' >"$out/kind.json"
film sound "$out/kind.json" "$out/kind.wav"
node -e 'const b = require("fs").readFileSync(process.argv[1]); if (!b.subarray(44).some((v) => v)) throw Error("silent");' "$out/kind.wav"
echo '{"seconds":1,"cues":[["pop",0.2,"high"]]}' >"$out/kind.json"
if film sound "$out/kind.json" "$out/kind2.wav" 2>"$out/error.txt"; then exit 1; fi
grep -q 'must be a number' "$out/error.txt"
# Something over the canvas needs the browser, and gets it.
mkdir "$out/over" && cp -r "$out/own/." "$out/over"
sed -i 's|</script>\s*$|&|; s|^window.__timelines|film.append(document.createElement("p"));\n&|' "$out/over/index.html"
film final "$out/over/index.html" "$out/over.mp4"
if FILM_CANVAS=only film final "$out/over/index.html" "$out/no.mp4" 2>"$out/error.txt"; then exit 1; fi
grep -q "needs a browser" "$out/error.txt"
raven probe "$out/own.mp4" | grep -q '"frames":60'
echo '{"seconds":1,"cues":[["boom",0]]}' >"$out/bad.json"
if film sound "$out/bad.json" "$out/bad.wav" 2>"$out/error.txt"; then exit 1; fi
grep -q 'boom is not' "$out/error.txt"

# Every move starts with the old picture and ends with the new one, whatever is between.
film new "$out/moves" >/dev/null
node -e '
const fs = require("fs"), f = process.argv[1] + "/index.html";
fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("function draw(t) {}", `
const paint = (colour, text) => layer((g) => {
  g.fillStyle = colour; g.fillRect(0, 0, 1920, 1080);
  g.fillStyle = "#fff"; g.font = "300px Anton"; g.fillText(text, 300, 700);
});
const [a, b] = [paint("#123", "HẠT"), paint("#a31", "RỪNG")];
const out = layer(), g = out.getContext("2d", { willReadFrequently: true });
const order = (x) => x;
const moves = {
  pixelCut: (p) => pixelCut(g, a, b, p), spread: (p) => spread(g, a, b, p, order),
  edge: (p) => spread(g, a, b, p, order, { edge: "#000" }), dots: (p) => dots(g, a, b, p, order),
  seam: (p) => seam(g, a, b, p), sideways: (p) => seam(g, a, b, p, { along: "y", at: 700 }),
  bands: (p) => bands(g, a, b, p), columns: (p) => bands(g, a, b, p, { along: "y", cuts: [500], back: [1, 0] }),
  pour: (p) => pour(g, a, b, p),
};
film.append(out);
const read = (c) => c.getContext("2d").getImageData(0, 0, 1920, 1080).data;
function draw(t) {
  if (t < 1) return;
  for (const [name, move] of Object.entries(moves)) {
    for (const [p, want] of [[0, a], [1, b], [0.5, null]]) {
      g.clearRect(0, 0, 1920, 1080); move(p);
      const got = read(out);
      const same = (c) => { const w = read(c); let off = 0; for (let i = 0; i < w.length; i += 4) off += Math.abs(w[i] - got[i]) > 2; return off < 20; };
      if (want && !same(want)) throw Error(name + " at " + p);
      if (!want && (same(a) || same(b))) throw Error(name + " does nothing");
    }
  }
}`));' "$out/moves"
film still "$out/moves/index.html" "$out/moves.png" 1

# A photo, type on every baseline and motion blur: the same with and without a browser.
node --input-type=module -e '
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { createCanvas } = createRequire(process.cwd() + "/film/")("@napi-rs/canvas");
const c = createCanvas(800, 600), g = c.getContext("2d");
g.fillStyle = "#c33"; g.fillRect(0, 0, 800, 600);
g.fillStyle = "#3cf"; g.fillRect(200, 150, 400, 300);
writeFileSync(process.argv[1], c.toBuffer("image/jpeg"));' "$out/photo.jpg"
film new "$out/photo" "$out/photo.jpg" >/dev/null
node -e '
const fs = require("fs"), f = process.argv[1] + "/index.html";
fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/data-duration="10"/, "data-duration=\"1\"").replace("__shutter = []", "__shutter = [[0.3, 0.6, 6]]").replace("function draw(t) {}", `
const c = layer(); film.append(c); const g = c.getContext("2d");
const photo = document.querySelector("#art [data-art=photo]");
function draw(t) {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 1920, 1080);
  g.drawImage(photo, 100 + t * 900, 500, 800, 500);
  g.fillStyle = "#111"; g.font = "800 150px \\"Be Vietnam Pro\\"";
  ["middle", "top", "bottom", "alphabetic"].forEach((line, i) => { g.textBaseline = line; g.fillText("Hỷ", 100 + i * 420, 260); });
}`));' "$out/photo"
FILM_CANVAS=only film final "$out/photo/index.html" "$out/photo-canvas.mp4" --as-is
FILM_CANVAS=off film final "$out/photo/index.html" "$out/photo-browser.mp4" --as-is
