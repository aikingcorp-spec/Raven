// A look is a whole art direction for one speaker: background, framing, lettering and colour.
// Everything is drawn from data, so the same clip can be tried in every look.
import { FACES, lines, svg, width, write } from "./type.mjs";

const mix = (a, b, k) =>
  "#" +
  [1, 3, 5]
    .map((i) =>
      Math.round(
        parseInt(a.slice(i, i + 2), 16) * (1 - k) +
          parseInt(b.slice(i, i + 2), 16) * k,
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

/**
 * `room`: how tall the speaker's picture stands, as a part of the frame; null fills it.
 * `ground`: what is behind the speaker. `tone` colours the real room from dark to light.
 * `behind`: large words between the speaker and the ground. `card`: where cutaways sit.
 */
export const LOOKS = {
  poster: {
    about:
      "Huge words stand behind the speaker's head, the room falls into the dark. Strong claims, sport, sales.",
    accent: "#ffe14d",
    room: 0.74,
    ground: "room",
    tone: () => ["#07090d", "#59657a"],
    panel: { fill: "#07090d", ink: "#ffffff", face: "tall" },
    captions: "tall",
    at: 0.8,
    behind: { face: "tall", fill: (a) => a, wide: 0.96, tall: 0.24 },
    hook: "behind",
    grade: { contrast: 1.1, colour: 1.05 },
    broll: "punch",
  },
  paper: {
    about:
      "The speaker is cut out like a sticker on coloured paper. Tips, food, education, playful brands.",
    accent: "#ff5a36",
    room: 0.68,
    ground: "art",
    art: paper,
    outline: { px: 0.011, fill: [255, 255, 255] },
    shadow: { x: 0.012, y: 0.016, soft: 0.012, strength: 0.3 },
    panel: { fill: "#ffffff", ink: "#17130f", face: "bold" },
    captions: "label",
    at: 0.83,
    behind: { face: "tall", fill: () => "#ffffff", wide: 0.9, tall: 0.2 },
    hook: "behind",
    grade: { contrast: 1.06, colour: 1.12 },
    card: { x: 0.08, y: 0.2, w: 0.84, h: 0.48, r: 0.012, border: 0.018 },
  },
  magazine: {
    about:
      "A cream page with a serif title; the head rises out of the photograph. Experts, health, books, luxury.",
    accent: "#9f3a22",
    room: 0.5,
    ground: "art",
    art: page,
    window: { x: 0.075, y: 0.385, w: 0.85, h: 0.4, r: 0.02 },
    panel: { fill: "#f4eee2", ink: "#1d1a16", face: "serif" },
    captions: "ink",
    at: 0.865,
    behind: { face: "serif", fill: (a) => a, wide: 0.8, tall: 0.1 },
    hook: "title",
    grade: { contrast: 0.98, colour: 0.9 },
    card: { x: 0.075, y: 0.385, w: 0.85, h: 0.4, r: 0.02 },
  },
  cinema: {
    about:
      "The room melts into soft focus, quiet serif lines. Personal stories, interviews, founders.",
    accent: "#e8c48a",
    room: 0.84,
    ground: "blur",
    tone: null,
    panel: { fill: "#12100d", ink: "#f6ead6", face: "italic" },
    captions: "serif",
    at: 0.76,
    behind: { face: "italic", fill: () => "#f6ead6", wide: 0.86, tall: 0.075 },
    hook: "behind",
    grade: { contrast: 1.04, colour: 0.86, warm: 5 },
    shade: 0.55,
    broll: "film",
  },
  glow: {
    about:
      "Night colours, a ring of light and a bright edge around the speaker. Technology, finance, music.",
    accent: "#6d7bff",
    room: 0.72,
    ground: "room",
    tone: (a) => ["#04050b", mix(a, "#0a0c18", 0.62)],
    ring: true,
    rim: { px: 0.02, strength: 0.95 },
    panel: { fill: "#0a0c18", ink: "#ffffff", face: "bold" },
    captions: "bright",
    at: 0.8,
    behind: { face: "bold", fill: () => "#ffffff", wide: 0.88, tall: 0.12 },
    hook: "behind",
    grade: { contrast: 1.08, colour: 0.95 },
    shade: 0.6,
    broll: "cool",
  },
  studio: {
    about:
      "A clean coloured studio with a soft disc behind the speaker. Brands, product tips, tutorials.",
    accent: "#2f6bff",
    room: 0.68,
    ground: "art",
    art: studio,
    shadow: { x: 0.0, y: 0.014, soft: 0.03, strength: 0.22 },
    panel: { fill: "#ffffff", ink: "#0b1020", face: "bold" },
    captions: "card",
    at: 0.84,
    behind: {
      face: "bold",
      fill: (a) => mix(a, "#0b1020", 0.35),
      wide: 0.86,
      tall: 0.12,
    },
    hook: "behind",
    grade: { contrast: 1.03, colour: 1.05 },
    card: { x: 0.07, y: 0.2, w: 0.86, h: 0.46, r: 0.035 },
  },
};

function paper(W, H, accent) {
  const u = W / 1080;
  const deep = mix(accent, "#000000", 0.13);
  const dots = [];
  // Print dots fade out toward the middle.
  for (let y = 0; y < H; y += 34 * u)
    for (let x = ((y / (34 * u)) % 2) * 17 * u; x < W; x += 34 * u) {
      const r = 9 * u * Math.max(0, Math.abs(y / H - 0.42) * 2.1 - 0.35);
      if (r > 0.7)
        dots.push(
          `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"/>`,
        );
    }
  return svg(
    W,
    H,
    `<rect width="${W}" height="${H}" fill="${accent}"/><g fill="${deep}">${dots.join("")}</g>`,
  );
}

function page(W, H, accent, { hook, note }) {
  const u = W / 1080;
  const left = 0.075 * W;
  const size = 104 * u;
  let s = size;
  let rows = lines(hook.split(/\s+/), s, W * 0.85, FACES.serif);
  while (rows.length > 3 && s > size * 0.6)
    rows = lines(hook.split(/\s+/), (s *= 0.92), W * 0.85, FACES.serif);
  const top = 0.085 * H;
  return svg(
    W,
    H,
    `<rect width="${W}" height="${H}" fill="#f4eee2"/><rect x="${left}" y="${top - 46 * u}" width="${W * 0.85}" height="${2 * u}" fill="#1d1a16"/>` +
      write(note ?? "", left, top + 4 * u, 26 * u, accent, "", FACES.medium) +
      rows
        .map((r, i) =>
          write(
            r.join(" "),
            left,
            top + s * (1.12 + i * 1.12) + 14 * u,
            s,
            "#1d1a16",
            "",
            FACES.serif,
          ),
        )
        .join(""),
  );
}

function studio(W, H, accent) {
  return svg(
    W,
    H,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(accent, "#ffffff", 0.9)}"/><stop offset="1" stop-color="${mix(accent, "#ffffff", 0.66)}"/></linearGradient><linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(accent, "#ffffff", 0.25)}"/><stop offset="1" stop-color="${accent}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/><circle cx="${W / 2}" cy="${H * 0.57}" r="${W * 0.42}" fill="url(#d)"/>`,
  );
}

export const ring = (W, accent) =>
  svg(
    W,
    W,
    `<defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${W * 0.022}"/></filter></defs>` +
      `<circle cx="${W / 2}" cy="${W / 2}" r="${W * 0.36}" fill="none" stroke="${accent}" stroke-width="${W * 0.03}" filter="url(#b)"/>` +
      `<circle cx="${W / 2}" cy="${W / 2}" r="${W * 0.36}" fill="none" stroke="${mix(accent, "#ffffff", 0.6)}" stroke-width="${W * 0.008}"/>`,
  );

/** Large words for the space behind the head: as wide as the look allows, in up to three rows. */
export function large(text, look, W, H, accent) {
  const b = look.behind;
  const face = FACES[b.face];
  const caps = b.face !== "serif" && b.face !== "italic";
  const words = (caps ? text.toLocaleUpperCase("vi") : text)
    .trim()
    .split(/\s+/);
  let best = null;
  for (let n = 1; n <= Math.min(3, words.length); n++) {
    let rows = null;
    for (let s = H * b.tall; s > H * 0.02; s *= 0.96) {
      const r = lines(words, s, W * b.wide, face);
      if (
        r.length <= n &&
        r.every((v) => width(v.join(" "), s, face) <= W * b.wide) &&
        r.length * s * face.lead <= H * 0.3
      ) {
        rows = [r, s];
        break;
      }
    }
    // One wide row reads best: the head hides the middle of a second one.
    if (rows && (!best || (best[1] < H * 0.06 && rows[1] > best[1] * 1.45)))
      best = rows;
  }
  const [rows, s] = best ?? [[words], H * 0.02];
  const h = Math.ceil(s * face.lead * (rows.length + 0.35));
  const fill = b.fill(accent);
  const last = width(rows.at(-1).join(" "), s, face);
  return {
    w: W,
    h,
    // From the top of the picture to where the head may begin: a wide row can lose its middle.
    foot:
      s *
      (face.up + (rows.length - 1) * face.lead - (last > W * 0.72 ? 0.3 : 0.1)),
    air: s * 0.1,
    svg: svg(
      W,
      h,
      rows
        .map((r, i) => {
          const t = r.join(" ");
          return write(
            t,
            (W - width(t, s, face)) / 2,
            s * (face.up + i * face.lead),
            s,
            fill,
            "",
            face,
          );
        })
        .join(""),
    ),
  };
}
