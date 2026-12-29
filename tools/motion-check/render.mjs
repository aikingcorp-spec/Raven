import puppeteer from "puppeteer-core";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, linkSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const [input, out, audio] = process.argv.slice(2);
if (!input || !out?.endsWith(".mp4") || existsSync(out))
  throw Error("Usage: node render.mjs index.html NEW.mp4 [sound.wav]");
const start = performance.now();
const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
  args: ["--force-color-profile=srgb"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("requestfailed", (r) => errors.push(r.url()));
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(pathToFileURL(resolve(input)).href);
  const { fps, duration, width, height } = await page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.querySelector("[data-composition-id]");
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
    };
  });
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
  const session = await page.createCDPSession();
  async function* frames() {
    for (let frame = 0; frame < count; frame++) {
      await page.evaluate((t) => window.seekRaven(t), frame / fps);
      const { data } = await session.send("Page.captureScreenshot", {
        format: "png",
        optimizeForSpeed: true,
      });
      if (errors.length) throw Error(errors.join("\n"));
      yield Buffer.from(data, "base64");
    }
  }
  const dir = mkdtempSync(join(dirname(resolve(out)), ".rav-"));
  try {
    const temp = join(dir, "video.mp4");
    const enc = spawn(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "image2pipe",
        "-framerate",
        String(fps),
        "-c:v",
        "png",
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
              "apad",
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
        "15",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        temp,
      ],
      { stdio: ["pipe", "ignore", "inherit"] },
    );
    const done = once(enc, "close");
    try {
      const [[code]] = await Promise.all([
        done,
        pipeline(Readable.from(frames(), { highWaterMark: 1 }), enc.stdin),
      ]);
      if (code !== 0) throw Error("Encoder failed");
    } finally {
      if (enc.exitCode === null) enc.kill();
    }
    const { streams } = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,nb_frames,duration,width,height",
        "-of",
        "json",
        temp,
      ]),
    );
    const video = streams.find((s) => s.codec_type === "video");
    if (
      +video?.nb_frames !== count ||
      video.width !== width ||
      video.height !== height ||
      (audio &&
        !streams.some(
          (s) =>
            s.codec_type === "audio" &&
            Math.abs(+s.duration - count / fps) < 1 / fps,
        ))
    )
      throw Error("Incomplete export");
    linkSync(temp, out);
    console.log(
      JSON.stringify({
        elapsedMs: Math.round(performance.now() - start),
        fps,
        streams,
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} finally {
  await browser.close();
}
