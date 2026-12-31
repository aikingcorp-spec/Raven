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
import { kernels, part } from "./paint.mjs";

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
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, v) => {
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
export async function mask(frame, w, h) {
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
export async function picture(svg) {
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
export async function* frames(src, filter, w, h, count, before) {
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
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  // It also complains when nobody wants the rest, so only a failure is told.
  let told = "";
  ff.stderr.on("data", (d) => (told = (told + d).slice(-2000)));
  const size = w * h * 3;
  let last;
  let next = Buffer.allocUnsafe(size);
  let have = 0;
  let sent = 0;
  try {
    for await (const chunk of ff.stdout)
      for (let at = 0; at < chunk.length; ) {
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
    if (!last) throw Error(`cannot read frames of ${src}\n${told}`);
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
    const tone = look.tone?.(accent);
    if (tone) {
      const [a, b] = tone.map(rgb);
      this.tone = Array.from({ length: 256 }, (_, v) =>
        a.map((p, k) => p + (b[k] - p) * (v / 255) ** 0.9),
      );
    }
    this.d = await this.desk();
    return this;
  }

  encoder(out, pixels = "rgb24") {
    const { W, H, fps } = this;
    const list = `-v error -y -f rawvideo -pix_fmt ${pixels} -s ${W}x${H} -r ${fps} -i pipe:0 -vf scale=out_color_matrix=bt709:out_range=tv,format=yuv420p -c:v libx264 -preset veryfast -crf 14 -colorspace bt709 -color_primaries bt709 -color_trc bt709`;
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
    // The next shot has its own card.
    const { pictures } = this.d;
    for (const [p, b] of pictures)
      if (p.passing) {
        this.d.k.free(b);
        pictures.delete(p);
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
      passing: true,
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
    const card = {
      w,
      h,
      moving: true,
      passing: true,
      data: new Uint8ClampedArray(w * h * 4),
    };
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

  /** The buffers of the painter, made once. */
  async desk() {
    const { W, H, w, h, look } = this;
    const k = await kernels();
    const plane = () => k.floatRoom(w * h);
    const d = {
      k,
      raw: k.byteRoom(W * H * 3),
      out: k.byteRoom(W * H * 3),
      small: k.floatRoom(N * N),
      pick: k.floatRoom(w * h),
      tone: this.tone && k.floatRoom(768),
      row: k.floatRoom(w),
      alpha: k.floatRoom(W),
      line: [0, 1, 2].map(() => k.floatRoom(W)),
      room: [plane(), plane(), plane()],
      pictures: new Map(),
    };
    for (const name of [
      "lum",
      "mask",
      "spare",
      "both",
      "square",
      "light",
      "rough",
      "slope",
      "base",
      "near",
      "open",
      "weight",
      "fresh",
      "soft",
      "outline",
      "shadow",
    ])
      d[name] = plane();
    if (this.tone) k.floats(d.tone).set(this.tone.flat());
    if (this.art) d.art = this.hold(d, this.art);
    for (const b of this.big)
      if (b.page) d.pictures.set(b, this.hold(d, b.page));
    if (look.rim) d.rim = plane();
    return d;
  }
  hold({ k }, data) {
    const b = k.byteRoom(data.length);
    k.bytes(b).set(data);
    return b;
  }

  /** Soft edges: `radius` is in cells of the quarter-size planes. */
  blur(src, out, radius, rounds) {
    const { k, spare, row } = this.d;
    k.blur(src, out, spare, row, Math.max(1, Math.round(radius)), rounds);
  }

  /** Where the speaker is and what the room looks like without them. */
  study(raw, rows, top, small, f) {
    const { W, w, h, look, d } = this;
    const { k } = d;
    const blur = (...args) => this.blur(...args);
    k.bytes(d.raw).set(raw);
    k.floats(d.small).set(small);
    const photo = part(d.raw, 0, raw.length, 1);
    // Quarter-size brightness, and the mask made to follow the edges of the picture.
    k.trace(photo, d.small, d.lum, d.mask, d.pick, W, w, top, rows);
    // Guided filter: near an edge of the picture the mask turns where the picture turns.
    const r = Math.max(2, w / 45);
    k.products(d.lum, d.mask, d.slope, d.base);
    blur(d.lum, d.light, r, 1);
    blur(d.mask, d.rough, r, 1);
    blur(d.slope, d.both, r, 1);
    blur(d.base, d.square, r, 1);
    k.slope(d.light, d.rough, d.both, d.square);
    blur(d.both, d.slope, r / 2, 1);
    blur(d.square, d.base, r / 2, 1);
    k.step(d.mask, d.near, 0.25, 0.75);

    // The room without the speaker: colours flow in from around them. It is soft, so it may lag a little.
    if (look.ground !== "art" && (!this.lived || f % 4 === 0)) {
      const wide = look.ground === "blur" ? w / 34 : w / 22;
      k.open(d.near, d.open);
      blur(d.open, d.weight, wide, 2);
      const fresh = [d.fresh, d.soft, d.outline];
      for (let q = 0; q < 3; q++) {
        k.pull(photo, d.pick, d.open, d.shadow, q);
        blur(d.shadow, fresh[q], wide, 2);
        k.over(fresh[q], d.weight);
      }
      if (this.tone)
        for (let j = 0; j < h; j++) {
          // Above the picture there is only the dark end.
          const fade = smooth(-0.1, 0.35, (j - (top >> 2) * 0.4) / h);
          k.tint(...fresh.map((p) => part(p, j * w, w, 4)), d.tone, fade);
        }
      for (let q = 0; q < 3; q++)
        if (this.lived) k.settle(d.room[q], fresh[q]);
        else k.floats(d.room[q]).set(k.floats(fresh[q]));
      this.lived = true;
    }
  }

  /** One finished frame. `raw` covers the rows from `top` on, `small` is its mask. */
  paint(raw, rows, top, small, f, cards) {
    const { W, H, w, h, look, accent, d } = this;
    const { k } = d;
    const blur = (...args) => this.blur(...args);
    this.study(raw, rows, top, small, f);
    const crown = this.ring && head(k.floats(d.near), w, h);
    // Soft planes around the speaker: [plane, colour, how much it covers].
    const around = [];
    let body = d.near;
    if (look.outline) {
      blur(d.near, d.soft, (look.outline.px * W) / 4, 2);
      k.step(d.soft, d.outline, 0.06, 0.16);
      body = d.outline;
    }
    if (look.shadow) {
      const { x, y, soft, strength } = look.shadow;
      blur(body, d.soft, (soft * W) / 4, 2);
      const [dx, dy] = [Math.round((x * W) / 4), Math.round((y * W) / 4)];
      const [from, to] = [k.floats(d.soft), k.floats(d.shadow)];
      to.fill(0);
      for (let j = dy; j < h; j++)
        to.set(from.subarray((j - dy) * w, (j - dy + 1) * w - dx), j * w + dx);
      around.push([d.shadow, [0, 0, 0], strength, 1]);
    }
    if (look.outline) around.push([d.outline, look.outline.fill, 1, 1]);
    if (look.rim) {
      blur(d.near, d.rim, (look.rim.px * W) / 4, 2);
      around.push([d.rim, rgb(accent).map((v) => v * look.rim.strength), 1, 0]);
    }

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
    for (const [p] of art) {
      let b = d.pictures.get(p);
      if (!b) d.pictures.set(p, (b = this.hold(d, p.data)));
      else if (p.moving) k.bytes(b).set(p.data);
    }

    const win = this.frame && [
      this.frame.x * W,
      this.frame.y * H,
      (this.frame.x + this.frame.w) * W,
      (this.frame.y + this.frame.h) * H,
      this.frame.r * W,
    ];
    const { contrast, colour, warm = 0 } = look.grade;
    const page =
      this.art &&
      (d.pictures.get(this.big.find((b) => b.page && f >= b.f0 && f < b.f1)) ??
        d.art);
    const { alpha, line } = d;
    const seen = k.floats(alpha);
    for (let y = 0; y < H; y++) {
      const v = clamp(y / 4 - 0.375, 0, h - 1.001);
      const t = v % 1;
      // The two rows of a small plane that this line lies between.
      const up = (p) => part(p, (v | 0) * w, w, 4);
      const down = (p) => part(p, (v | 0) * w + w, w, 4);
      const both = (p) => part(p, (v | 0) * w, w * 2, 4);
      const inside = y >= top && y < top + rows;
      const o = y * W * 3;
      const here = part(d.raw, inside ? o - top * W * 3 : 0, W * 3, 1);
      if (inside)
        k.edge(alpha, here, both(d.slope), both(d.base), both(d.rough), w, t);
      else seen.fill(0);
      if (win) k.frame(alpha, y, ...win);

      // The room and everything that stands in it.
      if (page) k.take(part(page, o, W * 3, 1), ...line);
      else
        for (let q = 0; q < 3; q++)
          k.wide(up(d.room[q]), down(d.room[q]), t, line[q]);
      for (const [p, px, py, strength] of art) {
        if (y < py || y >= py + p.h) continue;
        const x0 = Math.max(0, px);
        const n = Math.min(W, px + p.w) - x0;
        if (n <= 0) continue;
        const at = ((y - py) * p.w + x0 - px) * 4;
        k.lay(
          ...line.map((c) => part(c, x0, n, 4)),
          part(d.pictures.get(p), at, n * 4, 1),
          strength,
        );
      }
      for (const [p, colours, strength, cover] of around)
        k.blend(...line, up(p), down(p), t, strength, ...colours, cover);
      // Beside a card the words stand above the speaker, who keeps the light.
      const shade =
        look.shade && !cards.length
          ? 1 - look.shade * smooth(0.52, 1, y / H)
          : 1;
      const to = part(d.out, o, W * 3, 1);
      k.finish(to, ...line, here, alpha, contrast, colour, warm, shade);
    }
    // Not a copy: it holds until the next frame is painted, and the encoder has taken it by then.
    return k.bytes(d.out);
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
