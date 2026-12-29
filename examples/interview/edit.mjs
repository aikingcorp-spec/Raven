import { spawnSync } from "node:child_process";
import { readFileSync, accessSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [talk, broll, dest] = process.argv.slice(2);
if (!dest) throw Error("Pass interview, B-roll and new output MP4 paths");
accessSync(new URL("./fonts/NotoSans-Bold.ttf", import.meta.url));
const { start, duration, cutaways } = JSON.parse(
  readFileSync(new URL("edit.json", import.meta.url)),
);
const size =
  "fps=30,scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1";
const inputs = [
  "-filter_complex_threads",
  "2",
  "-ss",
  String(start),
  "-t",
  String(duration),
  "-i",
  resolve(talk),
];
const graph = ["[0:v]" + size + "[base0]"];
let end = 0;
for (const [i, { at, length, source }] of cutaways.entries()) {
  if (
    ![at, length, source].every(Number.isFinite) ||
    at < end ||
    source < 0 ||
    length <= 0 ||
    at + length > duration
  )
    throw Error("Invalid cutaway " + i);
  end = at + length;
  inputs.push(
    "-ss",
    String(source),
    "-t",
    String(length),
    "-i",
    resolve(broll),
  );
  graph.push(
    `[${i + 1}:v]${size},setpts=PTS-STARTPTS+${at}/TB[b${i}]`,
    `[base${i}][b${i}]overlay=eof_action=pass:enable='gte(t,${at})*lt(t,${end})'[base${i + 1}]`,
  );
}
graph.push(`[base${cutaways.length}]ass=vi.ass:fontsdir=fonts[v]`);
const before = performance.now();
const run = spawnSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-n",
    ...inputs,
    "-filter_complex",
    graph.join(";"),
    "-map",
    "[v]",
    "-map",
    "0:a:0",
    "-af",
    "afade=t=in:d=0.025,afade=t=out:st=" + (duration - 0.04) + ":d=0.04",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    resolve(dest),
  ],
  { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: "inherit" },
);
if (run.status !== 0) throw run.error ?? Error("FFmpeg failed");
console.log(
  JSON.stringify({
    duration,
    elapsedMs: Math.round(performance.now() - before),
  }),
);
