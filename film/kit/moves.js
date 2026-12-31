// Ways to get from one picture to the next, for films drawn on a canvas. Each is a plain
// function of p, 0 to 1: at 0 only the old picture is there, at 1 only the new one.
// Pictures a and b are canvases of the frame's size; make them once with layer(), or
// draw into them for every t. The ideas follow Cinetic Studio by Leon Lin (MIT).

/** Runs work now, and again once the fonts are there. For everything that draws or measures
 * type before the first frame. */
function typed(work) {
  work();
  if (document.fonts.status === "loading") document.fonts.ready.then(work);
}
/** A canvas to draw a picture on: layer((g) => { … }). Without a function it is empty. */
function layer(paint, w = 1920, h = 1080) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  if (paint)
    typed(() => {
      c.width = w;
      paint(c.getContext("2d"), c);
    });
  return c;
}
/** Working canvases by name, so that no frame makes new ones. */
const spare = {};
function board(name, w, h) {
  let c = spare[name];
  if (!c || c.width !== w || c.height !== h)
    c = spare[name] = layer(null, w, h);
  const g = c.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = "source-over";
  g.clearRect(0, 0, w, h);
  return g;
}

/** Collapses into squares around x, y, changes at the coarsest moment and sharpens again. */
function pixelCut(g, a, b, p, { x = 960, y = 540, cell = 90 } = {}) {
  const from = p < 0.5 ? a : b;
  const size = cell ** Math.sin(Math.PI * clamp(p));
  const { width: w, height: h } = from;
  g.drawImage(from, 0, 0);
  if (size < 1.5) return;
  const [cols, rows] = [Math.ceil(w / size) + 2, Math.ceil(h / size) + 2];
  // A square's middle stays on x, y, so the detail there is what the eye keeps.
  const left = x - (Math.floor(x / size) + 1.5) * size;
  const top = y - (Math.floor(y / size) + 1.5) * size;
  const small = board("pixels", cols, rows);
  small.imageSmoothingQuality = "high";
  small.drawImage(from, -left / size, -top / size, w / size, h / size);
  g.save();
  g.imageSmoothingEnabled = false;
  g.drawImage(small.canvas, left, top, cols * size, rows * size);
  g.restore();
}

/** The new picture spreads in the order you give: order(x, y) from 0 (first) to 1 (last), with
 * x and y from 0 to 1. edge paints a line of that colour ahead of it. */
function spread(g, a, b, p, order, { soft = 0.02, edge, width = 0.03 } = {}) {
  g.drawImage(a, 0, 0);
  if (p <= 0) return;
  const [w, h] = [a.width, a.height];
  const [mw, mh] = [Math.round(w / 4), Math.round(h / 4)];
  const held = (order.held ??= {});
  const key = mw + "x" + mh;
  const field = (held[key] ??= Float32Array.from({ length: mw * mh }, (_, i) =>
    order(((i % mw) + 0.5) / mw, (Math.floor(i / mw) + 0.5) / mh),
  ));
  const lay = (picture, ahead) => {
    const reach = p * (1 + soft + (edge ? width : 0)) + ahead;
    const m = board("mask", mw, mh);
    const data = m.createImageData(mw, mh);
    for (let i = 0; i < field.length; i++)
      data.data[i * 4 + 3] = 255 * clamp((reach - field[i]) / soft);
    m.putImageData(data, 0, 0);
    const c = board("spread", w, h);
    c.imageSmoothingQuality = "high";
    c.drawImage(m.canvas, 0, 0, w, h);
    c.globalCompositeOperation = "source-in";
    if (typeof picture === "string") {
      c.fillStyle = picture;
      c.fillRect(0, 0, w, h);
    } else c.drawImage(picture, 0, 0);
    g.drawImage(c.canvas, 0, 0);
  };
  if (edge) {
    lay(edge, 0);
    lay(b, -width);
  } else lay(b, 0);
}

/** Like spread, but the front breaks up into printed dots. */
function dots(g, a, b, p, order, { cell = 26, reach = 0.22 } = {}) {
  const [w, h] = [a.width, a.height];
  if (p >= 1) return void g.drawImage(b, 0, 0);
  g.drawImage(a, 0, 0);
  if (p <= 0) return;
  g.save();
  g.beginPath();
  for (let j = 0, row = 0; j < h + cell; j += cell * 0.866, row++)
    for (let i = row % 2 ? cell / 2 : 0; i < w + cell; i += cell) {
      const k = clamp((p * (1 + reach) - order(i / w, j / h)) / reach);
      // From 0.6 of a cell on, neighbours touch and nothing of the old picture is left.
      const r = 0.6 * cell * Math.sqrt(k);
      if (r < 0.4) continue;
      g.moveTo(i + r, j);
      g.arc(i, j, r, 0, 7);
    }
  g.clip();
  g.drawImage(b, 0, 0);
  g.restore();
}

/** The old picture tears open along a line and what lies behind it comes through.
 * along "x" opens up and down at height at, "y" opens sideways. bend curves the lips. */
function seam(g, a, b, p, { at = 540, along = "x", bend = 120 } = {}) {
  g.drawImage(b, 0, 0);
  const [w, h] = [a.width, a.height];
  const [long, wide] = along === "x" ? [w, h] : [h, w];
  for (const side of [-1, 1]) {
    const way = side < 0 ? at : wide - at;
    const curve = bend * Math.sin(Math.PI * clamp(p)) * -side;
    const move = side * p * (way + Math.abs(bend));
    g.save();
    if (along === "y") g.transform(0, 1, 1, 0, 0, 0);
    g.beginPath();
    g.moveTo(0, at + move);
    g.quadraticCurveTo(long / 2, at + move - curve * 2, long, at + move);
    g.lineTo(long, side < 0 ? -9999 : 9999);
    g.lineTo(0, side < 0 ? -9999 : 9999);
    g.clip();
    if (along === "y") {
      g.transform(0, 1, 1, 0, 0, 0);
      g.drawImage(a, move, 0);
    } else g.drawImage(a, 0, move);
    g.restore();
  }
}

/** Strips slide away and bring the new picture with them. cuts are the places between the
 * strips in pixels, order says when each starts (0 to 1), one number a strip. */
function bands(
  g,
  a,
  b,
  p,
  { cuts = [360, 720], along = "x", order, back } = {},
) {
  const [w, h] = [a.width, a.height];
  const flat = along === "x";
  const ends = [0, ...cuts, flat ? h : w];
  const n = ends.length - 1;
  for (let i = 0; i < n; i++) {
    const start = (order?.[i] ?? i / Math.max(1, n - 1)) * 0.5;
    const q = ease.move(clamp((p - start) / 0.5));
    const way = back?.[i] ? -1 : 1;
    const [from, size] = [ends[i], ends[i + 1] - ends[i]];
    g.save();
    g.beginPath();
    if (flat) g.rect(0, from, w, size);
    else g.rect(from, 0, size, h);
    g.clip();
    const d = q * way * (flat ? w : h);
    const e = d - way * (flat ? w : h);
    g.drawImage(a, flat ? d : 0, flat ? 0 : d);
    g.drawImage(b, flat ? e : 0, flat ? 0 : e);
    g.restore();
  }
}

/** n points [x, y, colour] spread evenly over what is painted on a layer. */
function grainsOf(c, n = 900) {
  const g = c.getContext("2d");
  const { data } = g.getImageData(0, 0, c.width, c.height);
  let step = 24;
  let points = [];
  while (step >= 2) {
    points = [];
    for (let y = step / 2; y < c.height; y += step)
      for (let x = step / 2; x < c.width; x += step) {
        const k = ((y | 0) * c.width + (x | 0)) * 4;
        if (data[k + 3] > 127)
          points.push([x, y, `rgb(${data[k]},${data[k + 1]},${data[k + 2]})`]);
      }
    if (points.length >= n) break;
    step = Math.floor(step * 0.8);
  }
  if (!points.length) throw Error("nothing is painted on this layer");
  return Array.from(
    { length: n },
    (_, i) => points[Math.floor((i / n) * points.length)],
  );
}
const grains = new WeakMap();
/** The ink of one shape pours into another. a and b are layers with nothing behind the shape. */
function pour(
  g,
  a,
  b,
  p,
  { n = 1200, size = 13, swirl = 160, late = 0.45 } = {},
) {
  const of = (c) => {
    const old = grains.get(c);
    if (old?.length === n) return old;
    const made = grainsOf(c, n);
    grains.set(c, made);
    return made;
  };
  // The real shapes cover the grains at both ends, so nothing pops.
  const show = (c, alpha) => {
    if (alpha <= 0) return;
    g.save();
    g.globalAlpha *= clamp(alpha);
    g.drawImage(c, 0, 0);
    g.restore();
  };
  if (p > 0 && p < 1) {
    const [from, to] = [of(a), of(b)];
    for (let i = 0; i < n; i++) {
      const [x0, y0, ink0] = from[i];
      const [x1, y1, ink1] = to[i];
      const q = ease.move(clamp((p - hash(i + 3) * late) / (1 - late)));
      const away = Math.sin(Math.PI * q) * swirl * (hash(i + 11) - 0.5);
      const [dx, dy] = [x1 - x0, y1 - y0];
      const far = Math.hypot(dx, dy) || 1;
      g.fillStyle = q < 0.5 ? ink0 : ink1;
      g.beginPath();
      g.arc(
        mix(x0, x1, q) - (dy / far) * away,
        mix(y0, y1, q) + (dx / far) * away,
        size * (1 - 0.45 * Math.sin(Math.PI * q)),
        0,
        7,
      );
      g.fill();
    }
  }
  show(a, 1 - p / 0.12);
  show(b, (p - 0.86) / 0.14);
}

/** Shows a picture only where shape(g) paints: a film inside a word, a scene inside the logo. */
function inside(g, picture, shape) {
  const c = board("inside", g.canvas.width, g.canvas.height);
  shape(c);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = "source-in";
  c.drawImage(picture, 0, 0);
  g.drawImage(c.canvas, 0, 0);
}

/** Type along points (see outline), starting u of the way. Set font and fillStyle before. */
function textAlong(
  g,
  text,
  points,
  u = 0,
  { closed = false, gap = 0, lift = 0 } = {},
) {
  let length = 0;
  for (let i = 1; i < points.length; i++)
    length += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
    );
  let at = u * length;
  g.save();
  g.textAlign = "center";
  for (const c of [...text.normalize("NFC")]) {
    const w = g.measureText(c).width;
    const k = (at + w / 2) / length;
    at += w + gap;
    if (!closed && (k < 0 || k > 1)) continue;
    const { x, y, angle } = along(points, k, closed);
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.fillText(c, 0, -lift);
    g.restore();
  }
  g.restore();
}
