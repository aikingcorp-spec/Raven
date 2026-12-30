// A film as data: shots, the things that must stay the same, and what the user's own tools can do.
// Raven never calls a video service. It works out how each part should be made, writes the order for
// the agent to place with any tool, checks what comes back and joins the takes that were kept.
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { previs, validate } from "./previs.mjs";

export const RECIPES = JSON.parse(
  readFileSync(new URL("recipes.json", import.meta.url), "utf8"),
);
/** Ways a generator can work. A tool card lists the ones its tool really offers. */
const GENERATED = {
  text: "words only",
  first: "a first picture that starts to move",
  refs: "reference pictures, clips and sounds, each with one job",
  edit: "change one thing in an existing clip",
  extend: "go on from the end of an existing clip",
  avatar: "a presenter who speaks an exact script",
};
const MADE = {
  graphics:
    "`film build`, or your own HTML scene, or the user's motion or 3D tool",
  screen: "a recording of the real product",
  footage: "the user's own footage, trimmed",
};
const KINDS = {
  person: ["image", "face, hair, age, build and clothes", "its background"],
  product: ["image", "shape, colours, proportions and label", "its background"],
  place: [
    "image",
    "layout, furniture, materials and light",
    "any people in it",
  ],
  style: ["image", "colour, light and texture", "its content"],
  motion: ["video", "camera movement and timing", "how it looks"],
  voice: ["audio", "the voice", "its words"],
  rhythm: ["audio", "tempo and accents", "its melody"],
};
const MOVIE = "recipe size fps look never tools assets shots sound".split(" ");
const SHOT =
  "id beat scene seconds show uses say voice way tool source continues block text sound".split(
    " ",
  );
const TOOL =
  "via ways seconds images videos audios video_seconds faces multi sound tag cost_per_second notes".split(
    " ",
  );
const ASSET = "is files about keep ignore real".split(" ");

const listed = (o) => Object.keys(o).join(", ");
const round = (v) => +v.toFixed(2);
const extension = (f) => extname(f).slice(1).toLowerCase();

export function recipe(name, file) {
  if (!name)
    return Object.fromEntries(
      Object.entries(RECIPES).map(([k, r]) => [k, r.about]),
    );
  const r = RECIPES[name] ?? fail(`recipes are ${listed(RECIPES)}`);
  if (!file) return r;
  if (existsSync(file)) fail(file + " exists");
  const movie = {
    recipe: name,
    size: r.size,
    look: "",
    tools: {},
    assets: {},
    shots: r.beats.map((b) => ({
      id: b.id,
      seconds: b.seconds,
      way: b.ways[0],
      show: "",
    })),
  };
  writeFileSync(file, JSON.stringify(movie, null, 2) + "\n", { flag: "wx" });
  return { wrote: file, ...r };
}

function fail(text) {
  throw Error(text);
}

function load(file) {
  const root = dirname(resolve(file));
  const m = JSON.parse(readFileSync(file, "utf8"));
  const only = (what, o, fields) => {
    if (!o || typeof o !== "object" || Array.isArray(o))
      fail(what + " must be an object");
    for (const k of Object.keys(o))
      if (!fields.includes(k))
        fail(`${what}: unknown field ${k}; known: ${fields.join(", ")}`);
  };
  const local = (what, f) => {
    const p = resolve(root, f);
    return existsSync(p) ? p : fail(`${what}: ${f} does not exist`);
  };
  only("movie", m, MOVIE);
  const r =
    m.recipe === undefined
      ? null
      : (RECIPES[m.recipe] ?? fail(`recipe is ${listed(RECIPES)}`));
  m.size ??= r?.size ?? [1080, 1920];
  if (m.size.length !== 2 || m.size.some((v) => !(v >= 64) || v % 2))
    fail("size is two even numbers");
  m.fps ??= 30;
  m.never ??= [
    "subtitles",
    "written words",
    "logos that are not in the references",
  ];
  for (const [name, t] of Object.entries((m.tools ??= {}))) {
    const what = `tools.${name}`;
    only(what, t, TOOL);
    if (!t.ways?.length || t.ways.some((w) => !GENERATED[w]))
      fail(`${what}.ways lists ${listed(GENERATED)}`);
    if (!(
      t.seconds?.length === 2 &&
      t.seconds[0] > 0 &&
      t.seconds[1] >= t.seconds[0]
    ))
      fail(`${what}.seconds is [shortest, longest] of one clip`);
  }
  for (const [name, a] of Object.entries((m.assets ??= {}))) {
    const what = `assets.${name}`;
    only(what, a, ASSET);
    if (!KINDS[a.is]) fail(`${what}.is is ${listed(KINDS)}`);
    a.files = [a.files ?? []].flat().map((f) => local(what, f));
    if (!a.files.length && !a.about)
      fail(what + " needs files, or about in words");
    a.about ??= name;
  }
  if (!m.shots?.length) fail("shots is empty");
  const ids = new Set();
  for (const [i, s] of m.shots.entries()) {
    const what = `shots[${i}]`;
    only(what, s, SHOT);
    if (!/^[a-z0-9-]+$/i.test(s.id ?? "") || ids.has(s.id))
      fail(what + ".id must be its own short name of letters, digits and -");
    ids.add(s.id);
    if (!(s.seconds > 0)) fail(what + " needs seconds");
    if (!s.show?.trim()) fail(what + " needs show: what we see happen");
    if (s.way && !GENERATED[s.way] && !MADE[s.way])
      fail(`${what}.way is ${listed({ ...GENERATED, ...MADE })}`);
    if (s.tool && !m.tools[s.tool])
      fail(`${what}.tool: there is no tools.${s.tool}`);
    if (s.source) s.source = local(what + ".source", s.source);
    if (s.continues && !i) fail(what + " has nothing to continue");
    if (s.block) validate(s.block, what);
    // Naming something in the text is enough to use it.
    s.named = [
      ...new Set(
        [...s.show.matchAll(/\{([^}]*)\}/g)]
          .map((x) => x[1])
          .concat(s.uses ?? [], s.voice ?? []),
      ),
    ];
    for (const n of s.named)
      if (!m.assets[n]) fail(`${what}: there is no assets.${n}`);
  }
  const dir = file.replace(/\.json$/i, "") + ".raven";
  const book = join(dir, "takes.json");
  const takes = existsSync(book) ? JSON.parse(readFileSync(book, "utf8")) : {};
  const save = () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(book + ".new", JSON.stringify(takes, null, 1));
    renameSync(book + ".new", book);
  };
  return { m, r, dir, takes, save, root };
}

/** What a group of shots asks of a tool. */
function needs(m, shots, blocked) {
  const [s] = shots;
  const named = [...new Set(shots.flatMap((v) => v.named))].map((n) => ({
    name: n,
    ...m.assets[n],
  }));
  const files = (kind) =>
    named
      .filter((a) => KINDS[a.is][0] === kind)
      .flatMap((a) => a.files.map((file) => ({ file, asset: a })));
  const n = {
    images: files("image"),
    videos: files("video"),
    audios: files("audio"),
    real: named.some((a) => a.is === "person" && a.real && a.files.length),
    speech: shots.some((v) => v.say),
    seconds: shots.reduce((t, v) => t + v.seconds, 0),
    blocked: blocked && shots.every((v) => v.block),
  };
  const any = n.images.length + n.videos.length + n.audios.length || n.blocked;
  n.way =
    s.way ??
    (s.source ? "edit" : s.continues ? "extend" : any ? "refs" : "text");
  return n;
}

function against(tool, n, seconds) {
  const no = [];
  if (!tool.ways.includes(n.way))
    no.push(`it cannot work from ${GENERATED[n.way]}`);
  if (n.seconds > tool.seconds[1])
    no.push(`${round(n.seconds)} s is longer than its ${tool.seconds[1]} s`);
  if (n.way === "refs") {
    for (const kind of ["images", "videos", "audios"]) {
      const count = n[kind].length + (kind === "videos" && n.blocked ? 1 : 0);
      if (count > (tool[kind] ?? 0))
        no.push(`${count} reference ${kind}, it takes ${tool[kind] ?? 0}`);
    }
    const long = n.videos.reduce(
      (t, v) => t + seconds(v.file),
      n.blocked ? n.seconds : 0,
    );
    if (long > (tool.video_seconds ?? Infinity))
      no.push(
        `${round(long)} s of reference video, it takes ${tool.video_seconds} s`,
      );
  }
  if (
    n.real &&
    tool.faces === false &&
    ["refs", "first", "avatar"].includes(n.way)
  )
    no.push("it refuses pictures of real people");
  if (n.speech && n.way !== "avatar" && tool.sound === false)
    no.push("it makes no sound and somebody speaks");
  return no;
}

/** Shots of one scene are made in one go when a tool can do that: the surest way to keep them alike. */
function units(m, seconds) {
  const out = [];
  const choose = (shots) => {
    const options = shots[0].tool ? [shots[0].tool] : Object.keys(m.tools);
    // A layout clip is wanted, not needed.
    for (const blocked of [true, false]) {
      const n = needs(m, shots, blocked);
      const refused = {};
      for (const name of options) {
        const no = against(m.tools[name], n, seconds);
        if (shots.length > 1 && !m.tools[name].multi)
          no.push("one shot at a time");
        if (!no.length) return { n, tool: name, refused };
        refused[name] = no;
      }
      if (!blocked || !n.blocked) return { n, refused };
    }
  };
  for (const s of m.shots) {
    if (MADE[s.way]) {
      out.push({ shots: [s], made: true });
      continue;
    }
    const last = out.at(-1);
    const joins =
      last?.tool &&
      !last.made &&
      s.scene &&
      last.shots[0].scene === s.scene &&
      !s.source &&
      !s.continues &&
      !last.shots.some((v) => v.source || v.continues) &&
      last.shots.every((v) => v.way === s.way && v.tool === s.tool) &&
      s.way !== "avatar" &&
      s.way !== "first";
    const more = joins && choose([...last.shots, s]);
    if (more?.tool) Object.assign(last, more, { shots: [...last.shots, s] });
    else out.push({ shots: [s], ...choose([s]) });
  }
  return out.map((u) => ({
    ...u,
    id: u.shots.map((s) => s.id).join("+"),
    seconds: round(u.shots.reduce((t, s) => t + s.seconds, 0)),
  }));
}

const mark = (shots, assets) =>
  createHash("sha256")
    .update(JSON.stringify([shots.map(({ text, sound, ...s }) => s), assets]))
    .digest("hex")
    .slice(0, 12);

const tail = (dir, unit, take) => join(dir, "ends", `${unit}-${take.n}.png`);
const kept = (takes, id) => takes[id]?.find((t) => t.verdict === "keep");

function order(m, u, before, dir) {
  const { n, tool: name } = u;
  const tool = m.tools[name];
  const tag = {
    image: "@Image {n}",
    video: "@Video {n}",
    audio: "@Audio {n}",
    ...tool.tag,
  };
  const attach = [];
  const say = [];
  const count = { image: 0, video: 0, audio: 0 };
  const add = (kind, file) => {
    const t = tag[kind].replace("{n}", ++count[kind]);
    attach.push({ as: t, kind, file });
    return t;
  };
  const known = {};
  const warnings = [];
  if (n.way === "refs") {
    for (const { file, asset } of [...n.images, ...n.videos, ...n.audios])
      (known[asset.name] ??= []).push(add(KINDS[asset.is][0], file));
    for (const [key, tags] of Object.entries(known)) {
      const a = m.assets[key];
      const [, keep, ignore] = KINDS[a.is];
      say.push(
        `${tags.join(" and ")}: ${a.about}. Take ${a.keep ?? keep} from it; ignore ${a.ignore ?? ignore}.`,
      );
    }
    if (n.blocked) {
      const t = add("video", join(dir, "previs", u.id + ".mp4"));
      say.push(
        `${t}: a plain grey layout. Follow its camera movement, framing, positions and timing exactly; ignore its grey look and simple shapes.`,
      );
    }
    const end =
      before &&
      before.shots.at(-1).scene &&
      before.shots.at(-1).scene === u.shots[0].scene &&
      before.take &&
      tail(dir, before.id, before.take);
    if (
      end &&
      !(n.real && tool.faces === false) &&
      n.images.length < (tool.images ?? 0)
    )
      say.push(
        `${add("image", end)}: how the shot before ended. Keep the same place, light, clothes and positions; this is a new camera angle.`,
      );
  } else if (n.way === "first") {
    if (n.images.length !== 1)
      fail(`${u.id}: way "first" needs one picture, it has ${n.images.length}`);
    add("image", n.images[0].file);
    if (n.blocked)
      warnings.push(
        "this way cannot follow `block`; describe the camera in `show`",
      );
  } else if (n.way === "edit" || n.way === "extend") {
    const file =
      u.shots[0].source ?? (before?.take && join(dir, before.take.file));
    if (!file)
      return {
        waits: `keep a take of ${before?.id ?? "the shot before"} first`,
      };
    add("video", file);
    say.push(
      n.way === "edit"
        ? `Change only this in ${attach[0].as}; keep everything else, including camera and timing:`
        : `Extend ${attach[0].as}. Go on without a cut:`,
    );
  }
  if (u.shots.some((s) => s.block) && !n.blocked)
    warnings.push(
      u.shots.every((s) => s.block)
        ? "no tool takes the `block` layout here, so it is left out; describe the camera in `show`"
        : "the `block` layout is left out: give every shot of this order one, or put the shot in its own scene",
    );
  const words = (s) => {
    const seen = s.show.replace(/\{([^}]*)\}/g, (_, k) =>
      known[k] ? `${m.assets[k].about} (${known[k][0]})` : m.assets[k].about,
    );
    const voice =
      s.voice && known[s.voice]
        ? ` with the voice of ${known[s.voice][0]}`
        : "";
    return (
      seen.trim() + (s.say ? ` Spoken${voice}, word for word: "${s.say}"` : "")
    );
  };
  const [least] = tool.seconds;
  if (n.way === "avatar") {
    const script = u.shots
      .map((s) => s.say)
      .filter(Boolean)
      .join(" ");
    if (!script) fail(`${u.id}: an avatar needs say`);
    return {
      attach: n.images.map((v) => ({ kind: "image", file: v.file })),
      script,
      prompt: words({ ...u.shots[0], say: "" }),
      seconds: "as long as the script",
      warnings,
    };
  }
  if (u.shots.length > 1) {
    let at = 0;
    say.push("Shot list with hard cuts:");
    for (const s of u.shots)
      say.push(`${round(at)}-${round((at += s.seconds))} s: ${words(s)}`);
    if (u.shots.some((s) => s.seconds % 1))
      warnings.push("shot lists work best with whole seconds");
  } else say.push(words(u.shots[0]));
  if (m.look) say.push(`Look: ${m.look}.`);
  if (m.never.length) say.push(`No ${m.never.join(", no ")}.`);
  const ask = Math.max(least, Math.ceil(u.seconds));
  return {
    attach,
    prompt: say.join("\n"),
    seconds: ask,
    ...(tool.cost_per_second
      ? { cost: round(ask * tool.cost_per_second) }
      : {}),
    ...(ask > u.seconds
      ? {
          spare: `${round(ask - u.seconds)} s; choose the best part with --in when you keep it`,
        }
      : {}),
    warnings,
  };
}

/** The whole film: what is done, what to order next and what stands in the way. */
export async function direct(file, probe) {
  const { m, r, dir, takes } = load(file);
  const seconds = (f) => probe(f).seconds;
  const total = round(m.shots.reduce((t, s) => t + s.seconds, 0));
  const warnings = [];
  if (r && (total < r.seconds[0] || total > r.seconds[1]))
    warnings.push(`${total} s; this recipe suits ${r.seconds.join(" to ")} s`);
  if (r && m.shots[0])
    warnings.push(
      ...(m.shots[0].text || m.shots[0].say || m.shots[0].seconds <= 4
        ? []
        : [
            `the first shot is long and says nothing. First seconds: ${r.first}`,
          ]),
    );
  const same = new Set(m.shots.map((s) => s.seconds));
  if (m.shots.length > 4 && same.size === 1)
    warnings.push("every shot has the same length");
  let before;
  const list = [];
  for (const u of units(m, seconds)) {
    const take = kept(takes, u.id);
    const id = { unit: u.id, seconds: u.seconds };
    const all = takes[u.id] ?? [];
    const misses = all.filter((t) => t.verdict === "no").map((t) => t.why);
    if (take) {
      const stale = take.mark !== mark(u.shots, assetsOf(m, u.shots));
      list.push({
        ...id,
        state: "kept",
        take: take.n,
        ...(stale ? { stale: "the shot changed after this take" } : {}),
      });
    } else if (u.made)
      list.push({
        ...id,
        state: "make",
        way: u.shots[0].way,
        with: MADE[u.shots[0].way],
        show: u.shots[0].show,
        ...(misses.length ? { misses } : {}),
      });
    else if (!u.tool)
      list.push({
        ...id,
        state: "blocked",
        way: u.n.way,
        why: Object.keys(u.refused).length
          ? u.refused
          : "tools is empty: write a card for each video tool you can call",
      });
    else {
      const o = order(m, u, before, dir);
      if (u.n.blocked && u.n.way === "refs" && !o.waits) {
        const to = join(dir, "previs", u.id + ".mp4");
        mkdirSync(dirname(to), { recursive: true });
        await previs(u.shots, m.size, to);
      }
      list.push({
        ...id,
        state: o.waits ? "waits" : "order",
        way: u.n.way,
        tool: u.tool,
        via: m.tools[u.tool].via,
        ...o,
        ...(all.some((t) => !t.verdict)
          ? { undecided: all.filter((t) => !t.verdict).map((t) => t.n) }
          : {}),
        ...(misses.length ? { misses } : {}),
        ...(Object.keys(u.refused).length ? { not: u.refused } : {}),
      });
    }
    before = { ...u, take };
  }
  const cost = list.reduce((t, u) => t + (u.cost ?? 0), 0);
  return {
    recipe: m.recipe,
    seconds: total,
    size: m.size,
    ...(cost ? { cost_of_open_orders: round(cost) } : {}),
    ...(r ? { rules: r.rules, finish: r.finish } : {}),
    warnings,
    units: list,
  };
}

const assetsOf = (m, shots) =>
  [...new Set(shots.flatMap((s) => s.named))]
    .sort()
    .map((n) => [
      n,
      { ...m.assets[n], files: m.assets[n].files.map((f) => basename(f)) },
    ]);

function unitOf(loaded, id, probe) {
  const all = units(loaded.m, (f) => probe(f).seconds);
  const i = all.findIndex((u) => u.id === id);
  return i < 0
    ? fail(`units are ${all.map((u) => u.id).join(", ")}`)
    : [all[i], all[i - 1]];
}

/** Files a finished clip under its unit, measures it and lays it beside its references. */
export function take(file, id, clip, { probe, ff, still, cuts, cost }) {
  const loaded = load(file);
  const { m, dir, takes, save } = loaded;
  const [u, before] = unitOf(loaded, id, probe);
  const info = probe(clip);
  if (!(info.seconds > 0)) fail(clip + " is not a video");
  const list = (takes[id] ??= []);
  const n = (list.at(-1)?.n ?? 0) + 1;
  for (const d of ["takes", "sheets"])
    mkdirSync(join(dir, d), { recursive: true });
  const name = join("takes", `${id}-${n}.${extension(clip) || "mp4"}`);
  copyFileSync(clip, join(dir, name));
  const warnings = [];
  if (info.seconds < u.seconds - 0.1 && u.shots[0].way !== "avatar")
    warnings.push(
      `${round(info.seconds)} s long, the film needs ${u.seconds} s`,
    );
  const [want, got] = [m.size, info.size].map(([w, h]) => w / h);
  if (Math.abs(got / want - 1) > 0.03)
    warnings.push(
      `shape ${info.size.join("x")}: the edges will be cut to fit ${m.size.join("x")}`,
    );
  else if (info.size[0] < m.size[0] * 0.6)
    warnings.push(
      `only ${info.size.join("x")}; it will look soft at ${m.size.join("x")}`,
    );
  const found = cuts(clip);
  if (!u.made && found.length !== u.shots.length - 1)
    warnings.push(
      `${found.length} cuts found at ${found.map(round).join(", ") || "-"}, ${u.shots.length - 1} planned`,
    );
  for (const [a, b] of still(clip))
    warnings.push(`almost nothing moves from ${a} to ${b} s`);
  if (!info.audio_seconds && u.shots.some((s) => s.say))
    warnings.push("no sound, but somebody should speak");
  // References and the end of the shot before on top, the clip below.
  const refs = u.shots
    .flatMap((s) => s.named)
    .filter((v, i, a) => a.indexOf(v) === i)
    .flatMap((k) =>
      KINDS[m.assets[k].is][0] === "image"
        ? m.assets[k].files.map((f) => [k, f])
        : [],
    );
  const prior = before && kept(takes, before.id);
  if (prior) refs.push([`end of ${before.id}`, tail(dir, before.id, prior)]);
  const columns = 5;
  const top = refs.slice(0, columns);
  const cells = [
    ...top,
    ...Array.from({ length: columns - top.length }, () => null),
  ];
  const times = Array.from({ length: columns * 2 }, (_, i) =>
    round((info.seconds * (i + 0.5)) / (columns * 2)),
  );
  const work = mkdtempSync(join(dir, ".sheet-"));
  const sheet = join(dir, "sheets", `${id}-${n}.png`);
  try {
    const [cw, ch] = m.size[0] > m.size[1] ? [480, 270] : [270, 480];
    [...cells, ...times].forEach((c, i) => {
      const source =
        c === null
          ? []
          : typeof c === "number"
            ? ["-ss", String(c), "-i", clip]
            : ["-i", c[1]];
      ff(
        "-f",
        "lavfi",
        "-i",
        `color=0x202020:s=${cw}x${ch}`,
        ...source,
        "-filter_complex",
        source.length
          ? `[1:v]setpts=PTS-STARTPTS,scale=${cw}:${ch}:force_original_aspect_ratio=decrease[a];[0:v][a]overlay=(W-w)/2:(H-h)/2`
          : "[0:v]null",
        "-frames:v",
        "1",
        join(work, String(i).padStart(3, "0") + ".png"),
      );
    });
    ff(
      "-i",
      join(work, "%03d.png"),
      "-vf",
      `tile=${columns}x3:padding=4`,
      "-frames:v",
      "1",
      sheet,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  list.push({
    n,
    file: name,
    tool: u.tool ?? u.shots[0].way,
    seconds: round(info.seconds),
    mark: mark(u.shots, assetsOf(m, u.shots)),
    ...(cost ? { cost } : {}),
    warnings,
  });
  save();
  return {
    take: n,
    seconds: round(info.seconds),
    warnings,
    sheet,
    top_row: top.map(([k]) => k),
    clip_times: times,
    look_for: [
      "same face, hair and clothes as the references",
      "hands, objects and labels stay whole",
      "same place and light as the shot before",
      "the action starts and ends as written",
    ],
  };
}

export function keep(file, id, n, { probe, ff, from = 0, why }) {
  const loaded = load(file);
  const { m, dir, takes, save } = loaded;
  const [u] = unitOf(loaded, id, probe);
  const t =
    takes[id]?.find((v) => v.n === Number(n)) ??
    fail(`${id} has takes ${takes[id]?.map((v) => v.n).join(", ") || "none"}`);
  if (why) {
    Object.assign(t, { verdict: "no", why });
    delete t.in;
  } else {
    const last =
      u.n?.way === "avatar" ? t.seconds : Math.min(t.seconds, from + u.seconds);
    if (from >= t.seconds - 0.2) fail(`the take is ${t.seconds} s long`);
    if (last - from < u.seconds - 0.1 && u.n?.way !== "avatar") t.short = true;
    for (const o of takes[id]) if (o.verdict === "keep") delete o.verdict;
    Object.assign(t, { verdict: "keep", in: from, out: round(last) });
    delete t.why;
    mkdirSync(join(dir, "ends"), { recursive: true });
    const end = tail(dir, id, t);
    // The very last frame is not always there to be read.
    ff(
      "-ss",
      String(Math.max(0, last - 0.12)),
      "-i",
      join(dir, t.file),
      "-frames:v",
      "1",
      "-update",
      "1",
      end,
    );
    if (!existsSync(end)) fail("cannot read the end of the take");
  }
  save();
  return {
    unit: id,
    take: t.n,
    verdict: t.verdict,
    ...(t.verdict === "keep" ? { from: t.in, to: t.out } : { why }),
  };
}

/** The kept takes as one raven job. A draft shows cards or grey layouts for what is missing. */
export function assemble(file, jobDir, { probe, draft }) {
  const { m, dir, takes, root } = load(file);
  const shots = [];
  const layers = [];
  const audio = [];
  const starts = {};
  const missing = [];
  let at = 0;
  const frames = (s) => Math.round(s * m.fps) / m.fps;
  for (const u of units(m, (f) => probe(f).seconds)) {
    const t = kept(takes, u.id);
    let length = frames(u.seconds);
    if (t) {
      length = Math.min(
        u.n?.way === "avatar" ? Infinity : length,
        Math.floor((t.seconds - t.in) * m.fps) / m.fps,
      );
      const src = join(dir, t.file);
      shots.push({ src, in: t.in, duration: length });
      if (probe(src).audio_seconds && u.shots[0].sound !== false)
        audio.push({
          src,
          in: t.in,
          at,
          duration: length,
          fade_in: 0.02,
          fade_out: 0.04,
          ...(typeof u.shots[0].sound === "number"
            ? { gain_db: u.shots[0].sound }
            : {}),
        });
    } else {
      missing.push(u.id);
      const grey = join(dir, "previs", u.id + ".mp4");
      const has = u.n?.blocked && existsSync(grey);
      shots.push(
        has
          ? { src: grey, duration: length }
          : { color: "#30343a", duration: length },
      );
    }
    let start = at;
    for (const s of u.shots) {
      starts[s.id] = start;
      const long = Math.min(frames(s.seconds), at + length - start);
      if (long <= 0) break;
      if (s.text) {
        const x = typeof s.text === "string" ? { text: s.text } : s.text;
        layers.push({
          style: "title",
          duration: Math.max(0.1, long - (x.at ?? 0)),
          ...x,
          at: start + (x.at ?? 0),
        });
      }
      if (!t)
        layers.push({
          text: `${s.id}: ${s.show.replace(/[{}]/g, "").slice(0, 110)}`,
          style: "caption",
          at: start,
          duration: long,
        });
      start += frames(s.seconds);
    }
    at += length;
  }
  if (missing.length && !draft)
    fail(
      `no kept take for ${missing.join(", ")}; --draft shows cards for them`,
    );
  for (const s of m.sound ?? []) {
    const src = resolve(root, s.src ?? fail("sound needs src"));
    if (!existsSync(src)) fail(`sound: ${s.src} does not exist`);
    const from =
      typeof s.at === "string"
        ? (starts[s.at] ?? fail(`sound: there is no shot ${s.at}`))
        : (s.at ?? 0);
    audio.push({
      ...s,
      src,
      at: from,
      duration: Math.min(
        s.duration ?? Infinity,
        at - from,
        (probe(src).audio_seconds ?? Infinity) - (s.in ?? 0),
      ),
    });
  }
  const job = join(jobDir, "job.json");
  const near = (v) =>
    v.src ? { ...v, src: relative(resolve(jobDir), resolve(v.src)) } : v;
  writeFileSync(
    job,
    JSON.stringify(
      {
        version: 1,
        size: m.size,
        fps: m.fps,
        shots: shots.map(near),
        layers,
        audio: audio.map(near),
      },
      null,
      1,
    ),
  );
  return { job, seconds: round(at), missing };
}
