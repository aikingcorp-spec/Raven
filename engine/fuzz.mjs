// Random jobs, each edited once. The cached result must match a clean render byte for byte.
// node fuzz.mjs RAVEN MEDIA_DIR ROUNDS [SEED]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [raven, media, rounds, seed = "1"] = process.argv.slice(2);
let state = Number(seed);
function random() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const range = (a, b, step = 0.01) => Math.round((a + random() * (b - a)) / step) * step;
const maybe = (p, value) => (random() < p ? value() : undefined);
const call = (...args) =>
  JSON.parse(execFileSync(resolve(raven), args, { stdio: ["ignore", "pipe", "ignore"] }));
const dir = mkdtempSync(join(tmpdir(), "raven-fuzz-"));
const sources = readdirSync(media)
  .filter((f) => f.endsWith(".mp4"))
  .map((f) => resolve(media, f))
  .map((path) => ({ path, ...call("probe", path) }));

function shot(first) {
  const s = { duration: range(0.05, 3) };
  if (!first) {
    s.transition = maybe(0.4, () => ({
      type: pick("fade fade-black fade-white whip-left whip-right push-up wipe-left wipe-right circle zoom".split(" ")),
      duration: range(0, s.duration),
    }));
  }
  if (random() < 0.1) return { ...s, color: pick(["#102030", "#ffffff"]) };
  const source = pick(sources);
  s.src = source.path;
  s.speed = maybe(0.4, () => pick([range(0.3, 3), [range(0.3, 3), range(0.3, 3)]]));
  const [a, b] = [s.speed ?? 1].flat();
  s.in = range(0, Math.max(0, source.seconds - s.duration * Math.max(a, b ?? a)));
  s.zoom = maybe(0.4, () => [range(1, 1.5), range(1, 1.5)]);
  s.focus = maybe(0.3, () => [random(), random()]);
  s.reverse = maybe(0.2, () => true);
  s.flip = maybe(0.2, () => true);
  s.look = pick(["none", "none", "warm", "cool", "mono", "punch", "film"]);
  s.hit = pick(["none", "none", "flash", "glitch", "slam"]);
  return s;
}
function layer(total) {
  return {
    text: pick(["Đường phố", "Hai dòng chữ dài hơn để thử ngắt", "A & B <c>", "Mít\nTrợ lý"]),
    style: pick(["title", "caption", "lower-third", "kicker"]),
    at: range(0, total * 0.9),
    duration: range(0.05, 4),
    enter: pick(["none", "fade", "rise", "slide"]),
    exit: pick(["none", "fade", "rise", "slide"]),
  };
}

let encoded = 0;
let segments = 0;
for (let i = 0; i < Number(rounds); i++) {
  const shots = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, n) => shot(n === 0));
  const total = shots.reduce((t, s) => t + s.duration, 0);
  const job = {
    version: 1,
    size: pick([[320, 180], [180, 320], [240, 240]]),
    fps: pick([24, 25, 30, 60]),
    shots,
    layers: Array.from({ length: Math.floor(random() * 4) }, () => layer(total)),
  };
  const [cache, file] = [join(dir, "cache"), join(dir, "job.json")];
  const save = () => writeFileSync(file, JSON.stringify(job));
  const render = (out, where) => call("render", file, join(dir, out), "--force", "--cache", where);
  try {
    save();
    render("first.mp4", cache);
    if (random() < 0.5) job.layers.push(layer(total));
    else pick(shots).look = pick(["warm", "mono", "film"]);
    save();
    const result = render("edit.mp4", cache);
    encoded += result.encoded;
    segments += result.segments;
    render("clean.mp4", join(dir, "clean"));
    if (!readFileSync(join(dir, "edit.mp4")).equals(readFileSync(join(dir, "clean.mp4"))))
      throw Error("cached and clean renders differ");
  } catch (error) {
    console.error("round", i, String(error.stdout ?? error.message), JSON.stringify(job));
    process.exitCode = 1;
  }
  for (const name of ["cache", "clean"]) rmSync(join(dir, name), { recursive: true, force: true });
}
rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify({ rounds: Number(rounds), segments, encoded }));
