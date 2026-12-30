// Plain grey figures and a camera path, drawn on the CPU. A video model follows this clip for
// camera and timing; the look comes from other references. Metres, y is up.
import { spawn } from "node:child_process";
import { once } from "node:events";

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};
const SUN = unit([0.5, 0.9, 0.35]);
const NEAR = 0.1;

/** Smooth through every key, still outside them. */
function follow(keys, t, field) {
  const v = (k) =>
    [keys[Math.min(keys.length - 1, Math.max(0, k))][field]].flat();
  const i = keys.findLastIndex((k) => k.t <= t);
  if (i < 0) return v(0);
  if (i >= keys.length - 1) return v(i);
  const u = (t - keys[i].t) / (keys[i + 1].t - keys[i].t);
  const [a, b, c, d] = [v(i - 1), v(i), v(i + 1), v(i + 2)];
  return b.map(
    (p, k) =>
      p +
      0.5 *
        u *
        (c[k] -
          a[k] +
          u *
            (2 * a[k] -
              5 * p +
              4 * c[k] -
              d[k] +
              u * (3 * (p - c[k]) + d[k] - a[k]))),
  );
}

/** Rings of [radius, height] turned around the y axis. */
function turned(rings, sides = 14) {
  const at = ([r, y], s) => {
    const a = (s / sides) * 2 * Math.PI;
    return [r * Math.cos(a), y, r * Math.sin(a)];
  };
  return rings
    .slice(1)
    .flatMap((ring, i) =>
      Array.from({ length: sides }, (_, s) => [
        at(rings[i], s),
        at(ring, s),
        at(ring, s + 1),
        at(rings[i], s + 1),
      ]),
    );
}
function box([w, h, d], [x, y, z] = [0, 0, 0]) {
  const p = (i, j, k) => [x + (i - 0.5) * w, y + j * h, z + (k - 0.5) * d];
  return [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
  ];
}
const ball = (r, y) =>
  Array.from({ length: 8 }, (_, i) => {
    const a = (i / 7) * Math.PI;
    return [Math.max(0.001, r * Math.sin(a)), y - r * Math.cos(a)];
  });
const SHAPES = {
  // The small box on the head shows which way the person looks (+z).
  person: ([, h]) => [
    ...turned([
      [0.14, 0],
      [0.17, h * 0.5],
      [0.23, h * 0.78],
      [0.08, h * 0.85],
    ]),
    ...turned(ball(h * 0.075, h * 0.925)),
    ...box([0.05, 0.05, 0.08], [0, h * 0.9, h * 0.09]),
  ],
  box: (size) => box(size),
  cylinder: ([w, h]) =>
    turned([
      [0.001, 0],
      [w / 2, 0],
      [w / 2, h],
      [0.001, h],
    ]),
};
const SIZES = {
  person: [0.5, 1.7, 0.5],
  box: [1, 1, 1],
  cylinder: [0.5, 1, 0.5],
};

export function validate(block, what) {
  const bad = (t) => {
    throw Error(`${what}.block: ${t}`);
  };
  const vector = (v, n) =>
    Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  const times = (keys, name) => {
    if (!Array.isArray(keys) || !keys.length) bad(name + " needs keys");
    keys.forEach((k, i) => {
      k.t ??= i ? NaN : 0;
      if (!(k.t >= 0) || (i && k.t <= keys[i - 1].t))
        bad(name + ": t must rise from key to key");
    });
  };
  times(block.camera, "camera");
  for (const k of block.camera) {
    if (!vector(k.at, 3) || !vector(k.look, 3))
      bad("each camera key needs at [x, y, z] and look [x, y, z] in metres");
    k.fov ??= 40;
    if (!(k.fov > 5 && k.fov < 120)) bad("fov is 5 to 120 degrees");
  }
  for (const [i, o] of (block.things ?? []).entries()) {
    const name = `things[${i}]`;
    if (!SHAPES[o.is]) bad(`${name}.is is ${Object.keys(SHAPES).join(", ")}`);
    o.size ??= SIZES[o.is];
    if (!vector(o.size, 3)) bad(name + ".size is [width, height, depth]");
    o.path ??= [{ t: 0, at: o.at, turn: o.turn }];
    times(o.path, name + ".path");
    for (const k of o.path) {
      if (!vector(k.at, 3)) bad(name + " needs at [x, y, z]");
      k.turn ??= 0;
      if (!Number.isFinite(k.turn)) bad(name + ".turn is in degrees");
    }
  }
}

function paint(block, t, W, H, rgb, depth) {
  depth.fill(Infinity);
  const eye = follow(block.camera, t, "at");
  const ahead = unit(sub(follow(block.camera, t, "look"), eye));
  const right = unit(
    cross(ahead, Math.abs(ahead[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0]),
  );
  const up = cross(right, ahead);
  const lens =
    Math.min(W, H) /
    2 /
    Math.tan((follow(block.camera, t, "fov")[0] * Math.PI) / 360);
  // Floor and sky per pixel: a soft two-tone floor gives the eye something to measure movement by.
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [a, b] = [(x + 0.5 - W / 2) / lens, (H / 2 - y - 0.5) / lens];
      const ray = ahead.map((v, i) => v + right[i] * a + up[i] * b);
      let g = 205;
      const far = -eye[1] / ray[1];
      if (far > 0 && far < 60) {
        const tile =
          (Math.floor(eye[0] + ray[0] * far) +
            Math.floor(eye[2] + ray[2] * far)) &
          1;
        const fade = Math.min(1, far / 40);
        g = (tile ? 158 : 146) * (1 - fade) + 205 * fade;
        depth[y * W + x] = far;
      }
      rgb.fill(g, (y * W + x) * 3, (y * W + x) * 3 + 3);
    }
  for (const o of block.things ?? []) {
    const at = follow(o.path, t, "at");
    const a = (follow(o.path, t, "turn")[0] * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    for (const face of SHAPES[o.is](o.size)) {
      const world = face.map(([x, y, z]) => [
        at[0] + x * c + z * s,
        at[1] + y,
        at[2] - x * s + z * c,
      ]);
      const n = unit(cross(sub(world[1], world[0]), sub(world[2], world[0])));
      const g =
        70 +
        130 *
          (0.5 + 0.5 * Math.abs(dot(n, SUN))) *
          (o.is === "person" ? 1 : 0.8);
      const seen = world.map((p) => {
        const d = sub(p, eye);
        return [dot(d, right), dot(d, up), dot(d, ahead)];
      });
      // Cut at the lens, or things beside the camera turn inside out.
      const cut = seen.flatMap((p, i) => {
        const q = seen[(i + 1) % seen.length];
        const [u, v] = [p[2] - NEAR, q[2] - NEAR];
        const edge =
          u * v < 0 ? [p.map((m, k) => m + ((q[k] - m) * u) / (u - v))] : [];
        return u >= 0 ? [p, ...edge] : edge;
      });
      const flat = cut.map(([x, y, z]) => [
        W / 2 + (x / z) * lens,
        H / 2 - (y / z) * lens,
        1 / z,
      ]);
      for (let i = 2; i < flat.length; i++)
        triangle(flat[0], flat[i - 1], flat[i], g, W, H, rgb, depth);
    }
  }
}

function triangle(a, b, c, g, W, H, rgb, depth) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-6) return;
  const span = (i, most) => [
    Math.max(0, Math.floor(Math.min(a[i], b[i], c[i]))),
    Math.min(most - 1, Math.ceil(Math.max(a[i], b[i], c[i]))),
  ];
  const [[x0, x1], [y0, y1]] = [span(0, W), span(1, H)];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      const u = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
      const v = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
      const w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const z = 1 / (u * a[2] + v * b[2] + w * c[2]);
      const i = y * W + x;
      if (z >= depth[i]) continue;
      depth[i] = z;
      rgb.fill(g, i * 3, i * 3 + 3);
    }
}

/** `shots` is [{ block, seconds }]; they follow each other with hard cuts. */
export async function previs(shots, [width, height], out) {
  const fps = 24;
  const k = 480 / Math.min(width, height);
  const [W, H] = [width, height].map((v) => Math.round((v * k) / 2) * 2);
  const depth = new Float64Array(W * H);
  const raw = `-v error -y -f rawvideo -pix_fmt rgb24 -s ${W}x${H} -r ${fps} -i pipe:0`;
  const encode =
    "-c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -movflags +faststart";
  const ff = spawn("ffmpeg", [...raw.split(" "), ...encode.split(" "), out], {
    stdio: ["pipe", "ignore", "inherit"],
  });
  const ended = once(ff, "close");
  ff.stdin.on("error", () => {});
  for (const { block, seconds } of shots)
    for (let f = 0; f < Math.round(seconds * fps) && !ff.stdin.destroyed; f++) {
      const rgb = Buffer.alloc(W * H * 3);
      paint(block, f / fps, W, H, rgb, depth);
      if (!ff.stdin.write(rgb))
        await Promise.race([once(ff.stdin, "drain"), ended]);
    }
  ff.stdin.end();
  if ((await ended)[0] !== 0) throw Error("FFmpeg could not write " + out);
}
