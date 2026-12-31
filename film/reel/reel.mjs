// A talking-head clip becomes a vertical reel: pauses out, zooms on sentences, word captions,
// pictures on the words that name them. The result is a raven job, so nothing here needs a browser.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { paint } from "./crew.mjs";
import { direct } from "./beats.mjs";
import { LOOKS } from "./looks.mjs";
import { BESIDE, CLOSE, locate } from "./person.mjs";
import {
  CAPTIONS,
  FACES,
  caption,
  closing,
  headline,
  known,
  points,
} from "./type.mjs";
import { RATE, track } from "./track.mjs";
import { find, read, share, speech } from "./words.mjs";

export const TEMPLATES = {
  host: {
    about: "The speaker fills the frame. Broll covers it for a few seconds.",
    captions: "box",
    at: 0.7,
    zoom: 0.14,
  },
  split: {
    about:
      "Broll on the upper half, the speaker below. Good for demos and reactions.",
    captions: "pop",
    at: 0.5,
    zoom: 0.08,
  },
  list: {
    about: "Numbered points fill up while the speaker counts. Needs points.",
    captions: "pop",
    at: 0.79,
    zoom: 0.1,
  },
  story: {
    about:
      "Every phrase makes something happen: its words behind the head, things and cards around the speaker. Needs beats and words.",
    captions: "none",
    at: 0.7,
    zoom: 0,
  },
  voice: {
    about:
      "No speaker: broll all the way under a voice, with large words in the middle.",
    captions: "pop",
    at: 0.5,
    zoom: 0.06,
  },
};
const FIELDS =
  "template beats cast look note big keep stickers size fps host voice words lines hook accent captions face from to pauses broll points end music mood keep_sound".split(
    " ",
  );
const isPicture = (f) => /\.(png|jpe?g|webp)$/i.test(f);

/** Each sentence with the time it has in the reel, to place pictures by. */
const sentences = (words, fps) =>
  words.reduce((list, w, i) => {
    if (!i || /[.!?…]["”]?$/.test(words[i - 1].word))
      list.push(`${(w.f0 / fps).toFixed(1)}`);
    list[list.length - 1] += " " + w.word;
    return list;
  }, []);

/** A reel that is directed phrase by phrase. */
async function story({
  r,
  talk,
  pcm,
  parts,
  words,
  total,
  fps,
  size,
  dir,
  raven,
  ff,
  own,
  bad,
  warnings,
  range,
  sheet,
}) {
  const probe = JSON.parse(execFileSync(raven, ["probe", talk]));
  const tail = r.end
    ? Math.round((r.end.seconds ?? 2.8) * fps) - Math.round(0.4 * fps)
    : 0;
  const long = total + tail;
  const files = {};
  const script = { r, words, fps, total: long, size };
  const scene = direct({
    ...script,
    find,
    fail: bad,
    own: (what, f) => (files[f] = own(what, f)),
  });
  warnings.push(...scene.warnings);
  mkdirSync(join(dir, "art"), { recursive: true });
  const work = [];
  let usual = null;
  for (const [i, p] of parts.entries()) {
    const last = i === parts.length - 1;
    const n = p.n + (last ? tail : 0);
    const seconds = p.n / fps;
    const seen = await locate(
      talk,
      probe.size,
      [0.2, 0.5, 0.8].map((k) => p.a + seconds * k),
    );
    usual = seen ?? usual;
    if (!usual)
      bad(
        `no person found at ${p.a.toFixed(1)} s; the story template needs one`,
      );
    // A long stretch is painted by several hands; nobody sees where they meet.
    const pieces = Math.max(1, Math.round(n / (fps * 5)));
    for (let k = 0; k < pieces; k++) {
      const [f0, f1] = [k, k + 1].map((v) => Math.round((v * n) / pieces));
      work.push({
        kind: "speaker",
        src: talk,
        size: probe.size,
        ...usual,
        ...(r.face ? { face: r.face } : {}),
        in: p.a + f0 / fps,
        f0: p.at + f0,
        first: k === 0,
        near: i % 2 === 1,
        start: p.at / fps,
        span: [p.at / fps, (p.at + n) / fps],
        duration: (f1 - f0) / fps,
        out: join(dir, "art", `story-${work.length}.mp4`),
      });
    }
  }
  const stage = { script, files, accent: r.accent ?? "#c6da5c", size, fps };
  if (sheet) {
    // One frame of every beat, late enough for everything to have arrived.
    const looks = scene.moments.map((t, i) => {
      const f = Math.min(long - 1, Math.max(0, Math.round(t * fps)));
      const w = work.findLast((v) => v.f0 <= f);
      return {
        ...w,
        in: w.in + (f - w.f0) / fps,
        f0: f,
        first: true,
        duration: 1 / fps,
        out: join(dir, "art", `look-${i}.mp4`),
      };
    });
    await paint(stage, looks);
    const wide = Math.min(6, looks.length);
    const list = join(dir, "art", "looks.txt");
    // Raven's own FFmpeg reads such a list, but has no concat filter.
    writeFileSync(list, looks.map((_, i) => `file look-${i}.mp4\n`).join(""));
    ff(
      "-f",
      "concat",
      "-i",
      list,
      "-vf",
      `scale=360:-2,tile=${wide}x${Math.ceil(looks.length / wide)}:padding=6`,
      "-frames:v",
      "1",
      "-q:v",
      "3",
      sheet,
    );
    return {
      warnings,
      seconds: +(long / fps).toFixed(2),
      said: sentences(words, fps),
      frames_at: scene.moments.map((t) => +t.toFixed(1)),
    };
  }
  const seconds = long / fps;
  track({
    r,
    pcm,
    parts,
    fps,
    seconds,
    cues: scene.cues,
    scenes: scene.scenes,
    dir,
    ff,
    own,
  });
  await paint(stage, work);
  const job = join(dir, "job.json");
  writeFileSync(
    job,
    JSON.stringify({
      version: 1,
      size,
      fps,
      shots: work.map((w) => ({ src: w.out, duration: w.duration })),
      audio: [{ src: "sound.wav", duration: seconds }],
    }),
  );
  return {
    warnings,
    job,
    seconds: +seconds.toFixed(2),
    said: sentences(words, fps),
    removed_seconds: +(range[1] - range[0] - total / fps).toFixed(2),
    shots: work.length,
  };
}

/** With `sheet`, a picture is made of every beat of a story, and nothing is rendered. */
export async function plan(file, dir, ff, raven, sheet) {
  const root = dirname(resolve(file));
  const r = JSON.parse(readFileSync(file, "utf8"));
  const bad = (t) => {
    throw Error(t);
  };
  for (const k of Object.keys(r))
    if (!FIELDS.includes(k))
      bad(`unknown field ${k}; known: ${FIELDS.join(", ")}`);
  const t =
    TEMPLATES[(r.template ??= "host")] ??
    bad(`template is ${Object.keys(TEMPLATES).join(", ")}`);
  const own = (what, f) => {
    const p = resolve(root, f);
    return existsSync(p) ? p : bad(`${what}: ${f} does not exist`);
  };
  const talk =
    r.template === "voice"
      ? own("voice", r.voice ?? bad("the voice template needs voice"))
      : own("host", r.host ?? bad("needs host, a clip of someone speaking"));
  if (r.template === "voice" && !r.broll?.length)
    bad("the voice template needs broll");
  if (r.template === "list" && !r.points?.length)
    bad("the list template needs points");
  const look =
    r.look === undefined
      ? null
      : (LOOKS[r.look] ?? bad(`look is ${Object.keys(LOOKS).join(", ")}`));
  if (sheet && r.template !== "story")
    bad("a sheet of pictures is for the story template");
  if (r.template === "story") {
    if (!r.words) bad("a story needs words with times");
    for (const k of [
      "look",
      "broll",
      "points",
      "big",
      "hook",
      "stickers",
      "lines",
    ])
      if (r[k]) bad(`a story has no ${k}; use beats`);
  } else if (r.beats || r.cast)
    bad("beats and cast belong to the template story");
  if (look && !["host", "list"].includes(r.template))
    bad("a look needs a speaker: template host or list");
  if (r.big && !look) bad("big words stand behind the speaker and need a look");
  const style = r.captions ?? look?.captions ?? t.captions;
  if (!CAPTIONS.includes(style)) bad(`captions is ${CAPTIONS.join(", ")}`);
  const accent = r.accent ?? look?.accent ?? "#ffd60a";
  if (!/^#[0-9a-f]{6}$/i.test(accent))
    bad("accent is a colour such as #ffd60a");
  const [W, H] = r.size ?? [1080, 1920];
  const fps = r.fps ?? 30;
  const warnings = [];

  // The voice, and where it pauses.
  const raw = ff(
    "-i",
    talk,
    "-vn",
    "-af",
    "aresample=async=1:first_pts=0",
    "-ac",
    "1",
    "-ar",
    String(RATE),
    "-f",
    "f32le",
    "-",
  );
  const pcm = new Float32Array(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~3)),
  );
  if (!pcm.length) bad("the clip has no sound");
  const long = pcm.length / RATE;
  const [first, last] = [r.from ?? 0, Math.min(r.to ?? long, long)];
  let voiced = speech(pcm, RATE)
    .map(([a, b]) => [Math.max(a, first), Math.min(b, last)])
    .filter(([a, b]) => b - a > 0.05);
  if (!voiced.length) bad("nobody speaks between from and to");
  let words = r.words
    ? read(own("words", r.words), voiced).filter(
        (w) => w.end > first && w.start < last,
      )
    : [];
  // `keep` names the passages that stay, by their first and last words.
  let passages = [[first, last]];
  if (r.keep) {
    let from = 0;
    passages = r.keep.map(([a, b], i) => {
      const what = `keep[${i}]`;
      if (Number.isFinite(a) && Number.isFinite(b)) return [a, b];
      const one =
        find(words, String(a), from) ??
        bad(`${what}: nobody says "${a}" there`);
      const two =
        find(words, String(b), one[0]) ??
        bad(`${what}: nobody says "${b}" after "${a}"`);
      from = two[1] + 1;
      // Air on both sides, but nothing of the words next to it.
      const before = words[one[0] - 1]?.end ?? first;
      const after = words[from]?.start ?? last;
      return [
        Math.max(before, words[one[0]].start - 0.1),
        Math.min(after, words[two[1]].end + 0.16),
      ];
    });
    passages.forEach(([a, b], i) => {
      if (!(b > a) || (i && a < passages[i - 1][1]))
        bad(`keep[${i}] must come after the one before`);
    });
    const middle = (w) => (w.start + w.end) / 2;
    words = words.filter((w) =>
      passages.some(([a, b]) => middle(w) > a && middle(w) < b),
    );
    voiced = voiced.flatMap(([a, b]) =>
      passages
        .map(([p, q]) => [Math.max(a, p), Math.min(b, q)])
        .filter(([x, y]) => y - x > 0.05),
    );
  }
  const passage = (time) =>
    passages.find(([a, b]) => time >= a - 0.01 && time <= b + 0.01) ?? [
      first,
      last,
    ];
  if (!words.length) {
    if (style !== "none")
      bad(
        "captions need words: a transcript with word times (JSON) or an SRT file",
      );
  }

  // Keep speech with a little air. A shorter pause is part of the way someone speaks.
  const most = r.pauses === false ? Infinity : (r.pauses ?? 0.35);
  const kept = [];
  const said = [...voiced, ...words.map((w) => [w.start, w.end])].sort(
    (a, b) => a[0] - b[0],
  );
  for (const [a, b] of said) {
    const [low, high] = passage((a + b) / 2);
    const [x, y] = [Math.max(low, a - 0.08), Math.min(high, b + 0.12)];
    const p = kept.at(-1);
    if (p && p[0] >= low && x - p[1] < most - 0.2) p[1] = Math.max(p[1], y);
    else kept.push([x, y]);
  }
  // Everything after this lives on whole output frames.
  let at = 0;
  const parts = kept.map(([a, b]) => {
    const n = Math.max(1, Math.round((b - a) * fps));
    const part = { a, at, n };
    at += n;
    return part;
  });
  const total = at;
  const seconds = total / fps;
  const out = (time) => {
    let best = parts[0];
    for (const p of parts) if (time >= p.a - 0.01) best = p;
    return Math.min(
      best.at + best.n,
      best.at + Math.max(0, Math.round((time - best.a) * fps)),
    );
  };
  words = words.map((w) => ({ ...w, f0: out(w.start), f1: out(w.end) }));
  if (r.template === "story")
    return story({
      r,
      talk,
      pcm,
      parts,
      words,
      total,
      fps,
      size: [W, H],
      dir,
      raven,
      ff,
      own,
      bad,
      warnings,
      range: [first, last],
      sheet,
    });

  const spot = (what, v, from = 0, end = false) => {
    if (Number.isFinite(v)) return Math.min(total, Math.round(v * fps));
    const hit = find(words, v, from) ?? bad(`${what}: nobody says "${v}"`);
    return end ? words[hit[1]].f1 : words[hit[0]].f0;
  };
  // Pictures sit on the words that name them.
  const broll = (r.broll ?? [])
    .map((b, i) => {
      const what = `broll[${i}]`;
      for (const k of Object.keys(b))
        if (
          !["src", "in", "at", "to", "seconds", "focus", "beside"].includes(k)
        )
          bad(`${what}: unknown field ${k}`);
      const src = own(what, b.src ?? bad(what + " needs src"));
      const even = r.template === "voice" && b.at === undefined;
      const f0 = even
        ? Math.round((i * total) / r.broll.length)
        : spot(
            what + ".at",
            b.at ?? bad(what + " needs at: a phrase or seconds"),
          );
      const f1 = even
        ? Math.round(((i + 1) * total) / r.broll.length)
        : b.to !== undefined
          ? spot(what + ".to", b.to, 0, true)
          : Math.min(total, f0 + Math.round((b.seconds ?? 3) * fps));
      if (f1 - f0 < fps * 0.5) bad(`${what} is shorter than half a second`);
      if (b.beside && !look) bad(`${what}.beside needs a look`);
      const info = isPicture(src)
        ? null
        : JSON.parse(execFileSync(raven, ["probe", src]));
      if (info && (b.in ?? 0) + (f1 - f0) / fps > info.seconds + 0.02)
        bad(`${what}: ${b.src} ends before the shot does`);
      return { ...b, src, f0, f1 };
    })
    .sort((a, b) => a.f0 - b.f0);
  broll.forEach((b, i) => {
    if (i && b.f0 < broll[i - 1].f1)
      bad(
        `broll at ${(b.f0 / fps).toFixed(1)} s starts before the one before it ends`,
      );
  });

  // Zoom changes with the sentence; a cut inside a sentence changes it too, or it looks like a slip.
  const marks = new Set([0, total, ...parts.map((p) => p.at)]);
  words.forEach((w, i) => {
    if (/[.!?…]["”]?$/.test(w.word) && words[i + 1]) marks.add(words[i + 1].f0);
  });
  for (const b of broll) marks.add(b.f0).add(b.f1);
  // A long sentence changes at a comma, or at any word when there is none.
  for (;;) {
    const list = [...marks].sort((a, b) => a - b);
    const i = list.findIndex(
      (e, k) =>
        k &&
        e - list[k - 1] > fps * 4.5 &&
        !broll.some((b) => list[k - 1] >= b.f0 && list[k - 1] < b.f1),
    );
    if (i < 0) break;
    const [a, b] = [list[i - 1], list[i]];
    const inside = words
      .map((w, k) => ({
        f: w.f0,
        comma: /[,;:]$/.test(words[k - 1]?.word ?? ""),
      }))
      .filter((w) => w.f > a + fps * 1.2 && w.f < b - fps * 1.2);
    if (!inside.length) break;
    const middle = (a + b) / 2;
    const cost = (w) => Math.abs(w.f - middle) - (w.comma ? fps * 2 : 0);
    marks.add(inside.sort((x, y) => cost(x) - cost(y))[0].f);
  }
  const edges = [...marks].sort((a, b) => a - b);
  // A picture shorter than this only flickers.
  const least = Math.round(fps * 0.5);
  const hard = new Set([
    0,
    total,
    ...parts.map((p) => p.at),
    ...broll.flatMap((b) => [b.f0, b.f1]),
  ]);
  const cuts = edges.filter(
    (e, i) =>
      hard.has(e) || (e - edges[i - 1] >= least && edges[i + 1] - e >= least),
  );
  // `face` is where the face is in the clip; this is the crop that brings it to the middle.
  const [vw, vh] =
    r.template === "voice"
      ? [W, H]
      : JSON.parse(execFileSync(raven, ["probe", talk])).size;
  const seen =
    r.template === "voice" || (r.face && !look)
      ? null
      : await locate(
          talk,
          [vw, vh],
          [0.15, 0.4, 0.65, 0.9].map((k) => first + (last - first) * k),
        );
  if (!seen && !r.face && r.template !== "voice")
    warnings.push("no person found in the clip; give face");
  if (!seen && look)
    bad("a look needs a person in the clip, and none was found");
  const face = r.face ?? seen?.face ?? [0.5, 0.4];
  const aim = (w, h, z = 1) => {
    const k = Math.max(w / vw, h / vh) * z;
    return [
      [w / (vw * k), 0.5, 0],
      [h / (vh * k), 0.36, 1],
    ].map(([part, want, i]) =>
      part > 0.999
        ? 0.5
        : +Math.min(
            1,
            Math.max(0, (face[i] - part * want) / (1 - part)),
          ).toFixed(4),
    );
  };
  // Words behind the speaker. The hook is the first of them.
  const big = [];
  const work = [];
  let near = false;
  let since = 0;
  const shots = [];
  mkdirSync(join(dir, "art"), { recursive: true });
  const under = broll.length && r.template === "split";
  // The head moves about in a long clip, so it is looked for in every shot.
  const heads = [];
  if (look)
    for (const [i, f0] of cuts.slice(0, -1).entries()) {
      const p = parts.findLast((v) => v.at <= f0);
      const [a, d] = [p.a + (f0 - p.at) / fps, (cuts[i + 1] - f0) / fps];
      heads.push(
        r.face
          ? seen
          : ((await locate(
              talk,
              [vw, vh],
              [a + d * 0.25, a + d * 0.5, a + d * 0.75],
            )) ?? seen),
      );
    }
  cuts.slice(0, -1).forEach((f0, i) => {
    const f1 = cuts[i + 1];
    const duration = (f1 - f0) / fps;
    const b = broll.find((v) => f0 >= v.f0 && f0 < v.f1);
    const p = parts.findLast((v) => v.at <= f0);
    const start = p.a + (f0 - p.at) / fps;
    if (f0 - since >= fps * 1.2 || p.at === f0) {
      near = !near;
      since = f0;
    }
    const z = near ? 1 + t.zoom : 1;
    if (b && under) shots.push({ pair: [b, start], f0, duration });
    else if (b && look?.card && !b.beside) {
      const out = join(dir, "art", `look-${i}.mp4`);
      work.push({
        kind: "card",
        src: b.src,
        still: isPicture(b.src),
        in: (b.in ?? 0) + (f0 - b.f0) / fps,
        focus: b.focus,
        duration,
        out,
      });
      shots.push({ src: out, duration });
    } else if (b && !b.beside)
      shots.push({
        ...(look ? { look: look.broll } : {}),
        src: b.src,
        ...(isPicture(b.src) ? {} : { in: (b.in ?? 0) + (f0 - b.f0) / fps }),
        duration,
        zoom: [1, 1.06],
        ...(b.focus ? { focus: b.focus } : {}),
      });
    else if (r.template === "voice") shots.push({ color: "#101012", duration });
    else if (look) {
      const out = join(dir, "art", `look-${i}.mp4`);
      work.push({
        kind: "speaker",
        src: talk,
        in: start,
        size: [vw, vh],
        ...heads[i],
        ...(r.face ? { face: r.face } : {}),
        z: near && !b ? CLOSE : 1,
        ...(b
          ? {
              beside: {
                src: b.src,
                still: isPicture(b.src),
                in: (b.in ?? 0) + (f0 - b.f0) / fps,
                focus: b.focus,
              },
            }
          : {}),
        f0,
        duration,
        out,
      });
      shots.push({
        src: out,
        duration,
        ...(look.art || b
          ? {}
          : { zoom: [1, +(1 + 0.006 * duration).toFixed(4)] }),
      });
    } else
      shots.push({
        src: talk,
        in: start,
        duration,
        zoom: [z, +(z + 0.012 * duration).toFixed(3)],
        focus: aim(W, H, z),
      });
  });
  // Two pictures at once are joined first; raven then treats them as one clip.
  shots.forEach((s, i) => {
    if (!s.pair) return;
    const [b, start] = s.pair;
    const name = join(dir, "art", `pair-${i}.mp4`);
    const half = Math.round(H / 2 / 2) * 2;
    const cover = (w, h, [x, y]) =>
      `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}:(iw-ow)*${x}:(ih-oh)*${y},setsar=1,fps=${fps}`;
    ff(
      ...(isPicture(b.src)
        ? ["-loop", "1", "-framerate", String(fps)]
        : ["-ss", String((b.in ?? 0) + (s.f0 - b.f0) / fps)]),
      "-t",
      String(s.duration),
      "-i",
      b.src,
      "-ss",
      String(start),
      "-t",
      String(s.duration),
      "-i",
      talk,
      "-filter_complex",
      `[0:v]${cover(W, half, b.focus ?? [0.5, 0.5])}[a];[1:v]${cover(W, H - half, aim(W, H - half))}[b];color=black:s=${W}x${H}:r=${fps}[c];[c][a]overlay=0:0[d];[d][b]overlay=0:${half},format=yuv420p[v]`,
      "-map",
      "[v]",
      "-frames:v",
      String(Math.round(s.duration * fps)),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "14",
      name,
    );
    shots[i] = { src: name, duration: s.duration };
  });

  // Lettering.
  const layers = [];
  const short = Math.min(W, H);
  let n = 0;
  const lay = (art, w, f0, f1, y, more = {}) => {
    if (f1 <= f0) return;
    const name = `${String(++n).padStart(3, "0")}.svg`;
    writeFileSync(join(dir, "art", name), art.svg);
    layers.push({
      image: join("art", name),
      at: f0 / fps,
      duration: (f1 - f0) / fps,
      size: w / short,
      position: [more.x ?? 0.5, y],
      enter: more.enter ?? "none",
      exit: more.exit ?? "none",
    });
  };
  const text = Math.round(
    short *
      (r.template === "voice" ? 0.088 : style === "clean" ? 0.052 : 0.074),
  );
  const wide = Math.round(W * 0.88);
  let spoken = words;
  if (r.lines) {
    // Captions in another language keep the time of the line, not of each word.
    spoken = r.lines.flatMap((l, i) => {
      const f0 = spot(`lines[${i}].at`, l.at);
      const next = r.lines[i + 1];
      const f1 =
        l.to !== undefined
          ? spot(`lines[${i}].to`, l.to, 0, true)
          : next
            ? spot(`lines[${i + 1}].at`, next.at)
            : total;
      return share(l.text, f0, f1).map((w, k, a) => ({
        word: w.word,
        f0: Math.round(w.start),
        f1: Math.round(w.end),
        stop: k === a.length - 1,
      }));
    });
  }
  const strange = [
    ...new Set(spoken.map((w) => w.word).filter((w) => !known(w))),
  ];
  if (strange.length)
    warnings.push(
      `the built-in font cannot draw ${strange.slice(0, 5).join(", ")}`,
    );
  const size = style === "clean" ? 7 : r.template === "voice" ? 3 : 4;
  const groups = [];
  spoken.forEach((w, i) => {
    const g = groups.at(-1);
    const before = spoken[i - 1];
    const letters =
      g?.reduce((s, v) => s + v.word.length + 1, 0) + w.word.length;
    if (
      !g ||
      g.length >= size ||
      letters > (style === "clean" ? 42 : 20) ||
      before.stop ||
      /[.!?,;:…]["”]?$/.test(before.word) ||
      w.f0 - before.f1 > fps * 0.7
    )
      groups.push([w]);
    else g.push(w);
  });
  const outro = r.end
    ? Math.min(total, Math.round(fps * (r.end.seconds ?? 2.4)))
    : 0;
  if (style !== "none")
    groups.forEach((g, i) => {
      const next = groups[i + 1]?.[0].f0 ?? total;
      // In a look the closing card takes the place of the captions, never the face.
      const stop = Math.min(
        next,
        g.at(-1).f1 + Math.round(fps * 0.35),
        look ? total - outro : total,
      );
      const pair = (f) =>
        broll.find((b) => (under || b.beside) && f >= b.f0 && f < b.f1);
      const usual = r.template === "split" ? 0.7 : (look?.at ?? t.at);
      g.forEach((w, k) => {
        const art = caption(
          g.map((v) => v.word),
          k,
          { w: wide, size: text, style, accent },
        );
        const end = Math.min(stop, g[k + 1]?.f0 ?? stop);
        // Words move with the picture: a caption that outlives its shot would land on the face.
        for (let f0 = k ? w.f0 : g[0].f0; f0 < end; ) {
          const b = pair(f0);
          const later = broll.find((v) => (under || v.beside) && v.f0 > f0);
          const f1 = Math.min(end, b ? b.f1 : (later?.f0 ?? end));
          lay(art, wide, f0, f1, b ? (look ? BESIDE.words : 0.5) : usual);
          f0 = f1;
        }
      });
    });
  const low = ["host", "list"].includes(r.template);
  let start = total;
  if (r.points) {
    const p = r.points[0].at;
    start = Number.isFinite(p)
      ? Math.round(p * fps)
      : (words[find(words, p ?? "")?.[0]]?.f0 ?? total);
  }
  for (const [i, b] of (r.big ?? []).entries()) {
    if (!b.text?.trim()) bad(`big[${i}] needs text`);
    const f0 = spot(`big[${i}].at`, b.at ?? bad(`big[${i}] needs at`));
    big.push({
      text: b.text,
      f0,
      f1:
        b.to === undefined
          ? Math.min(total, f0 + Math.round((b.seconds ?? 2.4) * fps))
          : spot(`big[${i}].to`, b.to, 0, true),
    });
    if (broll.some((v) => f0 >= v.f0 && f0 < v.f1))
      warnings.push(`big[${i}] starts while a cutaway hides the speaker`);
  }
  if (r.hook && look?.hook === "behind")
    big.unshift({
      text: r.hook,
      f0: 0,
      f1: Math.min(total, start, big[0]?.f0 ?? total, Math.round(fps * 3)),
    });
  else if (r.hook && !look) {
    const f1 = Math.min(total, start, Math.round(fps * 3));
    lay(
      headline(r.hook, { w: wide, size: Math.round(short * 0.068), accent }),
      wide,
      0,
      f1,
      low ? 0.58 : 0.17,
      { enter: "none", exit: "fade" },
    );
  }
  if (r.hook) {
    if (r.hook.split(/\s+/).length > 9)
      warnings.push(
        "the hook has more than 9 words; nobody reads that in 3 seconds",
      );
  }
  const cues = [];
  for (const [i, s] of (r.stickers ?? []).entries()) {
    const what = `stickers[${i}]`;
    for (const k of Object.keys(s))
      if (
        !["src", "at", "to", "seconds", "position", "size", "enter"].includes(k)
      )
        bad(`${what}: unknown field ${k}`);
    const image = own(what, s.src ?? bad(what + " needs src"));
    const f0 = spot(what + ".at", s.at ?? bad(what + " needs at"));
    const f1 =
      s.to === undefined
        ? Math.min(total, f0 + Math.round((s.seconds ?? 2) * fps))
        : spot(what + ".to", s.to, 0, true);
    layers.push({
      image,
      at: f0 / fps,
      duration: (f1 - f0) / fps,
      size: s.size ?? 0.24,
      position: s.position ?? [0.82, 0.3],
      enter: s.enter ?? "rise",
      exit: "fade",
    });
    cues.push(["pop", f0 / fps, i % 3]);
  }
  if (r.points) {
    const w = Math.round(W * 0.8);
    let from = 0;
    const times = r.points.map((p, i) => {
      const hit = Number.isFinite(p.at) ? null : find(words, p.at ?? "", from);
      if (!hit && !Number.isFinite(p.at))
        bad(`points[${i}].at: nobody says "${p.at}" after the point before`);
      if (hit) from = hit[1] + 1;
      return hit ? words[hit[0]].f0 : Math.round(p.at * fps);
    });
    r.points.forEach((_, i) => {
      lay(
        points(
          r.points.map((p) => p.text),
          i + 1,
          { w, size: Math.round(short * 0.047), accent, panel: look?.panel },
        ),
        w,
        times[i],
        times[i + 1] ?? total - outro,
        0.62,
      );
      cues.push(["pop", times[i] / fps, i]);
    });
  }
  if (r.end) {
    const w = Math.round(W * 0.8);
    lay(
      closing(r.end.text, r.end.note, {
        w,
        size: Math.round(short * 0.062),
        accent,
        panel: look?.panel,
      }),
      w,
      total - outro,
      total,
      r.template === "split" ? 0.25 : look ? look.at : 0.57,
      { enter: "rise" },
    );
    cues.push(["ding", (total - outro) / fps, 1]);
  }
  for (const b of broll)
    if (r.template !== "voice" || b.f0)
      cues.push(["whoosh", Math.max(0, b.f0 / fps - 0.18), 0.36]);

  track({ r, pcm, parts, fps, seconds, cues, dir, ff, own });
  if (work.length) {
    const stage = {
      look: r.look,
      accent,
      size: [W, H],
      fps,
      big,
      hook: r.hook,
      note: r.note,
    };
    await paint(stage, work);
  }
  writeFileSync(
    join(dir, "job.json"),
    JSON.stringify(
      {
        version: 1,
        fonts: look
          ? ["tall", "serif", "italic"].map((k) => FACES[k].file)
          : [],
        size: [W, H],
        fps,
        shots,
        layers,
        audio: [{ src: "sound.wav", duration: seconds }],
      },
      null,
      1,
    ),
  );
  if (seconds > 60)
    warnings.push(`${seconds.toFixed(0)} seconds is long for a reel`);
  const bare =
    r.template === "host"
      ? cuts
          .slice(1)
          .reduce(
            (g, f, i) =>
              Math.max(
                g,
                broll.some((b) => cuts[i] >= b.f0 && cuts[i] < b.f1)
                  ? 0
                  : f - cuts[i],
              ),
            0,
          )
      : 0;
  if (bare > fps * 7)
    warnings.push(
      `the picture does not change for ${(bare / fps).toFixed(1)} s; add broll or let it cut pauses`,
    );
  return {
    warnings,
    job: join(dir, "job.json"),
    seconds: +seconds.toFixed(2),
    said: sentences(words, fps),
    removed_seconds: +(last - first - seconds).toFixed(2),
    shots: shots.length,
  };
}
