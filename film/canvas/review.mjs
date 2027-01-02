// Looks at a film page the way a strict viewer would and says what to work on, with the seconds.
// node review.mjs index.html NEW.png  (a child of film.mjs, because a page takes over the globals)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { load } from "./page.mjs";

const [W, H] = [1920, 1080];
const [w, h] = [96, 54];
const FPS = 10;
const [file, out] = process.argv.slice(2);

const { facts, listen } = await load(file);
const count = Math.floor(facts.duration * FPS);
const small = createCanvas(w, h);
const sg = small.getContext("2d");
sg.imageSmoothingQuality = "high";
const STEP = 0.5;
const cols = 6;
const shots = Math.ceil(facts.duration / STEP);
const [cw, ch] = [400, 225];
const sheet = createCanvas(cols * cw, Math.ceil(shots / cols) * (ch + 26));
const g = sheet.getContext("2d");
g.fillStyle = "#111";
g.fillRect(0, 0, sheet.width, sheet.height);
g.imageSmoothingQuality = "high";

const page = globalThis.document.querySelector("[data-composition-id]");
const frames = [];
const texts = new Map();
for (let f = 0; f < count; f++) {
  const t = f / FPS;
  const words = listen(t);
  const canvas = page.children[0];
  sg.drawImage(canvas, 0, 0, w, h);
  frames.push(sg.getImageData(0, 0, w, h).data);
  if (f % (FPS * STEP) === 0) {
    const i = f / (FPS * STEP);
    const [x, y] = [(i % cols) * cw, Math.floor(i / cols) * (ch + 26)];
    g.drawImage(canvas, x + 2, y + 24, cw - 4, ch);
    g.fillStyle = "#fff";
    g.font = "18px sans-serif";
    g.fillText(t.toFixed(1) + " s", x + 6, y + 18);
  }
  // Letters written one by one belong together.
  const lines = [];
  for (const q of words.filter((q) => q.alpha > 0.5 && q.text.trim())) {
    const last = lines.at(-1);
    if (
      last &&
      Math.abs(last.size - q.size) < 1 &&
      Math.abs(last.bottom - q.bottom) < q.size * 0.6 &&
      q.left >= last.right - q.size * 0.2 &&
      q.left - last.right < q.size * 0.6 &&
      (q.text.length < 3 || last.text.length < 3)
    ) {
      last.text += (q.left - last.right > q.size * 0.18 ? " " : "") + q.text;
      last.right = q.right;
      last.top = Math.min(last.top, q.top);
      last.bottom = Math.max(last.bottom, q.bottom);
    } else lines.push({ ...q });
  }
  for (const q of lines) {
    const out =
      q.left < -8 || q.right > W + 8 || q.top < -8 || q.bottom > H + 8;
    const gone = q.right < 0 || q.left > W || q.bottom < 0 || q.top > H;
    if (gone) continue;
    const e = texts.get(q.text) ?? { from: t, size: 0, frames: 0, cut: 0 };
    e.frames++;
    e.to = t;
    e.size = Math.max(e.size, q.size);
    e.cut += out;
    texts.set(q.text, e);
  }
}
writeFileSync(out, sheet.toBuffer("image/png"));

const N = w * h;
const apart = (a, b, i, by) =>
  Math.abs(a[i * 4] - b[i * 4]) +
    Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) +
    Math.abs(a[i * 4 + 2] - b[i * 4 + 2]) >
  by;
const changed = (a, b, by) => {
  let n = 0;
  for (let i = 0; i < N; i++) n += apart(a, b, i, by);
  return n / N;
};
const s = (f) => (f / FPS).toFixed(1);

// A picture lasts while most of it stays as it was at its start.
const pictures = [];
for (let f = 0, from = 0; f <= count; f++) {
  if (f < count && changed(frames[from], frames[f], 36) < 0.22) continue;
  pictures.push([from, f]);
  from = f;
}
// Passing moments of a movement are no pictures of their own.
const held = pictures.filter(([a, b]) => b - a >= FPS * 0.6);
const moves = frames.map((f, i) => (i ? changed(frames[i - 1], f, 18) : 0));
const lively = moves.filter((m) => m > 0.02).length / count;

const fix = [];
const say = (weight, text) => fix.push([weight, text]);
const END = 2.5;
const [stay, still] = [[], []];
const list = (v) => v.map(([a, b]) => `${s(a)} to ${s(b)}`).join(", ");
for (const [a, b] of held) {
  const long = (b - a) / FPS - (b === count ? END : 0);
  if (long > 2.4) stay.push([a, b, long]);
}
let quiet = 0;
for (let f = 1; f <= count; f++) {
  if (f < count && moves[f] < 0.004) continue;
  const long = (f - quiet) / FPS - (f === count ? END : 0);
  if (long > 1) still.push([quiet, f, long]);
  quiet = f;
}
if (stay.length)
  say(
    10 + stay.reduce((n, v) => n + v[2], 0),
    `${list(stay)} s: one and the same picture, things only appear on it, like on a slide. Let it become the next picture: go into a detail with the camera, let what is there move, break, grow or turn into the next thing, or cut to another place and size.`,
  );
if (still.length)
  say(
    6 + still.reduce((n, v) => n + v[2], 0),
    `${list(still)} s: nothing moves at all. A hold is good when you chose it; otherwise let something settle, breathe or prepare the next move.`,
  );
const plain = (f) => {
  const d = frames[f];
  let n = 0;
  for (let i = 0; i < N; i++)
    n +=
      Math.abs(d[i * 4] - d[0]) +
        Math.abs(d[i * 4 + 1] - d[1]) +
        Math.abs(d[i * 4 + 2] - d[2]) >
      24;
  return n / N < 0.015;
};
for (let f = 0, from = -1; f <= count; f++) {
  if (f < count && plain(f)) {
    if (from < 0) from = f;
  } else if (from >= 0) {
    if (f - from >= 4) say(6, `${s(from)} to ${s(f)} s: the picture is empty.`);
    from = -1;
  }
}
if (Math.max(0, ...moves.slice(1, FPS)) < 0.02)
  say(
    9,
    "0 to 1 s: hardly anything happens. Start in the middle of an action.",
  );
const tiny = [...texts].filter(([, e]) => e.size < 30 && e.frames >= 3);
if (tiny.length)
  say(
    4 + tiny.length,
    `Too small to read on a phone (under 30 px): ${tiny
      .slice(0, 6)
      .map(([t, e]) => `"${t.slice(0, 30)}" ${Math.round(e.size)} px`)
      .join(", ")}. Make it large or leave it out.`,
  );
const short = [];
for (const [text, e] of texts) {
  // Typed letter by letter: only the whole line has to be read.
  if (
    [...texts.keys()].some((o) => o.length > text.length && o.startsWith(text))
  )
    continue;
  const words = text.trim().split(/\s+/).length;
  const time = e.frames / FPS;
  const need = 0.3 + words * 0.17;
  if (words > 1 && time < need && e.size >= 30)
    short.push(
      `"${text.slice(0, 40)}" at ${s(e.from * FPS)} s (${time.toFixed(1)} of ${need.toFixed(1)} s)`,
    );
  if (e.cut >= FPS * 0.5 && e.size < 260)
    say(
      3,
      `${s(e.from * FPS)} s: "${text.slice(0, 40)}" is cut off by the edge of the frame for ${(e.cut / FPS).toFixed(1)} s.`,
    );
}
if (short.length)
  say(
    3 + short.length,
    `Gone before it is read: ${short.slice(0, 6).join(", ")}. Fewer words, or more time.`,
  );
if (held.length > 1) {
  const sizes = [...texts.values()]
    .filter((e) => e.frames > 4)
    .map((e) => e.size);
  if (sizes.length > 3 && Math.max(...sizes) < 200)
    say(
      3,
      `The largest type is ${Math.round(Math.max(...sizes))} px. Let one word be huge, or one thing fill the frame.`,
    );
}
// What jumps should be heard, and what is heard should be seen.
const script = join(dirname(file), "sound.json");
if (existsSync(script)) {
  const { cues = [] } = JSON.parse(readFileSync(script, "utf8"));
  const loud = [];
  moves.forEach((m, f) => {
    if (m > 0.3 && f && m >= moves[f - 1] && m >= (moves[f + 1] ?? 0))
      loud.push(f / FPS);
  });
  const deaf = loud.filter(
    (t) => !cues.some(([, c]) => Math.abs(c - t) < 0.25),
  );
  if (deaf.length)
    say(
      3,
      `Big changes without a sound: ${deaf
        .slice(0, 8)
        .map((t) => t.toFixed(1))
        .join(", ")} s.`,
    );
}
fix.sort((a, b) => b[0] - a[0]);
const holds = held.map(([a, b]) => (b - a) / FPS);
console.log(
  JSON.stringify(
    {
      sheet: out,
      seconds: facts.duration,
      pictures: held.length,
      longest_picture: Math.max(0, ...holds),
      moving: Math.round(lively * 100) + "%",
      // Whoever wants a still film can have it, but nobody gets one by accident.
      slides: stay.some((v) => v[2] > 4) || (count > 4 * FPS && lively < 0.35),
      fix: fix.slice(0, 8).map(([, text]) => text),
      more: Math.max(0, fix.length - 8),
    },
    null,
    1,
  ),
);
