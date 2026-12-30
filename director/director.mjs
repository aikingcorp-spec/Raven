#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { floorplan, sketch } from "./board.mjs";
import { make, media, price } from "./media.mjs";
import { castList, describe, exam, mark, repair, visible } from "./prompt.mjs";
import { check, difficulty } from "./rules.mjs";
import { load } from "./story.mjs";
import { facing } from "./world.mjs";

const HELP = `director: plan a film with people and places so that the shots fit together

  director check story.json                 continuity errors, found by arithmetic
  director board story.json NEW_DIR         layouts, floor plans, animatic, prompts; free
  director cast DIR --media FILE --budget USD     portraits and empty rooms to refer to
  director draw DIR --media FILE --budget USD     a still for every shot, checked, tried again
  director film DIR --media FILE --budget USD     a clip from every accepted still
  director ask DIR SHOT                     the questions about a result, without the answers
  director answer DIR SHOT ANSWERS.json     marks it against the plan
  director take DIR SHOT FILE               hand in a picture or clip made elsewhere
  director cut DIR                          job.json for raven render

--shots A,B limits draw and film. --tries N, 1 to 5, is the most per shot (default 3).
--dry shows the calls and their price. The media file is explained in the README.`;
const args = process.argv.slice(2);
const flag = (n) => {
  const at = args.indexOf(n);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const dry = args.includes("--dry") && !!args.splice(args.indexOf("--dry"), 1);
const [mediaFile, budget, only, tries] = [
  "--media",
  "--budget",
  "--shots",
  "--tries",
].map(flag);
const [command, input, second, third] = args;
const raven = process.env.RAVEN ?? "raven";
const json = (f) => JSON.parse(readFileSync(f, "utf8"));
const save = (f, v) => {
  writeFileSync(f + ".new", JSON.stringify(v, null, 1));
  renameSync(f + ".new", f);
};
const run = (program, list) => {
  const r = spawnSync(program, list, { encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.error) throw Error(`${program}: ${r.error.message}`);
  if (r.status !== 0)
    throw Error(`${program} failed: ${(r.stderr || r.stdout).slice(-500)}`);
  return r.stdout;
};

function board(file, dir) {
  if (existsSync(dir)) throw Error(dir + " exists");
  const story = load(file);
  const findings = check(story);
  mkdirSync(join(dir, "layout"), { recursive: true });
  const { shots } = story;
  const scenes = [...new Set(shots.map((s) => s.scene))];
  const stills = [];
  for (const s of shots) {
    writeFileSync(join(dir, "layout", s.id + ".svg"), sketch(story, s));
    writeFileSync(
      join(dir, "layout", s.id + "-end.svg"),
      sketch(story, s, s.afterwards),
    );
    stills.push(
      ["layout/" + s.id, s.seconds / 2],
      ["layout/" + s.id + "-end", s.seconds / 2],
    );
  }
  for (const k of scenes)
    writeFileSync(
      join(dir, "layout", `plan-${k + 1}.svg`),
      floorplan(
        story,
        shots.filter((s) => s.scene === k),
      ),
    );
  const rooms = castList(story).filter((c) => c.wall);
  for (const c of rooms)
    writeFileSync(
      join(dir, "layout", c.name + ".svg"),
      sketch(story, {
        cam: facing(c.wall, c.room.size, story.aspectRatio),
        room: c.room,
        views: {},
        state: {},
      }),
    );
  // raven draws the vectors, so the board needs no browser.
  const wide = Math.min(1280, story.size[0]);
  const size = [wide, Math.round(wide / story.aspectRatio / 2) * 2];
  const width = size[0] / Math.min(...size);
  const film = (list, out, extra = []) => {
    const at = (i) => list.slice(0, i).reduce((t, v) => t + v[1], 0);
    save(join(dir, "layout", out + ".json"), {
      version: 1,
      size,
      fps: 10,
      shots: list.map(([, d]) => ({ color: "#eef0ee", duration: d })),
      layers: [
        ...list
          .map(([n, d, w]) => [n, d, w])
          .map(([n, d, w], i) => ({
            image: `../${n}.svg`,
            at: at(i),
            duration: d,
            size: w ?? width,
            enter: "none",
            exit: "none",
          })),
        ...extra,
      ],
    });
    run(raven, [
      "render",
      join(dir, "layout", out + ".json"),
      join(dir, out + ".mp4"),
    ]);
  };
  let t = 0;
  const lines = shots.flatMap((s) => {
    const at = t;
    t += s.seconds;
    return s.say
      ? [{ text: s.say.line, style: "caption", at, duration: s.seconds }]
      : [];
  });
  film(
    stills.map(([n, d]) => [n, Math.round(d * 10) / 10]),
    "animatic",
    lines,
  );
  film(
    [
      ...shots.map((s) => ["layout/" + s.id, 1]),
      ...scenes.map((k) => [
        `layout/plan-${k + 1}`,
        1,
        (size[1] / 700) * (900 / size[1]),
      ]),
      ...rooms.map((c) => ["layout/" + c.name, 1]),
    ],
    "sheet",
  );
  const ffmpeg = JSON.parse(run(raven, ["doctor"])).ffmpeg_path ?? "ffmpeg";
  const count = shots.length + scenes.length;
  const pad = (i) => String(i).padStart(2, "0") + ".png";
  run(ffmpeg, [
    "-v",
    "error",
    "-y",
    "-i",
    join(dir, "sheet.mp4"),
    "-vf",
    "select=eq(mod(n\\,10)\\,5)",
    "-fps_mode",
    "passthrough",
    join(dir, "layout", "%02d.png"),
  ]);
  shots.forEach((s, i) =>
    renameSync(
      join(dir, "layout", String(i + 1).padStart(2, "0") + ".png"),
      join(dir, "layout", s.id + ".png"),
    ),
  );
  rooms.forEach((c, i) =>
    renameSync(
      join(dir, "layout", pad(count + i + 1)),
      join(dir, "layout", c.name + ".png"),
    ),
  );
  scenes.forEach((k, i) =>
    renameSync(
      join(
        dir,
        "layout",
        String(shots.length + i + 1).padStart(2, "0") + ".png",
      ),
      join(dir, `plan-${k + 1}.png`),
    ),
  );
  run(ffmpeg, [
    "-v",
    "error",
    "-y",
    "-i",
    join(dir, "sheet.mp4"),
    "-vf",
    `select=eq(mod(n\\,10)\\,5)*lt(n\\,${count * 10}),scale=640:-2,tile=3x${Math.ceil(count / 3)}:padding=6`,
    "-frames:v",
    "1",
    join(dir, "sheet.png"),
  ]);
  save(join(dir, "story.json"), {
    file: resolve(file),
    sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
  });
  save(join(dir, "takes.json"), { spent: 0, calls: [], shots: {} });
  save(
    join(dir, "shots.json"),
    shots.map((s) => ({
      id: s.id,
      seconds: s.seconds,
      lens: s.cam.lens,
      camera: s.cam.at.map((v) => +v.toFixed(2)),
      people: visible(s).map(([n]) => n),
      difficulty: difficulty(s),
      ...describe(story, s, pictures(story, s, dir, {})),
    })),
  );
  return {
    findings,
    shots: shots.length,
    seconds: t,
    look_at: [
      join(dir, "sheet.png"),
      ...scenes.map((k) => join(dir, `plan-${k + 1}.png`)),
      join(dir, "animatic.mp4"),
    ],
  };
}

/** References live beside the story, so a new board does not pay for them again. */
const reference = (story, c) =>
  join(
    story.root,
    "refs",
    `${c.name}-${createHash("sha256").update(c.prompt).digest("hex").slice(0, 8)}.png`,
  );
/** Pictures in order of worth. A provider that takes fewer gets the first ones. */
function pictures(story, s, dir, takes, most = 99) {
  const own = (p) => resolve(story.root, p);
  const made = Object.fromEntries(
    castList(story)
      .map((c) => [c.name, reference(story, c)])
      .filter(([, f]) => existsSync(f)),
  );
  const portrait = (n) =>
    story.people[n].picture
      ? own(story.people[n].picture)
      : made["person-" + n];
  const room =
    made[`place-${s.name}-${s.wall}`] ??
    (s.room.picture && own(s.room.picture));
  const before = story.shots[story.shots.indexOf(s) - 1];
  const last = before?.scene === s.scene && takes.shots?.[before.id]?.picture;
  return [
    { kind: "layout", file: join(dir, "layout", s.id + ".png") },
    ...visible(s)
      .filter(([n]) => portrait(n))
      .map(([n]) => ({ kind: "person", person: n, file: portrait(n) })),
    ...(room ? [{ kind: "place", file: room }] : []),
    ...(last ? [{ kind: "before", file: join(dir, last) }] : []),
  ].slice(0, most);
}

function open(dir) {
  const { file, sha256 } = json(join(dir, "story.json"));
  if (createHash("sha256").update(readFileSync(file)).digest("hex") !== sha256)
    throw Error("the story changed after the board; make a new board");
  const story = load(file);
  const book = join(dir, "takes.json");
  return { story, takes: json(book), keep: (t) => save(book, t) };
}
const shot = (story, id) => {
  const s = story.shots.find((v) => v.id === id);
  if (!s)
    throw Error(
      `no shot ${id}; there are ${story.shots.map((v) => v.id).join(", ")}`,
    );
  return s;
};
const isVideo = (f) => /\.(mp4|mov|webm)$/i.test(f);

/** What can be measured on a clip without anyone looking. */
function measure(file, s) {
  const info = JSON.parse(run(raven, ["probe", file]));
  const wrong = [];
  if (info.seconds < s.seconds - 0.3)
    wrong.push(`only ${info.seconds} s of ${s.seconds}`);
  const ffmpeg = JSON.parse(run(raven, ["doctor"])).ffmpeg_path ?? "ffmpeg";
  const log = run(ffmpeg, [
    "-v",
    "error",
    "-i",
    file,
    "-an",
    "-vf",
    "select='gt(scene,0.35)',metadata=print:file=-",
    "-f",
    "null",
    "-",
  ]);
  const cuts = [...log.matchAll(/pts_time:([\d.]+)/g)].map((m) => +m[1]);
  if (cuts.length) wrong.push(`cuts inside the shot at ${cuts.join(", ")} s`);
  return wrong;
}
function still(dir, file) {
  if (!isVideo(file)) return file;
  const out = file.replace(/\.\w+$/, "-look.png");
  const ffmpeg = JSON.parse(run(raven, ["doctor"])).ffmpeg_path ?? "ffmpeg";
  run(ffmpeg, [
    "-v",
    "error",
    "-y",
    "-i",
    join(dir, file),
    "-vf",
    "select=eq(n\\,0)+gte(t\\,1.5)*lt(prev_selected_t\\,1.5),scale=960:-2",
    "-frames:v",
    "1",
    join(dir, out),
  ]);
  return out;
}
const asked = (story, s) =>
  exam(story, s).map(({ id, ask, answers }) => ({ id, ask, answers }));
const examText = (story, s) =>
  `Look at the picture and answer every question with one of its answers. Judge only what is visible. "left" and "right" mean the edges of the picture as you see it. Reply with one JSON object that maps each id to its answer and nothing else.\n${JSON.stringify(asked(story, s))}`;

function settle(dir, takes, s, story, file, answers) {
  const entry = (takes.shots[s.id] ??= {});
  const kind = isVideo(file) ? "video" : "picture";
  const result = mark(exam(story, s), answers);
  const measured = kind === "video" ? measure(join(dir, file), s) : [];
  const take = {
    file,
    kind,
    score: +result.score.toFixed(2),
    wrong: result.wrong,
    measured,
    pass: result.pass && !measured.length,
  };
  (entry.takes ??= []).push(take);
  if (take.pass) entry[kind] = file;
  return take;
}

async function shoot(dir, kind) {
  if (!mediaFile) throw Error("give --media");
  const all = media(mediaFile);
  const p = all.providers[all[kind]];
  if (!p) throw Error(`the media file names no ${kind} provider`);
  const judge = all.providers[all.answers];
  const { story, takes, keep } = open(dir);
  const errors = check(story).filter((f) => f.level === "error");
  if (errors.length)
    throw Error(
      `the plan has ${errors.length} errors; run director check first`,
    );
  const limit = Number(budget);
  if (!dry && p.kind !== "hand" && !(limit >= 0))
    throw Error(
      "give --budget in dollars; it covers all calls of this board so far",
    );
  const most = Number(tries ?? 3);
  if (!(most >= 1 && most <= 5)) throw Error("--tries is 1 to 5");
  const list = only
    ? only.split(",").map((id) => shot(story, id))
    : story.shots;
  const report = [];
  for (const s of list) {
    const entry = (takes.shots[s.id] ??= {});
    if (entry[kind]) {
      report.push({ shot: s.id, kept: entry[kind] });
      continue;
    }
    if (kind === "video" && !entry.picture && !dry) {
      report.push({ shot: s.id, waiting: "no accepted still" });
      continue;
    }
    let note = repair(
      entry.takes?.filter((t) => t.kind === kind).at(-1)?.wrong ?? [],
    );
    for (
      let n = entry.takes?.filter((t) => t.kind === kind).length ?? 0;
      n < most;
      n++
    ) {
      const used =
        kind === "picture" ? pictures(story, s, dir, takes, p.pictures) : [];
      const words = describe(story, s, used);
      const [low, high] = p.seconds ?? [0, 1e9];
      const request = {
        prompt: [kind === "picture" ? words.picture : words.motion, note]
          .filter(Boolean)
          .join("\n"),
        pictures: used.map((q) => q.file),
        first:
          kind === "video" && entry.picture
            ? join(dir, entry.picture)
            : undefined,
        seconds: Math.min(high, Math.max(low, Math.ceil(s.seconds))),
        size: story.size,
        seed: 1000 + n,
      };
      const cost = price(p, kind === "video" ? request.seconds : 0);
      const file = `${s.id}-${kind}-${n + 1}.${kind === "video" ? "mp4" : "png"}`;
      if (dry || p.kind === "hand") {
        save(join(dir, `${s.id}-${kind}.request.json`), request);
        report.push({
          shot: s.id,
          price: cost,
          request: join(dir, `${s.id}-${kind}.request.json`),
          ...(p.kind === "hand"
            ? { next: `make it, then: director take ${dir} ${s.id} FILE` }
            : {}),
        });
        break;
      }
      const judging = judge?.kind === "command" ? price(judge) : 0;
      if (takes.spent + cost + judging > limit + 1e-9) {
        report.push({
          shot: s.id,
          stopped: `budget: ${takes.spent.toFixed(2)} spent, the next try costs ${(cost + judging).toFixed(2)}`,
        });
        break;
      }
      // Booked before the call: a crash must never hide money that may be gone.
      const call = {
        shot: s.id,
        kind,
        file,
        price: cost + judging,
        at: new Date().toISOString(),
        state: "sent",
      };
      takes.calls.push(call);
      takes.spent = +(takes.spent + cost + judging).toFixed(6);
      keep(takes);
      console.error(`${s.id}: ${kind}, try ${n + 1} of ${most}`);
      try {
        await make(p, request, join(dir, file));
      } catch (error) {
        call.state = "failed: " + error.message;
        keep(takes);
        report.push({ shot: s.id, failed: error.message });
        // Nobody knows whether a lost call was paid for, so a person decides about the next one.
        break;
      }
      call.state = "done";
      keep(takes);
      if (judge?.kind !== "command") {
        entry.open = file;
        keep(takes);
        report.push({
          shot: s.id,
          made: file,
          next: `look at it: director ask ${dir} ${s.id}`,
        });
        break;
      }
      const reply = await make(judge, {
        prompt: examText(story, s),
        pictures: [join(dir, still(dir, file))],
        size: story.size,
      });
      const answers = JSON.parse(/\{[^{}]*\}/.exec(reply)?.[0] ?? "{}");
      const take = settle(dir, takes, s, story, file, answers);
      keep(takes);
      if (take.pass) {
        report.push({
          shot: s.id,
          accepted: file,
          tries: n + 1,
          score: take.score,
        });
        break;
      }
      note = repair(take.wrong);
      if (n + 1 === most)
        report.push({
          shot: s.id,
          rejected: file,
          wrong: take.wrong,
          measured: take.measured,
          next: "simplify the shot, or accept one with director take",
        });
    }
  }
  return { spent: takes.spent, report };
}

async function cast(dir) {
  if (!mediaFile) throw Error("give --media");
  const all = media(mediaFile);
  const p = all.providers[all.picture];
  if (!p) throw Error("the media file names no picture provider");
  const { story, takes, keep } = open(dir);
  const limit = Number(budget);
  if (!dry && p.kind !== "hand" && !(limit >= 0))
    throw Error("give --budget in dollars");
  if (!dry) mkdirSync(join(story.root, "refs"), { recursive: true });
  const report = [];
  const list = castList(story);
  for (const c of list) {
    const file = reference(story, c);
    if (existsSync(file)) {
      report.push({ name: c.name, kept: file });
      continue;
    }
    const earlier = list.find((o) => o.name === "place-" + c.after);
    const used = c.wall
      ? [
          join(dir, "layout", c.name + ".png"),
          ...(earlier &&
          (existsSync(reference(story, earlier)) || dry || p.kind === "hand")
            ? [reference(story, earlier)]
            : []),
        ]
      : [];
    const request = {
      prompt: [
        c.prompt,
        used[0] &&
          "Picture 1 is a grey layout sketch of the room: keep the place and size of its furniture, not its look.",
        used[1] &&
          "Picture 2 is another side of the same room: same materials, age, light and colours, but a different wall. Do not repeat what stands there.",
      ]
        .filter(Boolean)
        .join("\n"),
      pictures: used.slice(0, p.pictures ?? 99),
      size: story.size,
      seed: 500,
    };
    const cost = price(p, 0);
    if (dry || p.kind === "hand") {
      const out = join(dir, c.name + ".request.json");
      save(out, request);
      report.push({
        name: c.name,
        price: cost,
        request: out,
        ...(p.kind === "hand"
          ? { next: `make it, then: director take ${dir} ${c.name} FILE` }
          : {}),
      });
      continue;
    }
    if (takes.spent + cost > limit + 1e-9) {
      report.push({ name: c.name, stopped: "budget" });
      break;
    }
    const call = {
      shot: c.name,
      kind: "picture",
      file,
      price: cost,
      at: new Date().toISOString(),
      state: "sent",
    };
    takes.calls.push(call);
    takes.spent = +(takes.spent + cost).toFixed(6);
    keep(takes);
    try {
      await make(p, request, file);
      call.state = "done";
      report.push({ name: c.name, made: file });
    } catch (error) {
      call.state = "failed: " + error.message;
      report.push({ name: c.name, failed: error.message });
    }
    keep(takes);
    if (call.state !== "done") break;
  }
  return {
    spent: takes.spent,
    report,
    next: "look at every picture; delete a wrong one and run cast again",
  };
}

const jobs = {
  check: () => {
    const story = load(input);
    const findings = check(story);
    if (findings.some((f) => f.level === "error")) process.exitCode = 1;
    return {
      findings,
      shots: story.shots.map((s) => ({
        id: s.id,
        lens: s.cam.lens,
        camera: s.cam.at.map((v) => +v.toFixed(2)),
        frame: visible(s).map(([n, v]) => `${n} ${Math.round(v.x * 100)}%`),
        difficulty: difficulty(s),
      })),
    };
  },
  board: () => board(input, second),
  cast: () => cast(input),
  draw: () => shoot(input, "picture"),
  film: () => shoot(input, "video"),
  ask: () => {
    const { story, takes } = open(input);
    const file = takes.shots[second]?.open;
    if (!file)
      throw Error("nothing waits for answers here; use take or draw first");
    return {
      look_at: join(input, still(input, file)),
      questions: asked(story, shot(story, second)),
      then: `write {"id": "answer"} to a file, then: director answer ${input} ${second} FILE`,
    };
  },
  answer: () => {
    const { story, takes, keep } = open(input);
    const s = shot(story, second);
    const file = takes.shots[second]?.open;
    if (!file) throw Error("nothing waits for answers here");
    const take = settle(input, takes, s, story, file, json(third));
    delete takes.shots[second].open;
    keep(takes);
    return { ...take, next_try: repair(take.wrong) };
  },
  take: () => {
    const { story, takes, keep } = open(input);
    const c = castList(story).find((v) => v.name === second);
    if (c) {
      mkdirSync(join(story.root, "refs"), { recursive: true });
      copyFileSync(third, reference(story, c));
      return { taken: reference(story, c) };
    }
    const s = shot(story, second);
    const entry = (takes.shots[s.id] ??= {});
    const kind = isVideo(third) ? "video" : "picture";
    let n = 1;
    const name = () =>
      `${s.id}-${kind}-hand-${n}.${third.split(".").at(-1).toLowerCase()}`;
    while (existsSync(join(input, name()))) n++;
    copyFileSync(third, join(input, name()));
    entry.open = name();
    keep(takes);
    return { taken: name(), next: `director ask ${input} ${s.id}` };
  },
  cut: () => {
    const { story, takes } = open(input);
    const missing = story.shots.filter(
      (s) => !takes.shots[s.id]?.video && !takes.shots[s.id]?.picture,
    );
    if (missing.length)
      throw Error(
        "nothing accepted yet for " + missing.map((s) => s.id).join(", "),
      );
    let t = 0;
    const audio = [];
    const shots = story.shots.map((s) => {
      const { video, picture } = takes.shots[s.id];
      const at = t;
      t += s.seconds;
      if (
        video &&
        JSON.parse(run(raven, ["probe", join(input, video)])).audio_seconds
      )
        audio.push({
          src: video,
          at,
          duration: s.seconds,
          fade_in: 0.02,
          fade_out: 0.04,
        });
      return {
        src: video ?? picture,
        duration: s.seconds,
        ...(video ? {} : { zoom: [1, 1.05] }),
      };
    });
    const out = join(input, "job.json");
    save(out, { version: 1, size: story.size, fps: story.fps, shots, audio });
    return {
      job: out,
      seconds: t,
      stills_only: story.shots
        .filter((s) => !takes.shots[s.id].video)
        .map((s) => s.id),
      next: `raven render ${relative(process.cwd(), out)} film.mp4`,
    };
  },
};
const needs = {
  cast: 1,
  check: 1,
  board: 2,
  draw: 1,
  film: 1,
  ask: 2,
  answer: 3,
  take: 3,
  cut: 1,
};
if (!jobs[command] || args.length - 1 < needs[command]) {
  console.log(HELP);
  process.exitCode = command && command !== "--help" ? 2 : 0;
} else {
  try {
    console.log(JSON.stringify(await jobs[command](), null, 1));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
