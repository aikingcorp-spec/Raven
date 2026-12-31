// Turns a short script into a scene folder: index.html, its files, and sound.wav.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compose } from "./sound.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(here, f), "utf8");
const files = readdirSync(join(here, "blocks")).sort();
export const blocks = new Function(
  `${read("motion.js")}\n${read("runtime.js")}\n${files.map((f) => read("blocks/" + f)).join("\n")}\nreturn blocks;`,
)();
const beatsOf = (s) => {
  const { beats } = blocks[s.type];
  return typeof beats === "function" ? beats(s) : beats;
};
const VIA = ["cut", "iris", "shape", "whip", "match"];

/** Lightness, chroma and hue of a #rrggbb colour in OKLCH. */
function oklch(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(A, B),
    ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  ];
}

export function catalog() {
  return Object.entries(blocks).map(([type, b]) => ({
    type,
    about: b.about,
    beats: beatsOf({ type }),
    look: b.look,
    fields: b.fields,
  }));
}

export function check(film, base) {
  const errors = [];
  const warnings = [];
  const file = (what, name) => {
    if (!name) return;
    if (!existsSync(resolve(base, name)))
      errors.push(`${what}: ${name} does not exist`);
  };
  if (!film.brand?.name) errors.push("brand.name is missing");
  if (!/^#[0-9a-f]{6}$/i.test(film.brand?.accent ?? ""))
    errors.push('brand.accent must look like "#6d7c3d"');
  file(
    "brand.logo",
    film.brand?.logo ?? (errors.push("brand.logo is missing"), null),
  );
  file("brand.mark", film.brand?.mark);
  for (const [k, v] of Object.entries(film.brand?.characters ?? {}))
    file("character " + k, v);
  if (!Array.isArray(film.scenes) || !film.scenes.length)
    return { errors: [...errors, "scenes is empty"], warnings };
  const bpm = film.bpm ?? 90;
  if (!(bpm >= 70 && bpm <= 130)) errors.push("bpm must be 70 to 130");
  if (film.mood && !["warm", "bright", "deep"].includes(film.mood))
    errors.push("mood is warm, bright or deep");
  const known = ["type", "beats", "look", "via"];
  let looks = [];
  film.scenes.forEach((s, i) => {
    const at = `scenes[${i}] ${s.type}`;
    const b = blocks[s.type];
    if (!b)
      return errors.push(
        `${at}: unknown type, use ${Object.keys(blocks).join(", ")}`,
      );
    for (const [k, about] of Object.entries(b.fields))
      if (
        about.includes("(required)") &&
        (s[k] === undefined || s[k] === "" || s[k]?.length === 0)
      )
        errors.push(`${at}: ${k} is missing. ${about}`);
    for (const k of Object.keys(s))
      if (!known.includes(k) && !(k in b.fields))
        errors.push(
          `${at}: unknown field ${k}, use ${Object.keys(b.fields).join(", ")}`,
        );
    if (
      s.look &&
      !["brand", "cool", "warm", "bright", "paper"].includes(s.look)
    )
      errors.push(`${at}: look is brand, cool, warm, bright or paper`);
    if (s.via && !VIA.includes(s.via))
      errors.push(`${at}: via is ${VIA.join(", ")}`);
    if (s.via === "match" && !b.entry)
      errors.push(
        `${at}: via match only works into ${Object.keys(blocks)
          .filter((k) => blocks[k].entry)
          .join(", ")}`,
      );
    if (
      s.beats !== undefined &&
      !(Number.isInteger(s.beats) && s.beats >= 2 && s.beats <= 32)
    )
      errors.push(`${at}: beats must be a whole number from 2 to 32`);
    for (const k of ["footage", "fill"]) file(at + " " + k, s[k]);
    const cast = [
      s.character,
      ...(s.characters ?? []),
      ...(s.inside ?? []),
      ...(s.stops ?? []).map((p) => p.character),
    ].filter(Boolean);
    for (const c of cast)
      if (!film.brand?.characters?.[c])
        errors.push(`${at}: character ${c} is not in brand.characters`);
    const text = JSON.stringify(
      Object.entries(s)
        .filter(
          ([k]) =>
            ![
              "type",
              "look",
              "via",
              "character",
              "characters",
              "inside",
              "footage",
              "fill",
              "items",
            ].includes(k),
        )
        .map(([, v]) => v),
    );
    const words = (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
    const seconds = ((s.beats ?? beatsOf(s)) * 60) / bpm;
    if (words / seconds > 8)
      warnings.push(
        `${at}: ${words} words in ${seconds.toFixed(1)}s is too much to read; cut words or add beats`,
      );
    if (seconds > (beatsOf(s) * 60 * 1.15) / bpm)
      warnings.push(
        `${at}: ${seconds.toFixed(1)}s is long for this scene and may feel empty; about ${beatsOf(s)} beats suits it`,
      );
    looks.push(s.look ?? b.look);
  });
  if (film.scenes[0].type !== "rush" && film.scenes[0].type !== "title")
    warnings.push(
      "open with rush or title: the first two seconds decide whether people stay",
    );
  if (!["end", "cast"].includes(film.scenes.at(-1).type))
    warnings.push("finish with an end or cast scene");
  looks.forEach((l, i) => {
    if (i > 1 && l === looks[i - 1] && l === looks[i - 2])
      warnings.push(
        `scenes[${i - 2}] to [${i}] share the look ${l}; change one`,
      );
  });
  const kinds = film.scenes.map((s) => s.type);
  kinds.forEach((k, i) => {
    if (i && k === kinds[i - 1])
      warnings.push(`scenes[${i - 1}] and [${i}] are both ${k}`);
  });
  return { errors, warnings };
}

export function build(scriptFile, out, ff) {
  const base = dirname(resolve(scriptFile));
  const film = JSON.parse(readFileSync(scriptFile, "utf8"));
  const { errors, warnings } = check(film, base);
  if (errors.length) throw Error("Fix the script:\n- " + errors.join("\n- "));
  mkdirSync(join(out, "media"), { recursive: true });
  const [, chroma, hue] = oklch(film.brand.accent);
  const c = Math.max(0.03, Math.min(0.17, chroma * 1.35));
  const lch = (l, k, a) =>
    `oklch(${l} ${k.toFixed(3)} ${hue.toFixed(1)}${a ? " / " + a : ""})`;
  // Inline SVG keeps logos sharp at any zoom and lets characters blink.
  const art = (name) => {
    const path = resolve(base, name);
    if (extname(path).toLowerCase() !== ".svg") {
      const to = `media/art-${name.replace(/[^\w.]+/g, "-")}`;
      copyFileSync(path, join(out, to));
      return `<img src="${to}" alt="">`;
    }
    let svg = readFileSync(path, "utf8").replace(
      /<\?xml[^>]*>|<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/g,
      "",
    );
    return svg
      .replace(/\bid="/g, 'id="ID-')
      .replace(/href="#/g, 'href="#ID-')
      .replace(/url\(#/g, "url(#ID-");
  };
  // Dark lettering turns light and the brand colour turns into its brighter tone.
  const swap = (svg) => {
    const { recolor, accent } = film.brand;
    if (recolor) svg = svg.replaceAll(recolor, "currentColor");
    return svg.replace(new RegExp(accent, "gi"), "var(--accent)");
  };
  const logo = swap(art(film.brand.logo)).replace(/ID-/g, "logo-");
  const mark = film.brand.mark
    ? swap(art(film.brand.mark)).replace(/ID-/g, "mark-")
    : logo;
  const flat = (svg) =>
    svg.startsWith("<svg")
      ? "data:image/svg+xml;base64," +
        Buffer.from(
          svg
            .replaceAll("currentColor", "#000")
            .replaceAll("var(--accent)", "#000")
            .replace(
              "<svg",
              svg.includes("xmlns=")
                ? "<svg"
                : '<svg xmlns="http://www.w3.org/2000/svg"',
            ),
        ).toString("base64")
      : "";
  const shape = flat(mark);
  const B = 60 / (film.bpm ?? 90);
  let start = 0;
  const footage = {};
  const scenes = film.scenes.map((s, i) => {
    const b = blocks[s.type];
    const length = (s.beats ?? beatsOf(s)) * B;
    const before = film.scenes[i - 1];
    const auto =
      !i ||
      before.type === "rush" ||
      (before.type === "title" && before.style === "matte")
        ? "cut"
        : b.entry && blocks[before.type].exit
          ? "match"
          : before.type === "decision" ||
              s.type === "decision" ||
              before.type === "tour"
            ? "iris"
            : ["end", "cast"].includes(s.type) && shape && film.brand.mark
              ? "shape"
              : "cut";
    for (const k of ["footage", "fill"]) {
      if (!s[k] || footage[s[k]]) continue;
      const id = Object.keys(footage).length;
      const still = /\.(png|jpe?g|webp)$/i.test(s[k]);
      ff(
        "-i",
        resolve(base, s[k]),
        ...(still ? [] : ["-t", String(length + 0.1)]),
        "-vf",
        `${still ? "" : "fps=30,"}scale=1280:720:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720`,
        ...(still ? ["-frames:v", "1"] : []),
        "-q:v",
        "3",
        join(out, `media/f${id}-%04d.jpg`),
      );
      footage[s[k]] = readdirSync(join(out, "media")).filter((f) =>
        f.startsWith(`f${id}-`),
      ).length;
    }
    const x = { ...s, start, length, via: s.via ?? auto };
    start += length;
    return x;
  });
  const duration = +start.toFixed(4);
  const lead = (s) =>
    ["iris", "shape", "whip"].includes(s.via)
      ? [[s.start - 0.36, s.start, s.via === "whip" ? 8 : 4]]
      : [];
  // Overlapping windows would make the first one win, so keep the finer sampling.
  const windows = scenes
    .flatMap((s) => [
      ...lead(s),
      ...(blocks[s.type].blur?.(s, s.length) ?? []).map(([a, b, n]) => [
        s.start + a,
        Math.min(s.start + b, s.start + s.length),
        n,
      ]),
    ])
    .sort((a, b) => b[2] - a[2])
    .map((w) => w.map((v) => +v.toFixed(3)));
  const names = Object.keys(footage);
  const script = {
    brand: { name: film.brand.name },
    hue,
    // Different scripts get different light, the same script always the same.
    seed:
      ([...JSON.stringify(film.scenes)].reduce(
        (a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0,
        7,
      ) >>>
        0) /
      2 ** 32,
    duration,
    scenes,
    logo,
    mark,
    shape,
    footage,
    characters: Object.fromEntries(
      Object.entries(film.brand.characters ?? {}).map(([k, v]) => [k, art(v)]),
    ),
    shutter: windows,
  };
  const vars = {
    accent: lch(0.72, c),
    "accent-soft": lch(0.89, Math.min(0.15, c * 1.05)),
    "on-accent": lch(0.24, 0.05),
    pale: lch(0.95, 0.05),
    "shell-1": lch(0.47, c * 0.62),
    "shell-2": lch(0.33, c * 0.5),
    "shell-3": lch(0.2, c * 0.32),
  };
  const fonts = film.brand.fonts ?? {};
  const face = (w, name, fallback) => {
    const from = name
      ? resolve(base, name)
      : join(here, "../../engine/assets", fallback);
    const to = `media/font-${w.replace(" ", "-")}${extname(from)}`;
    copyFileSync(from, join(out, to));
    return `@font-face{font-family:Film;src:url(${to});font-weight:${w}}`;
  };
  const js = JSON.stringify(script).replace(/</g, "\\u003c");
  writeFileSync(
    join(out, "index.html"),
    `<!doctype html>
<html lang="${film.lang ?? "vi"}">
<meta charset="utf-8">
<title>${film.brand.name.replace(/[<&]/g, "")}</title>
<style>
${face("100 599", fonts.regular, "BeVietnamPro-Medium.ttf")}
${face("600 900", fonts.bold, "BeVietnamPro-Bold.ttf")}
:root{${Object.entries(vars)
      .map(([k, v]) => `--${k}:${v}`)
      .join(";")}}
${read("kit.css")}
${[...new Set(scenes.map((s) => s.type))].map((t) => blocks[t].css).join("\n")}
</style>
<main id="film" data-composition-id="film" data-width="1920" data-height="1080" data-duration="${duration}" data-fps="30"></main>
<div hidden>${names.flatMap((n, id) => Array.from({ length: footage[n] }, (_, i) => `<img data-of="${n.replace(/"/g, "&quot;")}" src="media/f${id}-${String(i + 1).padStart(4, "0")}.jpg">`)).join("")}</div>
<script>window.SCRIPT = ${js};</script>
<script>
${read("motion.js")}
${read("runtime.js")}
${files.map((f) => read("blocks/" + f)).join("\n")}
${read("player.js")}
</script>
</html>
`,
  );
  const cues = scenes.flatMap((s) =>
    (blocks[s.type].cues?.(s, s.length) ?? []).map(([n, t, x]) => [
      n,
      s.start + t,
      x,
    ]),
  );
  writeFileSync(
    join(out, "sound.wav"),
    compose({
      bpm: film.bpm ?? 90,
      duration,
      mood: film.mood,
      scenes: scenes.map((s) => ({
        start: s.start,
        length: s.length,
        mood: blocks[s.type].mood,
      })),
      cues,
    }),
  );
  return {
    warnings,
    seconds: duration,
    scenes: scenes.map((s) => ({
      type: s.type,
      from: +s.start.toFixed(2),
      to: +(s.start + s.length).toFixed(2),
      via: s.via,
    })),
  };
}
