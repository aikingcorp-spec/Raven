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
console.log("painter: all kernels agree");
