#!/usr/bin/env bash
# An edit with known answers is drawn, read back and played again: bash tests/learn.sh NEW_DIR
# Needs raven and ffmpeg on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir "$1"
out=$(realpath "$1")
film() { node film/film.mjs "$@"; }
# Busy pictures without people: the camera is read from their texture.
node --input-type=module -e '
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { createCanvas } = createRequire(process.cwd() + "/film/")("@napi-rs/canvas");
let seed = 5;
const any = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
for (let i = 0; i < 4; i++) {
  const c = createCanvas(2400, 1600), g = c.getContext("2d");
  g.fillStyle = `hsl(${i * 90} 40% ${25 + i * 15}%)`;
  g.fillRect(0, 0, 2400, 1600);
  for (let k = 0; k < 420; k++) {
    g.fillStyle = `hsl(${any() * 360} 50% ${any() * 90}%)`;
    g.fillRect(any() * 2400, any() * 1600, 40 + any() * 160, 40 + any() * 160);
  }
  writeFileSync(`${process.argv[1]}/p${i}.jpg`, c.toBuffer("image/jpeg"));
}
const shot = (from, to, how, ...camera) => ({ from, to, in: how, sure: 1, busy: 3, light: 0.5, layers: [], camera: camera.map((p) => [p[0], p[1] ?? 1, p[2] ?? 0, p[3] ?? 0, 0]) });
const score = { version: 1, seconds: 6, size: [1920, 1080], music: { bpm: 100, first: 0, sure: 1 }, hits: [],
  flashes: [{ t: 1.8, length: 0.2, force: 0.9, to: "white" }],
  shots: [shot(0, 1.2, "cut", [0], [1.2, 1.25]), shot(1.2, 1.8, "cut", [0], [0.6, 1, 0.12]), shot(1.8, 2.4, "flash", [0], [0.6, 1.1]),
    shot(2.4, 3.6, "whip", [0], [1.2, 1.1]), shot(3.6, 4.2, "cut", [0, 1.2], [0.6, 1, 0, -0.06]), shot(4.2, 6, "cut", [0], [1.8, 1.35])] };
writeFileSync(process.argv[1] + "/truth.json", JSON.stringify(score));' "$out"
film remake "$out/truth.json" "$out/first" "$out"/p?.jpg
film final "$out/first/index.html" "$out/first.mp4" "$out/first/sound.wav" --as-is
film learn "$out/first.mp4" "$out/read.json" | tee "$out/read.txt"
node -e '
const [truth, read] = process.argv.slice(1).map((f) => JSON.parse(require("fs").readFileSync(f)));
const near = (a, b, by, what) => { if (!(Math.abs(a - b) <= by)) throw Error(`${what}: read ${a}, drawn ${b}`); };
near(read.shots.length, truth.shots.length, 0, "shots");
near(read.music.bpm, 100, 1, "bpm");
near(read.flashes[0]?.t, 1.8, 0.05, "flash");
if (read.shots[3].in !== "whip") throw Error("the whip came back as " + read.shots[3].in);
truth.shots.forEach((s, i) => {
  near(read.shots[i].from, s.from, 0.05, `cut ${i}`);
  // Everything drifts closer by 1.4 percent a second. The flash hides part of its shot.
  const [a, b] = [s.camera[0], s.camera.at(-1)];
  const end = read.shots[i].camera.at(-1);
  if (i === 2 || i === 3) return;
  near(end[1], (b[1] / a[1]) * (1 + 0.014 * b[0]), 0.05, `zoom ${i}`);
  near(end[2], b[2], 0.03, `slide ${i}`);
  near(end[3], b[3], 0.03, `tilt ${i}`);
});' "$out/truth.json" "$out/read.json"
# The same picture in other colours is another scene, though its greys stay.
ffmpeg -v error -loop 1 -framerate 30 -i "$out/p0.jpg" -t 3 -vf "scale=640:-2,format=yuv420p,lutyuv=u=negval:v=negval:enable='gte(t,1.5)'" "$out/hue.mp4"
film learn "$out/hue.mp4" "$out/hue.json" >/dev/null
node -e '
const { shots } = JSON.parse(require("fs").readFileSync(process.argv[1]));
if (shots.length !== 2 || Math.abs(shots[1].from - 1.5) > 0.05) throw Error("colour change read as " + JSON.stringify(shots.map((s) => s.from)));' "$out/hue.json"
# On another song the cuts move with its beat.
echo '{"seconds":8,"bpm":125,"sections":[[0,"groove"]],"cues":[]}' >"$out/song.json"
film sound "$out/song.json" "$out/song.wav"
film remake "$out/read.json" "$out/second" "$out"/p?.jpg --music "$out/song.wav" | tee "$out/second.txt"
node -e '
const vm = require("vm"), s = vm.runInNewContext(require("fs").readFileSync(process.argv[1], "utf8") + ";SCORE");
if (Math.abs(s.music.bpm - 125) > 1.5) throw Error("heard " + s.music.bpm);
const beat = 60 / s.music.bpm;
for (const x of s.shots.slice(1)) {
  const k = ((x.from + s.music.offset - s.music.first) / beat) * 2;
  if (Math.abs(k - Math.round(k)) > 0.12) throw Error("cut off the beat at " + x.from);
}' "$out/second/score.js"
echo ok
