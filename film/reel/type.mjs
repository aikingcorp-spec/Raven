// Measures and draws lettering from font files. No browser: raven turns the SVG into pictures.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** `lead`: row distance, `up`: first baseline, both in sizes; accents above capitals need the room. */
function face(
  path,
  family,
  { weight = 400, style = "normal", lead = 1.24, up = 1.2 } = {},
) {
  const file = fileURLToPath(new URL(path, import.meta.url));
  let open;
  const load = () => {
    if (open) return open;
    const font = readFileSync(file);
    const tables = {};
    for (let i = 0; i < font.readUInt16BE(4); i++) {
      const at = 12 + i * 16;
      tables[font.toString("latin1", at, at + 4)] = font.readUInt32BE(at + 8);
    }
    return (open = {
      font,
      hmtx: tables.hmtx,
      em: font.readUInt16BE(tables.head + 18),
      wide: font.readUInt16BE(tables.hhea + 34),
      glyphs: glyphs(font, tables.cmap),
    });
  };
  return {
    file,
    family,
    lead,
    up,
    attrs: `font-family="${family}" font-weight="${weight}"${style === "normal" ? "" : ` font-style="${style}"`}`,
    glyph: (code) => load().glyphs(code),
    advance(code) {
      const { font, hmtx, wide, em, glyphs } = load();
      return (
        font.readUInt16BE(hmtx + Math.min(glyphs(code), wide - 1) * 4) / em
      );
    },
  };
}
/** Character to glyph, from the plain Unicode map (format 4). */
function glyphs(font, cmap) {
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const at = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (font.readUInt16BE(at) !== 4) continue;
    const n = font.readUInt16BE(at + 6) / 2;
    const u = (k, j) =>
      font.readUInt16BE(at + 14 + k * n * 2 + (k ? 2 : 0) + j * 2);
    return (code) => {
      for (let j = 0; j < n; j++) {
        if (code > u(0, j)) continue;
        const start = u(1, j);
        if (code < start) return 0;
        const range = u(3, j);
        if (!range) return (code + u(2, j)) & 0xffff;
        const here = at + 14 + 3 * n * 2 + 2 + j * 2;
        const g = font.readUInt16BE(here + range + (code - start) * 2);
        return g && (g + u(2, j)) & 0xffff;
      }
      return 0;
    };
  }
  throw Error("a font has no Unicode map");
}
const more = "../assets/fonts/";
export const FACES = {
  bold: face("../../engine/assets/BeVietnamPro-Bold.ttf", "Be Vietnam Pro", {
    weight: 700,
  }),
  medium: face(
    "../../engine/assets/BeVietnamPro-Medium.ttf",
    "Be Vietnam Pro",
    { weight: 500 },
  ),
  tall: face(more + "Anton-Regular.ttf", "Anton", { lead: 1.36, up: 1.3 }),
  serif: face(more + "PlayfairDisplay.ttf", "Playfair Display"),
  italic: face(more + "PlayfairDisplay-Italic.ttf", "Playfair Display", {
    style: "italic",
  }),
};
/** Width of a text at a size, in the same units. */
export function width(text, size, face = FACES.bold) {
  let sum = 0;
  for (const c of text.normalize("NFC")) sum += face.advance(c.codePointAt(0));
  return sum * size;
}
export const known = (text) =>
  [...text.normalize("NFC")].every(
    (c) => /\s/.test(c) || FACES.bold.glyph(c.codePointAt(0)),
  );

const esc = (s) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150;
};
export const ink = (hex) => (light(hex) ? "#101012" : "#ffffff");
export const write = (s, x, y, size, fill, more = "", face = FACES.bold) =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${face.attrs} font-size="${size.toFixed(1)}" fill="${fill}" ${more}>${esc(s)}</text>`;
export const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** Breaks words into balanced lines no wider than max. */
export function lines(words, size, max, face = FACES.bold) {
  const fit = (limit) => {
    const out = [[]];
    for (const w of words) {
      const row = out.at(-1);
      if (row.length && width([...row, w].join(" "), size, face) > limit)
        out.push([w]);
      else row.push(w);
    }
    return out;
  };
  const count = fit(max).length;
  let [low, high] = [max * 0.35, max];
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (fit(mid).length === count) high = mid;
    else low = mid;
  }
  return fit(high);
}

// Outlines and the grown word need more room than plain text.
const gap = (size, style) => width(" ", size) * (style === "clean" ? 1 : 1.5);
/** One moment of a caption: which word is being said, in one of the styles. */
/** Caption styles that belong to the looks: a typeface, and how a word looks before, while and after it is said. */
const STYLES = {
  tall: {
    face: "tall",
    grow: 1.1,
    caps: true,
    now: (a) => a,
    idle: "#ffffff",
    shadow: 0.7,
  },
  serif: {
    face: "italic",
    grow: 1,
    now: () => "#ffffff",
    idle: "#ffffff",
    dim: 0.66,
    shadow: 0.75,
  },
  ink: { face: "serif", grow: 0.86, now: (a) => a, idle: "#1d1a16", dim: 0.42 },
  label: {
    face: "bold",
    grow: 0.82,
    now: (a) => a,
    idle: "#17130f",
    plate: "#ffffff",
  },
  bright: {
    face: "bold",
    grow: 0.92,
    now: () => "#ffffff",
    idle: "#ffffff",
    dim: 0.62,
    glow: true,
  },
  card: {
    face: "bold",
    grow: 0.72,
    now: (a) => a,
    idle: "#0b1020",
    plate: "#ffffff",
    round: true,
  },
};
export const CAPTIONS = ["box", "pop", "clean", "none", ...Object.keys(STYLES)];

function styled(words, active, { w, size, accent }, st) {
  const face = FACES[st.face];
  const s = size * st.grow;
  const shown = words.map((v) => (st.caps ? v.toLocaleUpperCase("vi") : v));
  const rows = lines(shown, s, w * 0.92, face);
  const lead = s * (st.plate && !st.round ? 1.5 : face.lead);
  const pad = s * 0.5;
  const h = Math.ceil(rows.length * lead + s * 0.9);
  const space = width(" ", s, face);
  const longest = Math.max(...rows.map((r) => width(r.join(" "), s, face)));
  const back = [];
  const front = [];
  if (st.round)
    back.push(
      `<rect x="${(w - longest) / 2 - pad}" y="${s * 0.08}" width="${longest + pad * 2}" height="${rows.length * lead + s * 0.55}" rx="${s * 0.42}" fill="${st.plate}"/>`,
    );
  let i = 0;
  rows.forEach((row, r) => {
    const long = width(row.join(" "), s, face);
    let x = (w - long) / 2;
    const y = s * face.up + r * lead + (st.plate ? s * 0.08 : 0);
    if (st.plate && !st.round)
      back.push(
        `<rect x="${x - s * 0.3}" y="${y - s * 1.02}" width="${long + s * 0.6}" height="${s * 1.42}" fill="${st.plate}"/>`,
      );
    for (const word of row) {
      const said = i <= active;
      front.push(
        write(
          word,
          x,
          y,
          s,
          i === active ? st.now(accent) : st.idle,
          said || !st.dim ? "" : `fill-opacity="${st.dim}"`,
          face,
        ),
      );
      x += width(word, s, face) + space;
      i++;
    }
  });
  const text = front.join("");
  const soft = st.shadow
    ? `<g filter="url(#s)" opacity="${st.shadow}">${text.replace(/fill="#[0-9a-f]{6}"/gi, 'fill="#000000"')}</g>`
    : st.glow
      ? `<g filter="url(#s)" opacity=".9">${text.replace(/fill="#[0-9a-f]{6}"/gi, `fill="${accent}"`)}</g>`
      : "";
  const defs = soft
    ? `<defs><filter id="s" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${s * (st.glow ? 0.2 : 0.11)}"/></filter></defs>`
    : "";
  return { h, svg: svg(w, h, defs + back.join("") + soft + text) };
}

export function caption(words, active, { w, size, style, accent }) {
  if (STYLES[style])
    return styled(words, active, { w, size, accent }, STYLES[style]);
  const caps = style !== "clean";
  const shown = words.map((v) => (caps ? v.toLocaleUpperCase("vi") : v));
  const rows = lines(shown, size, w * 0.86);
  const lead = size * 1.24;
  const h = Math.ceil(rows.length * lead + size * 0.7);
  const space = gap(size, style);
  const long = (row) =>
    row.reduce((t, v) => t + width(v, size), 0) + space * (row.length - 1);
  let i = 0;
  const under = [];
  const over = [];
  rows.forEach((row, r) => {
    let x = (w - long(row)) / 2;
    const y = size * 1.2 + r * lead;
    for (const word of row) {
      const own = width(word, size);
      const now = i === active;
      if (style === "box") {
        if (now)
          under.push(
            `<rect x="${(x - size * 0.16).toFixed(1)}" y="${(y - size * 0.95).toFixed(1)}" width="${(own + size * 0.32).toFixed(1)}" height="${(size * 1.24).toFixed(1)}" rx="${(size * 0.18).toFixed(1)}" fill="${accent}"/>`,
          );
        const fill = now ? ink(accent) : "#ffffff";
        if (!now)
          under.push(
            write(
              word,
              x,
              y,
              size,
              "none",
              `stroke="#000" stroke-width="${size * 0.2}" stroke-linejoin="round"`,
            ),
          );
        over.push(write(word, x, y, size, fill));
      } else if (style === "pop") {
        // The word being said grows a little around its own middle.
        const s = now ? size * 1.06 : size;
        const at = x - (width(word, s) - own) / 2;
        under.push(
          write(
            word,
            at,
            y,
            s,
            "none",
            `stroke="#000" stroke-width="${size * 0.24}" stroke-linejoin="round"`,
          ),
        );
        over.push(write(word, at, y, s, now ? accent : "#ffffff"));
      } else {
        under.push(
          write(
            word,
            x,
            y,
            size,
            "none",
            `stroke="#000" stroke-opacity=".55" stroke-width="${size * 0.14}" stroke-linejoin="round"`,
          ),
        );
        over.push(
          write(
            word,
            x,
            y,
            size,
            "#ffffff",
            now || i < active ? "" : 'fill-opacity=".62"',
          ),
        );
      }
      x += own + space;
      i++;
    }
  });
  return { h, svg: svg(w, h, under.join("") + over.join("")) };
}

/** A headline on solid rows, the usual opening of a reel. */
export function headline(text, { w, size, accent }) {
  const rows = lines(text.trim().split(/\s+/), size, w * 0.86).map((r) =>
    r.join(" "),
  );
  const lead = size * 1.42;
  const h = Math.ceil(rows.length * lead + size * 0.5);
  const body = rows.map((row, i) => {
    const own = width(row, size);
    const y = size * 0.2 + i * lead;
    return [
      `<rect x="${((w - own) / 2 - size * 0.34).toFixed(1)}" y="${y.toFixed(1)}" width="${(own + size * 0.68).toFixed(1)}" height="${(size * 1.46).toFixed(1)}" rx="${(size * 0.24).toFixed(1)}" fill="${accent}"/>`,
      write(row, (w - own) / 2, y + size * 1.08, size, ink(accent)),
    ];
  });
  return {
    h,
    svg: svg(
      w,
      h,
      body.map((b) => b[0]).join("") + body.map((b) => b[1]).join(""),
    ),
  };
}

/** The list that fills up while the speaker counts. */
export function points(list, shown, { w, size, accent, panel }) {
  const dark = panel?.fill ?? "#101012";
  const pale = panel?.ink ?? "#ffffff";
  const row = size * 1.75;
  const h = Math.ceil(row * list.length + size * 0.4);
  const body = list.map((text, i) => {
    const y = size * 0.2 + i * row;
    const on = i < shown;
    const now = i === shown - 1;
    let s = size;
    while (width(text, s) > w - size * 2.6) s *= 0.96;
    return `<rect x="0" y="${y.toFixed(1)}" width="${on ? w : size * 1.5}" height="${(size * 1.5).toFixed(1)}" rx="${(size * 0.36).toFixed(1)}" fill="${now ? accent : dark}" fill-opacity="${now || panel ? 1 : 0.78}"/>${write(String(i + 1), size * 0.75 - width(String(i + 1), size) / 2, y + size * 1.1, size, now ? ink(accent) : accent)}${on ? write(text, size * 1.8, y + size * 1.1, s, now ? ink(accent) : pale) : ""}`;
  });
  return { h, svg: svg(w, h, body.join("")) };
}

/** Last seconds: what to do next. */
export function closing(text, note, { w, size, accent, panel }) {
  const face = FACES[panel?.face ?? "bold"];
  const rows = lines(text.split(/\s+/), size, w * 0.8, face).map((r) =>
    r.join(" "),
  );
  const small = size * 0.62;
  const h = Math.ceil(
    rows.length * size * 1.25 + size * 1.2 + (note ? small * 2.3 : 0),
  );
  const body = [
    `<rect width="${w}" height="${h}" rx="${size * 0.5}" fill="${panel?.fill ?? "#101012"}" fill-opacity="${panel ? 1 : 0.9}"/>`,
    ...rows.map((r, i) =>
      write(
        r,
        (w - width(r, size, face)) / 2,
        size * 1.45 + i * size * 1.25,
        size,
        panel?.ink ?? "#ffffff",
        "",
        face,
      ),
    ),
  ];
  if (note) {
    const own = width(note, small);
    const y = h - small * 2.5;
    body.push(
      `<rect x="${(w - own) / 2 - small * 0.8}" y="${y}" width="${own + small * 1.6}" height="${small * 1.75}" rx="${small * 0.87}" fill="${accent}"/>`,
      write(note, (w - own) / 2, y + small * 1.24, small, ink(accent)),
    );
  }
  return { h, svg: svg(w, h, body.join("")) };
}
