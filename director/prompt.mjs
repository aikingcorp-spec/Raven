// Turns a solved shot into the words, the pictures and the exam for a generator.
import { WALLS, along, center, pointing, project, sub } from "./world.mjs";

const NAMES = {
  "extreme-close": "Extreme close-up",
  close: "Close-up",
  "medium-close": "Medium close-up, chest up",
  medium: "Medium shot, waist up",
  cowboy: "Shot from the knees up",
  full: "Full shot, head to toe",
  wide: "Wide shot",
};
const MOVES = {
  static: "The camera does not move",
  "push in": "The camera moves slowly closer",
  "pull back": "The camera moves slowly back",
  pan: "The camera turns slowly with the action",
  follow: "The camera moves along with the person",
  handheld: "Hand-held camera, small natural movement",
};
const third = (x) =>
  x < 0.36
    ? "on the left of the frame"
    : x > 0.64
      ? "on the right of the frame"
      : "in the middle of the frame";
const list = (a) =>
  a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a.at(-1) : (a[0] ?? "");
const VIEW = {
  camera: "facing the camera",
  away: "with the back to the camera",
  left: "turned toward the left edge",
  right: "turned toward the right edge",
};

export function light(s) {
  const l = s.raw.light;
  if (!l) return "";
  const v = sub(l.from, [s.cam.look[0], s.cam.look[1]]);
  const n = Math.hypot(...v) || 1;
  const across = (v[0] * s.cam.right[0] + v[1] * s.cam.right[1]) / n;
  const behind = (v[0] * s.cam.forward[0] + v[1] * s.cam.forward[1]) / n;
  const x = Math.abs(across) < 0.35 ? "" : across > 0 ? "right" : "left";
  const z =
    behind > 0.5
      ? "behind the people"
      : behind < -0.5
        ? "behind the camera"
        : "";
  return {
    x,
    z,
    text: `${l.text ?? "Main light"}, coming from ${[x && "the " + x, z].filter(Boolean).join(", ") || "above"}`,
  };
}

/** Everyone in the frame from left to right. */
export function visible(s) {
  return Object.entries(s.views)
    .filter(
      ([n, v]) =>
        v?.visible && (s.on.includes(n) || (v.depth > 0.6 && v.half > 0.012)),
    )
    .sort(([, a], [, b]) => a.x - b.x);
}

const tag = (n) => n.toUpperCase();
const hand = (s, n, which) => {
  // Where a hand is on screen follows from where its owner faces.
  const v = along(s.state[n].faces + (which === "right" ? -90 : 90));
  const x = v[0] * s.cam.right[0] + v[1] * s.cam.right[1];
  return Math.abs(x) < 0.3
    ? ""
    : x > 0
      ? " (nearer the right edge)"
      : " (nearer the left edge)";
};

export function describe(story, s, pictures) {
  const people = visible(s);
  const who = people.map(([n, v]) => {
    const p = story.people[n];
    const st = s.state[n];
    const ref = pictures.findIndex((q) => q.person === n);
    const main = s.angle === "over-shoulder" && n === s.on[1];
    const gaze =
      st.gaze && s.views[st.gaze]?.visible
        ? `, looking at ${tag(st.gaze)}`
        : st.gaze && s.state[st.gaze]
          ? `, looking at ${tag(st.gaze)}, who is outside the frame`
          : "";
    const holds = Object.entries(st.holds).map(([h, what]) =>
      h === "both"
        ? `${what} in both hands`
        : `${what} in the ${h} hand${hand(s, n, h)}`,
    );
    return main
      ? `Out-of-focus shoulder and back of the head of ${tag(n)} ${third(v.x)}, close to the camera.`
      : `${tag(n)}${ref < 0 ? "" : ` (same person as picture ${ref + 1})`}: ${p.text}, wearing ${st.wears ?? "the same clothes as before"}; ${st.pose}, ${third(v.x)}, ${VIEW[pointing(v)]}${gaze}${holds.length ? "; holds " + list(holds) : ""}.`;
  });
  const things = Object.entries(s.room.things ?? {})
    .map(([n, t]) => ({ n, t, p: project(s.cam, center(t)) }))
    .filter(({ p }) => p && p.x > 0 && p.x < 1 && p.y > -0.2 && p.y < 1.2)
    .sort((a, b) => a.p.x - b.p.x)
    .map(
      ({ n, t, p }) =>
        `${t.text ?? n} ${third(p.x).replace(" of the frame", "")}`,
    );
  const guide = pictures.findIndex((q) => q.kind === "layout");
  const room = pictures.findIndex((q) => q.kind === "place");
  const wall = s.room.walls?.[s.wall];
  const others = WALLS.filter((k) => k !== s.wall && s.room.walls?.[k]).map(
    (k) => s.room.walls[k],
  );
  const before = pictures.findIndex((q) => q.kind === "before");
  const angle =
    { low: "low camera looking up", high: "high camera looking down" }[
      s.height
    ] ?? "camera at eye height";
  const lit = light(s);
  return {
    picture: [
      `${NAMES[s.size]}, ${s.cam.lens} mm lens, ${angle}.`,
      guide >= 0 &&
        `Picture ${guide + 1} is a grey layout sketch: keep its framing, the place and size of every body and where each head points. Do not copy its grey look, colours or lines.`,
      ...who,
      `Exactly ${people.length} ${people.length === 1 ? "person" : "people"} in the picture.`,
      `Acting, at the first moment of this action: ${s.action.replace(/\.?$/, ".")} Faces and hands show it clearly.`,
      `Place: ${s.room.text}${s.raw.time ? ", " + s.raw.time : ""}.`,
      wall &&
        `Behind the people we see this side of the room: ${wall}.${room < 0 ? "" : ` Picture ${room + 1} shows this side.`}`,
      !wall &&
        room >= 0 &&
        `Same room as picture ${room + 1}, seen from the angle of the layout.`,
      others.length &&
        `The other sides are behind the camera or off to the side; do not put them behind the people: ${others.join("; ")}.`,
      things.length &&
        `Behind and around, from left to right: ${list(things)}.`,
      lit && lit.text + ".",
      before >= 0 &&
        `Picture ${before + 1} is the moment just before: same people, clothes, props and light.`,
      story.style,
      "No writing, no captions, no logos.",
    ]
      .filter(Boolean)
      .join("\n"),
    motion: [
      `${s.action.replace(/\.?$/, ".")}`,
      s.say &&
        `${tag(s.say.who)} says: "${s.say.line}" The others keep their mouths closed.`,
      ...Object.entries(s.after ?? {}).map(([n, c]) => {
        const parts = [];
        if (c.at) {
          const d = sub(c.at, s.state[n].at);
          const x = d[0] * s.cam.right[0] + d[1] * s.cam.right[1];
          const z = d[0] * s.cam.forward[0] + d[1] * s.cam.forward[1];
          parts.push(
            `moves ${Math.abs(x) > Math.abs(z) ? (x > 0 ? "to the right" : "to the left") : z > 0 ? "away from the camera" : "toward the camera"}`,
          );
        }
        if (c.pose) parts.push("ends " + s.afterwards[n].pose);
        for (const [h, what] of Object.entries(c.holds ?? {}))
          parts.push(
            what
              ? `ends with ${what} in ${h === "both" ? "both hands" : `the ${h} hand`}`
              : `ends with ${h === "both" ? "empty hands" : `an empty ${h} hand`}`,
          );
        return parts.length ? `${tag(n)} ${list(parts)}.` : "";
      }),
      `${MOVES[s.move]}.`,
      "One continuous shot without cuts. Faces, clothes, props and light stay the same.",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** Closed questions with answers known from the plan. Whoever looks never sees the answers. */
export function exam(story, s) {
  const people = visible(s);
  const q = [
    {
      id: "count",
      ask: "How many people are visible, counting partly visible ones?",
      answers: ["0", "1", "2", "3", "4", "5 or more"],
      want: people.length > 4 ? "5 or more" : String(people.length),
      weight: 3,
    },
    {
      id: "writing",
      ask: "Is there writing, a caption or a logo drawn over the picture?",
      answers: ["yes", "no"],
      want: "no",
      weight: 1,
    },
  ];
  const label = (n) => `the person described as "${story.people[n].text}"`;
  const faces = people.filter(
    ([n]) => !(s.angle === "over-shoulder" && n === s.on[1]),
  );
  if (people.length === 2) {
    const [a, b] = people;
    if (b[1].x - a[1].x > 0.08)
      q.push({
        id: "left",
        ask: `Which person is further left in the frame?`,
        answers: people.map(([n]) => n).sort(),
        want: a[0],
        weight: 3,
      });
  }
  for (const [n, v] of faces) {
    const dir = pointing(v);
    if (["left", "right"].includes(dir))
      q.push({
        id: "face-" + n,
        ask: `Toward which edge of the picture is the face of ${label(n)} turned?`,
        answers: ["left", "right", "camera", "away"],
        want: dir,
        weight: 3,
      });
    q.push({
      id: "wears-" + n,
      ask: `Is ${label(n)} wearing ${s.state[n].wears}?`,
      answers: ["yes", "no", "cannot tell"],
      want: "yes",
      weight: 2,
    });
    for (const [h, what] of Object.entries(s.state[n].holds))
      q.push({
        id: `holds-${n}-${h}`,
        ask: `What does ${label(n)} hold? Is it ${what}?`,
        answers: ["yes", "no", "cannot tell"],
        want: "yes",
        weight: 2,
      });
  }
  const main = s.views[s.on[0]];
  q.push({
    id: "size",
    ask: `How much of ${label(s.on[0])} is in the frame?`,
    answers: [
      "only the face",
      "head and chest",
      "head to waist",
      "head to knees",
      "whole body",
    ],
    want: {
      "extreme-close": "only the face",
      close: "only the face",
      "medium-close": "head and chest",
      medium: "head to waist",
      cowboy: "head to knees",
      full: "whole body",
      wide: "whole body",
    }[s.size],
    near: 1,
    weight: 1,
  });
  const walls = Object.entries(s.room.walls ?? {});
  if (walls.length > 1 && s.room.walls[s.wall])
    q.push({
      id: "behind",
      ask: "Which of these is behind the people?",
      answers: [...walls.map(([, v]) => v), "cannot tell"].sort(),
      want: s.room.walls[s.wall],
      weight: 2,
    });
  const lit = light(s);
  if (lit?.x)
    q.push({
      id: "light",
      ask: "From which side does the main light fall on the people?",
      answers: ["left", "right", "cannot tell"],
      want: lit.x,
      weight: 1,
    });
  return main ? q : q.slice(0, 2);
}

/** Compares answers with the plan. `cannot tell` neither passes nor fails. */
export function mark(questions, answers) {
  let [got, all] = [0, 0];
  const wrong = [];
  for (const q of questions) {
    const a = String(answers?.[q.id] ?? "").toLowerCase();
    if (a === "cannot tell") continue;
    all += q.weight;
    const near =
      q.near &&
      Math.abs(q.answers.indexOf(a) - q.answers.indexOf(q.want)) <= q.near &&
      q.answers.includes(a);
    if (a === q.want.toLowerCase() || near) got += q.weight;
    else
      wrong.push({
        id: q.id,
        want: q.want,
        got: a || "no answer",
        weight: q.weight,
      });
  }
  return {
    score: all ? got / all : 0,
    wrong,
    pass: all > 0 && !wrong.some((w) => w.weight >= 2),
  };
}

/** What to say on the next try. */
export function repair(wrong) {
  if (!wrong.length) return "";
  return (
    "The last try was wrong. Fix this: " +
    wrong
      .map((w) => {
        if (w.id === "count")
          return `there must be exactly ${w.want} people, not ${w.got}`;
        if (w.id === "left") return `${tag(w.want)} must be on the left`;
        if (w.id.startsWith("face-"))
          return `the face of ${tag(w.id.slice(5))} must point ${["left", "right"].includes(w.want) ? `to the ${w.want} edge` : w.want}`;
        if (w.id.startsWith("wears-"))
          return `the clothes of ${tag(w.id.slice(6))} must match the description`;
        if (w.id.startsWith("holds-"))
          return `the object in the hand of ${tag(w.id.split("-")[1])} must be visible`;
        if (w.id === "behind")
          return `the background must be this side of the room: ${w.want}`;
        if (w.id === "size") return `the framing must show ${w.want}`;
        if (w.id === "light") return `the light must come from the ${w.want}`;
        return "no writing in the picture";
      })
      .join("; ") +
    "."
  );
}

const STAND =
  "Neutral studio light, natural skin, no film look. No writing, no logos.";
/** Portraits and empty rooms that later requests refer to. */
export function castList(story) {
  const people = [
    ...new Set(story.shots.flatMap((s) => visible(s).map(([n]) => n))),
  ];
  const walls = new Map();
  for (const s of story.shots)
    if (s.room.walls?.[s.wall]) walls.set(`${s.name}-${s.wall}`, s);
  return [
    ...people
      .filter((n) => !story.people[n].picture)
      .map((n) => ({
        name: "person-" + n,
        prompt: `Character sheet on a plain light grey background: the same person three times side by side. Left: head and shoulders, facing the camera. Middle: whole body from the front, standing relaxed. Right: whole body from behind. ${story.people[n].text}, wearing ${story.people[n].wears}. Calm face. ${STAND}`,
      })),
    ...[...walls].map(([key, s], i) => ({
      name: "place-" + key,
      place: s.name,
      wall: s.wall,
      room: s.room,
      after: [...walls].slice(0, i).find(([, o]) => o.name === s.name)?.[0],
      prompt: `Empty room without people: ${s.room.text}${s.raw.time ? ", " + s.raw.time : ""}. We look straight at this side of it: ${s.room.walls[s.wall]}. ${s.raw.light?.text ?? "Soft light"}. ${story.style ?? ""} No writing, no logos.`,
    })),
  ];
}
