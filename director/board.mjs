// Grey layout pictures from the solved cameras. No browser and no model is involved.
import { add, along, corners, project, stature, sub } from "./world.mjs";

const TINTS = [
  "#d08a5b",
  "#5b8fd0",
  "#6fae72",
  "#b77fc4",
  "#c9b04f",
  "#5fb3b3",
];
const NEAR = 0.12;
const f = (v) => v.toFixed(1);

/** Cuts a polygon at the lens so that things beside the camera do not turn inside out. */
function clip(cam, points) {
  const depth = (p) =>
    sub(p, cam.at).reduce((s, v, i) => s + v * cam.forward[i], 0) - NEAR;
  return points.flatMap((p, i) => {
    const q = points[(i + 1) % points.length];
    const [a, b] = [depth(p), depth(q)];
    const cut =
      a * b < 0 ? [p.map((v, k) => v + ((q[k] - v) * a) / (a - b))] : [];
    return a >= 0 ? [p, ...cut] : cut;
  });
}
function polygon(cam, points, w, h, style) {
  const flat = clip(cam, points)
    .map((p) => project(cam, p))
    .filter(Boolean);
  if (flat.length < 3) return "";
  return `<polygon points="${flat.map((p) => `${f(p.x * w)},${f(p.y * h)}`).join(" ")}" ${style}/>`;
}
const far = (cam, p) => Math.hypot(...sub(p, cam.at));

export function sketch(
  story,
  s,
  state = s.state,
  [w, h] = [1280, Math.round(1280 / story.aspectRatio)],
) {
  const { cam, room } = s;
  const [W, D] = room.size ?? [8, 8];
  const H = 2.8;
  const parts = [];
  const quad = (points, style) =>
    parts.push([1e6, polygon(cam, points, w, h, style)]);
  const wall = 'fill="#c9cbc9" stroke="#a9aba9" stroke-width="2"';
  const walls = [
    [
      [0, 0, 0],
      [W, 0, 0],
      [W, 0, H],
      [0, 0, H],
    ],
    [
      [W, 0, 0],
      [W, D, 0],
      [W, D, H],
      [W, 0, H],
    ],
    [
      [W, D, 0],
      [0, D, 0],
      [0, D, H],
      [W, D, H],
    ],
    [
      [0, D, 0],
      [0, 0, 0],
      [0, 0, H],
      [0, D, H],
    ],
  ];
  const [cx, cy] = cam.at;
  const open = [cy < 0, cx > W, cy > D, cx < 0];
  walls.forEach((p, i) => open[i] || quad(p, wall));
  quad(
    [
      [0, 0, 0],
      [W, 0, 0],
      [W, D, 0],
      [0, D, 0],
    ],
    'fill="#b3b5b2"',
  );
  for (let x = 0; x <= W; x++)
    quad(
      [
        [x, 0, 0],
        [x + 0.02, 0, 0],
        [x + 0.02, D, 0],
        [x, D, 0],
      ],
      'fill="#a4a6a3"',
    );
  for (let y = 0; y <= D; y++)
    quad(
      [
        [0, y, 0],
        [W, y, 0],
        [W, y + 0.02, 0],
        [0, y + 0.02, 0],
      ],
      'fill="#a4a6a3"',
    );
  for (const thing of Object.values(room.things ?? {})) {
    const c = corners(thing);
    const faces = [
      [0, 1, 5, 4, "#8f918f"],
      [2, 3, 7, 6, "#8f918f"],
      [0, 2, 6, 4, "#7f817f"],
      [1, 3, 7, 5, "#7f817f"],
      [4, 5, 7, 6, "#a0a2a0"],
    ];
    for (const [a, b, d, e, tint] of faces) {
      const p = [a, b, d, e].map((i) => c[i]);
      const mid = p.reduce(
        (m, q) =>
          add(
            m,
            q.map((v) => v / 4),
          ),
        [0, 0, 0],
      );
      parts.push([
        far(cam, mid),
        polygon(
          cam,
          p,
          w,
          h,
          `fill="${tint}" stroke="#6d6f6d" stroke-width="2"`,
        ),
      ]);
    }
  }
  Object.entries(state).forEach(([n, st], i) => {
    const top = stature(story.people[n], st);
    const head = project(cam, [...st.at, top - 0.12]);
    if (!head || head.depth < 0.25) return;
    const tint = TINTS[i % TINTS.length];
    const facing = along(st.faces);
    const across = [facing[1], -facing[0]];
    const at = (side, ahead, z) =>
      project(cam, [
        st.at[0] + across[0] * side + facing[0] * ahead,
        st.at[1] + across[1] * side + facing[1] * ahead,
        z,
      ]);
    const px = (p) => `${f(p.x * w)},${f(p.y * h)}`;
    const size = (m, p) => m * p.scale * w;
    const line = (a, b, m, color = tint) =>
      a && b
        ? `<line x1="${f(a.x * w)}" y1="${f(a.y * h)}" x2="${f(b.x * w)}" y2="${f(b.y * h)}" stroke="${color}" stroke-width="${f(size(m, a))}" stroke-linecap="round"/>`
        : "";
    const hip = top * (st.pose === "sitting" ? 0.42 : 0.52);
    const seat = st.pose === "sitting";
    const legs = [-0.1, 0.1].map((d) => {
      const [a, k, z] = [
        at(d, 0, hip),
        at(d, seat ? 0.42 : 0.03, seat ? hip : hip * 0.55),
        at(d, seat ? 0.42 : 0, 0.08),
      ];
      return line(a, k, 0.15) + line(k, z, 0.13);
    });
    const arms = ["left", "right"].map((side) => {
      const d = side === "right" ? 0.2 : -0.2;
      const holds = st.holds[side] ?? st.holds.both;
      const shoulder = at(d, 0, top * 0.81);
      const elbow = at(d * 1.15, holds ? 0.08 : 0, top * 0.62);
      const wrist = holds
        ? at(d * 0.75, 0.32, top * 0.64)
        : at(d * 1.15, 0.05, top * 0.47);
      return (
        line(shoulder, elbow, 0.1) +
        line(elbow, wrist, 0.09) +
        (holds && wrist
          ? `<circle cx="${f(wrist.x * w)}" cy="${f(wrist.y * h)}" r="${f(size(0.07, wrist))}" fill="#fff" stroke="#333" stroke-width="2"/>`
          : "")
      );
    });
    const torso = [
      at(-0.21, 0, top * 0.82),
      at(0.21, 0, top * 0.82),
      at(0.17, 0, hip),
      at(-0.17, 0, hip),
    ];
    const deep = [
      at(0, -0.11, top * 0.8),
      at(0, 0.11, top * 0.8),
      at(0, 0.1, hip),
      at(0, -0.1, hip),
    ];
    const body = [torso, deep]
      .filter((q) => q.every(Boolean))
      .map(
        (q) =>
          `<polygon points="${q.map(px).join(" ")}" fill="${tint}" stroke="${tint}" stroke-width="${f(size(0.07, head))}" stroke-linejoin="round"/>`,
      )
      .join("");
    const r = size(0.115, head);
    const [hx, hy] = [head.x * w, head.y * h];
    const v =
      s.views[n] && state === s.state
        ? s.views[n]
        : { across: 0, toward: 0, ...look(cam, st, top) };
    // Two eyes and a nose show where the head points; a plain back of the head shows none.
    const face =
      v.toward > -0.55
        ? [-0.042, 0.042]
            .map((d) => at(d, 0.1, top - 0.1))
            .filter(Boolean)
            .map(
              (e) =>
                `<circle cx="${f(e.x * w)}" cy="${f(e.y * h)}" r="${f(r * 0.13)}" fill="#222"/>`,
            )
            .join("") +
          (() => {
            const [a, b] = [at(0, 0.1, top - 0.125), at(0, 0.17, top - 0.15)];
            return a && b
              ? `<line x1="${f(a.x * w)}" y1="${f(a.y * h)}" x2="${f(b.x * w)}" y2="${f(b.y * h)}" stroke="#7a3b1c" stroke-width="${f(r * 0.22)}" stroke-linecap="round"/>`
              : "";
          })()
        : "";
    parts.push([
      head.depth,
      legs.join("") +
        body +
        arms.join("") +
        `<ellipse cx="${f(hx)}" cy="${f(hy)}" rx="${f(r * 0.86)}" ry="${f(r * 1.12)}" fill="${v.toward > -0.55 ? "#e6c3a2" : "#5a4638"}" stroke="#333" stroke-width="2"/>` +
        face,
    ]);
  });
  parts.sort((a, b) => b[0] - a[0]);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#d9dbd9"/>${parts.map((p) => p[1]).join("")}</svg>`;
}
function look(cam, st, top) {
  const facing = along(st.faces);
  const to = sub(cam.at, [...st.at, top]);
  return {
    across: facing[0] * cam.right[0] + facing[1] * cam.right[1],
    toward:
      (facing[0] * to[0] + facing[1] * to[1]) / (Math.hypot(to[0], to[1]) || 1),
  };
}

const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
/** The floor from above: people, things, the line between speakers and every camera. */
export function floorplan(story, shots, [w, h] = [900, 700]) {
  const { room, raw, axis, state } = shots[0];
  const all = [
    [0, 0],
    room.size ?? [8, 8],
    ...shots.map((s) => s.cam.at),
    ...shots.flatMap((s) => Object.values(s.afterwards).map((p) => p.at)),
  ];
  const [x0, x1] = [
    Math.min(...all.map((p) => p[0])) - 0.6,
    Math.max(...all.map((p) => p[0])) + 0.6,
  ];
  const [y0, y1] = [
    Math.min(...all.map((p) => p[1])) - 0.6,
    Math.max(...all.map((p) => p[1])) + 0.6,
  ];
  const k = Math.min(w / (x1 - x0), h / (y1 - y0));
  const X = (x) => f((x - x0) * k);
  const Y = (y) => f((y1 - y) * k);
  const text = (p, s, color = "#222", size = 17) =>
    `<text x="${X(p[0])}" y="${Y(p[1])}" font-family="Be Vietnam Pro" font-weight="700" font-size="${size}" fill="${color}" text-anchor="middle">${esc(s)}</text>`;
  const out = [
    `<rect x="${X(0)}" y="${Y(room.size?.[1] ?? 8)}" width="${f((room.size?.[0] ?? 8) * k)}" height="${f((room.size?.[1] ?? 8) * k)}" fill="#fff" stroke="#333" stroke-width="3"/>`,
  ];
  for (const [n, t] of Object.entries(room.things ?? {})) {
    const [a, b] = t.size ?? [0.5, 0.5];
    out.push(
      `<rect x="${X(t.at[0] - a / 2)}" y="${Y(t.at[1] + b / 2)}" width="${f(a * k)}" height="${f(b * k)}" fill="#ddd" stroke="#999"/>`,
      text(t.at, n, "#777", 14),
    );
  }
  if (axis) {
    const [a, b] = axis.map((n) => state[n].at);
    const d = sub(b, a);
    out.push(
      `<line x1="${X(a[0] - d[0])}" y1="${Y(a[1] - d[1])}" x2="${X(b[0] + d[0])}" y2="${Y(b[1] + d[1])}" stroke="#d33" stroke-width="2" stroke-dasharray="9 7"/>`,
    );
  }
  if (raw.light)
    out.push(
      `<circle cx="${X(Math.min(x1, Math.max(x0, raw.light.from[0])))}" cy="${Y(Math.min(y1, Math.max(y0, raw.light.from[1])))}" r="12" fill="#f5b301"/>`,
    );
  shots.forEach((s) => {
    const [a, b] = [
      s.cam.at,
      add(
        s.cam.at.slice(0, 2),
        s.cam.forward.slice(0, 2).map((v) => v * 0.6),
      ),
    ];
    out.push(
      `<line x1="${X(a[0])}" y1="${Y(a[1])}" x2="${X(b[0])}" y2="${Y(b[1])}" stroke="#1d5fd0" stroke-width="4"/><circle cx="${X(a[0])}" cy="${Y(a[1])}" r="9" fill="#1d5fd0"/>`,
      text([a[0], a[1] + 0.16], s.id, "#1d5fd0", 15),
    );
  });
  Object.entries(state).forEach(([n, p], i) => {
    const b = add(p.at, along(p.faces, 0.4));
    out.push(
      `<line x1="${X(p.at[0])}" y1="${Y(p.at[1])}" x2="${X(b[0])}" y2="${Y(b[1])}" stroke="#222" stroke-width="4"/><circle cx="${X(p.at[0])}" cy="${Y(p.at[1])}" r="15" fill="${TINTS[i % TINTS.length]}" stroke="#222" stroke-width="2"/>`,
      text([p.at[0], p.at[1] - 0.42], n),
    );
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#eef0ee"/>${out.join("")}</svg>`;
}
