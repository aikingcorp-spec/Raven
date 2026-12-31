// Helpers for drawing with time. They carry no style: colours, shapes and timing are yours.
const clamp = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, p) => a + (b - a) * p;
const ease = {
  out: (x) => 1 - (1 - x) ** 4,
  in: (x) => x ** 3,
  move: (x) => x * x * x * (x * (6 * x - 15) + 10),
  back: (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2,
  soft: (x) => x * x * (3 - 2 * x),
  line: (x) => x,
};
const ramp = (t, a, b, e = ease.out) => e(clamp((t - a) / (b - a)));
/** Keys are [time, value, ease into this key]. */
function keys(t, list) {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++)
    if (t < list[i][0]) {
      const [t0, v0] = list[i - 1];
      const [t1, v1, e = ease.move] = list[i];
      return mix(v0, v1, e((t - t0) / (t1 - t0)));
    }
  return list.at(-1)[1];
}
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 31.7) * 43758.5453;
  return x - Math.floor(x);
};
const css = (el, style) => Object.assign(el.style, style);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const $ = (q, el) => el.querySelector(q);
const $$ = (q, el) => [...el.querySelectorAll(q)];
const number = (v, { prefix = "", suffix = "" } = {}) =>
  prefix + String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ".") + suffix;

/** 0 to 1 like a spring, t seconds after its start. Less damp swings more. */
function spring(t, { stiff = 170, damp = 14 } = {}) {
  if (t <= 0) return 0;
  const w = Math.sqrt(stiff);
  const z = damp / (2 * w);
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const f = w * Math.sqrt(1 - z * z);
  return (
    1 -
    Math.exp(-z * w * t) * (Math.cos(f * t) + ((z * w) / f) * Math.sin(f * t))
  );
}
/** Smooth wandering between -1 and 1, the same for the same x and seed. */
function noise(x, seed = 0) {
  const i = Math.floor(x);
  return (
    mix(hash(i + seed * 57), hash(i + 1 + seed * 57), ease.soft(x - i)) * 2 - 1
  );
}
/** Lightness 0 to 1, chroma, hue in degrees. */
function lch(l, c, h, a = 1) {
  return `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)} / ${a})`;
}
/** One span per letter, kept in words so lines never break inside one. */
function letters(el, text) {
  el.classList.add("letters");
  el.innerHTML = String(text)
    .normalize("NFC")
    .split("\n")
    .map((line) =>
      line
        .split(" ")
        .map(
          (w) =>
            `<span class="w">${[...w].map((c) => `<span class="l">${esc(c)}</span>`).join("")}</span>`,
        )
        .join(" "),
    )
    .join("<br>");
  return el;
}
/** Shrinks type until it fits its box, so long copy never leaves the frame. */
function fit(el, width, height = 1e9) {
  let size = parseFloat(getComputedStyle(el).fontSize);
  while (size > 18 && (el.scrollWidth > width || el.offsetHeight > height)) {
    size *= 0.95;
    el.style.fontSize = size + "px";
  }
}
/** A fresh copy of a drawing that `film new` was given, by file name without its ending. */
function art(name) {
  const from = document.querySelector(`#art [data-art="${name}"]`);
  if (!from) throw Error("no art called " + name);
  const copy = from.cloneNode(true);
  copy.removeAttribute("data-art");
  return copy;
}
/** n points around one SVG shape (path, circle, rect…) in the units of its drawing. It must be in the page. */
function outline(shape, n = 240) {
  const m = shape.ownerSVGElement
    .getScreenCTM()
    .inverse()
    .multiply(shape.getScreenCTM());
  const length = shape.getTotalLength();
  return Array.from({ length: n }, (_, i) => {
    const { x, y } = shape
      .getPointAtLength((i / n) * length)
      .matrixTransform(m);
    return [x, y];
  });
}
const pairs = new WeakMap();
/** From closed outline a to b with as many points, without twisting: p 0 to 1. */
function morph(a, b, p) {
  if (!pairs.has(a)) pairs.set(a, new Map());
  let to = pairs.get(a).get(b);
  if (!to) {
    const n = a.length;
    if (b.length !== n)
      throw Error("both outlines need the same number of points");
    const middle = (q) =>
      [0, 1].map((k) => q.reduce((s, v) => s + v[k], 0) / n);
    const [ca, cb] = [middle(a), middle(b)];
    let best = Infinity;
    for (const way of [b, [...b].reverse()])
      for (let s = 0; s < n; s += 2) {
        let far = 0;
        for (let i = 0; i < n && far < best; i += 4) {
          const q = way[(i + s) % n];
          far +=
            (a[i][0] - ca[0] - q[0] + cb[0]) ** 2 +
            (a[i][1] - ca[1] - q[1] + cb[1]) ** 2;
        }
        if (far < best) {
          best = far;
          to = a.map((_, i) => way[(i + s) % n]);
        }
      }
    pairs.get(a).set(b, to);
  }
  return a.map(([x, y], i) => [mix(x, to[i][0], p), mix(y, to[i][1], p)]);
}
/** Points as the d of an SVG path, also good for new Path2D(). */
const line = (points, closed = true) =>
  "M" +
  points.map(([x, y]) => x.toFixed(2) + " " + y.toFixed(2)).join("L") +
  (closed ? "Z" : "");
/** Place and direction (radians) at u, 0 to 1, along points. */
function along(points, u, closed = true) {
  const n = points.length;
  const at = closed ? (((u % 1) + 1) % 1) * n : clamp(u) * (n - 1.0001);
  const i = Math.floor(at);
  const [a, b] = [points[i % n], points[(i + 1) % n]];
  return {
    x: mix(a[0], b[0], at - i),
    y: mix(a[1], b[1], at - i),
    angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
  };
}
/** Films a large world: the point x, y of el lands in the middle of the frame. */
function camera(on, { x = 960, y = 540, zoom = 1, turn = 0 }) {
  if (on.canvas) {
    // For a drawing: save() first, draw the world, restore() for what stays on the lens.
    on.translate(960, 540);
    on.scale(zoom, zoom);
    on.rotate((-turn * Math.PI) / 180);
    on.translate(-x, -y);
    return;
  }
  css(on, {
    transformOrigin: "0 0",
    transform: `translate(960px,540px) scale(${zoom}) rotate(${-turn}deg) translate(${-x}px,${-y}px)`,
  });
}
