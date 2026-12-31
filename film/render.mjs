import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { fingerprint, saveFrame } from "./cache.mjs";
import { scratch } from "./tidy.mjs";
import { found, launch as openBrowser, need, shell } from "./chrome.mjs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { availableParallelism } from "node:os";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const {
  values: { review, inspect, cache, patch },
  positionals: [input, out, extra],
} = parseArgs({
  allowPositionals: true,
  options: {
    review: { type: "boolean" },
    inspect: { type: "boolean" },
    cache: { type: "string" },
    patch: { type: "string" },
  },
});
if (inspect && (cache || review))
  throw Error("Inspect uses full resolution without a cache");
const edit = patch ? JSON.parse(readFileSync(patch, "utf8")) : null;
const audio = inspect ? undefined : extra;
const scale = review ? 1 / 3 : 1;
if (
  !input ||
  !out ||
  (inspect ? !extra : !out.endsWith(".mp4")) ||
  existsSync(out)
)
  throw Error(
    "Usage: node render.mjs [--review] [--cache DIR] [--patch edit.json] index.html NEW.mp4 [sound.wav] or --inspect index.html NEW_DIR frames.tsv",
  );
const start = performance.now();
const raven = process.env.RAVEN ?? "raven";
if (spawnSync(raven, ["--version"]).status !== 0)
  throw Error("raven is missing; put it on PATH or set RAVEN");
const launch = () =>
  openBrowser(
    // Other builds would wait forever with the first two switches.
    shell
      ? [
          "--enable-begin-frame-control",
          "--run-all-compositor-stages-before-draw",
        ]
      : ["--disable-frame-rate-limit"],
  );
const errors = [];
async function open(browser) {
  const page = await browser.newPage();
  const sources = cache ? fingerprint(page) : null;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("requestfailed", (r) => errors.push(r.url()));
  await page.setViewport({ width: 1920 * scale, height: 1080 * scale });
  await page.goto(pathToFileURL(resolve(input)).href);
  if (scale === 1 && !inspect && !cache && !patch)
    await page.addScriptTag({
      path: join(dirname(fileURLToPath(import.meta.url)), "average.js"),
    });
  const facts = await page.evaluate(async (factor) => {
    await document.fonts.ready;
    const root = document.querySelector("[data-composition-id]");
    if (factor !== 1) {
      root.style.transformOrigin = "0 0";
      root.style.scale = String(factor);
    }
    const { compositionId, duration, width, height, fps } = root.dataset;
    const tl = window.__timelines?.[compositionId];
    if (!tl?.seek || !tl.paused())
      throw Error("Expected a paused, seekable timeline");
    // Prime time-zero setters before seeking back to the first frame.
    tl.seek(0.000001, true);
    window.seekRaven = (time) => {
      tl.seek(time, true);
    };
    return {
      duration: Number(duration),
      width: Number(width),
      height: Number(height),
      fps: Number(fps ?? 30),
      shutter: window.__shutter ?? [],
    };
  }, scale);
  return {
    browser,
    page,
    sources,
    facts,
    session: await page.createCDPSession(),
  };
}
// One Chrome uses little more than one CPU. Cached and patched frames depend on paint
// order, so they stay on one page.
const pages =
  cache || patch || inspect
    ? 1
    : Math.max(
        1,
        Math.min(
          4,
          availableParallelism(),
          Math.floor(process.availableMemory() / 2 ** 29) - 1,
        ),
      );
const browsers = [];
// A film that is one canvas needs no browser, which is several times quicker. Any surprise
// on that way starts this program again without it.
let team = null;
let again = false;
const plain =
  !inspect &&
  !cache &&
  !patch &&
  process.env.FILM_CANVAS !== "off" &&
  // A browser draws small drafts just as fast.
  !(review && found);
if (plain)
  try {
    const { crew } = await import("./canvas/crew.mjs");
    team = await crew(resolve(input));
  } catch (error) {
    if (process.env.FILM_CANVAS === "only") throw error;
  }
if (!team && !found)
  try {
    need();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
try {
  if (found) browsers.push(await launch());
  const main = found ? await open(browsers[0]) : { facts: team.facts };
  const { page, sources, session } = main;
  const { fps, duration, width, height } = main.facts;
  // Scenes list [from, to, samples] for motion blur. Every count must divide the largest.
  // Drafts and stills skip it.
  const shutter = review || inspect ? [] : main.facts.shutter;
  if (shutter.length && (cache || patch))
    throw Error("Motion blur does not work with a frame cache");
  // JPEG at full quality is much faster to capture than PNG. raven decodes and averages it.
  const blending = !review && !inspect && !cache && !patch;
  const window = (t) => shutter.find(([a, b]) => t >= a && t < b);
  if (
    width !== 1920 ||
    height !== 1080 ||
    !Number.isInteger(fps) ||
    fps < 1 ||
    fps > 60 ||
    !(duration > 0 && Number.isFinite(duration))
  )
    throw Error("Expected 1920x1080, positive duration and 1–60 fps");
  const count = Math.round(duration * fps);
  if (patch) {
    if (
      !edit ||
      !Number.isInteger(edit.from) ||
      !Number.isInteger(edit.to) ||
      edit.from < 0 ||
      edit.from >= edit.to ||
      edit.to > count ||
      typeof edit.text !== "string" ||
      typeof edit.id !== "string" ||
      !edit.id
    )
      throw Error("Expected a text edit with a valid [from,to) frame range");
    await page.evaluate(({ id, text, from, to }) => {
      const el = document.getElementById(id);
      if (
        !el ||
        el.childElementCount ||
        !el.closest("[data-composition-id]") ||
        el.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
        ["SCRIPT", "STYLE"].includes(el.tagName)
      )
        throw Error("Expected a text-only HTML element");
      const original = el.textContent;
      const seek = window.seekRaven;
      let applied = false;
      window.seekRaven = (time, frame) => {
        const active = frame >= from && frame < to;
        if (applied && !active) el.textContent = original;
        seek(time);
        if (active) el.textContent = text;
        applied = active;
      };
    }, edit);
  }
  if (errors.length) throw Error(errors.join("\n"));
  const directory = sources?.directory(cache, {
    version: 1,
    browser: await browsers[0].version(),
    scale,
    fps,
    count,
  });
  const editKey = edit
    ? createHash("sha256").update(JSON.stringify(edit)).digest("hex")
    : "";
  let reused = 0;
  const files =
    directory &&
    Array.from({ length: count }, (_, frame) => {
      const changed = edit && frame >= edit.from && frame < edit.to;
      return join(directory, frame + (changed ? "-" + editKey : "") + ".png");
    });
  const missing = files?.map((file) => !existsSync(file));
  let warmups = 0;
  let beginFrame = shell;
  let seekMs = 0,
    captureMs = 0;
  const screenshot = {
    format: blending ? "jpeg" : "png",
    // Above this the pictures cost a third more time, and the encoder drops the difference.
    ...(blending ? { quality: 94 } : {}),
    optimizeForSpeed: true,
  };
  async function capture(session) {
    if (beginFrame) {
      try {
        const { screenshotData } = await session.send(
          "HeadlessExperimental.beginFrame",
          { screenshot },
        );
        if (screenshotData) return screenshotData;
      } catch (e) {
        if (
          !/not found|not enabled|wasn't found|not supported|only supported/i.test(
            e.message,
          )
        )
          throw e;
      }
      beginFrame = false;
    }
    return (await session.send("Page.captureScreenshot", screenshot)).data;
  }
  if (team && found) {
    // The browser is the judge: both must draw the same.
    const { differs } = await import("./canvas/crew.mjs");
    for (let i = 0; team && i < 8; i++) {
      const t = Math.floor(((i + 0.5) / 8) * count) / fps;
      await page.evaluate((t) => window.seekRaven(t), t);
      const [ours, theirs] = await Promise.all([team.one(t), capture(session)]);
      if ((await differs(ours, Buffer.from(theirs, "base64"))) < 14) continue;
      if (process.env.FILM_CANVAS === "only")
        throw Error(`second ${t} differs from the browser`);
      await team.close();
      team = null;
    }
    if (team) await browsers.pop().close();
  }
  async function* frames(selected) {
    for (let frame = 0; frame < count; frame++) {
      const file = files?.[frame];
      const cached = file && !missing[frame];
      // Restore the compositor's recent paint history before entering a changed range.
      const warmup =
        cached &&
        missing.slice(frame + 1, frame + 1 + Math.ceil(fps / 2)).includes(true);
      if (cached && !warmup) {
        reused++;
        yield readFileSync(file);
        continue;
      }
      const before = performance.now();
      await page.evaluate((t, i) => window.seekRaven(t, i), frame / fps, frame);
      const afterSeek = performance.now();
      seekMs += afterSeek - before;
      if (selected && !selected.has(frame)) continue;
      const data = await capture(session);
      captureMs += performance.now() - afterSeek;
      if (errors.length) throw Error(errors.join("\n"));
      sources?.check();
      if (warmup) {
        warmups++;
        reused++;
        yield readFileSync(file);
        continue;
      }
      const png = Buffer.from(data, "base64");
      if (file) saveFrame(file, png);
      yield png;
    }
    if (errors.length) throw Error(errors.join("\n"));
    sources?.check();
  }
  /** One picture, or several across half a frame that the encoder averages. */
  async function slice(lane, frame, tries = 3) {
    try {
      return await draw(lane, frame);
    } catch (error) {
      // Chrome sometimes stops answering. Any frame can be drawn again from its time.
      if (tries === 1 || !/timed out|closed/i.test(error.message)) throw error;
      console.error(`frame ${frame}: restarting a stuck browser`);
      lane.browser.process()?.kill("SIGKILL");
      const browser = await launch();
      browsers.push(browser);
      Object.assign(lane, await open(browser));
      return slice(lane, frame, tries - 1);
    }
  }
  async function draw({ page, session }, frame) {
    const out = [];
    const times = moments(frame);
    const count = times.length;
    if (blending && shutter.length) {
      const before = performance.now();
      const done = await page.evaluate(
        (times) => window.averageRaven(times),
        count > 1 ? times : null,
      );
      const drawn = performance.now();
      seekMs += drawn - before;
      if (done && count > 1) {
        out.push(Buffer.from(await capture(session), "base64"));
        captureMs += performance.now() - drawn;
        return out;
      }
    }
    for (const time of times) {
      const before = performance.now();
      await page.evaluate((t) => window.seekRaven(t), time);
      const afterSeek = performance.now();
      seekMs += afterSeek - before;
      out.push(Buffer.from(await capture(session), "base64"));
      captureMs += performance.now() - afterSeek;
    }
    return out;
  }
  async function* flat(source) {
    for await (const [shot] of source) yield shot;
  }
  /** Groups of pictures for `raven blend`: a count, then each length and JPEG. */
  async function* grouped(source) {
    const number = (n) => {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(n);
      return b;
    };
    for await (const shots of source) {
      yield number(shots.length);
      for (const shot of shots) {
        yield number(shot.length);
        yield shot;
      }
    }
  }
  /** Writes a line for each tenth, so whoever waits can see it move. */
  function report() {
    const began = performance.now();
    let sent = 0;
    let told = 0;
    return (shot) => {
      const tenth = Math.floor((++sent / count) * 10);
      if (tenth > told && count > 100) {
        told = tenth;
        const left = ((performance.now() - began) / sent) * (count - sent);
        console.error(
          `${tenth * 10}% drawn, about ${Math.ceil(left / 1000)} s left`,
        );
      }
      return shot;
    };
  }
  const moments = (frame) => {
    const n = window(frame / fps)?.[2] ?? 1;
    return Array.from({ length: n }, (_, i) => (frame + i / n / 2) / fps);
  };
  /** A frame's memory is used again, so each must be written before the next is asked for. */
  async function pour(sink) {
    const progress = report();
    const broken = new Promise((_, no) => sink.once("error", no));
    for await (const shot of team.frames(count, pages, moments))
      await Promise.race([
        broken,
        new Promise((yes) => sink.write(progress(shot), yes)),
      ]);
    sink.end();
  }
  /** Pages take turns. A short queue keeps the frames in order. */
  async function* pagedFrames() {
    const lanes = [main];
    while (lanes.length < pages) {
      browsers.push(await launch());
      lanes.push(await open(browsers.at(-1)));
    }
    const turns = lanes.map(() => Promise.resolve());
    const queue = [];
    const progress = report();
    for (let frame = 0; frame < count; frame++) {
      const shot = turns[frame % pages].then(() =>
        slice(lanes[frame % pages], frame),
      );
      // The consumer reports a failure when it reaches this frame.
      shot.catch(() => {});
      turns[frame % pages] = shot;
      queue.push(shot);
      if (queue.length === pages * 2) yield progress(await queue.shift());
      if (errors.length) throw Error(errors.join("\n"));
    }
    for (const shot of queue) yield progress(await shot);
    if (errors.length) throw Error(errors.join("\n"));
  }
  if (inspect) {
    const rows = readFileSync(extra, "utf8").trim().split("\n");
    if (rows.pop() !== "frames\t" + count)
      throw Error("Frame count differs from review");
    const selected = new Set();
    for (const row of rows) {
      const [kind, value] = row.split("\t");
      const frame = Number(value);
      if (
        !["review", "flat"].includes(kind) ||
        !Number.isInteger(frame) ||
        frame < 0 ||
        frame >= count
      )
        throw Error("Invalid review row");
      selected.add(frame);
    }
    if (!selected.size) throw Error("Empty review");
    const names = [...selected].sort((a, b) => a - b);
    mkdirSync(out);
    let index = 0;
    for await (const data of frames(selected)) {
      writeFileSync(
        join(out, String(names[index++]).padStart(6, "0") + ".png"),
        data,
      );
    }
    console.log(
      JSON.stringify({
        elapsedMs: Math.round(performance.now() - start),
        frames: index,
      }),
    );
  } else {
    const dir = scratch(join(dirname(resolve(out)), ".rav-"));
    try {
      const temp = join(dir, "video.mp4");
      const blend =
        blending && !team
          ? spawn(raven, ["blend"], { stdio: ["pipe", "pipe", "inherit"] })
          : null;
      const enc = spawn(
        "ffmpeg",
        [
          "-v",
          "error",
          ...(blend || team
            ? [
                "-f",
                "rawvideo",
                "-pix_fmt",
                team ? "yuv420p" : "rgb24",
                "-s",
                width + "x" + height,
              ]
            : ["-f", "image2pipe", "-c:v", "png"]),
          "-framerate",
          String(fps),
          "-i",
          "pipe:0",
          ...(audio
            ? [
                "-i",
                resolve(audio),
                "-map",
                "0:v",
                "-map",
                "1:a:0",
                "-af",
                `apad=whole_dur=${count / fps}`,
                "-c:a",
                "aac",
                "-b:a",
                "192k",
              ]
            : ["-an"]),
          "-t",
          String(count / fps),
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          review ? "15" : "18",
          "-vf",
          team
            ? // The workers have done the colours and the noise.
              `scale=${width * scale}:${height * scale}:flags=area`
            : // Light noise hides banding. Noise inside the page makes every capture slow.
              "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" +
              (blending ? ",noise=alls=2:allf=t" : ""),
          ...["-colorspace", "-color_primaries", "-color_trc"].flatMap((k) => [
            k,
            "bt709",
          ]),
          "-movflags",
          "+faststart",
          temp,
        ],
        { stdio: [blend?.stdout ?? "pipe", "ignore", "inherit"] },
      );
      // The encoder now holds the other end.
      blend?.stdout.destroy();
      const done = once(enc, "close");
      try {
        const [[code]] = await Promise.all([
          done,
          team
            ? pour(enc.stdin)
            : pipeline(
                Readable.from(
                  blend
                    ? grouped(pagedFrames())
                    : !cache && !patch
                      ? flat(pagedFrames())
                      : frames(),
                  { highWaterMark: 1 },
                ),
                (blend ?? enc).stdin,
              ),
        ]);
        if (code !== 0) throw Error("Encoder failed");
      } finally {
        for (const p of [blend, enc]) if (p?.exitCode === null) p.kill();
      }
      const made = JSON.parse(execFileSync(raven, ["probe", temp]));
      if (
        made.frames !== count ||
        made.size[0] !== width * scale ||
        made.size[1] !== height * scale ||
        (audio && // AAC adds a short lead-in.
          !(Math.abs(made.audio_seconds - count / fps) < 0.07))
      )
        throw Error(
          `Incomplete export: expected ${count} frames, got ${JSON.stringify(made)}`,
        );
      linkSync(temp, out);
      console.log(
        JSON.stringify({
          reused,
          warmups,
          captured: count - reused,
          capture: team ? "canvas" : beginFrame ? "beginFrame" : "screenshot",
          seekMs: Math.round(seekMs),
          captureMs: Math.round(captureMs),
          elapsedMs: Math.round(performance.now() - start),
          fps,
        }),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
} catch (error) {
  if (!team || !found || process.env.FILM_CANVAS === "only") throw error;
  again = true;
} finally {
  await team?.close();
  await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
}
if (again)
  process.exitCode = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: "inherit",
    env: { ...process.env, FILM_CANVAS: "off" },
  }).status;
