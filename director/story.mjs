// Reads a story, follows everybody's state through the shots and finds every camera.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  SIZES,
  WALLS,
  heading,
  length,
  place,
  sub,
  wallBehind,
} from "./world.mjs";

const list = (o) => Object.keys(o).join(", ");
const FIELDS = {
  story: "title language size fps style people places scenes words_per_second",
  person: "text height wears picture",
  place: "text size things walls picture",
  thing: "text at size lift",
  scene: "place time light people axis side shots",
  state: "at faces pose holds wears",
  shot: "id on size angle height lens camera_at move seconds action say before after cross",
};
const ANGLES = [
  "front",
  "three-quarter",
  "profile",
  "behind",
  "over-shoulder",
  "any",
];
const MOVES = ["static", "push in", "pull back", "pan", "follow", "handheld"];
const POSES = ["standing", "sitting", "walking", "lying", "crouching"];

export function load(file) {
  const story = JSON.parse(readFileSync(file, "utf8"));
  const root = dirname(resolve(file));
  const bad = (where, text) => {
    throw Error(`${where}: ${text}`);
  };
  const known = (where, value, kind) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      bad(where, "must be an object");
    for (const k of Object.keys(value))
      if (!FIELDS[kind].split(" ").includes(k))
        bad(
          where,
          `unknown field ${k}; known: ${FIELDS[kind].replaceAll(" ", ", ")}`,
        );
  };
  const point = (where, v, n = 2) => {
    if (!Array.isArray(v) || v.length !== n || !v.every(Number.isFinite))
      bad(where, `must be ${n} numbers in metres`);
  };
  const one = (where, v, options) => {
    if (!options.includes(v))
      bad(where, `${v} is not one of ${options.join(", ")}`);
  };
  known("story", story, "story");
  story.size ??= [1920, 1080];
  story.fps ??= 24;
  point("size", story.size);
  story.aspectRatio = story.size[0] / story.size[1];
  story.root = root;
  for (const [n, p] of Object.entries(story.people ?? {})) {
    known("people." + n, p, "person");
    if (!p.text) bad("people." + n, "needs text: how this person looks");
  }
  for (const [n, p] of Object.entries(story.places ?? {})) {
    known("places." + n, p, "place");
    if (!p.text) bad("places." + n, "needs text");
    if (p.size) point(`places.${n}.size`, p.size);
    for (const [k, v] of Object.entries(p.walls ?? {})) {
      one(`places.${n}.walls`, k, WALLS);
      if (typeof v !== "string") bad(`places.${n}.walls.${k}`, "must be text");
    }
    for (const [t, thing] of Object.entries(p.things ?? {})) {
      known(`places.${n}.things.${t}`, thing, "thing");
      point(`places.${n}.things.${t}.at`, thing.at);
      if (thing.size) point(`places.${n}.things.${t}.size`, thing.size, 3);
    }
  }
  if (!story.scenes?.length) bad("scenes", "needs at least one scene");
  const shots = [];
  const worn = {};
  story.scenes.forEach((raw, index) => {
    const where = `scenes[${index}]`;
    known(where, raw, "scene");
    const room = story.places?.[raw.place];
    if (!room)
      bad(
        where + ".place",
        `${raw.place} is not in places (${list(story.places ?? {})})`,
      );
    if (raw.light) point(where + ".light.from", raw.light.from);
    const people = {};
    for (const [n, s] of Object.entries(raw.people ?? {})) {
      if (!story.people?.[n])
        bad(
          `${where}.people.${n}`,
          `not in people (${list(story.people ?? {})})`,
        );
      known(`${where}.people.${n}`, s, "state");
      point(`${where}.people.${n}.at`, s.at);
      people[n] = {
        pose: "standing",
        holds: {},
        wears: s.wears ?? worn[n] ?? story.people[n].wears,
        ...s,
      };
      if (s.pose) one(`${where}.people.${n}.pose`, s.pose, POSES);
    }
    const hands = (w, holds) => {
      for (const h of Object.keys(holds ?? {}))
        one(w + ".holds", h, ["left", "right", "both"]);
    };
    for (const [n, st] of Object.entries(people))
      hands(`${where}.people.${n}`, st.holds);
    const facing = (at, v, w) => {
      if (Number.isFinite(v)) return v;
      const target = people[v]?.at ?? room.things?.[v]?.at;
      if (!target)
        bad(w, `${v} is neither degrees nor a person or thing in the scene`);
      return heading(at, target);
    };
    for (const [n, s] of Object.entries(people)) {
      s.gaze = typeof s.faces === "string" ? s.faces : undefined;
      s.faces = facing(s.at, s.faces ?? 270, `${where}.people.${n}.faces`);
    }
    const names = Object.keys(people);
    const axis = raw.axis ?? (names.length > 1 ? names.slice(0, 2) : undefined);
    axis?.forEach(
      (n) => people[n] ?? bad(where + ".axis", n + " is not in the scene"),
    );
    if (!raw.shots?.length) bad(where + ".shots", "needs at least one shot");
    raw.shots.forEach((s, i) => {
      const w = `${where}.shots[${i}]`;
      known(w, s, "shot");
      if (!s.on?.length)
        bad(w + ".on", "names who is in the shot, the main person first");
      s.on.forEach(
        (n) =>
          people[n] ??
          bad(w + ".on", `${n} is not in the scene (${list(people)})`),
      );
      if (!SIZES[s.size])
        bad(w + ".size", `${s.size} is not one of ${list(SIZES)}`);
      if (s.angle) one(w + ".angle", s.angle, ANGLES);
      if (s.angle === "over-shoulder" && s.on.length < 2)
        bad(
          w + ".on",
          "over-shoulder needs who we look at, then whose shoulder",
        );
      if (s.move) one(w + ".move", s.move, MOVES);
      if (s.height) one(w + ".height", s.height, ["low", "eye", "high"]);
      if (s.camera_at) point(w + ".camera_at", s.camera_at, 3);
      if (!(s.seconds > 0)) bad(w + ".seconds", "must be above 0");
      if (!s.action) bad(w + ".action", "says what happens");
      if (s.say && (!people[s.say.who] || !s.say.line))
        bad(w + ".say", "needs who and line");
      for (const when of ["before", "after"])
        for (const [n, c] of Object.entries(s[when] ?? {})) {
          const here = `${w}.${when}.${n}`;
          if (!people[n]) bad(here, "is not in the scene");
          known(here, c, "state");
          if (c.at) point(here + ".at", c.at);
          hands(here, c.holds);
        }
    });
    // Everybody's state is carried along, so nobody can teleport between two shots.
    const solve = (side) => {
      let now = structuredClone(people);
      let previous = shots.at(-1);
      let cost = 0;
      const made = raw.shots.map((s, i) => {
        const shot = {
          angle: "any",
          move: "static",
          ...s,
          id: s.id ?? `${index + 1}-${i + 1}`,
        };
        const change = (when) => {
          const old = now;
          now = structuredClone(now);
          for (const [n, c] of Object.entries(s[when] ?? {})) {
            Object.assign(now[n], c, {
              holds: { ...now[n].holds, ...c.holds },
            });
            if (c.faces !== undefined) {
              now[n].gaze = typeof c.faces === "string" ? c.faces : undefined;
              now[n].faces = facing(
                now[n].at,
                c.faces,
                `${where}.shots[${i}].${when}.${n}.faces`,
              );
            } else if (c.at && length(sub(c.at, old[n].at)) > 0.3)
              now[n].faces = heading(old[n].at, c.at);
            for (const [hand, what] of Object.entries(now[n].holds))
              if (!what) delete now[n].holds[hand];
          }
          // Whoever looks at somebody keeps looking when that person moves.
          for (const p of Object.values(now)) {
            const target = now[p.gaze]?.at ?? room.things?.[p.gaze]?.at;
            if (target) p.faces = heading(p.at, target);
          }
        };
        const left = now;
        change("before");
        const scene = { index, place: room, people: now, axis, side };
        const found = place(shot, scene, story, previous);
        const before = now;
        change("after");
        cost += found.cost;
        previous = {
          ...shot,
          ...found,
          wall: wallBehind(found.cam, room.size),
          name: raw.place,
          scene: index,
          raw,
          room,
          axis,
          side,
          left,
          state: before,
          afterwards: now,
        };
        return previous;
      });
      return { made, cost, now };
    };
    const sides = raw.side
      ? [raw.side === "left" ? 1 : -1]
      : axis
        ? [1, -1]
        : [0];
    // The whole scene is solved from both sides of the line; the cheaper side is kept.
    const best = sides.map(solve).sort((a, b) => a.cost - b.cost)[0];
    shots.push(...best.made);
    for (const [n, s] of Object.entries(best.now)) worn[n] = s.wears;
  });
  const ids = shots.map((s) => s.id);
  const twice = ids.find((v, i) => ids.indexOf(v) !== i);
  if (twice) bad("shots", `id ${twice} is used twice`);
  if (ids.some((v) => !/^[\w-]+$/.test(v)))
    bad("shots", "ids use letters, digits, - and _");
  return { ...story, shots };
}
