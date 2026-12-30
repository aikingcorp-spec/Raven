// Finds the speaker in every frame with a small model on the CPU and rebuilds the picture around them.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import * as ort from "onnxruntime-web";
import { FACES } from "./type.mjs";
import { large, ring } from "./looks.mjs";

const N = 256;
/** How much nearer the closer of the two framings is. */
export const CLOSE = 1.07;
/** A picture above, the speaker below, the words between them. Parts of the frame. */
export const BESIDE = {
  x: 0.055,
  y: 0.05,
  w: 0.89,
  h: 0.405,
  words: 0.512,
  head: 0.575,
};
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

let session;
async function model() {
  if (session) return session;
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = "error";
  const file = fileURLToPath(new URL("../assets/selfie.onnx", import.meta.url));
  return (session = await ort.InferenceSession.create(readFileSync(file)));
}
/** How much of each cell of a 256 x 256 grid belongs to a person. */
async function mask(frame, w, h) {
  const x = new Float32Array(3 * N * N);
  for (let j = 0; j < N; j++) {
    const y0 = Math.floor(((j + 0.25) * h) / N) * w;
    const y1 = Math.floor(((j + 0.75) * h) / N) * w;
    for (let i = 0; i < N; i++) {
      const [a, b] = [
        Math.floor(((i + 0.25) * w) / N),
        Math.floor(((i + 0.75) * w) / N),
      ];
      const at = [(y0 + a) * 3, (y0 + b) * 3, (y1 + a) * 3, (y1 + b) * 3];
      for (let c = 0; c < 3; c++)
        x[c * N * N + j * N + i] =
          (frame[at[0] + c] +
            frame[at[1] + c] +
            frame[at[2] + c] +
            frame[at[3] + c]) /
          1020;
    }
  }
  const s = await model();
  const out = await s.run({
    [s.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, N, N]),
  });
  return tidy(Float32Array.from(out[s.outputNames[0]].data));
}
/** Keeps the largest figure and what is a fair part of it, such as a raised hand. Specks go. */
function tidy(m) {
  const of = new Int32Array(N * N);
  const sizes = [0];
  const stack = [];
  for (let i = 0; i < m.length; i++) {
    if (of[i] || m[i] < 0.35) continue;
    const id = sizes.push(0) - 1;
    of[i] = id;
    stack.push(i);
    while (stack.length) {
      const k = stack.pop();
      sizes[id]++;
      const x = k % N;
      for (const n of [x > 0 && k - 1, x < N - 1 && k + 1, k - N, k + N])
        if (n !== false && n >= 0 && n < m.length && !of[n] && m[n] >= 0.35) {
          of[n] = id;
          stack.push(n);
        }
    }
  }
  const least = Math.max(...sizes) * 0.04;
  for (let i = 0; i < m.length; i++) if (sizes[of[i]] < least) m[i] = 0;
  return m;
}

let ready;
async function picture(svg) {
  ready ??= initWasm(
    readFileSync(
      createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm"),
    ),
  );
  await ready;
  const fontBuffers = Object.values(FACES).map((f) => readFileSync(f.file));
  const drawn = new Resvg(svg, {
    font: { fontBuffers, loadSystemFonts: false },
  }).render();
  return { w: drawn.width, h: drawn.height, data: drawn.pixels };
}

/** Raw frames of a file through a filter, one at a time. */
async function* frames(src, filter, w, h, count, before) {
  const ff = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      ...before,
      "-i",
      src,
      "-an",
      "-vf",
      filter,
      "-frames:v",
      String(count),
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const size = w * h * 3;
  let last;
  let next = Buffer.allocUnsafe(size);
  let have = 0;
  let sent = 0;
  try {
    for await (const chunk of ff.stdout)
      for (let at = 0; at < chunk.length;) {
        const n = chunk.copy(next, have, at);
        at += n;
        have += n;
        if (have < size) continue;
        last = next;
        next = Buffer.allocUnsafe(size);
        have = 0;
        sent++;
        yield last;
      }
    if (!last) throw Error("cannot read frames of " + src);
    for (; sent < count; sent++) yield last;
  } finally {
    ff.kill();
  }
}

/** Where the face is, from a few moments of the clip: [across, down] from 0 to 1, or null. */
export async function locate(src, [vw, vh], times) {
  const found = [];
  const [w, h] = [Math.round((vw * 360) / vh / 2) * 2, 360];
  for (const t of times)
    for await (const f of frames(src, `scale=${w}:${h}`, w, h, 1, [
      "-ss",
      String(t),
    ])) {
      const m = await mask(f, w, h);
      const spot = head(m, N, N);
      if (spot) found.push(spot);
    }
  if (!found.length) return null;
  const middle = (k) =>
    found.map((f) => f[k]).sort((a, b) => a - b)[found.length >> 1];
  return {
    face: [
      +middle("x").toFixed(3),
      +clamp(middle("top") + 0.75 * middle("wide") * (vw / vh)).toFixed(3),
    ],
    // The highest place it reaches: words above must stay clear of it.
    top: Math.min(...found.map((f) => f.top)),
    wide: middle("wide"),
  };
}
/** Top of the head, its middle and width, as parts of the grid. Ignores small islands. */
function head(m, w, h) {
  const run = (y) => {
    let best = [0, 0];
    for (let x = 0, from = -1; x <= w; x++) {
      const on = x < w && m[y * w + x] > 0.6;
      if (on && from < 0) from = x;
      if (!on && from >= 0) {
        if (x - from > best[1] - best[0]) best = [from, x];
        from = -1;
      }
    }
    return best;
  };
  for (let y = 0; y < h * 0.8; y++) {
    const [a, b] = run(y);
    if (b - a < w * 0.05) continue;
    // A head gets wider below its top; a stray patch ends.
    const rows = [0.03, 0.06, 0.1].map((d) =>
      run(Math.min(h - 1, Math.round(y + d * h))),
    );
    if (rows.some(([p, q]) => q - p < w * 0.05)) continue;
    const [p, q] = rows[2];
    return { top: y / h, x: (p + q) / 2 / w, wide: (q - p) / w };
  }
  return null;
}

/** Box blur of a small plane; two rounds come close to a Gaussian. */
function blur(src, w, h, radius, rounds = 2) {
  const r = Math.max(1, Math.round(radius));
  let a = Float32Array.from(src);
  let b = new Float32Array(a.length);
  const k = 1 / (2 * r + 1);
  for (let round = 0; round < rounds; round++) {
    for (let y = 0; y < h; y++) {
      const at = y * w;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += a[at + clamp(i, 0, w - 1)];
      for (let i = 0; i < w; i++) {
        b[at + i] = sum * k;
        sum +=
          a[at + (i + r + 1 < w ? i + r + 1 : w - 1)] -
          a[at + (i > r ? i - r : 0)];
      }
    }
    // Down the columns, a whole row at a time, which is kinder to the memory.
    const sum = new Float32Array(w);
    for (let i = -r; i <= r; i++) {
      const at = clamp(i, 0, h - 1) * w;
      for (let x = 0; x < w; x++) sum[x] += b[at + x];
    }
    for (let y = 0; y < h; y++) {
      const [at, add, drop] = [
        y * w,
        (y + r + 1 < h ? y + r + 1 : h - 1) * w,
        (y > r ? y - r : 0) * w,
      ];
      for (let x = 0; x < w; x++) {
        a[at + x] = sum[x] * k;
        sum[x] += b[add + x] - b[drop + x];
      }
    }
  }
  return a;
}

export class Stage {
  /** `size` is the finished frame, `big` the words behind the speaker: [{ text, f0, f1 }]. */
  constructor({ look, accent, size: [W, H], fps, big, hook, note }) {
    Object.assign(this, { look, accent, W, H, fps, big, hook, note });
    // Soft things are worked out on a quarter of the size.
    [this.w, this.h] = [Math.ceil(W / 4), Math.ceil(H / 4)];
  }

  async open() {
    const { look, W, H, accent } = this;
    const page = async (hook) => {
      const { data } = await picture(
        look.art(W, H, accent, { hook, note: this.note }),
      );
      const o = Buffer.alloc(W * H * 3);
      for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
        o[j] = data[i];
        o[j + 1] = data[i + 1];
        o[j + 2] = data[i + 2];
      }
      return o;
    };
    if (look.art) this.art = await page(this.hook ?? "");
    if (look.ring) this.ring = await picture(ring(W, accent));
    for (const b of this.big) {
      // A printed page has one title: large words take its place instead of lying on it.
      if (look.hook === "title") {
        b.page = await page(b.text);
        continue;
      }
      const art = large(b.text, look, W, H, accent);
      Object.assign(b, await picture(art.svg), {
        foot: art.foot,
        air: art.air,
      });
    }
    const g = look.grade;
    this.curve = Uint8ClampedArray.from(
      { length: 256 },
      (_, v) => (v - 118) * g.contrast + 118,
    );
    const tone = look.tone?.(accent);
    if (tone) {
      const [a, b] = tone.map(rgb);
      this.tone = Array.from({ length: 256 }, (_, v) =>
        a.map((p, k) => p + (b[k] - p) * (v / 255) ** 0.9),
      );
    }
    return this;
  }

  encoder(out) {
    const { W, H, fps } = this;
    const list = `-v error -y -f rawvideo -pix_fmt rgb24 -s ${W}x${H} -r ${fps} -i pipe:0 -vf scale=out_color_matrix=bt709:out_range=tv,format=yuv420p -c:v libx264 -preset veryfast -crf 14 -colorspace bt709 -color_primaries bt709 -color_trc bt709`;
    const ff = spawn("ffmpeg", [...list.split(" "), out], {
      stdio: ["pipe", "ignore", "inherit"],
    });
    const ended = once(ff, "close");
    ff.stdin.on("error", () => {});
    return {
      async put(frame) {
        if (!ff.stdin.write(frame))
          await Promise.race([once(ff.stdin, "drain"), ended]);
      },
      async close() {
        ff.stdin.end();
        if ((await ended)[0] !== 0)
          throw Error("FFmpeg could not write " + out);
      },
    };
  }

  /** One stretch of the speaker. `face` is in the clip, `z` a little closer or farther. */
  async speaker(shot, out) {
    const { W, H, fps, look } = this;
    const [vw, vh] = shot.size;
    const cover = Math.max(W / vw, H / vh);
    const fit = Math.max(
      W / vw,
      look.room ? Math.min(cover, (H * look.room) / vh) : cover,
    );
    // Someone filmed from afar comes closer, as far as the picture allows.
    const near = clamp((0.27 * W) / (shot.wide * vw * fit), 1, 2.4);
    const k = fit * near * shot.z;
    const count = Math.round(shot.duration * fps);
    const [sw, sh] = [vw * k, vh * k].map((v) =>
      Math.max(2, Math.round(v / 2) * 2),
    );
    const frame =
      shot.beside && look.window
        ? { ...look.window, y: 0.6, h: 0.37 }
        : look.window;
    this.frame = frame;
    const base = Math.round((H * (frame ? frame.y + frame.h : 1)) / 2) * 2;
    const x = Math.round(clamp(shot.face[0] * sw - W / 2, 0, sw - W));
    /** The row of the enlarged clip that lands on the first row of the frame; below zero there is room above. */
    const lift = (tall) =>
      Math.min(
        shot.beside
          ? shot.top * tall - H * BESIDE.head
          : shot.face[1] * tall -
              H * (frame ? frame.y + 0.09 : look.room ? 0.46 : 0.36),
        tall - base,
      );
    const row = Math.round(lift(sh) / 2) * 2;
    const top = Math.max(0, -row);
    const h = base - top;
    const filter = `scale=${sw}:${sh}:flags=bicubic,crop=${W}:${h}:${x}:${Math.max(0, row)},setsar=1,fps=${fps}`;
    // Where the top of the head is at rest, so that words stand still from cut to cut.
    const calm = (sh / shot.z) * CLOSE;
    this.crown = clamp((shot.top * calm - lift(calm)) / H);
    const inset =
      shot.beside && this.inset(shot.beside, count, BESIDE, look.card);
    const enc = this.encoder(out);
    let before = null;
    let f = shot.f0;
    for await (const raw of frames(shot.src, filter, W, h, count, [
      "-ss",
      String(shot.in),
    ])) {
      const m = await mask(raw, W, h);
      if (before)
        for (let i = 0; i < m.length; i++) m[i] = m[i] * 0.7 + before[i] * 0.3;
      before = m;
      const card = inset && (await inset.next()).value;
      await enc.put(this.paint(raw, h, top, m, f++, card || []));
    }
    await enc.close();
  }

  /** Frames of a picture or clip as a card: its shadow and border, then the picture, ready to lay down. */
  async *inset(src, count, place, { r: round, border = 0 } = { r: 0.03 }) {
    const { W, H, fps } = this;
    const [x0, y0, w, h] = [
      place.x * W,
      place.y * H,
      place.w * W,
      place.h * H,
    ].map((v) => Math.round(v / 2) * 2);
    const r = round * W;
    const b = Math.round(border * W);
    const m = Math.round(0.05 * W);
    const inside = (x, y, grow) => {
      const dx = Math.max(r - grow - x, x - (w + grow - r), 0);
      const dy = Math.max(r - grow - y, y - (h + grow - r), 0);
      return r - Math.hypot(dx, dy);
    };
    const plate = {
      w: w + m * 2,
      h: h + m * 2,
      data: new Uint8ClampedArray((w + m * 2) * (h + m * 2) * 4),
    };
    for (let y = 0; y < plate.h; y++)
      for (let x = 0; x < plate.w; x++) {
        const e = b ? clamp(inside(x - m, y - m, b) + 0.5) : 0;
        const s =
          0.26 *
          smooth(-0.045 * W, 0.02 * W, inside(x - m, y - m - 0.012 * W, b));
        const i = (y * plate.w + x) * 4;
        plate.data.fill(255 * e, i, i + 3);
        plate.data[i + 3] = 255 * (e + s * (1 - e));
      }
    const edge = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        edge[y * w + x] = clamp(inside(x + 0.5, y + 0.5, 0) + 0.5);
    const [px, py] = src.focus ?? [0.5, 0.5];
    const filter = `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bicubic,crop=${w}:${h}:(iw-ow)*${px}:(ih-oh)*${py},setsar=1,fps=${fps}`;
    const before = src.still
      ? ["-loop", "1", "-framerate", String(fps)]
      : ["-ss", String(src.in ?? 0)];
    const card = { w, h, data: new Uint8ClampedArray(w * h * 4) };
    for await (const raw of frames(src.src, filter, w, h, count, before)) {
      for (let i = 0, j = 0, k = 0; i < edge.length; i++, j += 3, k += 4) {
        const e = edge[i];
        card.data[k] = raw[j] * e;
        card.data[k + 1] = raw[j + 1] * e;
        card.data[k + 2] = raw[j + 2] * e;
        card.data[k + 3] = 255 * e;
      }
      yield [
        [plate, x0 - m, y0 - m, 1],
        [card, x0, y0, 1],
      ];
    }
  }

  /** A cutaway on the page of the look, without the speaker. */
  async card(shot, out) {
    const { W, H, fps, look } = this;
    const enc = this.encoder(out);
    const count = Math.round(shot.duration * fps);
    for await (const cards of this.inset(shot, count, look.card, look.card)) {
      const o = Uint8ClampedArray.from(this.art);
      for (const [p, px, py] of cards)
        for (let y = Math.max(0, -py); y < p.h && y + py < H; y++) {
          const line = o.subarray((y + py) * W * 3, (y + py + 1) * W * 3);
          lay(line, p, px, y, 1, W);
        }
      await enc.put(Buffer.from(o.buffer));
    }
    await enc.close();
  }

  /** One finished frame. `raw` covers the rows from `top` on, `small` is its mask. */
  paint(raw, rows, top, small, f, cards) {
    const { W, H, w, h, look, accent } = this;
    const size = w * h;
    const plane = () => new Float32Array(size);
    const cell = (v, n) => clamp(v / 4 - 0.375, 0, n - 1.001);
    // Quarter-size brightness, and the mask made to follow the edges of the picture.
    const [lum, m] = [plane(), plane()];
    const pick = new Int32Array(size);
    for (let j = 0; j < h; j++) {
      const y = clamp(j * 4 + 2 - top, 0, rows - 1) * W;
      const inside = j * 4 + 2 >= top && j * 4 + 2 < top + rows;
      const v = clamp(((j * 4 + 2 - top) / rows) * N - 0.5, 0, N - 1.001);
      const y0 = v | 0;
      const t = v - y0;
      for (let i = 0; i < w; i++) {
        const at = (y + Math.min(W - 1, i * 4 + 2)) * 3;
        const k = j * w + i;
        pick[k] = at;
        lum[k] =
          (raw[at] * 0.299 + raw[at + 1] * 0.587 + raw[at + 2] * 0.114) / 255;
        if (!inside) continue;
        const u = clamp(((i + 0.5) / w) * N - 0.5, 0, N - 1.001);
        const x0 = u | 0;
        const s = u - x0;
        const p = y0 * N + x0;
        m[k] =
          (small[p] * (1 - s) + small[p + 1] * s) * (1 - t) +
          (small[p + N] * (1 - s) + small[p + N + 1] * s) * t;
      }
    }
    // Guided filter: near an edge of the picture the mask turns where the picture turns.
    const r = Math.max(2, w / 45);
    const [im, ii] = [plane(), plane()];
    for (let i = 0; i < size; i++) {
      im[i] = lum[i] * m[i];
      ii[i] = lum[i] * lum[i];
    }
    const [mi, mp, ip, sq] = [lum, m, im, ii].map((v) => blur(v, w, h, r, 1));
    for (let i = 0; i < size; i++) {
      const slope = (ip[i] - mi[i] * mp[i]) / (sq[i] - mi[i] * mi[i] + 0.0008);
      im[i] = slope;
      ii[i] = mp[i] - slope * mi[i];
    }
    const [ga, gb] = [blur(im, w, h, r / 2, 1), blur(ii, w, h, r / 2, 1)];
    const near = plane();
    for (let i = 0; i < size; i++) near[i] = smooth(0.25, 0.75, m[i]);
    const crown = head(near, w, h);

    // The room without the speaker: colours flow in from around them. It is soft, so it may lag a little.
    if (look.ground !== "art" && (!this.room || f % 4 === 0)) {
      const wide = look.ground === "blur" ? w / 34 : w / 22;
      const open = near.map((v) => 1 - v * 0.985);
      const weight = blur(open, w, h, wide);
      const fresh = [0, 1, 2].map((q) => {
        const c = plane();
        for (let i = 0; i < size; i++) c[i] = raw[pick[i] + q] * open[i];
        const b = blur(c, w, h, wide);
        for (let i = 0; i < size; i++) b[i] /= weight[i];
        return b;
      });
      if (this.tone)
        for (let j = 0; j < h; j++) {
          // Above the picture there is only the dark end.
          const fade = smooth(-0.1, 0.35, (j - (top >> 2) * 0.4) / h);
          for (let i = j * w; i < (j + 1) * w; i++) {
            const y =
              fresh[0][i] * 0.299 + fresh[1][i] * 0.587 + fresh[2][i] * 0.114;
            const c = this.tone[clamp(y * fade, 0, 255) | 0];
            for (let q = 0; q < 3; q++) fresh[q][i] = c[q];
          }
        }
      if (this.room)
        for (let q = 0; q < 3; q++)
          for (let i = 0; i < size; i++)
            fresh[q][i] = this.room[q][i] * 0.5 + fresh[q][i] * 0.5;
      this.room = fresh;
    }
    let line = null;
    if (look.outline) {
      line = blur(near, w, h, (look.outline.px * W) / 4);
      for (let i = 0; i < size; i++) line[i] = smooth(0.06, 0.16, line[i]);
    }
    let shadow = null;
    if (look.shadow) {
      const soft = blur(line ?? near, w, h, (look.shadow.soft * W) / 4);
      const [dx, dy] = [
        Math.round((look.shadow.x * W) / 4),
        Math.round((look.shadow.y * W) / 4),
      ];
      shadow = plane();
      for (let j = dy; j < h; j++)
        for (let i = dx; i < w; i++)
          shadow[j * w + i] =
            soft[(j - dy) * w + i - dx] * look.shadow.strength;
    }
    const rim = look.rim ? blur(near, w, h, (look.rim.px * W) / 4) : null;
    const glow = rgb(accent).map((v) => v * (look.rim?.strength ?? 0));

    // What stands between the room and the speaker.
    const art = [];
    if (this.ring && crown) {
      // The ring follows the head slowly, like a lamp on an arm.
      const want = [crown.x * W, (crown.top + 0.13) * H];
      this.lamp = this.lamp
        ? this.lamp.map((v, i) => v + (want[i] - v) * 0.04)
        : want;
      art.push([
        this.ring,
        Math.round(this.lamp[0] - W / 2),
        Math.round(this.lamp[1] - W / 2),
        cards.length ? 0.4 : 1,
      ]);
    }
    art.push(...cards);
    for (const b of this.big) {
      if (b.page || cards.length || f < b.f0 || f >= b.f1) continue;
      // The head covers a part of the last row.
      const settled = Math.round(
        clamp(this.crown * H - b.foot, 0.05 * H - b.air, H * 0.5),
      );
      const age = (f - b.f0) / this.fps;
      const rise = f === 0 ? 1 : 1 - (1 - clamp(age / 0.32)) ** 3;
      const leave = clamp((b.f1 - f) / (this.fps * 0.12));
      art.push([
        b,
        0,
        Math.round(settled + (1 - rise) * 0.05 * H - age * 0.0022 * H),
        Math.min(rise, leave),
      ]);
    }

    const win = this.frame && [
      this.frame.x * W,
      this.frame.y * H,
      (this.frame.x + this.frame.w) * W,
      (this.frame.y + this.frame.h) * H,
      this.frame.r * W,
    ];
    const { colour, warm = 0 } = look.grade;
    const out = this.art
      ? new Uint8ClampedArray(
          this.big.find((b) => b.page && f >= b.f0 && f < b.f1)?.page ??
            this.art,
        )
      : new Uint8ClampedArray(W * H * 3);
    const room = this.art ? null : this.room;
    // Rows of the small planes, already between their two neighbours in height.
    const row = (p, v) => {
      const y0 = (v | 0) * w;
      const t = v % 1;
      const o = new Float32Array(w);
      for (let i = 0; i < w; i++)
        o[i] = p[y0 + i] * (1 - t) + p[y0 + w + i] * t;
      return o;
    };
    const [left, part] = [new Int32Array(W), new Float32Array(W)];
    for (let x = 0; x < W; x++) {
      const u = cell(x, w);
      left[x] = u | 0;
      part[x] = u - left[x];
    }
    const alpha = new Float32Array(W);
    const line3 = new Float32Array(W * 3);
    const white = look.outline?.fill;
    for (let y = 0; y < H; y++) {
      const v = cell(y, h);
      const inside = y >= top && y < top + rows;
      const o = y * W * 3;
      const from = (inside ? y - top : 0) * W * 3;
      if (inside)
        edge(alpha, raw, from, row(ga, v), row(gb, v), row(mp, v), left, part);
      else alpha.fill(0);
      if (win) frame(alpha, y, win);

      // The room and everything that stands in it, where the speaker does not hide it.
      let touched = false;
      if (room) {
        for (let q = 0; q < 3; q++)
          stretch(line3, q, row(room[q], v), left, part, alpha);
        touched = true;
      }
      const here = art.filter(([p, , py]) => y >= py && y < py + p.h);
      const soft = [shadow, line, rim].map((p) => p && row(p, v));
      const lit = soft.map((p) => p?.some((e) => e > 0.002));
      if (!room && (here.length || lit.some(Boolean))) {
        for (let i = 0; i < W * 3; i++) line3[i] = out[o + i];
        touched = true;
      }
      for (const [p, px, py, strength] of here)
        lay(line3, p, px, y - py, strength, W);
      if (lit[0]) blend(line3, soft[0], left, part, alpha, 0, 0, 0, 1);
      if (lit[1]) blend(line3, soft[1], left, part, alpha, ...white, 1);
      if (lit[2]) blend(line3, soft[2], left, part, alpha, ...glow, 0);
      if (touched) for (let i = 0; i < W * 3; i++) out[o + i] = line3[i];
      person(out, o, raw, from, alpha, this.curve, colour, warm);
      // Beside a card the words stand above the speaker, who keeps the light.
      if (look.shade && !cards.length) {
        const shade = 1 - look.shade * smooth(0.52, 1, y / H);
        if (shade < 1) for (let i = o; i < o + W * 3; i++) out[i] *= shade;
      }
    }
    return Buffer.from(out.buffer);
  }
}

// One row at a time, plain loops: these run two million times a frame.

/** The mask at full size. Far from an edge it is simply 0 or 1. */
function edge(alpha, raw, from, slope, base, rough, left, part) {
  for (let x = 0, i = from; x < alpha.length; x++, i += 3) {
    const k = left[x];
    if (rough[k] > 0.996 && rough[k + 1] > 0.996) alpha[x] = 1;
    else if (rough[k] < 0.004 && rough[k + 1] < 0.004) alpha[x] = 0;
    else {
      const s = part[x];
      const l =
        (raw[i] * 0.299 + raw[i + 1] * 0.587 + raw[i + 2] * 0.114) / 255;
      const v =
        (slope[k] + (slope[k + 1] - slope[k]) * s) * l +
        base[k] +
        (base[k + 1] - base[k]) * s;
      const t = v < 0.42 ? 0 : v > 0.88 ? 1 : (v - 0.42) / 0.46;
      alpha[x] = t * t * (3 - 2 * t);
    }
  }
}
/** Only the head may leave the photograph, and only upward. */
function frame(alpha, y, [x0, y0, x1, y1, r]) {
  const dy = Math.max(y0 + r - y, y - (y1 - r), 0);
  const head = y < y0 + r;
  for (let x = 0; x < alpha.length; x++) {
    const dx = Math.max(x0 + r - x, x - (x1 - r), 0);
    const own = dx || dy ? clamp(r - Math.sqrt(dx * dx + dy * dy) + 0.5) : 1;
    alpha[x] = head && x > x0 && x < x1 ? Math.max(alpha[x], own) : own;
  }
}
function stretch(to, q, p, left, part, alpha) {
  for (let x = 0; x < alpha.length; x++) {
    if (alpha[x] === 1) continue;
    const k = left[x];
    to[x * 3 + q] = p[k] + (p[k + 1] - p[k]) * part[x];
  }
}
/** A row of a picture. The colours from resvg already carry their alpha. */
function lay(to, p, px, row, strength, W) {
  const { data, w } = p;
  const at = row * w * 4;
  for (let x = Math.max(0, px); x < Math.min(W, px + w); x++) {
    const k = at + (x - px) * 4;
    const a = data[k + 3];
    if (!a) continue;
    const keep = 1 - (a / 255) * strength;
    const i = x * 3;
    to[i] = to[i] * keep + data[k] * strength;
    to[i + 1] = to[i + 1] * keep + data[k + 1] * strength;
    to[i + 2] = to[i + 2] * keep + data[k + 2] * strength;
  }
}
/** Mixes a colour in. With `cover` 0 it only adds light. */
function blend(to, p, left, part, alpha, r, g, b, cover) {
  for (let x = 0; x < alpha.length; x++) {
    if (alpha[x] === 1) continue;
    const k = left[x];
    const e = p[k] + (p[k + 1] - p[k]) * part[x];
    if (e < 0.002) continue;
    const keep = 1 - e * cover;
    const i = x * 3;
    to[i] = to[i] * keep + r * e;
    to[i + 1] = to[i + 1] * keep + g * e;
    to[i + 2] = to[i + 2] * keep + b * e;
  }
}
function person(out, o, raw, from, alpha, curve, colour, warm) {
  for (let x = 0; x < alpha.length; x++) {
    const a = alpha[x];
    if (a === 0) continue;
    const i = from + x * 3;
    const j = o + x * 3;
    const r = curve[raw[i]];
    const g = curve[raw[i + 1]];
    const b = curve[raw[i + 2]];
    const l = r * 0.299 + g * 0.587 + b * 0.114;
    const z = 1 - a;
    out[j] = out[j] * z + (l + (r - l) * colour + warm) * a;
    out[j + 1] = out[j + 1] * z + (l + (g - l) * colour + warm * 0.3) * a;
    out[j + 2] = out[j + 2] * z + (l + (b - l) * colour - warm) * a;
  }
}
