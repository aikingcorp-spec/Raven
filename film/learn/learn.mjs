// Reads how a finished video is edited and writes it down as a score: where it cuts, how the
// camera moves inside every shot, flashes, shakes, and how all of that sits on the music.
// Only timing and movement are kept. No picture, word or sound of the video goes into the score.

const RATE = 22050;
const FPS = 30;
const LONG = 160;
const round = (v, n = 3) => Number(v.toFixed(n));
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

/** Small pictures, 30 a second: their greys, and how far apart the colours of two of them are. */
function pictures(ff, video, width, height) {
  const k = LONG / Math.max(width, height);
  const [w, h] = [width, height].map((v) => 4 * Math.round((v * k) / 4));
  const raw = ff(
    ...["-i", video, "-an", "-vf"],
    `fps=${FPS},scale=${w}:${h}:flags=area:out_range=pc,format=yuv420p`,
    ...["-f", "rawvideo", "-"],
  );
  const px = w * h;
  const size = px * 1.5;
  const n = Math.floor(raw.length / size);
  const frames = [];
  const colours = [];
  for (let f = 0; f < n; f++) {
    const all = raw.subarray(f * size, (f + 1) * size);
    frames.push(all.subarray(0, px));
    const bins = new Float32Array(9 * 17 * 17);
    for (let y = 0; y < h / 2; y += 2)
      for (let x = 0; x < w / 2; x += 2) {
        const c = px + (y * w) / 2 + x;
        const [l, u, v] = [
          all[y * 2 * w + x * 2] / 32,
          all[c] / 16,
          all[c + px / 4] / 16,
        ];
        // Shared between neighbouring bins, so that a faint tint stays a faint difference.
        for (let k = 0; k < 8; k++) {
          const [i, j, m] = [
            (l | 0) + (k & 1),
            (u | 0) + ((k >> 1) & 1),
            (v | 0) + (k >> 2),
          ];
          bins[(i * 17 + j) * 17 + m] +=
            (1 - Math.abs(l - i)) *
            (1 - Math.abs(u - j)) *
            (1 - Math.abs(v - m));
        }
      }
    colours.push(bins);
  }
  const colour = (a, b) => {
    let d = 0;
    for (let i = 0; i < colours[a].length; i++)
      d += Math.abs(colours[a][i] - colours[b][i]);
    return d / (px / 8);
  };
  return { frames, colour, w, h };
}

/** 1 for the same picture, whatever its brightness, and 0 for another one. */
function resembles(a, b) {
  const px = a.length;
  let [sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0];
  for (let i = 0; i < px; i++) {
    const [p, q] = [a[i], b[i]];
    sa += p;
    sb += q;
    saa += p * p;
    sbb += q * q;
    sab += p * q;
  }
  const cov = sab - (sa * sb) / px;
  const va = saa - (sa * sa) / px;
  const vb = sbb - (sb * sb) / px;
  return va < px && vb < px
    ? 1
    : cov / Math.sqrt(Math.max(1, va) * Math.max(1, vb));
}

const BLOCK = 12;
const REACH = 10;
/** Where each textured block of b came from in a: [x, y, dx, dy, weight], from the middle. */
function shifts(a, b, w, h) {
  const out = [];
  for (let y = REACH; y + BLOCK + REACH <= h; y += BLOCK)
    for (let x = REACH; x + BLOCK + REACH <= w; x += BLOCK) {
      let [low, high, sum] = [255, 0, 0];
      for (let j = 0; j < BLOCK; j += 2)
        for (let i = 0; i < BLOCK; i += 2) {
          const v = b[(y + j) * w + x + i];
          if (v < low) low = v;
          if (v > high) high = v;
          sum += v;
        }
      if (high - low < 24) continue;
      const cost = (dx, dy, limit) => {
        let s = 0;
        for (let j = 0; j < BLOCK && s < limit; j++) {
          const p = (y + j) * w + x;
          const q = (y + j + dy) * w + x + dx;
          for (let i = 0; i < BLOCK; i++) s += Math.abs(b[p + i] - a[q + i]);
        }
        return s;
      };
      const here = cost(0, 0, Infinity);
      let [best, bx, by] = [here, 0, 0];
      // From the middle outwards, so that near matches end the far ones early.
      for (let r = 1; r <= REACH; r++) {
        for (let d = -r; d <= r; d++)
          for (const [dx, dy] of [
            [d, -r],
            [d, r],
            [-r, d],
            [r, d],
          ]) {
            const c = cost(dx, dy, best);
            if (c < best) [best, bx, by] = [c, dx, dy];
          }
        if (best < BLOCK * BLOCK * 1.5 && r > Math.hypot(bx, by) + 1) break;
      }
      const fine = (m, l, r) => {
        const k = l + r - 2 * m;
        return k > 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * k))) : 0;
      };
      const edge = Math.abs(bx) === REACH || Math.abs(by) === REACH;
      const [sx, sy] = edge
        ? [0, 0]
        : [
            fine(best, cost(bx - 1, by, 1e9), cost(bx + 1, by, 1e9)),
            fine(best, cost(bx, by - 1, 1e9), cost(bx, by + 1, 1e9)),
          ];
      out.push([
        x + BLOCK / 2 - w / 2,
        y + BLOCK / 2 - h / 2,
        bx + sx,
        by + sy,
        best / (BLOCK * BLOCK),
      ]);
    }
  return out;
}

const CLOSE = 0.7;
/** Least squares for from = s·R·to + t, with a = s·cos − 1 and c = s·sin. free says what may move. */
function solve(use, free) {
  let [n, sx, sy, su, sv, sxx, sa, sc] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const [x, y, u, v] of use) {
    n++;
    sx += x;
    sy += y;
    su += u;
    sv += v;
    sxx += x * x + y * y;
    sa += x * u + y * v;
    sc += x * v - y * u;
  }
  const d = sxx - (sx * sx + sy * sy) / n;
  const a = free.zoom && d > 1 ? (sa - (sx * su + sy * sv) / n) / d : 0;
  const c = free.turn && d > 1 ? (sc - (sx * sv - sy * su) / n) / d : 0;
  return {
    a,
    c,
    x: (su - a * sx + c * sy) / n,
    y: (sv - a * sy - c * sx) / n,
  };
}
const off = (m, [x, y, u, v]) =>
  Math.hypot(u - (m.a * x - m.c * y + m.x), v - (m.a * y + m.c * x + m.y));

/** Zoom, turn and slide that explain most blocks, and the share of blocks they explain. */
function camera(blocks) {
  const sound = blocks.filter((b) => b[4] < 22);
  // A few blocks can be explained by anything.
  if (sound.length < 12) return null;
  const [mx, my] = [
    median(sound.map((b) => b[2])),
    median(sound.map((b) => b[3])),
  ];
  const near = sound.filter((b) => Math.hypot(b[2] - mx, b[3] - my) < 6);
  const start = near.length > sound.length / 2 ? near : sound;
  let best = null;
  // The simplest move that explains the picture: a slide, then a zoom, then a turn as well.
  for (const free of [{}, { zoom: true }, { zoom: true, turn: true }]) {
    let use = start;
    let m = null;
    for (let round = 0; round < 5; round++) {
      m = solve(use, free);
      const good = sound.filter((b) => off(m, b) < CLOSE);
      if (good.length < 8) break;
      use = good;
    }
    const share = sound.filter((b) => off(m, b) < CLOSE).length / sound.length;
    const miss = use.reduce((v, b) => v + off(m, b), 0) / use.length;
    if (
      !best ||
      share > best.share + 0.06 ||
      (share >= best.share - 0.02 && miss < best.miss * 0.6)
    )
      best = { m, share, miss };
  }
  const { m, share } = best;
  return {
    // Seen from the picture: what came from nearer the middle means the camera went in.
    zoom: 1 / Math.hypot(1 + m.a, m.c),
    turn: -Math.atan2(m.c, 1 + m.a),
    x: -m.x,
    y: -m.y,
    share,
    far: median(sound.map((b) => Math.hypot(b[2], b[3]))),
  };
}

const CELL = 10;
/** What enters, leaves or changes inside one shot by itself: when, where and how large. */
function layers(frames, w, h, from, to, flashing, poses) {
  const [cols, rows] = [Math.floor(w / CELL), Math.floor(h / CELL)];
  const cell = (a, x, y) => {
    let [sum, edge] = [0, 0];
    for (let j = 0; j < CELL; j++)
      for (let i = 0; i < CELL; i++) {
        const k = (y * CELL + j) * w + x * CELL + i;
        sum += a[k];
        if (i) edge += Math.abs(a[k] - a[k - 1]);
      }
    return [sum / (CELL * CELL), edge / (CELL * (CELL - 1))];
  };
  const moved = (f, x, y) => {
    const [a, b] = [frames[f - 2], frames[f]];
    // Where the camera says this cell was two frames ago.
    const [p, q] = [poses[f - 2 - from], poses[f - from]];
    const k = p.zoom / q.zoom;
    const [mx, my] = [(x + 0.5) * CELL - w / 2, (y + 0.5) * CELL - h / 2];
    const ex = Math.round((mx - q.x * w) * k + p.x * w - mx);
    const ey = Math.round((my - q.y * w) * k + p.y * w - my);
    // It was outside the frame, so nothing can be said.
    if (
      Math.abs(mx + ex) > w / 2 - CELL / 2 ||
      Math.abs(my + ey) > h / 2 - CELL / 2
    )
      return 0;
    let best = Infinity;
    // What the camera moves is still there, a little further along.
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        let s = 0;
        for (let j = 1; j < CELL && s < best; j += 2)
          for (let i = 1; i < CELL; i += 2) {
            const u = Math.max(0, Math.min(w - 1, x * CELL + i + ex + dx));
            const v = Math.max(0, Math.min(h - 1, y * CELL + j + ey + dy));
            s += Math.abs(b[(y * CELL + j) * w + x * CELL + i] - a[v * w + u]);
          }
        if (s < best) best = s;
      }
    return best / 25;
  };
  const open = [];
  const done = [];
  for (let f = from + 2; f < to; f++) {
    const live = new Uint8Array(cols * rows);
    if (!flashing(f))
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++)
          if (moved(f, x, y) > 11 + cell(frames[f], x, y)[1] * 0.9)
            live[y * cols + x] = 1;
    // Neighbouring cells are one thing.
    const seen = new Uint8Array(live.length);
    for (let k = 0; k < live.length; k++) {
      if (!live[k] || seen[k]) continue;
      const stack = [k];
      seen[k] = 1;
      let [x0, y0, x1, y1, n] = [cols, rows, 0, 0, 0];
      while (stack.length) {
        const q = stack.pop();
        const [x, y] = [q % cols, Math.floor(q / cols)];
        n++;
        [x0, y0, x1, y1] = [
          Math.min(x0, x),
          Math.min(y0, y),
          Math.max(x1, x),
          Math.max(y1, y),
        ];
        for (const [i, j] of [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ]) {
          const p = j * cols + i;
          if (i < 0 || j < 0 || i >= cols || j >= rows || !live[p] || seen[p])
            continue;
          seen[p] = 1;
          stack.push(p);
        }
      }
      if (n < 2) continue;
      const over = open.find(
        (o) =>
          f - o.last <= 4 &&
          x0 <= o.x1 &&
          x1 >= o.x0 &&
          y0 <= o.y1 &&
          y1 >= o.y0,
      );
      if (over) {
        over.last = f;
        over.cells = Math.max(over.cells, n);
        // Grows with what it covers, but a thing that flies across does not become the frame.
        if (f - over.from < 8) {
          over.x0 = Math.min(over.x0, x0);
          over.y0 = Math.min(over.y0, y0);
          over.x1 = Math.max(over.x1, x1);
          over.y1 = Math.max(over.y1, y1);
        }
      } else open.push({ from: f - 1, last: f, x0, y0, x1, y1, cells: n });
    }
    for (let i = open.length - 1; i >= 0; i--)
      if (f - open[i].last > 4 || f === to - 1) done.push(...open.splice(i, 1));
  }
  const at = (f) => frames[Math.max(from, Math.min(to - 1, f))];
  return done
    .map((o) => {
      let [before, after, light] = [0, 0, 0];
      let n = 0;
      for (let y = o.y0; y <= o.y1; y++)
        for (let x = o.x0; x <= o.x1; x++) {
          const [a, ea] = cell(at(o.from - 1), x, y);
          const [b, eb] = cell(at(o.last + 1), x, y);
          before += ea;
          after += eb;
          light += Math.abs(a - b);
          n++;
        }
      const share = ((o.x1 - o.x0 + 1) * (o.y1 - o.y0 + 1)) / (cols * rows);
      return {
        t: round((o.from - from) / FPS),
        length: round((o.last - o.from + 1) / FPS),
        what:
          after > before * 1.25 + 0.5
            ? "enters"
            : before > after * 1.25 + 0.5
              ? "leaves"
              : light / n > 8
                ? "changes"
                : "moves",
        // Left, top, width and height in parts of the frame.
        box: [
          o.x0 / cols,
          o.y0 / rows,
          (o.x1 - o.x0 + 1) / cols,
          (o.y1 - o.y0 + 1) / rows,
        ].map((v) => round(v, 2)),
        share,
      };
    })
    .filter((o) => o.share > 0.015 && o.share < 0.6)
    .sort((a, b) => b.share - a.share)
    .slice(0, 8)
    .sort((a, b) => a.t - b.t)
    .map(({ share: _, ...o }) => o);
}

/** Sound energy a hundred times a second, its accents and its beat. */
function sound(ff, video) {
  let raw;
  try {
    raw = ff(
      ...["-i", video, "-vn", "-ac", "1", "-ar", String(RATE)],
      ...["-f", "f32le", "-"],
    );
  } catch {
    return null;
  }
  if (raw.length < RATE * 4) return null;
  const pcm = new Float32Array(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~3)),
  );
  const step = RATE / 100;
  const count = Math.floor(pcm.length / step) - 1;
  // Three bands by two simple filters: a kick, a voice and a hat rise at different places.
  const level = [[], [], []];
  let [low, mid] = [0, 0];
  for (let i = 0, at = 0; i < count; i++) {
    const e = [0, 0, 0];
    const end = Math.floor((i + 1) * step);
    for (; at < end; at++) {
      const v = pcm[at];
      low += (v - low) * 0.04;
      mid += (v - mid) * 0.45;
      e[0] += low * low;
      e[1] += (mid - low) ** 2;
      e[2] += (v - mid) ** 2;
    }
    e.forEach((v, k) => level[k].push(Math.log(1e-7 + v / step)));
  }
  const rise = Array.from({ length: count }, (_, i) =>
    level.reduce((s, l) => s + Math.max(0, l[i] - (l[i - 2] ?? l[i])), 0),
  );
  const energy = level[0].map((_, i) =>
    Math.sqrt(level.reduce((s, l) => s + Math.exp(l[i]), 0)),
  );
  const loud = Math.max(...energy);
  // Ticks in near silence are no accents.
  rise.forEach((v, i) => (rise[i] = energy[i + 1] > loud * 0.06 ? v : 0));
  const top = [...rise].sort((a, b) => b - a)[Math.floor(count / 50)] || 1;
  const hits = [];
  rise.forEach((v, i) => {
    if (v < top * 0.45) return;
    for (let j = i - 7; j <= i + 7; j++)
      if (rise[j] > v || (rise[j] === v && j < i)) return;
    hits.push({ t: i / 100, force: round(Math.min(1, v / top / 1.5), 2) });
  });
  return { rise, energy, loud, hits, beat: beatOf(rise) };
}

/** Length and start of the beat that fits the rises best. */
function beatOf(rise) {
  const mean = rise.reduce((a, b) => a + b, 0) / rise.length;
  const v = rise.map((r) => r - mean);
  const at = (lag) => {
    let s = 0;
    for (let i = 0; i + lag + 1 < v.length; i++) {
      const j = Math.floor(i + lag);
      const f = i + lag - j;
      s += v[i] * (v[j] * (1 - f) + v[j + 1] * f);
    }
    return s / v.length;
  };
  const power = at(0) || 1;
  let best = [0, 0];
  for (let bpm = 70; bpm <= 180; bpm += 0.25) {
    const lag = 6000 / bpm;
    // A true beat also fits at two and four beats. Middle tempos are the likely ones.
    const fit =
      (at(lag) + at(lag * 2) * 0.8 + at(lag * 4) * 0.6) *
      Math.exp(-((Math.log2(bpm / 118) / 1.1) ** 2));
    if (fit > best[1]) best = [bpm, fit];
  }
  const [bpm, fit] = best;
  if (!bpm) return null;
  const lag = 6000 / bpm;
  let from = [0, -1];
  for (let p = 0; p < lag; p++) {
    let s = 0;
    for (let i = p; i < rise.length; i += lag) s += rise[Math.round(i)] ?? 0;
    if (s > from[1]) from = [p, s];
  }
  return {
    bpm: round(bpm, 2),
    first: round(from[0] / 100, 2),
    // 0 to 1: how clearly it beats at all.
    sure: round(Math.max(0, Math.min(1, fit / power / 1.2)), 2),
  };
}

/** Fewer points that stay within by of the curve. points: [t, ...values] */
function simple(points, by) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points.at(-1)];
  let [far, at] = [0, 0];
  points.forEach((p, i) => {
    const k = (p[0] - a[0]) / (b[0] - a[0] || 1);
    const off = Math.max(
      ...by.map(
        (v, n) => Math.abs(a[n + 1] + (b[n + 1] - a[n + 1]) * k - p[n + 1]) / v,
      ),
    );
    if (off > far) [far, at] = [off, i];
  });
  if (far <= 1) return [a, b];
  return [
    ...simple(points.slice(0, at + 1), by).slice(0, -1),
    ...simple(points.slice(at), by),
  ];
}

export function learn(video, ff, size) {
  const { frames, colour, w, h } = pictures(ff, video, ...size);
  const n = frames.length;
  if (n < 10) throw Error("this video is too short to learn from");
  const px = w * h;
  const light = [];
  const change = [0];
  const alike = [1];
  const sharp = [];
  for (let f = 0; f < n; f++) {
    const a = frames[f];
    let [sum, edge] = [0, 0];
    for (let i = 0; i < px - w; i++) {
      sum += a[i];
      edge += Math.abs(a[i] - a[i + 1]) + Math.abs(a[i] - a[i + w]);
    }
    light.push(sum / (px - w));
    sharp.push(edge / (px - w));
    if (!f) continue;
    const b = frames[f - 1];
    let d = 0;
    for (let i = 0; i < px; i++) d += Math.abs(a[i] - b[i]);
    change.push(d / px);
    alike.push(resembles(a, b));
  }

  // A flash leaves the pictures before and after it alone, a cut does not.
  const flashes = [];
  for (let f = 1; f < n - 1; f++) {
    const before = median(light.slice(Math.max(0, f - 6), f));
    if (Math.abs(light[f] - light[f - 1]) < 18) continue;
    const after = median(light.slice(f + 3, f + 10));
    const over = light[f] - Math.max(before, after);
    const under = Math.min(before, after) - light[f];
    if (Math.max(over, under) < 30) continue;
    let end = f;
    const lasts = (g) =>
      over > under
        ? light[g] > Math.max(before, after) + 10
        : light[g] < Math.min(before, after) - 10;
    while (end < n && lasts(end)) end++;
    if (end - f <= 10)
      flashes.push({
        t: round(f / FPS),
        length: round((end - f) / FPS),
        force: round(
          Math.min(
            1,
            Math.max(over, under) /
              (over > under
                ? 255 - Math.max(before, after) || 1
                : Math.min(before, after) || 1),
          ),
          2,
        ),
        to: over > under ? "white" : "black",
      });
    f = end;
  }
  const flashing = (f) =>
    flashes.some((x) => f >= x.t * FPS - 1 && f <= (x.t + x.length) * FPS + 1);

  const cuts = [];
  for (let f = 1; f < n; f++) {
    const around = median(
      change.slice(Math.max(1, f - 8), f).concat(change.slice(f + 1, f + 9)),
    );
    const sudden = change[f] > 9 && change[f] > around * 2.5 + 3;
    if (!sudden || alike[f] > 0.72) continue;
    // Going white, the change itself and coming back are one cut, at the start of the flash.
    const inside = flashes.find(
      (x) => f > x.t * FPS + 1 && f <= (x.t + x.length) * FPS + 3,
    );
    if (inside) {
      const start = Math.round(inside.t * FPS);
      if (!cuts.length || start - cuts.at(-1) > 3) cuts.push(start);
      continue;
    }
    if (cuts.length && f - cuts.at(-1) < 3) continue;
    cuts.push(f);
  }

  // Greys miss a scene that only changes its colours, and one that another pushes out.
  const apart = Array.from({ length: n }, (_, f) =>
    f < 3 || f > n - 4 ? 0 : colour(f - 3, f + 3),
  );
  for (let f = 5; f < n - 4; f++) {
    if (flashing(f) || cuts.some((c) => Math.abs(c - f) <= 8)) continue;
    const here = colour(f - 1, f);
    const usual = median(
      [-4, -3, -2, -1, 1, 2, 3].map((k) => colour(f + k - 1, f + k)),
    );
    const jumps = here > 0.2 && here > usual * 4;
    const pushed =
      apart[f] > 0.6 &&
      apart[f] >= Math.max(...apart.slice(Math.max(0, f - 6), f + 7)) &&
      resembles(frames[f - 3], frames[f + 3]) < 0.25;
    if (jumps || pushed) cuts.push(f);
  }
  cuts.sort((a, b) => a - b);

  // Inside a whip every frame differs from the last. Two cuts that close are one.
  for (let i = cuts.length - 1; i > 0; i--)
    if (
      cuts[i] - cuts[i - 1] <= 4 ||
      (cuts[i] - cuts[i - 1] <= 8 &&
        Math.min(...change.slice(cuts[i - 1], cuts[i] + 1)) > 12)
    )
      cuts.splice(i - 1, 2, Math.round((cuts[i] + cuts[i - 1]) / 2));

  const heard = sound(ff, video);
  const beat = heard?.beat;
  const onBeat = (t) => {
    if (!beat) return null;
    const k = ((t - beat.first) * beat.bpm) / 60;
    return k;
  };
  const edges = [0, ...cuts, n];
  const shots = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const [from, to] = [edges[i], edges[i + 1]];
    const path = [[0, 1, 0, 0, 0]];
    // Measured from an anchor some frames back: a slow move is half a pixel a frame, which
    // drowns in noise, but many pixels from further away.
    let anchor = from;
    let base = { zoom: 1, x: 0, y: 0, turn: 0 };
    let now = base;
    const poses = [now];
    let drift = { zoom: 1, x: 0, y: 0, turn: 0 };
    let trusted = 0;
    const look = (f) => {
      const m = camera(shifts(frames[anchor], frames[f], w, h));
      return m && m.share > 0.45 ? m : null;
    };
    const add = (p, m) => ({
      zoom: p.zoom * m.zoom,
      turn: p.turn + m.turn,
      // In parts of the frame's width, as the viewer sees it.
      x: p.x * m.zoom + m.x / w,
      y: p.y * m.zoom + m.y / w,
    });
    for (let f = from + 1; f < to; f++) {
      const before = now;
      let m = flashing(f) ? null : look(f);
      if (!m && !flashing(f) && anchor < f - 1) {
        // The anchor is out of sight by now: go on from the frame before.
        [anchor, base] = [f - 1, before];
        m = look(f);
      }
      if (m) {
        trusted++;
        now = add(base, m);
        drift = {
          zoom: now.zoom / before.zoom,
          x: now.x - before.x,
          y: now.y - before.y,
          turn: now.turn - before.turn,
        };
        if (m.far > REACH * 0.5 || f - anchor >= 10) [anchor, base] = [f, now];
      } else {
        if (flashing(f))
          // Carried on through a flash, not through a picture that changes by itself.
          now = {
            zoom: now.zoom * drift.zoom,
            x: now.x + drift.x,
            y: now.y + drift.y,
            turn: now.turn + drift.turn,
          };
        if (change[f] < 0.25) trusted++;
        [anchor, base] = [f, now];
      }
      poses.push(now);
      path.push([
        (f - from) / FPS,
        now.zoom,
        now.x,
        now.y,
        (now.turn * 180) / Math.PI,
      ]);
    }
    // Trembling is what is left after the smooth path: small, quick and in both directions.
    let shake = 0;
    for (let k = 2; k < path.length - 2; k++) {
      const off = [2, 3].map(
        (c) =>
          path[k][c] -
          (path[k - 2][c] + path[k - 1][c] + path[k + 1][c] + path[k + 2][c]) /
            4,
      );
      shake += Math.hypot(...off);
    }
    shake = path.length > 5 ? shake / (path.length - 4) : 0;
    const move = median(change.slice(from + 1, to));
    shots.push({
      from: round(from / FPS),
      to: round(to / FPS),
      ...(beat && { beat: round(onBeat(from / FPS), 2) }),
      // What the camera does, if anything does. Otherwise things move by themselves.
      sure: round(to - from > 1 ? trusted / (to - from - 1) : 0, 2),
      busy: round(move, 1),
      light: round(median(light.slice(from, to)) / 255, 2),
      ...(shake > 0.0012 && { shake: round(shake, 4) }),
      layers: layers(frames, w, h, from, to, flashing, poses),
      camera: simple(path, [0.012, 0.006, 0.006, 0.4]).map((p) =>
        p.map((v) => round(v, 4)),
      ),
    });
  }

  // How a shot comes in, from what surrounds the cut.
  shots.forEach((s, i) => {
    if (!i) return;
    const f = cuts[i - 1];
    const flash = flashes.some((x) => Math.abs(x.t * FPS - f) <= 4);
    const soft = median(sharp.slice(Math.max(0, f - 12), Math.max(1, f - 4)));
    const smear =
      Math.min(...sharp.slice(Math.max(0, f - 4), f + 3)) < soft * 0.6 &&
      change.slice(Math.max(1, f - 4), f + 5).filter((c) => c > 12).length >= 3;
    s.in = flash ? "flash" : smear ? "whip" : "cut";
  });

  const hits = heard?.hits ?? [];
  const near = (t) =>
    hits.reduce((b, x) => (Math.abs(x.t - t) < Math.abs(b) ? t - x.t : b), 9);
  const gaps = cuts.map((f) => near(f / FPS));
  const lengths = shots.map((s) => s.to - s.from);
  return {
    version: 1,
    seconds: round(n / FPS),
    size,
    ...(beat && { music: beat }),
    summary: {
      shots: shots.length,
      median_shot: round(median(lengths), 2),
      shortest_shot: round(Math.min(...lengths), 2),
      cuts_on_sound: gaps.length
        ? round(gaps.filter((g) => Math.abs(g) <= 0.07).length / gaps.length, 2)
        : null,
      flashes: flashes.length,
      layers: shots.reduce((n, s) => n + s.layers.length, 0),
      moving_camera: round(
        shots
          .filter(
            (s) =>
              s.sure > 0.5 &&
              s.camera.some(
                (p) =>
                  Math.abs(Math.log(p[1])) > 0.03 ||
                  Math.hypot(p[2], p[3]) > 0.03,
              ),
          )
          .reduce((a, s) => a + s.to - s.from, 0) /
          (n / FPS),
        2,
      ),
    },
    shots,
    flashes,
    hits,
  };
}

/** The beat of a song and how long it is. */
export function listen(ff, file) {
  const heard = sound(ff, file);
  return (
    heard && {
      beat: heard.beat,
      seconds: heard.rise.length / 100,
      hits: heard.hits,
    }
  );
}
