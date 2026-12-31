// For films drawn from nothing: an empty page with tools, and sound from a list of cues.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compose } from "./sound.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const FONTS = [
  ["Be Vietnam Pro", "100 599", "../../engine/assets/BeVietnamPro-Medium.ttf"],
  ["Be Vietnam Pro", "600 900", "../../engine/assets/BeVietnamPro-Bold.ttf"],
  ["Anton", "400", "../assets/fonts/Anton-Regular.ttf"],
  ["Playfair Display", "400 900", "../assets/fonts/PlayfairDisplay.ttf"],
];

/** An empty film with the given drawings and pictures inside. */
export function blank(out, files) {
  if (existsSync(out)) throw Error(out + " exists");
  for (const f of files) if (!existsSync(f)) throw Error(f + " does not exist");
  mkdirSync(join(out, "media"), { recursive: true });
  const names = files.map((f) => basename(f, extname(f)));
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw Error("two files are called " + twice);
  // SVG inside the page can be taken apart, traced and recoloured.
  const art = files.map((f, i) => {
    const name = names[i].replace(/[&"<]/g, "");
    if (extname(f).toLowerCase() !== ".svg") {
      copyFileSync(f, join(out, "media", basename(f)));
      return `<img data-art="${name}" src="media/${encodeURIComponent(basename(f))}" alt="">`;
    }
    const svg = readFileSync(f, "utf8").replace(
      /<\?xml[^>]*>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/g,
      "",
    );
    return svg
      .trim()
      .replace(/(id="|href="#|url\(#)/g, `$1a${i}-`)
      .replace("<svg", `<svg data-art="${name}"`);
  });
  const faces = FONTS.map(([name, weight, from]) => {
    const to = "media/" + basename(from);
    copyFileSync(join(here, from), join(out, to));
    return `@font-face{font-family:"${name}";src:url(${to});font-weight:${weight}}`;
  });
  for (const f of ["motion.js", "moves.js"])
    copyFileSync(join(here, f), join(out, f));
  writeFileSync(
    join(out, "index.html"),
    `<!doctype html>
<meta charset="utf-8">
<style>
${faces.join("\n")}
body{margin:0}
#film{position:relative;width:1920px;height:1080px;overflow:hidden}
#art{position:absolute;left:-9999px;top:0}
</style>
<!-- Seconds go here and in sound.json. -->
<main id="film" data-composition-id="film" data-width="1920" data-height="1080" data-duration="10" data-fps="30"></main>
<div id="art">
${art.join("\n")}
</div>
<script src="motion.js"></script>
<script src="moves.js"></script>
<script>
const film = document.querySelector("#film");
// Canvas does not load fonts by itself.
for (const face of document.fonts) face.load();

// Build elements, canvases and outlines once, here. Fonts are still loading: wrap what draws or
// measures type here in typed(() => { … }). layer() does that by itself.

// Draw the whole picture for second t, a canvas from its background up. Frames are drawn in any order and by several browsers,
// so the same t must always give the same picture: no timers, no CSS transitions,
// no Math.random() (use hash(n) or noise(x)), nothing remembered from the last call.
function draw(t) {}

function seek(t) {
  try {
    draw(t);
  } catch (error) {
    throw Error(\`second \${t.toFixed(2)}: \${error.message}\`);
  }
}

window.__timelines = { film: { paused: () => true, seek } };
// Real motion blur in the finished film: [from, to, pictures a frame]. Use 4 and 12, or 6 and
// 12, not 4 and 6 together. It costs time, so mark only the fast moments.
window.__shutter = [];
</script>
`,
  );
  writeFileSync(
    join(out, "sound.json"),
    JSON.stringify(
      { seconds: 10, bpm: 100, sections: [[0, "silent"]], cues: [] },
      null,
      1,
    ) + "\n",
  );
  return { page: join(out, "index.html"), art: names };
}

const SECTIONS = {
  silent: "no music, only your cues",
  hold: "one dark, quiet chord",
  calm: "chords and a slow plucked line",
  groove: "drums, bass and melody",
  resolve: "the groove runs out into chords",
};
const CUES = {
  hit: "low impact {gain}",
  whoosh: "air, seconds",
  rise: "tension that climbs, seconds",
  slide: "a pitch that climbs, seconds",
  pop: "soft pop, higher with n",
  tick: "small tick, higher with n",
  ticks: "a run of n ticks",
  click: "a button",
  ding: "two bells, higher with n",
  note: "a message arrives",
  count: "ticks that slow down, seconds",
  cascade: "many bells, seconds",
  run: "a plucked run upwards, seconds",
  heart: "heartbeat, seconds",
  release: "impact and an open chord",
  mark: "five warm notes, for a logo",
  kick: "{gain}",
  clap: "{gain}",
  hat: "{gain, long, pan}",
  string: "plucked string {note, gain, long, pan}",
  bell: "{note, gain, long, pan}",
  bass: "{note, gain, long}",
  pad: "chord {note: [57, 60, 64], gain, long}",
};

// What a cue gets when it says nothing more.
const FREE = Object.fromEntries(
  Object.entries(CUES).map(([k, v]) => [
    k,
    v.includes("{") ? {} : k === "whoosh" ? 0.5 : 1,
  ]),
);

export function sound(file, out) {
  if (!file)
    return {
      sections:
        "[second, kind] in order; each lasts until the next one. " +
        Object.entries(SECTIONS)
          .map(([k, v]) => `${k}: ${v}`)
          .join("; "),
      mood: 'warm, bright, deep, or your own {"bars": [[[57, 60, 64], 45], …], "scale": [69, 72, …]}: a chord and a bass note for each bar, and the notes of the melody. Notes are MIDI numbers, 60 is middle C',
      cues: CUES,
      example: [
        ["whoosh", 1.2, 0.5],
        ["hit", 1.7, { gain: 0.8 }],
        ["bell", 2, { note: 76, long: 1.5 }],
      ],
    };
  if (!out) throw Error("give the new WAV");
  if (!/\.wav$/i.test(out)) throw Error("the new file must end in .wav");
  const s = JSON.parse(readFileSync(file, "utf8"));
  if (s.seconds === undefined)
    throw Error('sound.json needs "seconds", the length of the film');
  const { seconds, bpm = 100, mood = "warm", sections = [], cues = [] } = s;
  const wrong = [];
  if (!(seconds > 0 && seconds <= 600)) wrong.push("seconds must be 0 to 600");
  if (!(bpm >= 40 && bpm <= 220)) wrong.push("bpm must be 40 to 220");
  if (
    typeof mood === "string"
      ? !["warm", "bright", "deep"].includes(mood)
      : !mood.bars?.length ||
        !mood.scale?.length ||
        !mood.bars.every((b) => Array.isArray(b?.[0]) && Number.isFinite(b[1]))
  )
    wrong.push("mood is warm, bright, deep or {bars, scale}");
  sections.forEach(([t, kind], i) => {
    if (!SECTIONS[kind])
      wrong.push(
        `sections[${i}]: ${kind} is not ${Object.keys(SECTIONS).join(", ")}`,
      );
    if (!(t >= (sections[i - 1]?.[0] ?? 0)))
      wrong.push(`sections[${i}] is out of order`);
  });
  // {"n": 2} and {"seconds": 2} mean the plain number 2 where a cue takes one.
  const plain = (name, x) =>
    typeof FREE[name] === "number" && x && typeof x === "object"
      ? (Object.values(x)[0] ?? FREE[name])
      : x;
  cues.forEach(([name, t, given], i) => {
    const x = plain(name, given);
    if (!CUES[name])
      wrong.push(`cues[${i}]: ${name} is not ${Object.keys(CUES).join(", ")}`);
    else if (!(t >= 0 && t <= seconds))
      wrong.push(`cues[${i}] ${name}: ${t} is outside the film`);
    else if (
      typeof FREE[name] === "number"
        ? x !== undefined && !Number.isFinite(x)
        : x !== undefined && (typeof x !== "object" || x === null)
    )
      wrong.push(
        `cues[${i}] ${name}: ${JSON.stringify(x)} must be ${typeof FREE[name] === "number" ? "a number" : CUES[name].match(/{.*}/)[0]}`,
      );
  });
  if (wrong.length) throw Error("Fix the sound:\n- " + wrong.join("\n- "));
  writeFileSync(
    out,
    compose({
      bpm,
      mood,
      duration: seconds,
      bare: true,
      scenes: sections.map(([start, kind], i) => ({
        start,
        length: (sections[i + 1]?.[0] ?? seconds) - start,
        mood: kind,
      })),
      cues: cues.map(([n, t, x]) => [n, t, plain(n, x) ?? FREE[n]]),
    }),
  );
  return { output: out, seconds };
}
