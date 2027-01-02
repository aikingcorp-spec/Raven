// Plays the score of an edit (see film learn) with other pictures. Everything here is yours to
// change: swap pictures, hold a shot longer, write over it, or break out of the score.

/** Value of a camera path [[t, zoom, x, y, turn], …] at t, smooth between its points. */
function pathAt(path, t) {
  let i = 1;
  while (i < path.length - 1 && path[i][0] < t) i++;
  const [a, b] = [path[i - 1], path[i] ?? path[i - 1]];
  const k = clamp((t - a[0]) / (b[0] - a[0] || 1));
  return a.map((v, n) => (n === 1 ? v * (b[1] / v) ** k : mix(v, b[n], k)));
}

/** How a shot shows its picture: room for the whole camera path, so that no edge comes into view. */
function plan(shot, picture, W = 1920, H = 1080) {
  const [pw, ph] = [picture.width, picture.height];
  const cover = Math.max(W / pw, H / ph);
  let path = shot.camera;
  const length = shot.to - shot.from;
  const reach = Math.max(
    ...path.map((p) =>
      Math.max(Math.abs(Math.log(p[1])), Math.hypot(p[2], p[3])),
    ),
  );
  // Where things moved by themselves there is no camera to copy: a push that fits the energy.
  if (shot.sure < 0.5 || (reach < 0.01 && length > 0.4))
    path = [
      [0, 1, 0, 0, 0],
      [length, 1 + Math.min(0.16, 0.03 + (shot.busy || 1) * 0.012), 0, 0, 0],
    ];
  const low = Math.min(...path.map((p) => p[1]));
  const high = Math.max(...path.map((p) => p[1]));
  // More than four times larger shows pixels, not pictures.
  const squeeze = Math.min(
    1,
    Math.log(3.2) / Math.log(Math.max(1.0001, high / low)),
  );
  const zooms = path.map((p) => 1.03 * (p[1] / low) ** squeeze);
  const spare = (z) => [
    (pw * cover * z - W) / 2 / W,
    (ph * cover * z - H) / 2 / W,
  ];
  const xs = path.map((p) => p[2]);
  const ys = path.map((p) => p[3]);
  const middle = (v) => (Math.min(...v) + Math.max(...v)) / 2;
  const [mx, my] = [middle(xs), middle(ys)];
  // A long slide may come closer to win room, and what still does not fit gets shorter.
  const wide = Math.max(...xs.map((v) => Math.abs(v - mx)));
  const tall = Math.max(...ys.map((v) => Math.abs(v - my)));
  const roomy = Math.min(1.3, 1 + 2 * Math.max(wide, tall) * 0.9);
  const keep = Math.min(
    1,
    ...path.flatMap((p, i) => {
      const [sx, sy] = spare(zooms[i] * roomy);
      return [
        sx / (Math.abs(p[2] - mx) || 1e-9),
        sy / (Math.abs(p[3] - my) || 1e-9),
      ];
    }),
  );
  const turned = Math.max(...path.map((p) => Math.abs(p[4])));
  const calm = turned > 6 ? 6 / turned : 1;
  const lean = 1 + Math.min(6, turned) * 0.022;
  return {
    cover: cover * roomy * lean,
    path: path.map((p, i) => [
      p[0],
      zooms[i],
      (p[2] - mx) * keep,
      (p[3] - my) * keep,
      p[4] * calm,
    ]),
  };
}

const sized = new Map();
function ready(picture, scale) {
  const k = Math.min(1, Math.ceil(scale * 8) / 8);
  const key = picture;
  const old = sized.get(key);
  if (old && old.k >= k && old.k < k * 1.6) return old.canvas;
  const canvas = layer(
    null,
    Math.round(picture.width * k),
    Math.round(picture.height * k),
  );
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(picture, 0, 0, canvas.width, canvas.height);
  sized.set(key, { k, canvas });
  return canvas;
}

/** One shot at t seconds after its start. look at [x, y] of the picture, 0 to 1. */
function shoot(
  g,
  shot,
  { picture, cut, look: seen },
  t,
  { look = seen ?? [0.5, 0.5], behind, W = 1920, H = 1080 } = {},
) {
  const view = (shot.view ??= plan(shot, picture, W, H));
  // Scaled once to the largest size this shot needs: small steps from there are quick and clean.
  view.sharp ??= ready(
    picture,
    view.cover * Math.max(...view.path.map((p) => p[1])),
  );
  const [, zoom, x, y, turn] = pathAt(view.path, t);
  // Never quite still: a held photo looks like a mistake.
  const s = view.cover * zoom * (1 + 0.014 * t);
  const shake = (shot.shake ?? 0) * 2.2 * W;
  const room = [(picture.width * s - W) / 2, (picture.height * s - H) / 2];
  const aim = look.map((v, i) => {
    // The head a little above the middle.
    const want =
      (0.5 - v) * [picture.width, picture.height][i] * s -
      (i && seen ? H * 0.08 : 0);
    return Math.max(-room[i], Math.min(room[i], want));
  });
  const at = [x, y].map((v, i) =>
    Math.max(
      -room[i],
      Math.min(room[i], v * W + aim[i] + shake * noise(t * 14, i + 1)),
    ),
  );
  g.save();
  g.translate(W / 2 + at[0], H / 2 + at[1]);
  g.rotate((turn * Math.PI) / 180);
  g.scale(s, s);
  g.drawImage(
    view.sharp,
    -picture.width / 2,
    -picture.height / 2,
    picture.width,
    picture.height,
  );
  behind?.(g, t);
  if (cut) {
    // The person stands in front: nearer things grow faster when the camera comes closer.
    const near =
      1.012 +
      0.5 * Math.max(0, zoom / view.path[0][1] - 1) +
      0.03 * ramp(t, 0, 1.2);
    const foot = [(look[0] - 0.5) * picture.width, picture.height / 2];
    g.translate(...foot);
    g.scale(near, near);
    g.translate(-foot[0], -foot[1]);
    g.drawImage(
      cut,
      -picture.width / 2,
      -picture.height / 2,
      picture.width,
      picture.height,
    );
  }
  g.restore();
}

/** A picture as a card, or its person without a card, in a box [left, top, width, height]. */
function card(
  g,
  one,
  [x, y, w, h],
  p,
  { bare = false, tilt = 0, radius = 28 } = {},
) {
  if (p <= 0) return;
  const { picture, cut, look = [0.5, 0.5] } = one;
  const art = bare && cut ? cut : picture;
  g.save();
  g.translate(x + w / 2, y + h / 2);
  g.rotate((tilt * Math.PI) / 180);
  g.scale(p, p);
  const s =
    Math.max(w / art.width, h / art.height) * (bare && cut ? 1.1 : 1.04);
  const small = ready(art, s);
  const [aw, ah] = [art.width * s, art.height * s];
  const fit = (v, size, room) =>
    Math.max(room / 2 - size, Math.min(-room / 2, -v * size));
  const foot = bare && cut;
  const [ox, oy0] = [
    fit(look[0], aw, w),
    fit(Math.min(1, look[1] + 0.08), ah, h),
  ];
  const oy = foot ? h / 2 - ah : oy0;
  if (!foot) {
    // A soft shadow as a few plain shapes: blurring one is the slowest thing a canvas does.
    for (let i = 4; i > 0; i--) {
      g.fillStyle = "rgba(0,0,0,.055)";
      g.beginPath();
      g.roundRect(
        -w / 2 - i * 5,
        -h / 2 - i * 3 + 12,
        w + i * 10,
        h + i * 9,
        radius + i * 5,
      );
      g.fill();
    }
    g.beginPath();
    g.roundRect(-w / 2, -h / 2, w, h, radius);
    g.clip();
  }
  g.drawImage(small, ox, oy, aw, ah);
  g.restore();
}

/** A shot that lives from things entering it: one large in the middle, the others around it. */
function collage(g, score, i, things, t, { W = 1920, H = 1080 } = {}) {
  const shot = score.shots[i];
  const view = (shot.stage ??= arrange(score, i, things.length, W, H));
  const dark = shot.light < 0.42;
  const hue = score.accent ?? 95;
  const b = g.createRadialGradient(
    W * 0.5,
    H * 0.42,
    0,
    W * 0.5,
    H * 0.5,
    W * 0.72,
  );
  b.addColorStop(0, dark ? `hsl(${hue} 22% 17%)` : `hsl(${hue} 60% 97%)`);
  b.addColorStop(1, dark ? `hsl(${hue} 30% 6%)` : `hsl(${hue} 62% 80%)`);
  g.fillStyle = b;
  g.fillRect(0, 0, W, H);
  const [, zoom, x, y, turn] = pathAt(view.path, t);
  g.save();
  g.translate(W / 2 + x * W, H / 2 + y * W);
  g.rotate((turn * Math.PI) / 180);
  g.scale(zoom * (1 + 0.016 * t), zoom * (1 + 0.016 * t));
  g.translate(-W / 2, -H / 2);
  const show = (c, n) => {
    const come = spring(t - c.t, { stiff: 210, damp: 17 });
    const go = c.end ? ramp(t, c.end, c.end + 0.22, ease.in) : 0;
    const p = come * (1 - go);
    if (p <= 0.001) return;
    const swim = c.depth * 9;
    const [l, top, w, h] = c.box;
    card(
      g,
      things[c.thing],
      [
        l + swim * noise(t * 0.7, n + 3),
        top + swim * noise(t * 0.6, n + 40),
        w,
        h,
      ],
      p,
      { bare: c.bare, tilt: c.tilt * (0.4 + 0.6 * p) },
    );
  };
  view.cards.filter((c) => !c.hero).forEach(show);
  view.cards.filter((c) => c.hero).forEach(show);
  g.restore();
}

/** Places for a collage: where the score saw something enter, kept apart and large enough to see. */
function arrange(score, i, count, W, H) {
  const shot = score.shots[i];
  const length = shot.to - shot.from;
  const enters = shot.layers.filter((l) => l.what === "enters");
  const path = shot.camera.map((p, _, all) => {
    const mid = all.reduce((s, v) => s + Math.log(v[1]), 0) / all.length;
    return [
      p[0],
      Math.exp(Math.max(-0.35, Math.min(0.35, (Math.log(p[1]) - mid) * 0.8))),
      Math.max(-0.12, Math.min(0.12, p[2])),
      Math.max(-0.1, Math.min(0.1, p[3])),
      Math.max(-4, Math.min(4, p[4])),
    ];
  });
  const first = i * 2 + 1;
  const cards = [
    {
      hero: true,
      bare: true,
      thing: i % count,
      t: -0.12,
      // Below the frame, so that the cut edge of a half figure never comes into view.
      box: [W * 0.28, H * 0.12, W * 0.44, H * 1.14],
      tilt: 0,
      depth: 0.4,
    },
  ];
  enters.forEach((l, n) => {
    const [bx, by, bw, bh] = l.box;
    const w = W * Math.max(0.17, Math.min(0.3, bw * 1.15));
    const h = H * Math.max(0.26, Math.min(0.5, bh * 1.2));
    // Around the one in the middle, on the side where it was seen.
    let [cx, cy] = [(bx + bw / 2) * W, (by + bh / 2) * H];
    if (Math.abs(cx - W / 2) < W * 0.27)
      cx = W / 2 + (cx < W / 2 || (cx === W / 2 && n % 2) ? -1 : 1) * W * 0.33;
    cx = Math.max(w * 0.42, Math.min(W - w * 0.42, cx));
    cy = Math.max(h * 0.45, Math.min(H - h * 0.45, cy));
    for (let round = 0; round < 24; round++) {
      const hit = cards.find(
        (c) =>
          !c.hero &&
          Math.abs(c.cx - cx) < (c.box[2] + w) * 0.44 &&
          Math.abs(c.cy - cy) < (c.box[3] + h) * 0.44,
      );
      if (!hit) break;
      cy += H * 0.09 * (cy < hit.cy ? -1 : 1) * (round > 11 ? -1 : 1);
      if (cy < h * 0.4 || cy > H - h * 0.4) {
        cy = H - cy;
        cx = W - cx;
      }
    }
    const leave = shot.layers.find(
      (o) =>
        o.what === "leaves" &&
        o.t > l.t + 0.5 &&
        Math.abs(o.box[0] - bx) < 0.2 &&
        Math.abs(o.box[1] - by) < 0.25,
    );
    cards.push({
      // Not the one that stands in the middle.
      thing: count > 1 ? (i + 1 + ((first + n) % (count - 1))) % count : 0,
      t: l.t,
      end: leave && leave.t < length - 0.2 ? leave.t : 0,
      cx,
      cy,
      box: [cx - w / 2, cy - h / 2, w, h],
      tilt: (hash(i * 7 + n) - 0.5) * 9,
      depth: 1 + hash(n + i) * 1.2,
    });
  });
  return { path, cards };
}

/** Shots that lived from things entering them, not from the camera. */
const isCollage = (s) => {
  const n = (s.layers ?? []).filter((l) => l.what === "enters").length;
  return s.collage ?? (n >= 3 || (n >= 2 && s.sure < 0.8));
};

/** The whole edit at second t. things are { picture, cut, look }: one for every shot, from the
 * start again when they run out. */
function playScore(g, score, things, t, options = {}) {
  const { W = 1920, H = 1080 } = options;
  const shots = score.shots;
  let i = shots.findIndex((s) => t < s.to);
  if (i < 0) i = shots.length - 1;
  const shot = shots[i];
  const pick = (k) => things[(shots[k].picture ?? k) % things.length];
  const own = (k) => ({ ...options, look: shots[k].look ?? pick(k).look });
  const play = (k, at) =>
    isCollage(shots[k])
      ? collage(g, score, k, things, at, options)
      : shoot(g, shots[k], pick(k), at, own(k));
  g.save();
  // A whip throws the old picture out and the new one in, in one movement across the cut.
  const WHIP = 0.14;
  const next = shots[i + 1];
  const leaving = next?.in === "whip" ? clamp(1 - (shot.to - t) / WHIP) : 0;
  const coming = shot.in === "whip" ? clamp(1 - (t - shot.from) / WHIP) : 0;
  const side = hash((leaving ? i + 1 : i) + 5) < 0.5 ? -1 : 1;
  if (leaving) g.translate(side * W * 0.55 * leaving ** 3, 0);
  if (coming) g.translate(-side * W * 0.55 * coming ** 3, 0);
  if (leaving || coming) {
    // Mirrored neighbours, so that no edge shows while it flies.
    for (const d of [-1, 1]) {
      g.save();
      g.translate(d * W, 0);
      g.translate(W / 2, 0);
      g.scale(-1, 1);
      g.translate(-W / 2, 0);
      play(i, t - shot.from);
      g.restore();
    }
  }
  play(i, t - shot.from);
  g.restore();
  for (const f of score.flashes) {
    const k = (t - f.t) / Math.max(0.1, f.length);
    if (k < -0.02 || k > 1) continue;
    g.save();
    g.globalAlpha = f.force * clamp(1 - k) ** 1.5;
    g.fillStyle = f.to === "black" ? "#000" : "#fff";
    g.fillRect(0, 0, W, H);
    g.restore();
  }
}

/** Fast stretches of a score, for window.__shutter. */
function fastMoments(score) {
  const out = [];
  for (const s of score.shots) {
    if (s.in === "whip") out.push([s.from - 0.14, s.from + 0.14]);
    s.camera.forEach((p, i) => {
      const q = s.camera[i - 1];
      if (!q || p[0] - q[0] < 0.03) return;
      const speed =
        (Math.abs(Math.log(p[1] / q[1])) * 0.5 +
          Math.hypot(p[2] - q[2], p[3] - q[3])) /
        (p[0] - q[0]);
      if (speed > 0.35) out.push([s.from + q[0], s.from + p[0]]);
    });
  }
  out.sort((a, b) => a[0] - b[0]);
  const joined = [];
  for (const [a, b] of out)
    if (joined.length && a <= joined.at(-1)[1] + 0.05)
      joined.at(-1)[1] = Math.max(b, joined.at(-1)[1]);
    else joined.push([Math.max(0, a), b]);
  return joined.map(([a, b]) => [
    Number(a.toFixed(3)),
    Number(b.toFixed(3)),
    12,
  ]);
}
