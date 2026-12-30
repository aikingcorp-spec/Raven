// The set as numbers: metres on a floor plan, x to the right, y away from the reader, z up.
// Angles are degrees counter-clockwise from x. A camera is a pinhole on a 36 mm wide sensor.
export const SIZES = {
  // Metres of the scene that fill the height of the frame.
  "extreme-close": 0.32,
  close: 0.55,
  "medium-close": 0.85,
  medium: 1.15,
  cowboy: 1.5,
  full: 2.2,
  wide: 3.4,
};
export const ORDER = Object.keys(SIZES);
const LENS = {
  "extreme-close": 85,
  close: 65,
  "medium-close": 50,
  medium: 40,
  cowboy: 35,
  full: 32,
  wide: 26,
};
const rad = Math.PI / 180;
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const length = (v) => Math.hypot(...v);
export const heading = (from, to) =>
  Math.atan2(to[1] - from[1], to[0] - from[0]) / rad;
/** Difference between two headings, -180 to 180. */
export const turn = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;
export const along = (angle, d = 1) => [
  Math.cos(angle * rad) * d,
  Math.sin(angle * rad) * d,
];

/** Which side of the line a to b the point is on: 1 left, -1 right, 0 on it. */
export function side(a, b, p, slack = 0.12) {
  const [dx, dy] = sub(b, a);
  const off =
    (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / (Math.hypot(dx, dy) || 1);
  return Math.abs(off) < slack ? 0 : Math.sign(off);
}

/** Camera axes. `at` and `look` are [x, y, z]. */
export function camera(at, look, lens, aspect) {
  const f = sub(look, at);
  const n = length(f);
  const forward = f.map((v) => v / n);
  const flat = Math.hypot(forward[0], forward[1]) || 1;
  const right = [forward[1] / flat, -forward[0] / flat, 0];
  const up = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  return { at, look, lens, aspect, forward, right, up };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Screen place of a point: x and y from 0 to 1, and its distance. Behind the camera: null. */
export function project(cam, p) {
  const v = sub(p, cam.at);
  const depth = dot(v, cam.forward);
  if (depth < 0.05) return null;
  const k = cam.lens / 36 / depth;
  return {
    x: 0.5 + dot(v, cam.right) * k,
    y: 0.5 - dot(v, cam.up) * k * cam.aspect,
    depth,
    scale: k,
  };
}

/** Eye height, and where a standing or sitting body is in the way. */
export const stature = (person, state) => {
  const h = person.height ?? 1.65;
  return state.pose === "sitting" ? h * 0.76 : state.pose === "lying" ? 0.6 : h;
};

/** How a person looks from a camera: place, size, facing. */
export function seen(cam, person, state) {
  const top = stature(person, state);
  const head = project(cam, [...state.at, top - 0.12]);
  if (!head) return null;
  const chest = project(cam, [...state.at, top * 0.72]) ?? head;
  const facing = along(state.faces);
  // Positive: toward the right edge. Toward the camera when `toward` is positive.
  const across = facing[0] * cam.right[0] + facing[1] * cam.right[1];
  const toCam = sub(cam.at, [...state.at, top]);
  const d = Math.hypot(toCam[0], toCam[1]) || 1;
  const toward = (facing[0] * toCam[0] + facing[1] * toCam[1]) / d;
  const half = 0.24 * head.scale;
  return {
    x: head.x,
    y: head.y,
    chest,
    depth: head.depth,
    half,
    across,
    toward,
    visible:
      head.x > -half * 0.3 &&
      head.x < 1 + half * 0.3 &&
      head.y > -0.05 &&
      head.y < 1,
  };
}

/** A plain word for the direction a face points on screen. */
export function pointing({ across, toward }) {
  if (toward < -0.75) return "away";
  if (Math.abs(across) < 0.26) return toward > 0 ? "camera" : "away";
  return across > 0 ? "right" : "left";
}

const box = (thing) => {
  const [w, d, h] = thing.size ?? [0.5, 0.5, 0.8];
  const z = thing.lift ?? 0;
  return {
    min: [thing.at[0] - w / 2, thing.at[1] - d / 2, z],
    max: [thing.at[0] + w / 2, thing.at[1] + d / 2, z + h],
  };
};
export const corners = (thing) => {
  const { min, max } = box(thing);
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [
    i & 1 ? max[0] : min[0],
    i & 2 ? max[1] : min[1],
    i & 4 ? max[2] : min[2],
  ]);
};
export const center = (thing) => {
  const { min, max } = box(thing);
  return min.map((v, i) => (v + max[i]) / 2);
};
/** Does the straight line from a to b pass through the box? */
export function blocked(a, b, thing) {
  const { min, max } = box(thing);
  let [t0, t1] = [0, 1];
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-9) {
      if (a[i] < min[i] || a[i] > max[i]) return false;
      continue;
    }
    const [p, q] = [(min[i] - a[i]) / d, (max[i] - a[i]) / d];
    t0 = Math.max(t0, Math.min(p, q));
    t1 = Math.min(t1, Math.max(p, q));
  }
  return t0 < t1 && t0 < 0.97;
}
export const inside = (p, thing, slack = 0) => {
  const { min, max } = box(thing);
  return [0, 1].every((i) => p[i] > min[i] - slack && p[i] < max[i] + slack);
};

/**
 * Finds the camera for a shot. The writer names people, a size and a kind of angle; every other
 * number comes from here. Each candidate gets a cost and the cheapest one wins.
 */
export function place(shot, scene, story, previous) {
  const { people, place: room } = scene;
  const state = (n) => people[n];
  const body = (n) => story.people[n] ?? {};
  const on = shot.on;
  const [main, other] = on;
  const middle = [0, 1].map(
    (i) => on.reduce((s, n) => s + state(n).at[i], 0) / on.length,
  );
  const lens = shot.lens ?? LENS[shot.size];
  const aspect = story.aspectRatio;
  const top = Math.max(...on.map((n) => stature(body(n), state(n))));
  // Closer sizes keep the eyes near the upper third.
  const span = SIZES[shot.size];
  const aim = Math.max(span / 2 - 0.1, top - 0.12 - span * 0.17);
  let distance = (span * lens * aspect) / 36;
  if (on.length > 1 && shot.angle !== "over-shoulder") {
    // Everyone in the shot has to fit across it.
    const wide = Math.max(
      ...on.flatMap((a) =>
        on.map((b) => length(sub(state(a).at, state(b).at))),
      ),
    );
    distance = Math.max(distance, ((wide + 1.1) * lens) / 36);
  }
  const axis = scene.axis;
  const wanted = scene.side;
  const base = state(main).faces;
  const angles = {
    front: [12, -12, 25, -25],
    "three-quarter": [35, -35, 45, -45, 28, -28],
    profile: [85, -85, 75, -75],
    behind: [180, 160, -160],
    any: [30, -30, 45, -45, 15, -15, 60, -60, 85, -85, 110, -110],
  };
  const options = [];
  if (shot.camera_at)
    options.push({
      at: shot.camera_at.slice(0, 2),
      z: shot.camera_at[2],
      cost: 0,
    });
  else if (shot.angle === "over-shoulder") {
    const back = heading(state(main).at, state(other).at);
    const gap = length(sub(state(main).at, state(other).at));
    for (const a of [8, -8, 11, -11, 16, -16, 22, -22, 28, -28])
      for (const extra of [0.5, 0.6, 0.75, 1, 1.3])
        options.push({
          at: add(state(main).at, along(back + a, gap + extra)),
          cost: Math.abs(Math.abs(a) - 18) / 30,
        });
  } else {
    // Two people are seen across the line between them, one person from where they look.
    const lead =
      on.length > 1 ? heading(state(main).at, state(other).at) + 90 : base;
    const spread =
      on.length > 1
        ? [0, 180, 20, -20, 160, -160, 35, -35, 145, -145]
        : (angles[shot.angle] ?? angles.any);
    spread.forEach((a, i) => {
      for (const far of [1, 0.85, 1.15, 0.7, 0.55])
        options.push({
          at: add(middle, along(lead + a, distance * far)),
          far,
          cost: i * 0.05 + Math.abs(far - 1),
        });
    });
  }
  const height = { low: 0.5, eye: top - 0.12, high: top + 0.9 }[
    shot.height ?? "eye"
  ];
  const made = options.map((o) => {
    const z = o.z ?? Math.max(0.3, height);
    const target = shot.angle === "over-shoulder" ? state(main).at : middle;
    const d = length(sub([...o.at], target));
    // Over a shoulder the lens follows from the distance; elsewhere from the size.
    const used =
      shot.angle === "over-shoulder" || o.z !== undefined
        ? (shot.lens ?? Math.round(Math.min(85, (d * 36) / (span * aspect))))
        : (lens * d) / distance > lens * 1.4
          ? lens
          : Math.round(lens * (o.far ?? 1));
    let cam = camera([...o.at, z], [...target, aim], used, aspect);
    // Looking room: a face gets more space on the side it looks at, a listener's shoulder
    // fills the edge and the speaker takes the other two thirds.
    const first = seen(cam, body(main), state(main));
    let want = 0.5;
    if (shot.angle === "over-shoulder") {
      const back = project(cam, [...state(other).at, 1.4]);
      want = back && back.x < 0.5 ? 0.64 : 0.36;
    } else if (on.length === 1 && first)
      want = 0.5 - Math.max(-0.1, Math.min(0.1, first.across * 0.12));
    const shift = ((0.5 - want) * 36 * d) / used;
    cam = camera(
      cam.at,
      [target[0] + cam.right[0] * shift, target[1] + cam.right[1] * shift, aim],
      used,
      aspect,
    );
    let cost = o.cost;
    const why = [];
    const add_ = (n, text) => {
      cost += n;
      why.push(text);
    };
    if (axis && wanted) {
      const s = side(state(axis[0]).at, state(axis[1]).at, o.at);
      if (s !== wanted && !shot.cross) add_(100, "crosses the line");
    }
    if (room.size) {
      const [w, d2] = room.size;
      const [x, y] = o.at;
      // A set may lose a wall. That is dearer than staying inside.
      const out = Math.max(0, -x, x - w, -y, y - d2);
      if (out > 0) add_(1 + out, "stands behind a wall");
    }
    for (const [name, thing] of Object.entries(room.things ?? {})) {
      if (
        inside(o.at, thing, 0.15) &&
        z < (thing.lift ?? 0) + (thing.size?.[2] ?? 0.8)
      )
        add_(60, "stands inside " + name);
      for (const n of on) {
        const eye = [...state(n).at, stature(body(n), state(n)) - 0.12];
        if (blocked(cam.at, eye, thing)) add_(25, name + " hides " + n);
      }
    }
    const views = Object.fromEntries(
      Object.keys(people).map((n) => [n, seen(cam, body(n), people[n])]),
    );
    for (const n of on)
      if (!views[n]?.visible) add_(40, n + " is out of frame");
    for (const n of Object.keys(people)) {
      if (on.includes(n)) continue;
      const v = views[n];
      if (
        v &&
        v.x > -v.half * 1.6 &&
        v.x < 1 + v.half * 1.6 &&
        (v.x < v.half || v.x > 1 - v.half)
      )
        add_(3, n + " is cut by the edge");
      if (v?.visible && on.some((m) => views[m] && v.depth < views[m].depth))
        add_(6, n + " stands in front");
      else if (
        v?.visible &&
        on.length === 1 &&
        shot.size !== "wide" &&
        shot.size !== "full"
      )
        add_(0.6, n + " is in the background");
    }
    if (shot.angle === "over-shoulder" && views[other]?.visible) {
      const edge = Math.min(views[other].x, 1 - views[other].x);
      // The shoulder should frame the picture, not fill it.
      cost +=
        Math.abs(edge - 0.1) * 3 + Math.max(0, views[other].half - 0.2) * 4;
    }
    if (previous?.on[0] === main && previous.scene === scene.index) {
      const change = Math.abs(
        turn(
          heading(state(main).at, previous.cam.at),
          heading(state(main).at, o.at),
        ),
      );
      const step = Math.abs(
        ORDER.indexOf(previous.size) - ORDER.indexOf(shot.size),
      );
      if (change < 30 && step < 2) add_(8, "looks like a jump");
    }
    return { cam, views, cost, why };
  });
  return made.sort((a, b) => a.cost - b.cost)[0];
}

export const WALLS = ["north", "east", "south", "west"];
/** The wall in the middle of a view: north is far (large y), east is right (large x). */
export function wallBehind(cam, size = [8, 8]) {
  const [w, d] = size;
  const [x, y] = cam.at;
  const [dx, dy] = cam.forward;
  const hits = [
    ["north", dy > 0 ? (d - y) / dy : Infinity],
    ["east", dx > 0 ? (w - x) / dx : Infinity],
    ["south", dy < 0 ? -y / dy : Infinity],
    ["west", dx < 0 ? -x / dx : Infinity],
  ].filter(([, t]) => t > 0);
  return hits.sort((a, b) => a[1] - b[1])[0]?.[0];
}
/** A camera that shows one wall of the empty room. */
export function facing(wall, size = [8, 8], aspect = 16 / 9) {
  const [w, d] = size;
  const mid = [w / 2, d / 2];
  const [at, to] = {
    north: [
      [mid[0], 0.1],
      [mid[0], d],
    ],
    south: [
      [mid[0], d - 0.1],
      [mid[0], 0],
    ],
    east: [
      [0.1, mid[1]],
      [w, mid[1]],
    ],
    west: [
      [w - 0.1, mid[1]],
      [0, mid[1]],
    ],
  }[wall];
  return camera([...at, 1.5], [...to, 1.3], 24, aspect);
}
