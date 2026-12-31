// The painter's kernels against plain arithmetic, at widths that do and do not divide by four.
import assert from "node:assert/strict";
import { kernels, part } from "../film/reel/paint.mjs";

const k = await kernels();
let seed = 7;
const any = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const floats = (n, f) => {
  const b = k.floatRoom(n);
  k.floats(b).set(Float32Array.from({ length: n }, f));
  return b;
};
const bytes = (n, f) => {
  const b = k.byteRoom(n);
  k.bytes(b).set(Uint8Array.from({ length: n }, f));
  return b;
};
const near = (a, b, by, what) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const top = (v) => Math.min(255, Math.max(0, v));

for (const W of [8, 270, 1078, 1080]) {
  const w = Math.ceil(W / 4);
  const plane = floats(w * 2, any);
  const [up, down] = [part(plane, 0, w, 4), part(plane, w, w, 4)];
  const at = (x, t) => {
    const p = k.floats(plane);
    const u = Math.min(w - 1, Math.max(0, x / 4 - 0.375));
    const [i, j] = [Math.floor(u), Math.min(w - 1, Math.floor(u) + 1)];
    const cell = (c) => p[c] * (1 - t) + p[c + w] * t;
    return cell(i) + (cell(j) - cell(i)) * (u % 1);
  };

  const line = k.floatRoom(W);
  k.wide(up, down, 0.3, line);
  k.floats(line).forEach((v, x) => near(v, at(x, 0.3), 1e-4, `wide ${W} ${x}`));

  // Light added to a line, then the speaker over it with a shade.
  const rgb = [0, 1, 2].map(() => floats(W, () => any() * 255));
  const before = rgb.map((c) => Float32Array.from(k.floats(c)));
  k.blend(...rgb, up, down, 0.3, 0.5, 200, 90, 30, 0);
  const raw = bytes(W * 3, () => any() * 256);
  // Runs of nobody, of the speaker, and of the edge between them.
  const alpha = floats(W, (_, x) => [0, any(), 1][Math.floor(x / 7) % 3]);
  const out = bytes(W * 3 + 16, () => 77);
  k.finish(part(out, 0, W * 3, 1), ...rgb, raw, alpha, 1.1, 0.9, 5, 0.8);
  const [o, r, a] = [k.bytes(out), k.bytes(raw), k.floats(alpha)];
  for (let x = 0; x < W; x++) {
    const c = [0, 1, 2].map((q) => top((r[x * 3 + q] - 118) * 1.1 + 118));
    const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
    for (let q = 0; q < 3; q++) {
      const under = top(before[q][x] + [200, 90, 30][q] * at(x, 0.3) * 0.5);
      const own = l + (c[q] - l) * 0.9 + [5, 1.5, -5][q];
      const want = top(under * (1 - a[x]) + own * a[x]) * 0.8;
      near(o[x * 3 + q], want, 0.51, `finish ${W} ${x} ${q}`);
    }
  }
  assert.ok(
    o.subarray(W * 3).every((v) => v === 77),
    "finish wrote too far",
  );

  // A picture that is half there.
  const art = bytes(W * 4, (_, i) => (i % 4 === 3 ? 128 : 60));
  const laid = [0, 1, 2].map(() => floats(W, () => 100));
  k.lay(...laid, art, 1);
  for (const c of laid)
    for (const v of k.floats(c))
      near(v, 100 * (1 - 128 / 255) + 60, 1e-3, "lay");
}

// A blur keeps an even plane even and the sum of a spot in the middle.
const [W, H] = [60, 40];
const spot = floats(W * H, (_, i) => (i === 20 * W + 30 ? 1 : 0));
const [soft, spare, sum] = [
  k.floatRoom(W * H),
  k.floatRoom(W * H),
  k.floatRoom(W),
];
k.blur(spot, soft, spare, sum, 4, 2);
near(
  k.floats(soft).reduce((a, b) => a + b),
  1,
  1e-4,
  "blur",
);
k.blur(
  floats(W * H, () => 0.5),
  soft,
  spare,
  sum,
  50,
  1,
);
for (const v of k.floats(soft)) near(v, 0.5, 1e-4, "even blur");

// Pictures laid on a frame: plain, turned, enlarged and cut, against sampling by hand.
const board = (w, h, f) => {
  const b = k.byteRoom(w * h * 4);
  k.bytes(b).set(Uint8Array.from({ length: w * h * 4 }, f));
  return { w, h, raw: b, px: { at: b.at, n: w * h } };
};
const how = k.floatRoom(13);
const [fw, fh] = [64, 48];
const art = board(24, 18, (_, i) => {
  // Colours carry their alpha, so none is above it.
  const p = i >> 2;
  const alpha = [255, 0, 130][p % 3];
  return i % 4 === 3 ? alpha : Math.floor((alpha * ((p * 37 + i) % 256)) / 255);
});
for (const [turn, scale, strength, clip] of [
  [0, 1, 1, [0, 0, fw, fh, 0]],
  [0, 1, 0.5, [10, 9, 50, 40, 0]],
  [0.3, 1.7, 1, [0, 0, fw, fh, 0]],
  [-1.2, 0.8, 0.7, [20, 10, 44, 36, 6]],
]) {
  const to = board(fw, fh, (_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256));
  const old = Uint8Array.from(k.bytes(to.raw));
  const [c, s] = [Math.cos(turn) / scale, Math.sin(turn) / scale];
  const [dx, dy] = [0.5 - 32, 0.5 - 24];
  const m = [c, -s, s, c, c * dx + s * dy + 11.5, -s * dx + c * dy + 8.5];
  k.floats(how).set([...m, strength, 0, ...clip]);
  k.place(to.px, fw, art.px, art.w, how);
  const [now, src] = [k.bytes(to.raw), k.bytes(art.raw)];
  const texel = (x, y, q) =>
    x < 0 || y < 0 || x >= art.w || y >= art.h
      ? 0
      : src[(y * art.w + x) * 4 + q];
  for (let y = 0; y < fh; y++)
    for (let x = 0; x < fw; x++) {
      const [u, v] = [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [a, b] = [u - i, v - j];
      const read = (q) =>
        (texel(i, j, q) * (1 - a) + texel(i + 1, j, q) * a) * (1 - b) +
        (texel(i, j + 1, q) * (1 - a) + texel(i + 1, j + 1, q) * a) * b;
      const [x0, y0, x1, y1, r] = clip;
      const far = Math.hypot(
        Math.max(x0 + r - x - 0.5, x + 0.5 - (x1 - r), 0),
        Math.max(y0 + r - y - 0.5, y + 0.5 - (y1 - r), 0),
      );
      const part =
        strength * (far ? Math.min(1, Math.max(0, r - far + 0.5)) : 1);
      const at = (y * fw + x) * 4;
      for (let q = 0; q < 3; q++)
        near(
          now[at + q],
          old[at + q] * (1 - (read(3) * part) / 255) + read(q) * part,
          4,
          `place ${turn} ${x} ${y} ${q}`,
        );
      assert.ok(now[at + 3] >= 250, "a frame has no holes");
    }
}

// Sixteen faint copies add up to the picture.
const pile = board(fw, fh, () => 0);
for (let i = 0; i < 16; i++) {
  k.floats(how).set([
    1,
    0,
    0,
    1,
    -20,
    -15,
    1 / 16,
    (1 + i * 16) / 256,
    0,
    0,
    fw,
    fh,
    0,
  ]);
  k.place(pile.px, fw, art.px, art.w, how);
}
for (let y = 0; y < art.h; y++)
  for (let x = 0; x < art.w; x++)
    for (let q = 0; q < 4; q++)
      near(
        k.bytes(pile.raw)[((y + 15) * fw + x + 20) * 4 + q],
        k.bytes(art.raw)[(y * art.w + x) * 4 + q],
        0,
        "sum",
      );

// The speaker as a picture, and a picture at half its size.
for (const W of [8, 270, 1078]) {
  const raw = bytes(W * 3, () => any() * 256);
  const alpha = floats(W, (_, x) => [0, any(), 1][Math.floor(x / 7) % 3]);
  const out = board(W, 1, () => 9);
  k.cut(out.px, raw, alpha, 1.1, 0.9, 5);
  const [o, r, a] = [k.bytes(out.raw), k.bytes(raw), k.floats(alpha)];
  for (let x = 0; x < W; x++) {
    const c = [0, 1, 2].map((q) => top((r[x * 3 + q] - 118) * 1.1 + 118));
    const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
    for (let q = 0; q < 3; q++)
      near(
        o[x * 4 + q],
        top(l + (c[q] - l) * 0.9 + [5, 1.5, -5][q]) * a[x],
        0.51,
        `cut ${W} ${x} ${q}`,
      );
    near(o[x * 4 + 3], a[x] * 255, 0.51, "cut alpha");
  }
}
const small = board(12, 9, () => 0);
k.halve(art.px, art.w, small.px, small.w);
for (let y = 0; y < 9; y++)
  for (let x = 0; x < 12; x++)
    for (let q = 0; q < 4; q++) {
      const s = k.bytes(art.raw);
      const at = (y * 2 * 24 + x * 2) * 4 + q;
      near(
        k.bytes(small.raw)[(y * 12 + x) * 4 + q],
        (s[at] + s[at + 4] + s[at + 96] + s[at + 100]) / 4,
        0.51,
        "halve",
      );
    }
console.log("painter: all kernels agree");

// Frames of canvas films: the mean of several moments, as brightness and colour planes.
{
  const [w, count] = [64, 5];
  const n = w * 2;
  const sum = { at: k.byteRoom(n * 8).at, n };
  const art = { at: k.byteRoom(n * 4).at, n };
  const spare = { at: k.byteRoom(w * 4).at, n: w * 2 };
  const grain = { at: k.byteRoom(n * 4).at, n };
  const ints = (b) =>
    new Int32Array(k.bytes({ at: b.at, n: 1 }).buffer, b.at, b.n);
  const mean = new Float64Array(n * 3);
  for (let i = 0; i < count; i++) {
    const px = Uint8Array.from({ length: n * 4 }, (_, j) =>
      j % 4 === 3 ? 255 : any() * 256,
    );
    k.bytes({ at: art.at, n: n * 4 }).set(px);
    k.gather(sum, art, i ? 0 : 1);
    for (let p = 0; p < n; p++)
      for (let c = 0; c < 3; c++) mean[p * 3 + c] += px[p * 4 + c] / count;
  }
  assert.equal(k.solid(sum, count), 1);
  assert.equal(k.solid(sum, count + 1), 0);
  ints(grain).fill(16.5 * 65536);
  const out = k.byteRoom(n + w);
  const half = (from) => part({ at: sum.at }, from * w, w * 4, 8);
  k.planes(
    half(0),
    half(1),
    spare,
    count,
    grain,
    part(out, 0, w, 1),
    part(out, w, w, 1),
    part(out, n, w / 2, 1),
    part(out, n + w / 2, w / 2, 1),
  );
  const got = k.bytes(out);
  for (let p = 0; p < n; p++) {
    const [r, g, b] = mean.subarray(p * 3);
    const y = 16 + (0.2126 * r + 0.7152 * g + 0.0722 * b) * (219 / 255);
    near(got[p], y, 0.6, `brightness ${p}`);
  }
  for (let x = 0; x < w / 2; x++) {
    const at = (dx, c) => {
      const i = Math.max(0, Math.min(w - 1, x * 2 + dx));
      return (mean[i * 3 + c] + mean[(i + w) * 3 + c]) / 2;
    };
    const [r, g, b] = [0, 1, 2].map(
      (c) => (at(-1, c) + 2 * at(0, c) + at(1, c)) / 4,
    );
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const say = `colour ${x}`;
    near(got[n + x], 128 + ((b - y) / 1.8556) * (224 / 255), 0.8, say);
    near(got[n + w / 2 + x], 128 + ((r - y) / 1.5748) * (224 / 255), 0.8, say);
  }
}
