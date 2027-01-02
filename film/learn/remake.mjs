// Makes a film page that plays a learned score with other pictures, on any music.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { blank, sound } from "../kit/own.mjs";
import { listen } from "./learn.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const round = (v) => Number(v.toFixed(3));

/** The score on another beat: cuts keep their place in the bar, not their second. */
export function onto(score, beat, seconds) {
  const from = score.music;
  if (!from || !beat) return score;
  let pace = beat.bpm / from.bpm;
  // Half or double time feels the same; half as fast does not.
  while (pace > 1.45) pace /= 2;
  while (pace < 0.69) pace *= 2;
  const unit = 60 / (from.bpm * pace);
  const first = beat.first % unit;
  const place = (t) => {
    const k = ((t - from.first) * from.bpm) / 60;
    // A cut that sat on a beat or half a beat sits there exactly.
    const half = Math.round(k * 2) / 2;
    const at = Math.abs(k - half) < 0.14 ? half : k;
    return Math.max(0, first + at * unit);
  };
  const shift = place(0);
  const move = (t) => round(Math.max(0, place(t) - shift));
  const shots = [];
  for (const s of score.shots) {
    const [a, b] = [move(s.from), move(s.to)];
    if (b - a < 0.08 || a >= seconds) continue;
    const k = (b - a) / (s.to - s.from);
    shots.push({
      ...s,
      from: a,
      to: Math.min(b, seconds),
      camera: s.camera.map(([t, ...rest]) => [round(t * k), ...rest]),
    });
  }
  shots.forEach((s, i) => {
    if (i) s.from = shots[i - 1].to;
  });
  return {
    ...score,
    seconds: shots.at(-1).to,
    music: { ...beat, offset: round(shift) },
    shots,
    flashes: score.flashes.map((f) => ({ ...f, t: move(f.t) })),
    hits: score.hits.map((x) => ({ ...x, t: move(x.t) })),
  };
}

export async function remake(file, out, pictures, { music, ff }) {
  let score = JSON.parse(readFileSync(file, "utf8"));
  if (!score.shots?.length)
    throw Error(file + " is not a score from film learn");
  if (!pictures.length) throw Error("give at least one picture");
  // Loaded only here: an install for reels does without it, and everything else must still run.
  const { subject } = await import("./subject.mjs").catch((error) => {
    throw /native binding|Cannot find/.test(error.message)
      ? Error(
          "remake needs the film install. Run the Raven installer again: bash raven-install.sh film",
        )
      : error;
  });
  const song = music && listen(ff, music);
  if (music && !song) throw Error(music + " has no sound to cut on");
  if (song) score = onto(score, song.beat, song.seconds);
  const made = blank(out, pictures);
  copyFileSync(join(here, "../kit/remake.js"), join(out, "remake.js"));
  // Who is in the picture decides where the camera looks and what stands in front.
  const things = [];
  for (const [i, name] of made.art.entries()) {
    const found = /\.(jpe?g|png|webp)$/i.test(pictures[i])
      ? await subject(pictures[i])
      : null;
    if (found) writeFileSync(join(out, "media", `cut-${i + 1}.png`), found.cut);
    things.push({
      name,
      look: found?.look,
      cut: found && `media/cut-${i + 1}.png`,
    });
  }
  writeFileSync(
    join(out, "score.js"),
    "const SCORE = " + JSON.stringify(score, null, 1) + ";\n",
  );
  const page = join(out, "index.html");
  let html = readFileSync(page, "utf8");
  const put = (a, b) => {
    if (html.split(a).length !== 2)
      throw Error("the empty film has changed: " + a);
    html = html.replace(a, () => b);
  };
  put('data-duration="10"', `data-duration="${score.seconds}"`);
  put(
    '<script src="moves.js"></script>',
    '<script src="moves.js"></script>\n<script src="remake.js"></script>\n<script src="score.js"></script>',
  );
  put(
    "function draw(t) {}",
    `const canvas = layer();
film.append(canvas);
const g = canvas.getContext("2d");
// What the edit is played with: one for every shot, in this order. SCORE.shots[i].picture = 2
// picks another one, SCORE.shots[i].collage = false shows it alone, and look is where its
// subject is, in parts of the picture.
const things = ${JSON.stringify(
      things.map(({ name, look }) => ({ name, look })),
      null,
      1,
    )};
for (const [i, one] of things.entries()) {
  const at = (name) => document.querySelector('#art [data-art="' + name + '"]');
  one.picture = at(one.name);
  one.cut = document.querySelector("#cut-" + (i + 1));
}

function draw(t) {
  playScore(g, SCORE, things, t);
  // Your words, light and ideas on top.
}`,
  );
  put("window.__shutter = [];", "window.__shutter = fastMoments(SCORE);");
  put(
    '</div>\n<script src="motion.js">',
    things
      .map((x, i) =>
        x.cut ? `<img id="cut-${i + 1}" src="${x.cut}" alt="">\n` : "",
      )
      .join("") + '</div>\n<script src="motion.js">',
  );
  writeFileSync(page, html);
  const wav = join(out, "sound.wav");
  if (song)
    ff(
      ...["-ss", String(score.music.offset ?? 0), "-i", music],
      ...["-t", String(score.seconds), "-vn", "-ac", "2", "-ar", "48000"],
      ...[
        "-af",
        `afade=t=out:st=${Math.max(0, score.seconds - 0.8)}:d=0.8`,
        wav,
      ],
    );
  else {
    // No music of one's own: a beat at the same speed, with a hit where the picture changes.
    const first = (score.music?.first ?? 0) % (60 / (score.music?.bpm ?? 100));
    writeFileSync(
      join(out, "sound.json"),
      JSON.stringify(
        {
          seconds: score.seconds,
          bpm: score.music?.bpm ?? 100,
          mood: "deep",
          sections: [
            [0, "hold"],
            [round(first + (4 * 60) / (score.music?.bpm ?? 100)), "groove"],
          ].filter(([t], i, all) => t < score.seconds && (!i || t > all[0][0])),
          cues: score.shots
            .slice(1)
            .flatMap((s) => [
              ...(s.in === "whip" && s.from > 0.3
                ? [["whoosh", round(s.from - 0.25), 0.4]]
                : []),
              ["hit", s.from, { gain: s.to - s.from > 1.2 ? 0.8 : 0.45 }],
            ])
            .concat(
              score.shots.flatMap((s) =>
                (s.layers ?? [])
                  .filter((l) => l.what === "enters")
                  .map((l, n) => ["pop", round(s.from + l.t), n % 5]),
              ),
            )
            .filter(([, t]) => t < score.seconds),
        },
        null,
        1,
      ) + "\n",
    );
    sound(join(out, "sound.json"), wav);
  }
  return {
    page,
    sound: wav,
    seconds: score.seconds,
    shots: score.shots.length,
    pictures: made.art,
    ...(score.shots.length > pictures.length && {
      note: `${score.shots.length} shots share ${pictures.length} pictures; more pictures make it livelier`,
    }),
  };
}
