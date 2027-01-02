// Finds the person in a photo, for framing and for depth. Runs on this computer.
import { createCanvas, ImageData, loadImage } from "@napi-rs/canvas";
import { mask } from "../reel/person.mjs";

const N = 256;
const LONG = 1280;

/** Mean over a square around every point, whatever its size. */
function box(src, w, h, r) {
  const out = new Float32Array(src.length);
  const mid = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) s += src[y * w + x + r];
      if (x - r - 1 >= 0) s -= src[y * w + x - r - 1];
      if (x >= 0)
        mid[y * w + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) s += mid[(y + r) * w + x];
      if (y - r - 1 >= 0) s -= mid[(y - r - 1) * w + x];
      if (y >= 0)
        out[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
    }
  }
  return out;
}

/** { look, cut } or null. look is where the head is, cut a PNG of the person alone. */
export async function subject(file) {
  const photo = await loadImage(file);
  const k = Math.min(1, LONG / Math.max(photo.width, photo.height));
  const [w, h] = [Math.round(photo.width * k), Math.round(photo.height * k)];
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(photo, 0, 0, w, h);
  const image = g.getImageData(0, 0, w, h);
  const px = image.data;
  const rgb = new Uint8Array(w * h * 3);
  const grey = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    for (let j = 0; j < 3; j++) rgb[i * 3 + j] = px[i * 4 + j];
    grey[i] =
      (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
  }
  const rough = await mask(rgb, w, h);
  const sum = rough.reduce((a, v) => a + (v > 0.5), 0) / (N * N);
  if (sum < 0.03 || sum > 0.9) return null;
  // The head is at the top of the figure, in the middle of its upper part.
  let [top, bottom] = [N, 0];
  for (let y = 0; y < N; y++) {
    let n = 0;
    for (let x = 0; x < N; x++) n += rough[y * N + x] > 0.5;
    if (n < N * 0.03) continue;
    top = Math.min(top, y);
    bottom = y;
  }
  const reach = Math.max(6, (bottom - top) * 0.24);
  let [sx, n] = [0, 0];
  for (let y = top; y < Math.min(N, top + reach); y++)
    for (let x = 0; x < N; x++)
      if (rough[y * N + x] > 0.5) {
        sx += x;
        n++;
      }
  const look = [sx / n / N, (top + reach * 0.75) / N].map((v) =>
    Number(v.toFixed(3)),
  );

  // The small mask follows the edges of the photo: a guided filter.
  const m = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = Math.max(0, Math.min(N - 1.001, ((y + 0.5) * N) / h - 0.5));
    const [j, b] = [Math.floor(v), v % 1];
    for (let x = 0; x < w; x++) {
      const u = Math.max(0, Math.min(N - 1.001, ((x + 0.5) * N) / w - 0.5));
      const [i, a] = [Math.floor(u), u % 1];
      const p = j * N + i;
      const q = p + (j < N - 1 ? N : 0);
      m[y * w + x] =
        (rough[p] * (1 - a) + rough[p + 1] * a) * (1 - b) +
        (rough[q] * (1 - a) + rough[q + 1] * a) * b;
    }
  }
  const r = Math.round(Math.max(w, h) / 110);
  const mul = (a, b) => a.map((v, i) => v * b[i]);
  const [mi, mp] = [box(grey, w, h, r), box(m, w, h, r)];
  const [ii, ip] = [box(mul(grey, grey), w, h, r), box(mul(grey, m), w, h, r)];
  const A = ii.map(
    (v, i) => (ip[i] - mi[i] * mp[i]) / (v - mi[i] ** 2 + 0.0008),
  );
  const B = mp.map((v, i) => v - A[i] * mi[i]);
  const [ma, mb] = [box(A, w, h, r), box(B, w, h, r)];
  for (let i = 0; i < w * h; i++) {
    const v = ma[i] * grey[i] + mb[i];
    const t = Math.max(0, Math.min(1, (v - 0.3) / 0.45));
    px[i * 4 + 3] = 255 * t * t * (3 - 2 * t);
  }
  g.putImageData(new ImageData(px, w, h), 0, 0);
  return { look, cut: c.toBuffer("image/png") };
}
