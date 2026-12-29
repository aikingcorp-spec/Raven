import { execFileSync as run } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  openSync,
  closeSync,
  readSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

const options = process.argv.slice(3);
const preview = options.includes("--preview");
const reuse = options.includes("--reuse");
const selected = options.find((arg) => !arg.startsWith("--"));
const version = reuse ? run("ffmpeg", ["-version"]).toString() : "";
const hashes = new Map();
function digest(path) {
  const fd = openSync(path, "r");
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
function sourceDigest(path) {
  if (!hashes.has(path)) hashes.set(path, digest(path));
  return hashes.get(path);
}
function cached(out, key) {
  try {
    const meta = JSON.parse(readFileSync(out + ".json", "utf8"));
    return meta.key === key && meta.digest === digest(out);
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return false;
    throw error;
  }
}
const dir = resolve(process.argv[2]);
const interview = fileURLToPath(new URL("../interview/", import.meta.url));
const files = {
  dance: 2795749,
  team: 3255275,
  vr: 3209828,
  sea: 3571264,
  run: 854008,
  coffee: 9046232,
};
const fx = {
  mono: "hue=s=0,eq=contrast=1.16",
  warm: "colorbalance=rs=.09:bs=-.08",
  ice: "colorbalance=bs=.1:gs=.04,eq=contrast=1.09",
  reverse: "reverse",
  glitch: "rgbashift=rh=12:bh=-12:enable='lt(n,3)'",
  edge: "edgedetect=low=0.08:high=0.25",
  mirror: "hflip",
  slam: "eq=brightness=.28:enable='lt(n,2)',rgbashift=rh=8:bh=-8:enable='lt(n,3)'",
};
// Each shot gives source, in point, output seconds, punch-in, treatment and speed.
const cases = {
  "01A": [
    ["team", 0, 4, 1, "ice"],
    ["vr", 1, 4, 1, "ice"],
  ],
  "01B": [
    ["vr", 3, 1],
    ["team", 2, 1, 1.3],
    ["vr", 7, 1.5],
    ["team", 5, 1, 1, "mono"],
    ["team", 6, 0.5, 1.5],
    ["vr", 9, 2],
    ["team", 1, 1],
  ],
  "02A": [
    ["coffee", 0, 3, 1, "warm"],
    ["coffee", 3, 2, 1.4, "warm"],
    ["coffee", 5, 3, 1, "warm"],
  ],
  "02B": [
    ["coffee", 4, 1, 1.25, "mono"],
    ["coffee", 0, 1.5, 1, "warm", 1.5],
    ["coffee", 2.25, 0.5, 1.4],
    ["coffee", 3, 0.5, 1.6],
    ["coffee", 4, 1, 1, "warm", 2],
    ["coffee", 6, 1.5, 1.2, "mono"],
    ["coffee", 7.5, 2, 1, "warm"],
  ],
  "03A": [
    ["face", 7.6, 4],
    ["orbit", 1, 2.5],
  ],
  "03B": [
    ["face", 7.6, 1.5, 1.2],
    ["orbit", 4, 2],
    ["face", 11.1, 3, 1.1],
  ],
  "04A": [
    ["dance", 0, 2],
    ["dance", 2, 1, 1.25],
    ["dance", 3, 2],
    ["dance", 5, 1, 1.2],
    ["dance", 7, 2],
  ],
  "04B": [0, 2, 2.5, 3, 4, 4, 5, 6, 6.25, 7, 8, 8.5, 9].map((t, i) => [
    "dance",
    t,
    [1, 0.5, 0.5, 1, 0.25, 0.25, 0.5, 0.25, 0.25, 0.5, 1, 1, 1][i],
    [1, 1.25, 1.5][i % 3],
    ["ice", "glitch", "mono", "mirror", "reverse", "slam", "edge"][i % 7],
  ]),
  "05A": [
    ["run", 0, 3],
    ["sea", 2, 3],
    ["run", 6, 2],
  ],
  "05B": [
    ["run", 0, 1, 1.2, "mono"],
    ["sea", 1, 0.5, 1, "ice", 3],
    ["run", 1, 0.5, 1.5, "glitch"],
    ["run", 2, 1, 1, "mono", 2],
    ["sea", 4, 1, 1, "reverse"],
    ["run", 4, 2, 1.3, "ice"],
    ["sea", 9, 2, 1, "ice", 2],
  ],
  "06A": [["sea", 0, 8, 1, "ice"]],
  "06B": [
    ["sea", 0, 2, 1, "warm", 3],
    ["sea", 6, 2, 1.35, "reverse"],
    ["sea", 13, 2, 1, "mirror"],
    ["sea", 18, 2, 1, "warm", 4],
  ],
  "07A": [
    ["coffee", 0, 2],
    ["run", 0, 2],
    ["team", 0, 2],
    ["dance", 1, 2],
  ],
  "07B": Array.from({ length: 16 }, (_, i) => [
    ["coffee", "run", "team", "dance"][i % 4],
    Math.floor(i / 4) * 2,
    0.5,
    i % 3 === 0 ? 1.35 : 1,
    ["warm", "mono", "ice", "glitch"][i % 4],
    2,
  ]),
};
const titles = {
  "01A": ["One team.", "New perspectives."],
  "01B": ["WHAT IF", "WE COULD SEE MORE?"],
  "02A": ["Crema", "Morning ritual"],
  "02B": ["DOUBLE", "SHOT."],
  "05A": ["Find your pace."],
  "05B": ["KEEP", "MOVING."],
  "06A": ["Ocean studies"],
  "07A": ["A day in motion"],
};
if (
  (selected && !Object.hasOwn(cases, selected)) ||
  options.some((arg) => !["--preview", "--reuse", selected].includes(arg))
)
  throw Error("Expected [case ID] [--preview] [--reuse]");
for (const [id, shots] of Object.entries(cases)) {
  if (selected && id !== selected) continue;
  const talk = id.startsWith("03"),
    vertical = id.startsWith("02");
  const [w, h] = preview
    ? vertical
      ? [360, 640]
      : [640, 360]
    : vertical
      ? [540, 960]
      : [960, 540];
  const unit = (n) => (preview ? Math.round((n * 2) / 3) : n);
  const len = shots.reduce((s, a) => s + a[2], 0);
  if (len !== (talk ? 6.5 : 8)) throw Error(id + " duration " + len);
  const args = ["-v", "error", "-y", "-filter_complex_threads", "2"];
  const graph = shots.map(([key, start, d, z = 1, e, speed = 1], i) => {
    const file = files[key]
      ? resolve(dir, files[key] + ".mp4")
      : interview + (key === "face" ? "Sarah_Jones" : "ISS_Airglow") + ".mp4";
    args.push(
      "-ss",
      String(start),
      "-t",
      String(d * speed + 0.15),
      "-threads",
      "1",
      "-i",
      file,
    );
    const chain = [
      "setpts=(PTS-STARTPTS)/" + speed,
      "fps=24",
      "trim=end_frame=" + d * 24,
      "scale=" +
        Math.ceil((w * z) / 2) * 2 +
        ":" +
        Math.ceil((h * z) / 2) * 2 +
        ":force_original_aspect_ratio=increase" +
        (preview ? ":flags=fast_bilinear" : ""),
      "crop=" + w + ":" + h,
      "setsar=1",
      "format=yuv420p",
      fx[e],
      "setpts=N/(24*TB)",
    ];
    return "[" + i + ":v]" + chain.filter(Boolean).join(",") + "[s" + i + "]";
  });
  if (talk) args.push("-ss", "7.6");
  args.push(
    "-i",
    talk ? interview + "Sarah_Jones.mp4" : resolve(dir, "beat.wav"),
  );
  const layers = [
    shots.map((_, i) => "[s" + i + "]").join("") +
      "concat=n=" +
      shots.length +
      ":v=1:a=0",
  ];
  function title(text, start, end, y, size) {
    layers.push(
      "drawtext=fontfile=" +
        interview +
        "fonts/NotoSans-Bold.ttf:text='" +
        text +
        "':fontsize=" +
        unit(size) +
        ":fontcolor=white:box=1:boxcolor=black@0.52:boxborderw=" +
        unit(11) +
        ":x=(w-tw)/2:y=" +
        unit(y) +
        ":enable='between(t," +
        start +
        "," +
        end +
        ")'",
    );
  }
  if (talk) {
    title("GOLD đo tầng khí quyển trên cao,", 0, 2.2, 440, 30);
    title("nơi chịu tác động trực tiếp của Mặt Trời", 2.21, 4, 440, 30);
    title("và thời tiết không gian.", 4.01, 6.5, 440, 30);
  }
  titles[id]?.forEach((t, i, a) =>
    title(
      t,
      a.length === 1 ? 5.5 : i * 4 + 0.5,
      i === a.length - 1 ? 7.85 : 3.5,
      vertical ? 710 : 385,
      vertical ? 40 : 48,
    ),
  );
  graph.push(layers.join(",") + "[out]");
  const out = resolve(dir, id + (preview ? ".preview.mp4" : ".mp4"));
  const command = [
    ...args,
    "-filter_complex",
    graph.join(";"),
    "-map",
    "[out]",
    "-map",
    shots.length + ":a",
    "-af",
    "afade=t=out:st=" + (len - 0.2) + ":d=0.2",
    "-t",
    String(len),
    "-c:v",
    "libx264",
    "-preset",
    preview ? "ultrafast" : "veryfast",
    "-crf",
    preview ? "16" : "18",
    "-threads",
    "2",
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    out,
  ];
  let key;
  if (reuse) {
    const sources = args.filter((_, i) => args[i - 1] === "-i");
    if (talk || titles[id]) sources.push(interview + "fonts/NotoSans-Bold.ttf");
    key = createHash("sha256")
      .update(JSON.stringify([version, command, sources.map(sourceDigest)]))
      .digest("hex");
    if (cached(out, key)) {
      console.log(id, "reused");
      continue;
    }
  }
  const start = performance.now();
  run("ffmpeg", command, { stdio: "inherit" });
  const seconds = (performance.now() - start) / 1000;
  const { streams } = JSON.parse(
    run("ffprobe", [
      "-v",
      "error",
      "-count_frames",
      "-show_streams",
      "-of",
      "json",
      out,
    ]),
  );
  if (
    streams[0].nb_read_frames != len * 24 ||
    streams[1]?.codec_type !== "audio" ||
    Math.abs(Number(streams[1].duration) - len) > 0.05
  )
    throw Error(id + " stream mismatch");
  writeFileSync(
    out + ".json",
    JSON.stringify(
      {
        id,
        shots,
        seconds,
        len,
        frames: len * 24,
        key,
        digest: reuse ? digest(out) : undefined,
      },
      null,
      2,
    ),
  );
  console.log(id, seconds);
}
