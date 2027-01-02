#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, need } from "./chrome.mjs";
import { blocks, build, catalog } from "./kit/build.mjs";
import { after, made, scratch, tidy } from "./tidy.mjs";
import { learn } from "./learn/learn.mjs";
import { remake } from "./learn/remake.mjs";
import { blank, sound } from "./kit/own.mjs";
import { BLOCKS } from "./reel/beats.mjs";
import { LOOKS } from "./reel/looks.mjs";
import { listen } from "./reel/listen.mjs";
import { align } from "./reel/words.mjs";
import { TEMPLATES, plan } from "./reel/reel.mjs";

const HELP = `film: draw a motion film of your own, or make one from a short script

  film new NEW_DIR [ART...]             an empty film with motion tools and your drawings in it
  film sound [sound.json NEW.wav]       music and effects from cues; alone lists them
  film blocks [NAME]                    ready-made scenes and what each one needs
  film build script.json NEW_DIR        script to index.html and sound.wav
  film make script.json NEW.mp4         script to finished film in one step
  film reel [reel.json NEW.mp4]         a talking clip to a vertical reel; alone lists templates.
                                        NEW.jpg shows one picture of every beat of a story.
                                        --max-mb N keeps the file under N megabytes
  film words CLIP NEW.json [TEXT.txt]   Vietnamese speech to words with times, on this computer.
                                        With TEXT its spelling and punctuation are kept
  film learn VIDEO NEW.json             how a video is edited, as a score: cuts, camera, flashes, beat
  film remake SCORE.json NEW_DIR PIC... that edit with your pictures, as a film you can go on editing.
                                        --music SONG cuts it on another song
  film study VIDEO NEW_DIR              cuts, rhythm, sound balance and picture sheets
  film still index.html OUT.png T...    full-resolution frames at the given seconds
  film review index.html SHEET.png      what a strict viewer would send back, with the seconds,
                                        and a sheet with a picture for every half second
  film check index.html                 text that overlaps, runs off screen or is too small
  film draft index.html NEW.mp4 [WAV]   640x360, no motion blur
  film final index.html NEW.mp4 [WAV]   1920x1080, motion blur, sound levels, small file
                                        --as-is also takes a film that hardly moves
  film fit VIDEO NEW.mp4 --max-mb N     the same film in a smaller file
  film tidy [on DAYS | off | now]       drafts, stills and other leftovers; alone shows them.
                                        --projects also counts folders from film new

--cols N sets the columns of a still sheet. Long renders report progress on stderr.
Needs FFmpeg. make, still, check, draft and final also need a browser: PUPPETEER_EXECUTABLE_PATH.`;
const here = dirname(fileURLToPath(import.meta.url));
const font = join(here, "../engine/assets/BeVietnamPro-Bold.ttf");
const args = process.argv.slice(2);
function option(name, fallback) {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const value = Number(args.splice(at, 2)[1]);
  if (value > 0) return value;
  console.error(name + " needs a number above 0");
  process.exit(2);
}
const asIsAt = args.indexOf("--as-is");
const asIs = asIsAt >= 0 && args.splice(asIsAt, 1).length > 0;
const cols = option("--cols", 3);
const maxMb = option("--max-mb");
const projects = args.includes("--projects");
if (projects) args.splice(args.indexOf("--projects"), 1);
const musicAt = args.indexOf("--music");
const music = musicAt >= 0 ? args.splice(musicAt, 2)[1] : undefined;
const [command, input, output, ...rest] = args;

function ff(...list) {
  return execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...list], {
    maxBuffer: 1 << 30,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** Opens a film page for `work`. Chrome sometimes crashes or stops answering: then once more. */
async function withPage(file, work, tries = 2) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const problems = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("requestfailed", (r) => problems.push("cannot load " + r.url()));
    await page.setViewport({ width: 1920, height: 1080 });
    await page.goto(pathToFileURL(resolve(file)).href);
    await page.evaluate(async () => {
      await document.fonts.ready;
      const { compositionId } = document.querySelector(
        "[data-composition-id]",
      ).dataset;
      window.film = window.__timelines[compositionId];
      window.film.seek(0.000001, true);
    });
    const made = await work(page, problems);
    await browser.close();
    return made;
  } catch (error) {
    // A stuck browser does not answer a polite request to close either.
    browser.process()?.kill("SIGKILL");
    if (
      tries === 1 ||
      !/timed out|closed|detached|crashed/i.test(error.message)
    )
      throw error;
    console.error("restarting a stuck browser");
  }
  return withPage(file, work, tries - 1);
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
  const changes = [
    ...log.matchAll(/pts_time:([\d.]+)[\s\S]*?scene_score=([\d.]+)/g),
  ].map((m) => [+m[1], +m[2]]);
  // Neighbouring frames of one fast move count as one event.
  const cuts = changes
    .filter(([t], i) => !i || t - changes[i - 1][0] > 0.25)
    .map(([t]) => t);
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
  const dir = scratch(join(tmpdir(), "film-"));
  try {
    const problems = await withPage(file, async (page, problems) => {
      for (const [i, t] of times.entries()) {
        await page.evaluate((t) => window.film.seek(t, true), Number(t));
        await page.screenshot({
          path: join(dir, String(i).padStart(4, "0") + ".png"),
        });
      }
      return problems;
    });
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
    return { frames: times.length, problems };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

function check(file) {
  return withPage(file, async (page, problems) => {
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
  });
}

/** Looking again is the point, so an earlier sheet stays and the new one gets the next number. */
function review(file, name) {
  let out = name;
  for (let n = 2; existsSync(out); n++)
    out = name.replace(/(\.\w+)?$/, (end) => `-${n}${end}`);
  const done = spawnSync(
    process.execPath,
    [join(here, "canvas/review.mjs"), file, out],
    { encoding: "utf8" },
  );
  if (done.status === 0) return JSON.parse(done.stdout);
  const why = /Error: (.*)/.exec(done.stderr)?.[1] ?? done.stderr;
  throw Error(
    /needs a browser/.test(why)
      ? `${why}. Review knows films that are one canvas; look at this one with film still and film check.`
      : why,
  );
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

/** Minutes of rendering are too many for a film that is still a row of slides. */
function moves(file, sheet) {
  let seen;
  try {
    seen = review(file, sheet);
  } catch {
    return; // Not one canvas: only eyes can tell.
  }
  if (!seen.slides) return;
  throw Error(
    `This is still a slide show: it moves ${seen.moving} of the time and one picture stays for ${seen.longest_picture} s.\n- ${seen.fix.join("\n- ")}\nChange how the film is built, not its details, and look with film review. If it has to be this still, add --as-is.`,
  );
}

function final(file, out, wav) {
  if (existsSync(out)) throw Error(out + " exists");
  const dir = scratch(join(dirname(resolve(out)), ".film-"));
  try {
    if (!asIs) moves(file, join(dir, "sheet.png"));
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
  const dir = scratch(join(dirname(resolve(out)), ".make-"));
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
  const dir = scratch(join(dirname(resolve(out)), ".fit-"));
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

async function reel(file, out) {
  if (!file) {
    const looks = Object.entries(LOOKS).map(([k, l]) => [k, l.about]);
    return {
      templates: TEMPLATES,
      looks: Object.fromEntries(looks),
      story_blocks: BLOCKS,
    };
  }
  if (!out) throw Error("give the new video");
  if (existsSync(out)) throw Error(out + " exists");
  const raven = process.env.RAVEN ?? "raven";
  const dir = scratch(join(dirname(resolve(out)), ".reel-"));
  try {
    const sheet = /\.jpe?g$/i.test(out) && join(dir, "sheet.jpg");
    const { job, ...made } = await plan(file, dir, ff, raven, sheet);
    if (sheet) {
      renameSync(sheet, out);
      return { ...made, output: out };
    }
    const temp = join(dir, "reel.mp4");
    const done = spawnSync(
      raven,
      [
        "render",
        job,
        temp,
        ...(maxMb ? ["--max-bytes", String(Math.floor(maxMb * 1e6))] : []),
      ],
      { encoding: "utf8" },
    );
    if (done.status !== 0) throw Error(done.stdout + done.stderr);
    renameSync(temp, out);
    return { ...made, output: out };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function words(clip, out, script) {
  if (existsSync(out)) throw Error(out + " exists");
  const heard = await listen(clip, ff);
  if (!heard.length) throw Error("nobody speaks in " + clip);
  const made = script
    ? align(heard, readFileSync(script, "utf8"))
    : { words: heard };
  writeFileSync(out, JSON.stringify(made.words, null, 1));
  const warnings = [];
  if (made.same < 0.7)
    warnings.push(
      `only ${Math.round(made.same * 100)}% of the text was heard; is it the text of this clip?`,
    );
  return {
    output: out,
    words: made.words.length,
    text: made.words.map((w) => w.word).join(" "),
    warnings,
  };
}

function show(name) {
  if (name && !blocks[name]) throw Error("Unknown scene " + name);
  return catalog().filter((b) => !name || b.type === name);
}

const jobs = {
  new: () => blank(input, [output, ...rest].filter(Boolean)),
  sound: () => sound(input, output),
  blocks: () => show(input),
  reel: () => reel(input, output),
  words: () => words(input, output, rest[0]),
  build: () => {
    if (existsSync(output)) throw Error(output + " exists");
    return build(input, output, ff);
  },
  make: () => make(input, output),
  study: () => study(input, output),
  learn: () => {
    if (existsSync(output)) throw Error(output + " exists");
    const { size } = JSON.parse(
      execFileSync(process.env.RAVEN ?? "raven", ["probe", input]),
    );
    const score = learn(input, ff, size);
    writeFileSync(output, JSON.stringify(score, null, 1) + "\n");
    return { output, ...score.summary, music: score.music };
  },
  remake: () => remake(input, output, rest, { music, ff }),
  still: () => still(input, output, rest),
  check: () => check(input),
  review: () => review(input, output),
  draft: () => render(input, output, rest[0], true),
  final: () => final(input, output, rest[0]),
  fit: () => fit(input, output),
  tidy: () =>
    tidy(input, output, { projects, raven: process.env.RAVEN ?? "raven" }),
};
if (
  !jobs[command] ||
  (!["blocks", "reel", "sound", "tidy"].includes(command) && !input) ||
  (!["check", "blocks", "reel", "new", "sound", "tidy"].includes(command) &&
    !output)
) {
  console.log(HELP);
  process.exitCode = command && command !== "--help" ? 2 : 0;
} else {
  try {
    if (["make", "still", "check"].includes(command)) need();
    const result = await jobs[command]();
    if (command === "new") made("project", input);
    else if (command === "remake") made("project", output);
    else if (
      ["build", "study", "still", "review", "draft"].includes(command) ||
      (command === "reel" && /\.jpe?g$/i.test(output ?? ""))
    )
      made("draft", result.sheet ?? output);
    else if (["make", "final", "fit", "reel"].includes(command) && output)
      made("film", output);
    console.log(JSON.stringify(result, null, 1));
    if (command !== "tidy") after();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
