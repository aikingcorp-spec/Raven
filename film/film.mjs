#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import puppeteer from "puppeteer-core";
import { blocks, build, catalog } from "./kit/build.mjs";
import { assemble, direct, keep, recipe, take } from "./direct/direct.mjs";
import { TEMPLATES, plan } from "./reel/reel.mjs";

const HELP = `film: make a motion film from a short script or your own HTML scene

  film blocks [NAME]                    ready-made scenes and what each one needs
  film build script.json NEW_DIR        script to index.html and sound.wav
  film make script.json NEW.mp4         script to finished film in one step
  film reel [reel.json NEW.mp4]         a talking clip to a vertical reel; alone lists templates.
                                        --max-mb N keeps the file under N megabytes
  film recipes [NAME [NEW.json]]        kinds of video; with a file it writes a starter movie
  film direct movie.json                what to order from which of your tools, shot by shot
  film take movie.json UNIT CLIP        file and check a clip. --cost N notes what it cost
  film keep movie.json UNIT N           use take N. --in S starts later; --no "why" rejects it
  film cut movie.json NEW.mp4           join the kept takes. --draft shows cards for the rest
  film study VIDEO NEW_DIR              cuts, rhythm, sound balance and picture sheets
  film still index.html OUT.png T...    full-resolution frames at the given seconds
  film check index.html                 text that overlaps, runs off screen or is too small
  film draft index.html NEW.mp4 [WAV]   640x360, no motion blur
  film final index.html NEW.mp4 [WAV]   1920x1080, motion blur, sound levels, small file
  film fit VIDEO NEW.mp4 --max-mb N     the same film in a smaller file

--cols N sets the columns of a still sheet. Long renders report progress on stderr.
Needs FFmpeg and PUPPETEER_EXECUTABLE_PATH.`;
const here = dirname(fileURLToPath(import.meta.url));
const font = join(here, "../engine/assets/BeVietnamPro-Bold.ttf");
const args = process.argv.slice(2);
const flags = (process.env.FILM_CHROME_FLAGS ?? "").split(" ").filter(Boolean);
function option(name, fallback) {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const value = Number(args.splice(at, 2)[1]);
  if (value > 0) return value;
  console.error(name + " needs a number above 0");
  process.exit(2);
}
function words(name) {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const [, value] = args.splice(at, 2);
  if (value?.trim()) return value;
  console.error(name + " needs a reason");
  process.exit(2);
}
const draftAt = args.indexOf("--draft");
const isDraft = draftAt >= 0 && args.splice(draftAt, 1).length > 0;
const cost = option("--cost");
const from = option("--in");
const why = words("--no");
const cols = option("--cols", 3);
const maxMb = option("--max-mb");
const [command, input, output, ...rest] = args;

function ff(...list) {
  return execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...list], {
    maxBuffer: 1 << 30,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

async function open(file) {
  const browser = await puppeteer.launch({
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
    pipe: true,
    args: [
      "--force-color-profile=srgb",
      "--disable-frame-rate-limit",
      ...flags,
    ],
  });
  const page = await browser.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("requestfailed", (r) => problems.push("cannot load " + r.url()));
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(pathToFileURL(resolve(file)).href);
  await page
    .evaluate(async () => {
      await document.fonts.ready;
      const { compositionId } = document.querySelector(
        "[data-composition-id]",
      ).dataset;
      window.film = window.__timelines[compositionId];
      window.film.seek(0.000001, true);
    })
    .catch(async (error) => {
      await browser.close();
      throw error;
    });
  return { browser, page, problems };
}

/** Stretches where little moves, and stretches where most of the frame is near black. */
function picture(video) {
  const [w, h, fps] = [160, 90, 5];
  const raw = ff(
    "-i",
    video,
    "-an",
    "-vf",
    `fps=${fps},scale=${w}:${h}:flags=area,format=gray`,
    "-f",
    "rawvideo",
    "-",
  );
  const size = w * h;
  const still = [];
  const dark = [];
  for (let i = 0; (i + 1) * size <= raw.length; i++) {
    let moved = 0;
    let black = 0;
    for (let j = i * size; j < (i + 1) * size; j++) {
      if (raw[j] < 40) black++;
      if (i && Math.abs(raw[j] - raw[j - size]) > 6) moved++;
    }
    still.push(i > 0 && moved / size < 0.004);
    dark.push(black / size > 0.85);
  }
  const spans = (flags, least) => {
    const out = [];
    let from = -1;
    for (let i = 0; i <= flags.length; i++) {
      if (flags[i] && from < 0) from = i;
      if (!flags[i] && from >= 0) {
        if ((i - from) / fps >= least) out.push([from / fps, i / fps]);
        from = -1;
      }
    }
    return out;
  };
  return { still_seconds: spans(still, 1.5), dark_seconds: spans(dark, 2) };
}

/** Seconds where the picture changes at once. */
function changes(video) {
  const log = ff(
    "-i",
    video,
    "-an",
    "-vf",
    "select='gt(scene,0.12)',metadata=print:file=-",
    "-f",
    "null",
    "-",
  ).toString();
  const all = [...log.matchAll(/pts_time:([\d.]+)/g)].map((m) => +m[1]);
  // Neighbouring frames of one fast move count as one event.
  return all.filter((t, i) => !i || t - all[i - 1] > 0.25);
}

function study(video, dir) {
  mkdirSync(dir);
  // Reduced FFmpeg builds cannot draw text; the report still lists the times.
  const label = ff("-filters").includes(" drawtext ")
    ? `drawtext=fontfile=${font}:text='%{pts\\:flt}':x=8:y=8:fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.7,`
    : "";
  ff(
    "-i",
    video,
    "-vf",
    `fps=2,scale=480:-2,${label}tile=5x6:padding=4`,
    "-fps_mode",
    "passthrough",
    join(dir, "overview-%d.png"),
  );
  const cuts = changes(video);
  cuts.slice(0, 12).forEach((t, i) => {
    ff(
      "-ss",
      String(Math.max(0, t - 0.4)),
      "-t",
      "0.8",
      "-i",
      video,
      "-vf",
      "fps=15,scale=480:-2,tile=4x3:padding=4",
      "-frames:v",
      "1",
      join(dir, `cut-${String(i + 1).padStart(2, "0")}-${t.toFixed(2)}s.png`),
    );
  });
  const report = { cuts, ...picture(video) };
  const probe = spawnSync("ffmpeg", [
    "-hide_banner",
    "-i",
    video,
  ]).stderr.toString();
  if (probe.includes("Audio:")) {
    const rate = 22050;
    const raw = ff(
      "-i",
      video,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(rate),
      "-f",
      "f32le",
      "-",
    );
    const pcm = new Float32Array(
      raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~3)),
    );
    const step = Math.round(rate / 100);
    const level = [];
    for (let i = 0; i + step <= pcm.length; i += step) {
      let sum = 0;
      for (let j = i; j < i + step; j++) sum += pcm[j] ** 2;
      level.push(Math.sqrt(sum / step));
    }
    const rise = level.map((v, i) => Math.max(0, v - (level[i - 3] ?? v)));
    const peak = [...rise].sort((a, b) => b - a)[Math.floor(rise.length / 100)];
    const accents = rise.flatMap((v, i) =>
      v > peak * 0.8 &&
      v === Math.max(...rise.slice(Math.max(0, i - 12), i + 13))
        ? [i / 100]
        : [],
    );
    let best = [0, 0];
    for (let bpm = 70; bpm <= 160; bpm += 0.5) {
      const lag = 6000 / bpm;
      let score = 0;
      for (let i = 0; i + lag < rise.length; i++)
        score += rise[i] * rise[Math.round(i + lag)];
      if (score > best[1]) best = [bpm, score];
    }
    const bands = {};
    for (const [low, high] of [
      [30, 90],
      [90, 250],
      [250, 800],
      [800, 2500],
      [2500, 7000],
      [7000, 15000],
    ]) {
      const filter = `highpass=f=${low},highpass=f=${low},lowpass=f=${high},lowpass=f=${high},volumedetect`;
      const text = spawnSync("ffmpeg", [
        "-hide_banner",
        "-i",
        video,
        "-vn",
        "-af",
        filter,
        "-f",
        "null",
        "-",
      ]).stderr.toString();
      bands[`${low}-${high}Hz`] = Number(
        /mean_volume: ([-\d.]+)/.exec(text)?.[1],
      );
    }
    ff(
      "-i",
      video,
      "-filter_complex",
      "showwavespic=s=1900x300:colors=white,format=rgb24",
      "-frames:v",
      "1",
      join(dir, "sound.png"),
    );
    Object.assign(report, {
      likely_bpm: best[0],
      sound_accents: accents,
      cuts_on_accent: cuts.filter((t) =>
        accents.some((a) => Math.abs(a - t) < 0.08),
      ).length,
      mean_db_by_band: bands,
    });
  }
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 1));
  return report;
}

async function still(file, out, times) {
  if (!times.length || times.some((t) => !(Number(t) >= 0)))
    throw Error("Give the seconds to draw");
  const { browser, page, problems } = await open(file);
  const dir = mkdtempSync(join(tmpdir(), "film-"));
  try {
    for (const [i, t] of times.entries()) {
      await page.evaluate((t) => window.film.seek(t, true), Number(t));
      await page.screenshot({
        path: join(dir, String(i).padStart(4, "0") + ".png"),
      });
    }
    const width =
      times.length === 1 ? 1920 : Math.min(960, Math.floor(2400 / cols));
    ff(
      "-i",
      join(dir, "%04d.png"),
      "-vf",
      `scale=${width}:-2,tile=${cols > times.length ? times.length : cols}x${Math.ceil(times.length / cols)}:padding=4`,
      "-frames:v",
      "1",
      out,
    );
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true });
  }
  return { frames: times.length, problems };
}

async function check(file) {
  const { browser, page, problems } = await open(file);
  try {
    const found = await page.evaluate(() => {
      const root = document.querySelector("[data-composition-id]");
      const end = Number(root.dataset.duration);
      const runs = new Map();
      const step = 0.1;
      const note = (kind, text, t) => {
        const key = kind + ": " + text;
        const list = runs.get(key) ?? [];
        const last = list.at(-1);
        if (last && t - last[1] < step * 1.5) last[1] = t;
        else list.push([t, t]);
        runs.set(key, list);
      };
      const seen = (el) => {
        let o = 1;
        for (let e = el; e && e !== root.parentElement; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (s.display === "none" || s.visibility === "hidden") return 0;
          o *= Number(s.opacity);
        }
        return o;
      };
      const words = [...root.querySelectorAll("*")].filter((el) => {
        const own = [...el.childNodes].some(
          (n) => n.nodeType === 3 && n.data.trim(),
        );
        return (
          own ||
          (el.childElementCount &&
            [...el.children].every(
              (c) => c.tagName === "SPAN" && !c.childElementCount,
            ) &&
            el.textContent.trim())
        );
      });
      const blocks = words.filter(
        (el) => !words.some((o) => o !== el && o.contains(el)),
      );
      const solid = (el) => {
        const s = getComputedStyle(el);
        const alpha = /rgba\(.*, ([\d.]+)\)/.exec(s.backgroundColor)?.[1] ?? 1;
        return Number(alpha) > 0.8 || s.backgroundImage.includes("gradient");
      };
      // Text behind an opaque card is hidden, not overlapping.
      const covered = (a, b, x, y) => {
        const stack = document.elementsFromPoint(x, y);
        const [i, j] = [stack.indexOf(a), stack.indexOf(b)].sort(
          (p, q) => p - q,
        );
        return i < 0 || stack.slice(i + 1, j).some(solid);
      };
      for (let t = 0; t < end; t += step) {
        window.film.seek(t, true);
        const live = [];
        for (const el of blocks) {
          // Split lettering is as visible as its clearest letter.
          const letters = el.childElementCount ? [...el.children] : [];
          const shown = letters.length
            ? Math.max(
                ...letters.map((c) => Number(getComputedStyle(c).opacity)),
              )
            : 1;
          if (!el.textContent.trim() || seen(el) * shown < 0.6) continue;
          const b = el.getBoundingClientRect();
          if (
            b.width < 2 ||
            b.right < 0 ||
            b.bottom < 0 ||
            b.left > 1920 ||
            b.top > 1080
          )
            continue;
          const name = JSON.stringify(
            el.textContent.trim().replace(/\s+/g, " ").slice(0, 40),
          );
          const size =
            parseFloat(getComputedStyle(el).fontSize) *
            (b.height / (el.offsetHeight || b.height));
          live.push({ el, b, name });
          if (size < 22) note("smaller than 22px", name, t);
          if (b.left < -4 || b.top < -4 || b.right > 1924 || b.bottom > 1084)
            note("runs off screen", name, t);
        }
        for (let i = 0; i < live.length; i++)
          for (let j = i + 1; j < live.length; j++) {
            const [a, c] = [live[i].b, live[j].b];
            const w = Math.min(a.right, c.right) - Math.max(a.left, c.left);
            const h = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
            if (
              w > 6 &&
              h > Math.min(a.height, c.height) * 0.3 &&
              !covered(
                live[i].el,
                live[j].el,
                Math.max(a.left, c.left) + w / 2,
                Math.max(a.top, c.top) + h / 2,
              )
            )
              note("overlap", live[i].name + " and " + live[j].name, t);
          }
      }
      return [...runs].flatMap(([what, list]) =>
        list
          .filter(([a, b]) => b - a >= 0.3)
          .map(([a, b]) => `${a.toFixed(1)}s to ${b.toFixed(1)}s ${what}`),
      );
    });
    return { problems, found };
  } finally {
    await browser.close();
  }
}

function render(file, out, wav, review) {
  const list = [
    join(here, "render.mjs"),
    ...(review ? ["--review"] : []),
    file,
    out,
    ...(wav ? [wav] : []),
  ];
  const done = spawnSync(process.execPath, list, {
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (done.status !== 0) throw Error("The render failed");
  return JSON.parse(done.stdout);
}

function final(file, out, wav) {
  if (existsSync(out)) throw Error(out + " exists");
  const dir = mkdtempSync(join(dirname(resolve(out)), ".film-"));
  try {
    const sound = wav && join(dir, "sound.wav");
    if (wav)
      ff(
        "-i",
        wav,
        "-af",
        "highpass=f=28,loudnorm=I=-14:TP=-1.2:LRA=11,aresample=48000",
        sound,
      );
    const { elapsedMs } = render(file, out, sound, false);
    return { output: out, elapsedMs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function make(script, out) {
  if (existsSync(out)) throw Error(out + " exists");
  const dir = mkdtempSync(join(dirname(resolve(out)), ".make-"));
  try {
    const made = build(script, dir, ff);
    return {
      ...made,
      ...final(join(dir, "index.html"), out, join(dir, "sound.wav")),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Two passes hit the size without drawing the film again. */
function fit(video, out) {
  if (existsSync(out)) throw Error(out + " exists");
  if (!maxMb) throw Error("Give --max-mb");
  const { seconds } = JSON.parse(
    execFileSync(process.env.RAVEN ?? "raven", ["probe", video]),
  );
  // Leaves room for 192k of sound and the container.
  const rate = Math.floor((maxMb * 7.7e6) / seconds - 200_000);
  if (rate < 400_000) throw Error(`${maxMb} MB is too small for ${seconds} s`);
  const dir = mkdtempSync(join(dirname(resolve(out)), ".fit-"));
  try {
    const pass = (n, ...rest) =>
      ff(
        ...["-i", video, "-c:v", "libx264", "-preset", "medium"],
        ...["-b:v", String(rate), "-maxrate", String(rate * 2)],
        ...["-bufsize", String(rate * 4), "-pass", String(n)],
        ...["-passlogfile", join(dir, "log"), ...rest],
      );
    pass(1, "-an", "-f", "null", "-");
    const temp = join(dir, "video.mp4");
    pass(2, "-c:a", "copy", "-movflags", "+faststart", temp);
    const bytes = statSync(temp).size;
    if (bytes > maxMb * 1e6) throw Error("The file came out too large");
    renameSync(temp, out);
    return { output: out, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const probed = new Map();
function probe(file) {
  if (!probed.has(file)) {
    const done = spawnSync(process.env.RAVEN ?? "raven", ["probe", file], {
      encoding: "utf8",
    });
    if (done.status !== 0) throw Error("cannot read " + file);
    probed.set(file, JSON.parse(done.stdout));
  }
  return probed.get(file);
}

/** Renders the raven job that `write` puts in a scratch folder. */
function edit(out, write, ...more) {
  if (!out) throw Error("give the new video");
  if (existsSync(out)) throw Error(out + " exists");
  const raven = process.env.RAVEN ?? "raven";
  const dir = mkdtempSync(join(dirname(resolve(out)), ".edit-"));
  try {
    const { job, ...made } = write(dir, raven);
    const temp = join(dir, "out.mp4");
    if (maxMb) more.push("--max-bytes", String(Math.floor(maxMb * 1e6)));
    const done = spawnSync(raven, ["render", job, temp, ...more], {
      encoding: "utf8",
    });
    if (done.status !== 0) throw Error(done.stdout + done.stderr);
    renameSync(temp, out);
    return { ...made, output: out };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function reel(file, out) {
  if (!file) return TEMPLATES;
  return edit(out, (dir, raven) => plan(file, dir, ff, raven));
}

function show(name) {
  if (name && !blocks[name]) throw Error("Unknown scene " + name);
  return catalog().filter((b) => !name || b.type === name);
}

const jobs = {
  blocks: () => show(input),
  reel: () => reel(input, output),
  recipes: () => recipe(input, output),
  direct: () => direct(input, probe),
  take: () => {
    if (!rest[0]) throw Error("give the clip");
    const still = (v) => picture(v).still_seconds;
    const tools = { probe, ff, cost, still, cuts: changes };
    return take(input, output, rest[0], tools);
  },
  keep: () => keep(input, output, rest[0], { probe, ff, from, why }),
  cut: () =>
    edit(
      output,
      (dir) => assemble(input, dir, { probe, draft: isDraft }),
      ...(isDraft ? ["--preview"] : []),
    ),
  build: () => {
    if (existsSync(output)) throw Error(output + " exists");
    return build(input, output, ff);
  },
  make: () => make(input, output),
  study: () => study(input, output),
  still: () => still(input, output, rest),
  check: () => check(input),
  draft: () => render(input, output, rest[0], true),
  final: () => final(input, output, rest[0]),
  fit: () => fit(input, output),
};
if (
  !jobs[command] ||
  (!["blocks", "reel", "recipes"].includes(command) && !input) ||
  (!["check", "blocks", "reel", "recipes", "direct"].includes(command) &&
    !output)
) {
  console.log(HELP);
  process.exitCode = command && command !== "--help" ? 2 : 0;
} else {
  try {
    console.log(JSON.stringify(await jobs[command](), null, 1));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
