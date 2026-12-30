// The script of a story reel becomes a scene: what is said stands behind the head as it is spoken,
// and every phrase makes something happen on screen. Pure data in, pictures and motions out.
// All places are in a frame that is 1080 wide; the painter scales them.
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { FACES, ink, known, svg, width, write } from "./type.mjs";

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const out = (v) => 1 - (1 - clamp(v)) ** 4;
/** Slow at both ends. */
export const glide = (v) => {
  const k = clamp(v);
  return k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2;
};
/** Arrives a little too far and settles. */
const spring = (v) => {
  const k = clamp(v) - 1;
  return 1 + 2.5 * k ** 3 + 1.5 * k ** 2;
};
const mix = (a, b, k) =>
  "#" +
  [1, 3, 5]
    .map((i) =>
      Math.round(
        lerp(
          parseInt(a.slice(i, i + 2), 16),
          parseInt(b.slice(i, i + 2), 16),
          k,
        ),
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

const PAPER = "#f7f3e8";
const INK = "#1c1e14";
const GREY = "#77776a";
const BAR = "#dedaca";
const RED = "#ff6b4a";
function colours(accent) {
  let bright = accent;
  while (ink(bright) === "#ffffff") bright = mix(bright, "#ffffff", 0.12);
  return {
    accent,
    // Lettering on the dark room has to be light.
    bright,
    soft: mix(bright, "#ffffff", 0.45),
    deep: mix(bright, "#000000", 0.52),
    ground: mix(accent, "#0b0c0a", 0.91),
    glow: mix(accent, "#0b0c0a", 0.52),
  };
}

// Pictures. Each is drawn once, with its middle at the middle, and only moves after that.
const PAD = 90;
const pic = (w, h, body, pad = PAD) => ({
  w: w + pad * 2,
  h: h + pad * 2,
  svg: svg(
    w + pad * 2,
    h + pad * 2,
    `<g transform="translate(${pad} ${pad})">${body}</g>`,
  ),
});
const box = (x, y, w, h, r, fill, more = "") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${more}/>`;
const dot = (x, y, r, fill) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
/** A soft shadow under a box. */
const cast = (w, h, r, strength = 0.5, drop = 26) =>
  `<defs><filter id="s" x="-40%" y="-40%" width="180%" height="190%"><feGaussianBlur stdDeviation="24"/></filter></defs>` +
  box(
    0,
    drop,
    w,
    h,
    r,
    "#000000",
    `fill-opacity="${strength}" filter="url(#s)"`,
  );
/** The largest size up to `size` at which the text fits. */
const fit = (text, size, room, face = FACES.bold) =>
  Math.min(size, (size * room) / Math.max(1, width(text, size, face)));
const line = (
  text,
  x,
  y,
  size,
  fill,
  { room, face = FACES.bold, middle } = {},
) => {
  const s = room ? fit(text, size, room, face) : size;
  return write(
    text,
    middle ? x - width(text, s, face) / 2 : x,
    y,
    s,
    fill,
    "",
    face,
  );
};
const KINDS = {
  ".png": "png",
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".svg": "svg+xml",
  ".gif": "gif",
};
const photo = (src, x, y, w, h, how = "xMidYMid meet", more = "") => {
  const kind = KINDS[extname(src).toLowerCase()];
  if (!kind) throw Error(`${src}: a picture is png, jpg or svg`);
  return `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="${how}" href="data:image/${kind};base64,${readFileSync(src).toString("base64")}" ${more}/>`;
};
const TICK = (x, y, s, fill) =>
  `<path d="M${x - s} ${y}l${s * 0.75} ${s * 0.75}L${x + s} ${y - s * 0.75}" fill="none" stroke="${fill}" stroke-width="${s * 0.42}" stroke-linecap="round" stroke-linejoin="round"/>`;
const lights = (y) =>
  [22, 48, 74].map((x) => dot(x + 9, y, 9, "#aaa593")).join("");

// What a letter reaches above and below the line, in sizes: rows can then stand close together.
function reach(text, italic) {
  let up = italic ? 0.5 : 0.56;
  let down = 0.02;
  for (const c of text.normalize("NFD").split(/(?=\P{M})/u)) {
    const base = c[0];
    const marks = [...c.slice(1)].filter((m) => !"̛̣".includes(m)).length;
    const tall = /[A-ZĐ0-9bdđfhklt%?!]/.test(base);
    up = Math.max(up, (tall ? 0.76 : 0.56) + marks * (marks > 1 ? 0.19 : 0.23));
    if (/[gjpqy,;]/.test(base) || c.includes("̣")) down = 0.24;
  }
  return [up, down];
}

/** `small`, `*slanted*`, `**huge**`, `***huge in colour***`, and `~crossed out~` around any of them. */
export function marked(text) {
  const parts = [];
  for (const m of text.matchAll(
    /(~?)(\*{1,3})([^*]+)\2(~?)|~([^~*]+)~|([^*~]+)/g,
  )) {
    const words = (m[3] ?? m[5] ?? m[6]).trim();
    if (words)
      parts.push({
        text: words,
        kind: ["small", "slant", "huge", "colour"][m[2]?.length ?? 0],
        cross: Boolean(m[1] || m[5]),
      });
  }
  return parts;
}

const FRAMES = {
  chat: "card",
  flow: "card",
  picture: "card",
  versus: "card",
  points: "card",
};
export const BLOCKS = {
  crowd:
    "Windows or figures crowd in around the head. items: texts or { who }; dead: a phrase at which they go grey and fall",
  chore:
    "The same step again and again: count speech bubbles get a stamp one by one, a pointer does the work",
  cards:
    "Two to four people or things as cards at the bottom. items: { who | text, name, note, at }",
  keys: 'Two or three keyboard keys are pressed, then thrown away. keys: ["Ctrl C", "Ctrl V"]',
  approve:
    "A question with two buttons, a pointer presses yes at press. title, note, yes, no, done",
  count: "A number runs up to its value. to, from, unit, note",
  figure:
    "One figure or product jumps in next to the speaker. who, side: left | right",
  chat: "The speaker becomes a card, a conversation above. who, note, hello, text, at; team: [{ who, name, job, at }] then gets the work, done",
  flow: "The speaker becomes a card, work travels from one to the next. item: { title, text }; stops: [{ who, name, at, adds }]",
  picture: "The speaker becomes a card, a picture or clip above. src, in, note",
  versus:
    "The speaker becomes a card, before against after. left and right: { title, items }, at for the right one",
  points:
    "The speaker becomes a card, a list gets its ticks. title, items: [{ text, at }]",
};
const KNOWN = {
  crowd: "items dead text",
  chore: "count stamp press",
  cards: "items",
  keys: "keys press",
  approve: "title note yes no done press",
  count: "from count unit note",
  figure: "who side",
  chat: "who name note hello text typed team assign done",
  flow: "item stops",
  picture: "src in note focus",
  versus: "left right",
  points: "title items",
};

/**
 * The whole scene. `words` are [{ word, f0, f1 }] of the finished reel, `own` finds a file,
 * `crowns` says where the head begins at a time, as a part of the height.
 */
export function direct({
  r,
  words,
  fps,
  total,
  size: [W, H],
  find,
  own,
  fail,
}) {
  const VH = (1080 * H) / W;
  const c = colours(r.accent ?? "#c6da5c");
  const warnings = [];
  const sprites = [];
  const cues = [];
  const hits = [];
  const news = [];
  const end = total / fps;
  // The last beat leaves when the end begins.
  const last = r.end ? end - (r.end.seconds ?? 2.8) + 0.1 : end;
  const text = words.map((w) => ({ t: w.f0 / fps, to: w.f1 / fps }));

  const who = (name, what) => {
    const p = r.cast?.[name] ?? fail(`${what}: "${name}" is not in cast`);
    return { name, ...(typeof p === "string" ? { src: p } : p) };
  };
  /** A phrase or seconds as a time; the search starts at a word. */
  const when = (v, what, from = 0, last = false) => {
    if (Number.isFinite(v)) return v;
    const hit =
      find(words, v, from) ?? fail(`${what}: nobody says "${v}" there`);
    return last ? text[hit[1]].to : text[hit[0]].t;
  };
  const after = (t) => {
    const i = text.findIndex((w) => w.t >= t - 0.02);
    return i < 0 ? text.length : i;
  };

  // Beats and the time each of them has.
  if (!Array.isArray(r.beats) || !r.beats.length) fail("a story needs beats");
  let from = 0;
  const beats = r.beats.map((b, i) => {
    const what = `beats[${i}]`;
    for (const k of Object.keys(b))
      if (!["at", "to", "say", "show", "mood"].includes(k))
        fail(`${what}: unknown field ${k}`);
    if (!b.say && !b.show)
      fail(`${what} needs say or show: something has to happen`);
    const t =
      i || b.at !== undefined
        ? when(b.at ?? fail(`${what} needs at`), what + ".at", from)
        : 0;
    from = Math.max(from, after(t));
    return { ...b, what, t: i ? t : Math.min(t, 0), word: after(t) };
  });
  beats.forEach((b, i) => {
    const next = beats[i + 1]?.t ?? last;
    b.end =
      b.to === undefined
        ? next
        : Math.min(next, when(b.to, b.what + ".to", b.word, true) + 0.15);
    if (next <= b.t) fail(`${b.what} must come before the next one`);
  });

  // Where the picture of the speaker is: over all, or a card below. It decides the room for words.
  const shows = beats.flatMap((b) =>
    [b.show ?? []].flat().map((s, k) => {
      const what = `${b.what}.show${Array.isArray(b.show) ? `[${k}]` : ""}`;
      if (!BLOCKS[s.kind])
        fail(`${what}.kind is ${Object.keys(BLOCKS).join(", ")}`);
      for (const f of Object.keys(s))
        if (!["kind", "at", "to", ...KNOWN[s.kind].split(" ")].includes(f))
          fail(
            `${what}: unknown field ${f}; ${s.kind} knows ${KNOWN[s.kind].replaceAll(" ", ", ")}`,
          );
      const t = s.at === undefined ? b.t : when(s.at, what + ".at", b.word);
      const to =
        s.to === undefined
          ? b.end
          : when(s.to, what + ".to", after(t), true) + 0.15;
      if (to - t < 0.6)
        warnings.push(`${what} is on screen for only ${(to - t).toFixed(1)} s`);
      return {
        ...s,
        what,
        t: b.t <= 0 && s.at === undefined ? 0 : t,
        to,
        word: after(t),
      };
    }),
  );
  const cards = shows
    .filter((s) => FRAMES[s.kind])
    .map((s) => [s.t, s.to])
    .sort((a, b) => a[0] - b[0]);
  cards.forEach(([t], i) => {
    if (i && t < cards[i - 1][1] - 0.3)
      fail(`two cards at once around ${t.toFixed(1)} s`);
  });
  // Cards that follow each other closely leave the speaker where they are.
  for (let i = cards.length - 1; i > 0; i--)
    if (cards[i][0] - cards[i - 1][1] < 0.8) {
      cards[i - 1][1] = cards[i][1];
      cards.splice(i, 1);
    }
  const inCard = (t) => cards.some(([a, b]) => t >= a - 0.05 && t < b - 0.05);

  // Words. They stand behind the head, so their lowest row decides how low the head has to be.
  const ZONE = { top: 0.062 * VH, full: 0.4 * VH, card: 0.228 * VH };
  const PANEL = { x: 60, y: 0.245 * VH, w: 960, h: 0.408 * VH };
  const BELOW = { x: 60, y: 0.668 * VH, w: 960, h: 0.312 * VH };
  const lows = [];

  function compose(parts, low) {
    const rows = [];
    for (const p of parts) {
      if (p.kind === "small") {
        let row = null;
        for (const w of p.text.split(/\s+/)) {
          const more = row && row.text + " " + w;
          if (more && width(more, 70, FACES.medium) <= 940) row.text = more;
          else
            rows.push((row = { ...p, text: w, size: 70, face: FACES.medium }));
        }
        continue;
      }
      const slant = p.kind === "slant";
      const face = slant ? FACES.italic : FACES.bold;
      const size = fit(
        p.text,
        slant ? 250 : p.text.length < 5 ? 440 : 330,
        950,
        face,
      );
      const last = rows.at(-1);
      // Two short words share a row.
      if (
        last?.big &&
        !last.beside &&
        [...last.text, ...p.text].length <= 8 &&
        !slant &&
        last.face === face
      ) {
        last.beside = { ...p, face };
        continue;
      }
      rows.push({ ...p, big: true, size, face });
    }
    for (const row of rows)
      if (row.beside) {
        const both = width(`${row.text} ${row.beside.text}`, 1, row.face);
        row.size = Math.min(300, 950 / both);
      }
    const height = () =>
      rows.reduce((s, row) => {
        const [up, down] = reach(
          row.text + (row.beside?.text ?? ""),
          row.face === FACES.italic,
        );
        Object.assign(row, { up: up * row.size, down: down * row.size });
        return s + row.up + row.down + 20;
      }, 0);
    const room = low - ZONE.top;
    let tall = height();
    for (let i = 0; tall > room && i < 40; i++) {
      for (const row of rows) row.size *= row.big ? 0.95 : 0.985;
      tall = height();
    }
    return {
      rows,
      tall,
      tight: rows.some((row) => row.size < (row.big ? 80 : 52)),
    };
  }

  for (const b of beats) {
    if (!b.say) continue;
    const parts = marked(b.say);
    const strange = parts
      .flatMap((p) => p.text.split(/\s+/))
      .filter((w) => !known(w));
    if (strange.length)
      warnings.push(`${b.what}: the font cannot draw ${strange.join(", ")}`);
    // Every part comes when it is said; what is not said follows the part before it.
    let at = b.word;
    let before = b.t - 0.1;
    parts.forEach((p, i) => {
      const near = (hit) => hit && text[hit[0]].t < b.end - 0.1;
      const all = find(words, p.text, at);
      const hit = near(all) ? all : find(words, p.text.split(/\s+/)[0], at);
      if (near(hit)) {
        p.t = Math.max(before, text[hit[0]].t);
        at = hit[1] + 1;
      } else p.t = i ? before + 0.22 : b.t;
      before = p.t;
    });
    if (b.t <= 0) parts[0].t = -0.4;
    const low = inCard(b.t + 0.1) ? ZONE.card : ZONE.full;
    const { rows, tall, tight } = compose(parts, low);
    if (tight) warnings.push(`${b.what}: too many words to read, shorten say`);
    if (b.end - parts.at(-1).t < 0.45)
      warnings.push(
        `${b.what}: "${parts.at(-1).text}" is gone after ${(b.end - parts.at(-1).t).toFixed(1)} s`,
      );
    if (low === ZONE.full) lows.push([b.t, b.end, (ZONE.top + tall) / VH]);
    const layer = low === ZONE.full ? "back" : "top";
    let y = ZONE.top;
    rows.forEach((row, i) => {
      y += row.up;
      const pieces = [row, row.beside].filter(Boolean);
      const long = width(
        pieces.map((p) => p.text).join(" "),
        row.size,
        row.face,
      );
      // A third row leans to the right: the eye runs down like a stair.
      const right =
        row.big &&
        i === rows.length - 1 &&
        rows.length > 2 &&
        rows.at(-2).big &&
        long < 620;
      let x = right ? 1080 - 56 - long : 60;
      for (const p of pieces) {
        const own = width(p.text, row.size, row.face);
        const [up, down] = [row.size * 1.12, row.size * 0.32];
        const fill = {
          small: "#fbf6ea",
          slant: c.soft,
          huge: "#fbf6ea",
          colour: c.bright,
        }[p.kind];
        const art = pic(
          own,
          up + down,
          write(p.text, 0, up, row.size, fill, "", row.face),
          row.size * 0.12,
        );
        const [mx, my] = [x + own / 2, y - up + (up + down) / 2];
        // The old words leave before the next ones come.
        const [t0, t1] = [p.t - 0.05, b.end - 0.14];
        const line = y + down;
        sprites.push({
          words: true,
          layer,
          art,
          from: t0,
          to: t1 + 0.22,
          at: (t) => {
            const k = out((t - t0) / 0.34);
            const q = clamp((t - t1) / 0.2);
            return {
              x: mx + q * q * 900,
              y: my + (1 - k) * (up + down),
              r: (1 - k) * 7,
              o: 1 - q * q,
              ...(k < 0.995
                ? { clip: [0, line - (up + down) * 1.05, 1080, line, 0] }
                : {}),
            };
          },
        });
        news.push(p.t);
        if (p.kind === "huge" || p.kind === "colour") hits.push(p.t);
        if (p.cross) {
          const a = Math.min(p.t + 0.5, b.end - 0.35);
          const bar = pic(own + 40, 20, box(0, 0, own + 40, 20, 10, RED), 4);
          const middle = y - row.size * 0.26;
          sprites.push({
            words: true,
            layer,
            art: bar,
            from: a,
            to: t1 + 0.22,
            at: (t) => {
              const q = clamp((t - t1) / 0.2);
              const k = out((t - a) / 0.25);
              return {
                x: mx + q * q * 900,
                y: middle,
                r: -2,
                o: 1 - q * q,
                clip: [
                  0,
                  0,
                  mx - own / 2 - 24 + (own + 48) * k + q * 1080,
                  VH,
                  0,
                ],
              };
            },
          });
          cues.push(["slide", a, 0.25]);
        }
        x += own + width(" ", row.size, row.face);
      }
      y += row.down + 20;
    });
  }
  // The head begins just under the words, and it does not jump about within one stretch.
  const crown = (a, b) =>
    clamp(
      Math.max(
        0.3,
        ...lows
          .filter(([p, q]) => q > a + 0.05 && p < b - 0.05)
          .map((v) => v[2] - 0.012),
      ),
      0.3,
      0.42,
    );
  const C = (s) => crown(s.t, s.to) * VH;

  const put = (layer, art, from, to, at) =>
    sprites.push({ layer, art, from, to, at });
  const pop = (t, i = 0) => {
    cues.push(["pop", t, i]);
    news.push(t);
  };
  const face = (p, s) => pic(s, s, photo(own(p.name, p.src), 0, 0, s, s), 10);
  const pointer = () =>
    pic(
      90,
      110,
      `<path d="M2 2V28L8.5 22 13 32 17.5 30 13 20.5H22Z" transform="scale(3.3)" fill="#14160d" stroke="#ffffff" stroke-width="2"/>`,
      12,
    );
  const walk = (t, points) => {
    let i = 0;
    while (i < points.length - 1 && t >= points[i + 1][0]) i++;
    const a = points[i];
    const b = points[i + 1] ?? a;
    const k = glide((t - a[0]) / (b[0] - a[0] || 1));
    return { x: lerp(a[1], b[1], k) + 45, y: lerp(a[2], b[2], k) + 55 };
  };
  /** The card over the speaker, and things that lie on it. */
  const panel = (s) => {
    const paper = pic(
      PANEL.w,
      PANEL.h,
      cast(PANEL.w, PANEL.h, 52) + box(0, 0, PANEL.w, PANEL.h, 52, PAPER),
    );
    const [a, z] = [s.t - 0.05, s.to];
    const move = (t) => {
      const [p, q] = [out((t - a) / 0.5), clamp((t - z + 0.12) / 0.28)];
      return (1 - p) * 900 + q * q * 1500;
    };
    const on = (art, x, y, from = a, at = () => ({})) =>
      put("top", art, Math.max(a, from), z + 0.2, (t) => {
        const m = at(t);
        return {
          ...m,
          x: PANEL.x + x + (m.x ?? 0),
          y: PANEL.y + y + (m.y ?? 0) + move(t),
        };
      });
    on(paper, PANEL.w / 2, PANEL.h / 2);
    cues.push(["whoosh", Math.max(0, a - 0.1), 0.45], ["whoosh", z, 0.35]);
    news.push(s.t);
    return { on, move };
  };
  const each = (s, list, first, step) => {
    let i = s.word;
    return list.map((v, k) => {
      if (v.at === undefined) return first + k * step;
      const t = when(v.at, `${s.what}[${k}].at`, i);
      i = after(t);
      return t;
    });
  };
  const moment = (s, name, usual) =>
    s[name] === undefined ? usual : when(s[name], `${s.what}.${name}`, s.word);
  const badge = (text, fill, colour, w, h, size) =>
    pic(
      w,
      h,
      box(0, 0, w, h, h * 0.27, fill) +
        line(text, w / 2, h / 2 + size * 0.36, size, colour, {
          room: w - 24,
          middle: true,
        }),
      6,
    );
  const need = (s, ...names) => {
    for (const n of names) if (s[n] === undefined) fail(`${s.what} needs ${n}`);
  };

  const make = {
    crowd(s) {
      need(s, "items");
      const top = C(s);
      const windows = [
        [80, top + 150, -7, "back"],
        [1010, top + 170, 6, "back"],
        [45, top + 350, 4, "back"],
        [1040, top + 385, -5, "back"],
        [170, VH - 370, -4, "front"],
        [900, VH - 330, 5, "front"],
        [520, VH - 170, -2, "front"],
        [75, top + 570, 7, "back"],
        [1000, top + 600, -8, "back"],
      ];
      const people = [
        [135, top + 430, 300],
        [935, top + 430, 290],
        [170, top + 130, 230],
        [915, top + 140, 230],
        [70, top + 690, 240],
        [1010, top + 690, 240],
      ];
      if (s.items.length > 9) fail(`${s.what}: at most 9 items`);
      const dead =
        s.dead === undefined ? null : when(s.dead, s.what + ".dead", s.word);
      let [seats, tabs] = [0, 0];
      s.items.forEach((v, i) => {
        const figure = v.who && who(v.who, `${s.what}.items[${i}]`);
        const seat = figure ? people[seats++ % 6] : windows[tabs++];
        const a =
          v.at && typeof v !== "string"
            ? when(v.at, `${s.what}.items[${i}].at`, s.word)
            : s.t <= 0
              ? i < 2
                ? -1
                : 0.12 + (i - 2) * 0.36
              : s.t + i * 0.13;
        if (a > -1) pop(a, i);
        const label = typeof v === "string" ? v : v.text;
        const draw = (fill, bar, body) =>
          pic(
            520,
            250,
            cast(520, 250, 26) +
              box(0, 0, 520, 250, 26, fill) +
              `<path d="M0 58V26A26 26 0 0 1 26 0H494A26 26 0 0 1 520 26V58Z" fill="${bar}"/>${lights(29)}` +
              line(label, 110, 39, 28, body, { room: 385 }) +
              box(28, 88, 330, 22, 11, bar) +
              box(
                28,
                158,
                464,
                62,
                31,
                "none",
                `stroke="${bar}" stroke-width="3"`,
              ) +
              line(s.text ?? "", 52, 199, 30, GREY, {
                room: 410,
                face: FACES.medium,
              }),
          );
        const arts = figure
          ? [face(figure, seat[2])]
          : [
              draw(PAPER, BAR, "#23251c"),
              draw("#a5a5a2", "#8d8d89", "#2c2c2a"),
            ];
        const [x, y] = seat;
        const turn = figure ? 0 : seat[2];
        const fall = dead ?? s.to;
        const motion = (t) => {
          const p = spring((t - a) / (figure ? 0.45 : 0.32));
          const d = Math.max(
            0,
            t - Math.max(fall + 0.06, s.to - 0.55) - i * 0.03,
          );
          const hop =
            figure && t - a > 0.45 ? Math.abs(Math.sin((t - a) * 5)) * -14 : 0;
          return {
            x: x + (figure ? 0 : Math.sin(t * 1.3 + i) * 5),
            y: y + (1 - p) * (figure ? 420 : 90) + d * d * 3600 - d * 300 + hop,
            s: figure ? 1 : 0.6 + 0.4 * p,
            r: figure
              ? (i % 2 ? 6 : -6) * Math.sin(t * 3 + i)
              : turn + d * (i % 2 ? 70 : -60),
            o: clamp((t - a) / 0.08),
          };
        };
        const layer = figure ? "back" : seat[3];
        const split = dead !== null && arts[1] ? dead : Infinity;
        put(layer, arts[0], a, Math.min(split, s.to + 0.5), motion);
        if (split < Infinity) put(layer, arts[1], split, s.to + 0.5, motion);
      });
      if (dead !== null) {
        cues.push(["release", dead], ["whoosh", dead + 0.13, 0.6]);
        news.push(dead);
      } else cues.push(["whoosh", s.to - 0.15, 0.4]);
    },
    figure(s) {
      need(s, "who");
      const p = who(s.who, s.what);
      const x = s.side === "left" ? 215 : 865;
      put("front", face(p, 420), s.t, s.to + 0.3, (t) => {
        const k = spring((t - s.t) / 0.42);
        const q = clamp((t - s.to) / 0.26);
        return {
          x,
          y: VH - 470 + (1 - k) * 800 + q * q * 900,
          r: (1 - k) * 25 + Math.sin(t * 2.6) * 3,
        };
      });
      pop(s.t);
      cues.push(["note", s.t + 0.1, 0]);
    },
    chore(s) {
      const n = clamp(s.count ?? 5, 2, 5);
      const first = moment(s, "press", s.t + 0.8);
      const step = clamp((s.to - 0.25 - first) / n, 0.14, 0.4);
      const gap = 1000 / n;
      const y = VH - 330;
      const bubble = pic(
        176,
        150,
        cast(176, 150, 40, 0.42, 18) +
          `<path d="M44 0H132A44 44 0 0 1 176 44V106A44 44 0 0 1 132 150H10A10 10 0 0 1 0 140V44A44 44 0 0 1 44 0Z" fill="#cfcbbd"/>` +
          [44, 84, 124].map((x) => dot(x + 4, 76, 13, "#5c5a50")).join(""),
      );
      const stamp = badge(s.stamp ?? "dán", c.bright, INK, 130, 62, 34);
      const seat = (i) => 40 + gap * (i + 0.5);
      const leave = (t) => clamp((t - s.to + 0.12) / 0.25) ** 2 * 700;
      for (let i = 0; i < n; i++) {
        const [a, h] = [s.t + i * 0.09, first + i * step];
        put("front", bubble, a, s.to + 0.15, (t) => ({
          x: seat(i),
          y: y + (1 - spring((t - a) / 0.35)) * 500 + leave(t),
          s:
            1 +
            (t > h
              ? Math.exp(-(t - h) * 9) * Math.sin((t - h) * 30) * 0.12
              : 0),
        }));
        put("front", stamp, h, s.to + 0.15, (t) => ({
          x: seat(i),
          y: y - 122 + leave(t),
          s: Math.max(0.01, spring((t - h) / 0.2)),
          r: -5,
        }));
        pop(a, i);
        cues.push(["click", h]);
        news.push(h);
      }
      const path = [
        [first - 0.45, 950, VH + 40],
        ...Array.from({ length: n }, (_, i) => [
          first + i * step - 0.03,
          seat(i),
          y + 10,
        ]),
        [s.to + 0.2, 960, y + 60],
      ];
      put("front", pointer(), first - 0.45, s.to + 0.1, (t) => walk(t, path));
    },
    cards(s) {
      need(s, "items");
      const n = s.items.length;
      if (n < 1 || n > 4) fail(`${s.what}: one to four items`);
      const [w, gap] = n > 3 ? [238, 256] : [300, 354];
      const k = w / 300;
      const times = each(s, s.items, s.t + 0.05, 0.4);
      s.items.forEach((v, i) => {
        const p = v.who ? who(v.who, `${s.what}.items[${i}]`) : {};
        const name = v.name ?? p.name ?? v.text ?? "";
        const art = pic(
          w,
          360 * k,
          cast(w, 360 * k, 38) +
            box(0, 0, w, 360 * k, 38, PAPER) +
            (p.src
              ? photo(own(p.name, p.src), 55 * k, 26 * k, 190 * k, 190 * k)
              : line(v.text ?? String(i + 1), w / 2, 170 * k, 120 * k, c.deep, {
                  room: w * 0.8,
                  middle: true,
                })) +
            line(name, w / 2, 262 * k, 42 * k, INK, {
              room: w - 30,
              middle: true,
            }) +
            line(v.note ?? "", w / 2, 314 * k, 32 * k, GREY, {
              room: w - 30,
              face: FACES.medium,
              middle: true,
            }),
        );
        const x = 540 + (i - (n - 1) / 2) * gap;
        const a = times[i];
        put("front", art, a, s.to + 0.35, (t) => {
          const j = spring((t - a) / 0.42);
          const q = clamp((t - s.to + 0.05 - i * 0.04) / 0.26);
          return {
            x,
            y: VH - 330 + (1 - j) * 800 + q * q * 900,
            r:
              (i - (n - 1) / 2) * 4 +
              Math.sin(t * 2.4 + i) * 1.6 +
              (1 - j) * 18,
          };
        });
        pop(a, i);
      });
      cues.push(["whoosh", s.to - 0.05, 0.4]);
    },
    keys(s) {
      const keys = s.keys ?? ["Ctrl C", "Ctrl V"];
      if (keys.length < 1 || keys.length > 3)
        fail(`${s.what}: one to three keys`);
      const press = moment(s, "press", s.t + 0.65);
      const step = clamp((s.to - 0.7 - press) / keys.length, 0.2, 0.66);
      const w = keys.length > 2 ? 290 : 330;
      keys.forEach((name, i) => {
        const [a, h] = [s.t + 0.05 + i * 0.12, press + i * step];
        const draw = (depth) =>
          pic(
            w,
            276,
            cast(w, 270, 44) +
              box(0, 26, w, 250, 44, "#a9a48f") +
              box(0, 26 - depth, w, 250, 44, "#fbf8ee") +
              line(name, w / 2, 178 - depth, 78, INK, {
                room: w - 50,
                middle: true,
              }),
          );
        const side = i - (keys.length - 1) / 2;
        const off = s.to - 0.42 + i * 0.06;
        const motion = (t) => {
          const d = Math.max(0, t - off);
          return {
            x: 540 + side * (w + 60) + side * d * 1500,
            y:
              VH -
              350 +
              (1 - spring((t - a) / 0.4)) * 700 +
              d * d * 2600 -
              d * 900,
            r: side * 9 + d * side * 380,
          };
        };
        const [up, down] = [draw(26), draw(4)];
        put("front", up, a, h, motion);
        put("front", down, h, h + 0.15, motion);
        put("front", up, h + 0.15, off + 0.75, motion);
        pop(a, i);
        cues.push(["click", h]);
        news.push(h);
      });
      cues.push(["whoosh", s.to - 0.46, 0.6]);
    },
    approve(s) {
      need(s, "title");
      const press = moment(s, "press", s.t + 1.4);
      const draw = (yes, fill) =>
        pic(
          860,
          400,
          cast(860, 400, 52) +
            box(0, 0, 860, 400, 52, PAPER) +
            line(s.note ?? "", 50, 82, 36, GREY, {
              room: 760,
              face: FACES.medium,
            }) +
            line(s.title, 50, 152, 54, INK, { room: 760 }) +
            box(50, 218, 470, 130, 38, fill) +
            line(yes, 285, 302, 54, "#ffffff", { room: 420, middle: true }) +
            box(550, 218, 260, 130, 38, "#e3dece") +
            line(s.no ?? "Sửa lại", 680, 299, 44, INK, {
              room: 230,
              middle: true,
            }),
        );
      const motion = (t) => {
        const [k, q] = [
          spring((t - s.t) / 0.45),
          clamp((t - s.to + 0.08) / 0.28),
        ];
        return {
          x: 540,
          y: VH - 320 + (1 - k) * 700 + q * q * 900,
          r: (1 - k) * -8,
          s: t > press && t < press + 0.12 ? 0.98 : 1,
        };
      };
      put("front", draw(s.yes ?? "Duyệt", c.deep), s.t, press, motion);
      put(
        "front",
        draw(s.done ?? "Đã duyệt", mix(c.deep, "#37b24d", 0.55)),
        press,
        s.to + 0.25,
        motion,
      );
      const path = [
        [press - 0.9, 1000, VH + 60],
        [press - 0.08, 370, VH - 250],
        [press + 0.6, 380, VH - 230],
      ];
      put("front", pointer(), press - 0.9, s.to - 0.1, (t) => ({
        ...walk(t, path),
        s: t > press && t < press + 0.14 ? 0.82 : 1,
      }));
      pop(s.t);
      cues.push(["click", press], ["ding", press + 0.1, 2]);
      news.push(press);
    },
    count(s) {
      need(s, "count");
      const [a, z] = [s.from ?? 0, s.count];
      const places = (String(z).split(".")[1] ?? "").length;
      const say = (v) =>
        v.toLocaleString("vi-VN", {
          minimumFractionDigits: places,
          maximumFractionDigits: places,
        }) + (s.unit ?? "");
      const size = fit(say(z), 250, 700);
      const long = clamp(s.to - s.t - 0.7, 0.4, 1.2);
      const steps = Math.min(
        24,
        Math.max(1, Math.round(Math.abs(z - a) * 10 ** places)),
      );
      const at = (i) => s.t + long * (1 - (1 - i / steps) ** 0.5);
      for (let i = 0; i <= steps; i++) {
        const art = pic(
          800,
          380,
          cast(800, 380, 52) +
            box(0, 0, 800, 380, 52, PAPER) +
            line(
              say(lerp(a, z, i / steps)),
              400,
              245,
              size,
              i === steps ? c.deep : INK,
              { middle: true },
            ) +
            line(s.note ?? "", 400, 332, 44, GREY, {
              room: 700,
              face: FACES.medium,
              middle: true,
            }),
        );
        put("front", art, at(i), i === steps ? s.to + 0.25 : at(i + 1), (t) => {
          const [k, q] = [
            spring((t - s.t) / 0.4),
            clamp((t - s.to + 0.05) / 0.26),
          ];
          const hit = i === steps ? 0.07 * Math.exp(-(t - at(i)) * 9) : 0;
          return {
            x: 540,
            y: VH - 400 + (1 - k) * 700 + q * q * 900,
            s: 1 + hit,
          };
        });
      }
      pop(s.t);
      cues.push(["count", s.t, long], ["ding", s.t + long, 2]);
      news.push(s.t + long);
    },
    chat(s) {
      const p = who(s.who ?? fail(`${s.what} needs who`), s.what);
      const { on } = panel(s);
      on(face(p, 170), 118, 100, s.t, (t) => ({
        s: Math.max(0.01, spring((t - s.t - 0.1) / 0.4)),
      }));
      const title = s.name ?? p.name;
      on(
        pic(
          620,
          120,
          line(title, 0, 48, 50, INK, { room: 620 }) +
            line(s.note ?? "", 0, 102, 34, GREY, {
              room: 620,
              face: FACES.medium,
            }),
          6,
        ),
        206 + 310,
        104,
      );
      const bubble = (words, mine) => {
        const size = fit(words, 44, 760, FACES.medium);
        const w = width(words, size, FACES.medium) + 72;
        const shape = mine
          ? `<path d="M38 0H${w - 38}A38 38 0 0 1 ${w} 38V94A10 10 0 0 1 ${w - 10} 104H38A38 38 0 0 1 0 66V38A38 38 0 0 1 38 0Z" fill="${c.ground}"/>`
          : `<path d="M38 0H${w - 38}A38 38 0 0 1 ${w} 38V66A38 38 0 0 1 ${w - 38} 104H10A10 10 0 0 1 0 94V38A38 38 0 0 1 38 0Z" fill="#e6e1cf"/>`;
        return {
          w,
          art: pic(
            w,
            104,
            shape +
              write(
                words,
                36,
                67,
                size,
                mine ? "#ffffff" : INK,
                "",
                FACES.medium,
              ),
            6,
          ),
        };
      };
      const team = s.team ?? [];
      // The text is typed when it is said, or right after the greeting.
      const words = s.text ?? "";
      const t0 = moment(s, "typed", s.t + (s.hello ? 1.5 : 0.7));
      const start = Math.min(t0, s.to - 1.2);
      if (s.hello) {
        const h = bubble(s.hello, false);
        on(h.art, 44 + h.w / 2, 252, s.t + 0.75, (t) => {
          const [k, q] = [
            spring((t - s.t - 0.75) / 0.35),
            words ? glide((t - start + 0.1) / 0.35) : 0,
          ];
          return {
            y: (1 - k) * 60 - q * 110,
            s: 0.8 + 0.2 * k,
            o: clamp((t - s.t - 0.75) / 0.1) * (1 - q),
          };
        });
        pop(s.t + 0.75);
      }
      if (words) {
        const b = bubble(words, true);
        const long = Math.min(1.25, words.length * 0.045);
        const left = PANEL.x + PANEL.w - 44 - b.w;
        put("top", b.art, start, s.to + 0.2, (t) => {
          const q = clamp((t - s.to + 0.12) / 0.28);
          const k = clamp((t - start) / long);
          const done = start + long;
          const jolt =
            t > done
              ? 0.05 * Math.exp(-(t - done) * 9) * Math.sin((t - done) * 28)
              : 0;
          return {
            x: left + b.w / 2,
            y: PANEL.y + 248 + q * q * 1500,
            s: 1 + jolt,
            ...(k < 1
              ? {
                  clip: [
                    0,
                    0,
                    left +
                      36 +
                      (b.w - 36) * (Math.ceil(k * words.length) / words.length),
                    VH,
                    0,
                  ],
                }
              : {}),
          };
        });
        for (let i = 0; i < 12; i++)
          cues.push(["tick", start + (i * long) / 12, i % 3]);
        cues.push(["note", start + long, 0]);
        news.push(start, start + long);
      }
      if (team.length > 4) fail(`${s.what}.team: at most four`);
      const pitch = 920 / Math.max(3, team.length);
      const arrive = each(s, team, words ? start + 1.6 : s.t + 1, 0.16);
      const assign = moment(s, "assign", (arrive.at(-1) ?? 0) + 0.6);
      const done = moment(s, "done", Math.max(assign + 1, s.to - 1));
      team.forEach((v, i) => {
        const m = who(v.who, `${s.what}.team[${i}]`);
        const x = PANEL.w / 2 + (i - (team.length - 1) / 2) * pitch;
        const a = arrive[i];
        const size = Math.min(190, pitch * 0.7);
        const rise = (t) => (1 - spring((t - a) / 0.35)) * 120;
        const busy = [assign + 0.6, done + i * 0.17];
        on(face(m, size), x, 445, a, (t) => ({
          y:
            rise(t) -
            (t > busy[0] && t < busy[1]
              ? Math.abs(Math.sin(t * 7 + i)) * 10
              : 0),
        }));
        on(
          pic(
            pitch,
            60,
            line(v.name ?? m.name, pitch / 2, 44, 42, INK, {
              room: pitch - 16,
              middle: true,
            }),
            4,
          ),
          x,
          575,
          a,
          (t) => ({ y: rise(t) }),
        );
        const g = assign + i * 0.2;
        const slip = badge(
          v.job ?? "",
          c.deep,
          "#ffffff",
          Math.min(260, pitch - 30),
          96,
          38,
        );
        // The work flies out of the message to the one who does it.
        on(slip, x, 660, g, (t) => {
          const k = glide((t - g) / 0.42);
          return {
            x: (700 - x) * (1 - k),
            y: -410 * (1 - k),
            s: lerp(0.7, 1, k),
            o: clamp((t - g) / 0.08),
            r: Math.sin(k * Math.PI) * (i - 1) * 12,
          };
        });
        on(pic(220, 18, box(0, 0, 220, 18, 9, "#dcd7c6"), 4), x, 736, g + 0.5);
        const [from, long] = [
          g + 0.6,
          Math.max(0.3, done + i * 0.17 - g - 0.6),
        ];
        const bar = pic(220, 18, box(0, 0, 220, 18, 9, c.deep), 4);
        const edge = PANEL.x + x - 110;
        on(bar, x, 736, from, (t) => ({
          clip: [0, 0, edge + 220 * glide((t - from) / long), VH, 0],
        }));
        const y = done + i * 0.17;
        on(
          pic(76, 76, dot(38, 38, 38, c.deep) + TICK(38, 40, 16, "#ffffff"), 4),
          x + size * 0.42,
          500,
          y,
          (t) => ({ s: Math.max(0.01, spring((t - y) / 0.3)) }),
        );
        pop(a, i);
        cues.push(["whoosh", g, 0.3], ["ding", y, i % 4]);
        news.push(g, y);
      });
      if (team.length)
        cues.push(["count", assign + 0.6, Math.max(0.3, done - assign - 0.6)]);
    },
    flow(s) {
      need(s, "item", "stops");
      if (s.stops.length < 2) fail(`${s.what}.stops: at least two`);
      const { on } = panel(s);
      const times = each(
        s,
        s.stops,
        s.t + 0.5,
        Math.max(0.7, (s.to - s.t - 1) / s.stops.length),
      );
      const STEP = 880;
      const inside = [PANEL.x, 0, PANEL.x + PANEL.w, VH, 0];
      const place = (t) => {
        let [pos, arc] = [0, 0];
        times.forEach((b, i) => {
          if (!i) return;
          const a = Math.max(times[i - 1] + 0.1, b - 0.64);
          const k = glide((t - a) / (b - a));
          pos += k;
          arc += Math.sin(k * Math.PI);
        });
        return [pos, arc];
      };
      const middle = PANEL.w / 2;
      const dots = Array.from(
        { length: Math.ceil((s.stops.length * STEP) / 34) },
        (_, i) => dot(6 + i * 34, 6, 5, "#b8b39f"),
      ).join("");
      const road = (s.stops.length - 1) * STEP;
      on(pic(road, 12, dots, 4), middle + road / 2, 590, s.t, (t) => ({
        x: -place(t)[0] * STEP,
        clip: inside,
      }));
      s.stops.forEach((v, i) => {
        const p = who(v.who, `${s.what}.stops[${i}]`);
        const h = times[i];
        const x = (t) => (i - place(t)[0]) * STEP;
        on(face(p, 310), middle, 510, s.t, (t) => ({
          x: x(t),
          y:
            t > h
              ? -46 * Math.abs(Math.sin((t - h) * 8)) * Math.exp(-(t - h) * 3)
              : 0,
          clip: inside,
        }));
        on(
          pic(
            420,
            70,
            line(v.name ?? p.name, 210, 52, 54, INK, {
              room: 420,
              middle: true,
            }),
            4,
          ),
          middle,
          718,
          s.t,
          (t) => ({ x: x(t), clip: inside }),
        );
      });
      // What travels shows what the last one made of it.
      const [w, h] = [400, 270];
      const sheet = (title, more, fill, dark) =>
        pic(
          w,
          h,
          cast(w, h, 34, 0.28) +
            box(0, 0, w, h, 34, fill) +
            line(title, 32, 78, 50, dark, { room: w - 64 }) +
            (more
              ? line(more, 32, 134, 36, dark, {
                  room: w - 64,
                  face: FACES.medium,
                })
              : [112, 150, 188]
                  .map((y, i) =>
                    box(
                      32,
                      y,
                      [330, 290, 180][i],
                      18,
                      9,
                      dark,
                      'fill-opacity="0.22"',
                    ),
                  )
                  .join("")),
        );
      const looks = [
        [c.bright, INK],
        ["#ffffff", INK],
        ["#f0745f", "#ffffff"],
        [c.ground, c.bright],
      ];
      const faces = [
        [s.item, times[0]],
        ...s.stops.map((v, i) => [
          v.adds && { title: v.adds, text: v.text },
          times[i] + 0.3,
        ]),
      ].filter(([v]) => v);
      faces.forEach(([v, a], i) => {
        const next = faces[i + 1]?.[1] ?? Infinity;
        const art = sheet(v.title, v.text, ...looks[i % 4]);
        on(art, middle, 200, a, (t) => {
          const [, arc] = place(t);
          const k = i ? 1 : spring((t - a) / 0.35);
          return {
            y: -arc * 40 - (1 - k) * 260,
            r: arc * 7,
            s: 1 + arc * 0.06 + (i ? 0.1 * Math.exp(-(t - a) * 9) : 0),
            o: t < next + 0.05 ? 1 : 0,
          };
        });
        pop(a, i);
      });
      times.forEach(
        (t, i) => i && cues.push(["whoosh", t - 0.6, 0.5]) && news.push(t),
      );
      cues.push(["ding", times.at(-1) + 0.05, 2]);
    },
    picture(s) {
      need(s, "src");
      const { on, move } = panel(s);
      const src = own(s.what, s.src);
      const [x, y, w] = [24, 24, PANEL.w - 48];
      const h = PANEL.h - 48 - (s.note ? 86 : 0);
      const clip = (t) => [
        PANEL.x + x,
        PANEL.y + y + move(t),
        PANEL.x + x + w,
        PANEL.y + y + h + move(t),
        34,
      ];
      const still = KINDS[extname(src).toLowerCase()];
      const art = still
        ? pic(w, h, photo(src, 0, 0, w, h, "xMidYMid slice"), 0)
        : {
            w,
            h,
            clip: src,
            in: s.in ?? 0,
            focus: s.focus ?? [0.5, 0.5],
            from: s.t,
          };
      on(art, x + w / 2, y + h / 2, s.t, (t) => ({
        s: still ? 1 + 0.02 * (t - s.t) : 1,
        clip: clip(t),
      }));
      if (s.note)
        on(
          pic(
            w,
            70,
            line(s.note, w / 2, 48, 42, INK, { room: w, middle: true }),
            4,
          ),
          PANEL.w / 2,
          PANEL.h - 58,
        );
    },
    versus(s) {
      need(s, "left", "right");
      const { on } = panel(s);
      const flip =
        s.right.at === undefined
          ? s.t + (s.to - s.t) * 0.45
          : when(s.right.at, s.what + ".right.at", s.word);
      [s.left, s.right].forEach((side, i) => {
        const w = 432;
        const h = Math.min(PANEL.h - 64, 200 + (side.items ?? []).length * 100);
        const list = side.items ?? [];
        if (list.length > 5) fail(`${s.what}: at most five items on a side`);
        const dark = i ? "#ffffff" : INK;
        const mark = (y) =>
          i
            ? TICK(58, y - 13, 15, c.bright)
            : `<path d="M44 ${y - 27}l28 28m0-28l-28 28" stroke="${RED}" stroke-width="8" stroke-linecap="round"/>`;
        const art = pic(
          w,
          h,
          box(0, 0, w, h, 36, i ? c.ground : "#e6e1cf") +
            line(side.title, 36, 88, 50, i ? c.bright : INK, { room: w - 72 }) +
            list
              .map(
                (v, k) =>
                  mark(190 + k * 100) +
                  line(v, 96, 190 + k * 100, 40, dark, {
                    room: w - 126,
                    face: FACES.medium,
                  }),
              )
              .join(""),
        );
        const a = i ? flip : s.t + 0.15;
        on(art, 32 + w / 2 + i * (w + 32), PANEL.h / 2, a, (t) => ({
          y: (1 - spring((t - a) / 0.42)) * 500,
          r: (1 - out((t - a) / 0.4)) * (i ? 8 : -8),
          o:
            clamp((t - a) / 0.08) *
            (i || t < flip ? 1 : lerp(1, 0.45, clamp((t - flip) / 0.3))),
        }));
        pop(a, i);
      });
      cues.push(["ding", flip + 0.1, 1]);
    },
    points(s) {
      need(s, "items");
      const n = s.items.length;
      if (n < 1 || n > 5) fail(`${s.what}: one to five items`);
      const { on } = panel(s);
      const head = s.title ? 110 : 20;
      if (s.title)
        on(
          pic(860, 80, line(s.title, 0, 58, 54, INK, { room: 860 }), 4),
          PANEL.w / 2,
          88,
        );
      const row = Math.min(160, (PANEL.h - head - 60) / n);
      const times = each(
        s,
        s.items,
        s.t + 0.5,
        Math.max(0.3, (s.to - s.t - 1) / n),
      );
      s.items.forEach((v, i) => {
        const y = (PANEL.h + head - row * n) / 2 + row * (i + 0.5);
        const a = times[i];
        const draw = (on) =>
          pic(
            860,
            row - 16,
            box(0, 0, 860, row - 16, 28, on ? c.ground : "#e6e1cf") +
              dot(62, row / 2 - 8, 30, on ? c.bright : "#cfcab8") +
              (on ? TICK(62, row / 2 - 6, 13, INK) : "") +
              line(v.text, 122, row / 2 + 8, 46, on ? "#ffffff" : GREY, {
                room: 700,
              }),
            6,
          );
        const wait = s.t + 0.12 + i * 0.07;
        const rise = (t) => (1 - out((t - wait) / 0.35)) * 200;
        if (a > wait)
          on(draw(false), PANEL.w / 2, y, wait, (t) => ({
            y: rise(t),
            o: t < a ? 1 : 0,
          }));
        on(draw(true), PANEL.w / 2, y, a, (t) => ({
          y: rise(t),
          s: 1 + 0.05 * Math.exp(-(t - a) * 8),
        }));
        cues.push(["ding", a, i % 4]);
        news.push(a);
      });
    },
  };
  for (const s of shows) make[s.kind](s);

  // The end: the speaker shrinks away and one thing stays.
  let gone = Infinity;
  if (r.end) {
    const e = r.end;
    for (const k of Object.keys(e))
      if (
        !["say", "title", "text", "note", "logo", "who", "seconds"].includes(k)
      )
        fail(`end: unknown field ${k}`);
    const t0 = end - (e.seconds ?? 2.8);
    gone = t0 + 0.35;
    const y = 0.53 * VH;
    const body = e.logo
      ? photo(own("end.logo", e.logo), 200, 180, 500, 140)
      : line(e.text ?? "", 450, 290, 96, INK, { room: 780, middle: true });
    const win = pic(
      900,
      560,
      cast(900, 560, 48) +
        box(0, 0, 900, 560, 48, PAPER) +
        `<path d="M0 104V48A48 48 0 0 1 48 0H852A48 48 0 0 1 900 48V104Z" fill="${BAR}"/>` +
        [50, 92, 134].map((x) => dot(x, 52, 14, "#aaa593")).join("") +
        line(e.title ?? "", 180, 66, 40, "#23251c", { room: 660 }) +
        body +
        (e.note
          ? box(
              90,
              384,
              720,
              112,
              56,
              "none",
              `stroke="${BAR}" stroke-width="4"`,
            )
          : ""),
    );
    const a = t0 + 0.2;
    put("top", win, a, Infinity, (t) => ({
      x: 540,
      y: y + (1 - out((t - a) / 0.45)) * 200,
      s: lerp(1.9, 1, out((t - a) / 0.45)),
      o: clamp((t - a) / 0.1),
    }));
    cues.push(["whoosh", t0 - 0.1, 0.4], ["mark", t0 + 0.35]);
    news.push(t0);
    if (e.note) {
      const s = fit(e.note, 52, 620);
      const w = width(e.note, s);
      const [b, long] = [t0 + 0.75, Math.min(0.6, e.note.length * 0.05)];
      put(
        "top",
        pic(w, 80, write(e.note, 0, 58, s, INK), 4),
        b,
        Infinity,
        (t) => ({
          x: 540,
          y: y + 160,
          clip: [
            0,
            0,
            540 -
              w / 2 +
              (w * Math.ceil(clamp((t - b) / long) * e.note.length)) /
                e.note.length +
              1,
            VH,
            0,
          ],
        }),
      );
      for (let i = 0; i < 8; i++)
        cues.push(["tick", b + (i * long) / 8, i % 3]);
    }
    if (e.say) {
      const parts = marked(e.say);
      const { rows } = compose(parts, 0.36 * VH);
      let line = 0.36 * VH - rows.reduce((s, v) => s + v.up + v.down + 20, 0);
      rows.forEach((row, i) => {
        line += row.up;
        const words = [row.text, row.beside?.text].filter(Boolean).join(" ");
        const own = width(words, row.size, row.face);
        const [up, down] = [row.size * 1.12, row.size * 0.32];
        const art = pic(
          own,
          up + down,
          write(
            words,
            0,
            up,
            row.size,
            row.kind === "slant"
              ? c.soft
              : row.kind === "colour"
                ? c.bright
                : "#fbf6ea",
            "",
            row.face,
          ),
          row.size * 0.12,
        );
        const [b, low] = [t0 + 0.45 + i * 0.22, line + down];
        const at = line - up + (up + down) / 2;
        put("top", art, b, Infinity, (t) => {
          const k = out((t - b) / 0.34);
          return {
            x: 540,
            y: at + (1 - k) * (up + down),
            r: (1 - k) * 7,
            ...(k < 0.995
              ? { clip: [0, low - (up + down) * 1.05, 1080, low, 0] }
              : {}),
          };
        });
        line += row.down + 20;
      });
    }
    const crew = e.who ?? [];
    if (crew.length > 7) fail("end.who: at most seven");
    const pitch = Math.min(200, 1020 / Math.max(1, crew.length));
    crew.forEach((name, i) => {
      const b = t0 + 0.9 + i * 0.07;
      const art = face(who(name, "end.who"), pitch * 1.08);
      put("top", art, b, Infinity, (t) => ({
        x: 540 + (i - (crew.length - 1) / 2) * pitch,
        y:
          0.77 * VH +
          (1 - spring((t - b) / 0.4)) * 700 -
          (t - b > 0.4 ? Math.abs(Math.sin((t - b) * 5)) * 16 : 0),
        r: Math.sin(t * 3 + i) * 5,
      }));
      cues.push(["pop", b, i]);
    });
  }

  // Nobody should look at a picture that does not change.
  const spoken = r.end ? gone - 0.35 : end;
  const when2 = [0, ...news.filter((t) => t > 0 && t < spoken), spoken].sort(
    (a, b) => a - b,
  );
  when2.forEach((t, i) => {
    if (i && t - when2[i - 1] > 2.6)
      warnings.push(
        `nothing new happens from ${when2[i - 1].toFixed(1)} to ${t.toFixed(1)} s; add a beat there`,
      );
  });
  if (!news.some((t) => t < 0.3))
    warnings.push(
      "the first frame is only a face; give the first beat something to show",
    );

  // Music follows the story: quiet, a breath, then the groove.
  const moods = [];
  beats.forEach((b, i) => {
    const mood =
      b.mood ??
      (moods.at(-1)?.given
        ? null
        : i === 0
          ? "calm"
          : i === 1 || moods.length < 2
            ? "groove"
            : null);
    if (!mood) return;
    if (!["calm", "hold", "groove", "resolve"].includes(mood))
      fail(`${b.what}.mood is calm, hold, groove or resolve`);
    if (moods.at(-1)?.mood === mood) return;
    moods.push({ start: Math.max(0, b.t), mood, given: Boolean(b.mood) });
  });
  if (!moods.length || moods[0].start > 0)
    moods.unshift({ start: 0, mood: "calm" });
  if (r.end) moods.push({ start: gone - 0.35, mood: "resolve" });
  const scenes = moods.map((m, i) => ({
    start: m.start,
    length: (moods[i + 1]?.start ?? end) - m.start,
    mood: m.mood,
  }));

  // Words lie over the things that crowd in behind the head.
  sprites.sort((a, b) => Number(Boolean(a.words)) - Number(Boolean(b.words)));
  const moments = beats.map((b) =>
    Math.max(b.t + 0.05, Math.min(b.end - 0.25, b.t + 2.2)),
  );
  if (r.end) moments.push(end - 0.2);

  return {
    warnings,
    moments,
    sprites,
    cues: cues.filter((q) => q[1] >= 0 && q[1] < end),
    scenes,
    hits,
    cards,
    gone,
    crown,
    below: BELOW,
    ground: svg(
      1080,
      VH,
      `<defs><radialGradient id="a" cx=".85" cy="0" r=".62"><stop offset="0" stop-color="${c.glow}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient><radialGradient id="b" cx="0" cy="1" r=".55"><stop offset="0" stop-color="${c.glow}" stop-opacity=".7"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient></defs><rect width="1080" height="${VH}" fill="${c.ground}"/><rect width="1080" height="${VH}" fill="url(#a)"/><rect width="1080" height="${VH}" fill="url(#b)"/>`,
    ),
    shade: svg(
      1080,
      VH,
      `<defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.ground}" stop-opacity=".9"/><stop offset=".45" stop-color="${c.ground}" stop-opacity=".62"/><stop offset=".85" stop-color="${c.ground}" stop-opacity=".3"/></linearGradient><radialGradient id="b" cx=".5" cy=".58" r=".5"><stop offset="0" stop-color="${c.bright}" stop-opacity=".12"/><stop offset="1" stop-color="${c.bright}" stop-opacity="0"/></radialGradient></defs><rect width="1080" height="${VH}" fill="url(#a)"/><rect width="1080" height="${VH}" fill="url(#b)"/>`,
    ),
  };
}
