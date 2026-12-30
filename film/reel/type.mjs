// Measures and draws lettering for the built-in font. No browser: raven turns the SVG into pictures.
import { readFileSync } from "node:fs";

const font = readFileSync(
  new URL("../../engine/assets/BeVietnamPro-Bold.ttf", import.meta.url),
);
const tables = {};
for (let i = 0; i < font.readUInt16BE(4); i++) {
  const at = 12 + i * 16;
  tables[font.toString("latin1", at, at + 4)] = font.readUInt32BE(at + 8);
}
const em = font.readUInt16BE(tables.head + 18);
const wide = font.readUInt16BE(tables.hhea + 34);
/** Character to glyph, from the plain Unicode map (format 4). */
const glyphs = (() => {
  const { cmap } = tables;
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
  throw Error("the built-in font has no Unicode map");
})();
/** Width of a text at a size, in the same units. */
export function width(text, size) {
  let sum = 0;
  for (const c of text.normalize("NFC"))
    sum += font.readUInt16BE(
      tables.hmtx + Math.min(glyphs(c.codePointAt(0)), wide - 1) * 4,
    );
  return (sum / em) * size;
}
export const known = (text) =>
  [...text.normalize("NFC")].every(
    (c) => /\s/.test(c) || glyphs(c.codePointAt(0)),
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
const write = (s, x, y, size, fill, more = "") =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="Be Vietnam Pro" font-weight="700" font-size="${size.toFixed(1)}" fill="${fill}" ${more}>${esc(s)}</text>`;
export const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** Breaks words into balanced lines no wider than max. */
export function lines(words, size, max) {
  const fit = (limit) => {
    const out = [[]];
    for (const w of words) {
      const row = out.at(-1);
      if (row.length && width([...row, w].join(" "), size) > limit)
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
export function caption(words, active, { w, size, style, accent }) {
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
export function points(list, shown, { w, size, accent }) {
  const row = size * 1.75;
  const h = Math.ceil(row * list.length + size * 0.4);
  const body = list.map((text, i) => {
    const y = size * 0.2 + i * row;
    const on = i < shown;
    const now = i === shown - 1;
    let s = size;
    while (width(text, s) > w - size * 2.6) s *= 0.96;
    return `<rect x="0" y="${y.toFixed(1)}" width="${on ? w : size * 1.5}" height="${(size * 1.5).toFixed(1)}" rx="${(size * 0.36).toFixed(1)}" fill="${now ? accent : "#101012"}" fill-opacity="${now ? 1 : 0.78}"/>${write(String(i + 1), size * 0.75 - width(String(i + 1), size) / 2, y + size * 1.1, size, now ? ink(accent) : accent)}${on ? write(text, size * 1.8, y + size * 1.1, s, now ? ink(accent) : "#ffffff") : ""}`;
  });
  return { h, svg: svg(w, h, body.join("")) };
}

/** Last seconds: what to do next. */
export function closing(text, note, { w, size, accent }) {
  const rows = lines(text.split(/\s+/), size, w * 0.8).map((r) => r.join(" "));
  const small = size * 0.62;
  const h = Math.ceil(
    rows.length * size * 1.25 + size * 1.2 + (note ? small * 2.3 : 0),
  );
  const body = [
    `<rect width="${w}" height="${h}" rx="${size * 0.5}" fill="#101012" fill-opacity=".9"/>`,
    ...rows.map((r, i) =>
      write(
        r,
        (w - width(r, size)) / 2,
        size * 1.45 + i * size * 1.25,
        size,
        "#ffffff",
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
