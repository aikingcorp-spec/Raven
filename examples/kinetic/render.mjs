import { createCanvas, Path2D } from "@napi-rs/canvas";
import opentype from "opentype.js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const font = opentype.loadSync(
  fileURLToPath(
    new URL(
      "./node_modules/@fontsource/inter-tight/files/inter-tight-latin-800-normal.woff",
      import.meta.url,
    ),
  ),
);
const ink = "#101012",
  paper = "#fffdf7";
const preview = process.argv.includes("--preview");
const fast = process.argv.includes("--fast");
const output = process.argv
  .slice(2)
  .find((arg) => arg !== "--preview" && arg !== "--fast");
const outputScale = preview ? 0.5 : 1;
const fps = preview ? 30 : 60;
const canvas = createCanvas(1920 * outputScale, 1080 * outputScale),
  ctx = canvas.getContext("2d");
ctx.scale(outputScale, outputScale);
const encoder = spawn(
  "ffmpeg",
  [
    "-v",
    "error",
    "-n",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "-s",
    `${canvas.width}x${canvas.height}`,
    "-r",
    String(fps),
    "-i",
    "pipe:0",
    "-an",
    "-c:v",
    "libx264",
    "-threads",
    "3",
    "-crf",
    preview ? "22" : "15",
    "-preset",
    preview || fast ? "veryfast" : "medium",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    output ?? (preview ? "preview.mp4" : "raven.mp4"),
  ],
  { stdio: ["pipe", "ignore", "inherit"] },
);
const exit = once(encoder, "close");
const cache = new Map();
function label(text, x, y, width, paint = paper, outline = false) {
  if (!cache.has(text)) {
    const p = font.getPath(text, 0, 0, 240, {
      kerning: true,
      letterSpacing: -0.026,
    });
    cache.set(text, {
      path: new Path2D(p.toPathData(3)),
      ...p.getBoundingBox(),
    });
  }
  const { path, x1, y1, x2, y2 } = cache.get(text);
  const scale = width / (x2 - x1);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-(x1 + x2) / 2, -(y1 + y2) / 2);
  if (outline) {
    ctx.lineWidth = 2 / scale;
    ctx.strokeStyle = paint;
    ctx.stroke(path);
  } else {
    ctx.fillStyle = paint === "warm" ? spectrum(x1, y1, x2 - x1) : paint;
    ctx.fill(path);
  }
  ctx.restore();
}
function spectrum(x, y, w) {
  const g = ctx.createLinearGradient(x, y, x + w, y + w * 0.12);
  ["#fa496d", "#ff945b", "#ffcf55", "#ff7f66"].forEach((v, i) =>
    g.addColorStop(i / 3, v),
  );
  return g;
}
function wing(x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = color;
  ctx.fill(new Path2D("M0 0 L100 0 L63 37 L0 0 Z M24 30 L55 44 L18 81 Z"));
  ctx.restore();
}
function draw(t) {
  const ease = (start, d) =>
    1 - (1 - Math.min(1, Math.max(0, (t - start) / d))) ** 4;
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 1920, 1080);
  if (t < 1) {
    const first = t < 0.4;
    const w =
      (first ? 1010 : 1270) * (1.18 - 0.18 * ease(first ? 0 : 0.4, 0.32)) +
      t * 50;
    label(first ? "One" : "idea.", 960, 540, w, "warm");
  } else if (t < 2.5) {
    const w = 1640 - 255 * ease(1, 0.65) - 35 * (t - 1);
    for (const side of [-1, 1])
      for (let i = 1; i <= 3; i++) {
        const a = ease(1.06 + 0.065 * i, 0.65);
        const offset = side * (240 + (i - 1) * (88 + 142 * a) + 10 * (t - 1));
        ctx.save();
        ctx.globalAlpha = a * (0.78 - i * 0.14);
        label(
          "Many voices.",
          960 + side * 14 * i * (t - 1),
          540 + offset,
          w,
          paper,
          true,
        );
        ctx.restore();
      }
    ctx.fillStyle = ink;
    ctx.fillRect(0, 425, 1920, 230);
    label("Many voices.", 960, 540, w);
  } else if (t < 4.5) {
    const colors = ["#ff526d", "#ff805e", "#ffbd5e", "#bf8df6"];
    for (let i = 0; i < 12; i++) {
      const a = ease(2.5 + (i % 4) * 0.07, 0.55),
        b = ease(4.06 + (i % 3) * 0.05, 0.36);
      const x = [-40, 360, 1130, 1580][i % 4],
        y = [-50, 365, 835][Math.floor(i / 4)];
      if (i === 5 || i === 6) continue;
      const size = (i % 3 === 0 ? 300 : 205) * a * (1 - b);
      if (size > 1)
        wing(
          x + 85 * (t - 3),
          y + (i % 2 ? 1 : -1) * 70 * (t - 3.5),
          size,
          colors[(i + Math.floor(i / 4)) % 4],
        );
    }
    const a = ease(2.5, 0.42),
      b = ease(2.79, 0.46);
    label("Make every", 960, 420 + 80 * (1 - a), 830 + 160 * (1 - a));
    if (b > 0)
      label("frame yours.", 960, 638 + 94 * (1 - b), 936 * (0.88 + 0.12 * b));
  } else if (t < 5.35) {
    ctx.save();
    ctx.translate(960, 540);
    ctx.rotate(-0.22);
    ctx.transform(1, 0, -0.15, 1, 0, 0);
    const a = ease(4.5, 0.78);
    ctx.scale(0.85 + a * 0.21, 0.85 + a * 0.21);
    for (let i = -4; i <= 4; i++) {
      const shift = (i % 2 === 0 ? 1 : -1) * (520 * a + 175 * (t - 4.5));
      for (let j = -4; j <= 4; j++)
        label(
          "Raven",
          j * 612 + shift,
          i * 190,
          569,
          i === 0 ? "#ff825e" : paper,
        );
    }
    ctx.restore();
  } else {
    const s = 1 + 0.12 * (1 - ease(5.35, 0.33));
    wing(960 - 530 * s, 540 - 94 * s, 240 * s, spectrum(0, 0, 100));
    label("Raven", 960 + 143 * s, 540, 754 * s);
  }
}
for (let i = 0; i < 6 * fps; i++) {
  draw(i / fps);
  if (!encoder.stdin.write(canvas.data())) await once(encoder.stdin, "drain");
}
encoder.stdin.end();
if ((await exit)[0] !== 0) throw Error("Encoding failed");
