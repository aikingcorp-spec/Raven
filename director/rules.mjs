// Continuity as arithmetic. Every rule reads numbers, never a picture or an opinion.
import { ORDER, inside, length, pointing, stature, sub } from "./world.mjs";

const words = (s) => s.trim().split(/\s+/).length;
export function speech(story, line) {
  const rate =
    story.words_per_second ??
    (story.language === "vi" ||
    /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(line)
      ? 3.8
      : 2.6);
  return words(line) / rate + 0.5;
}

/** How much one shot asks of a generator. A rough guide for where to spend tries. */
export function difficulty(s) {
  const visible = Object.values(s.views).filter((v) => v?.visible).length;
  const moving = Object.values(s.after ?? {}).filter(
    (c) => c.at || c.pose,
  ).length;
  const hands = Object.values(s.after ?? {}).filter((c) => c.holds).length;
  return (
    Math.max(0, visible - 1) +
    moving +
    hands * 2 +
    (s.move === "static" ? 0 : 1) +
    (s.seconds > 6 ? 1 : 0) +
    (s.say && visible > 1 ? 1 : 0)
  );
}

export function check(story) {
  const found = [];
  const note = (level, s, rule, text, fix) =>
    found.push({ level, shot: s.id, rule, text, fix });
  const { shots } = story;
  shots.forEach((s, i) => {
    const p = shots[i - 1]?.scene === s.scene ? shots[i - 1] : undefined;
    const why = s.why.join("; ");
    if (/crosses the line/.test(why))
      note(
        "error",
        s,
        "line",
        "no camera on this side of the line shows it",
        "change angle or size, or give cross with the reason",
      );
    else if (/out of frame|hides|stands inside/.test(why))
      note(
        "error",
        s,
        "view",
        why,
        "move the person or thing, or change size or angle",
      );
    else if (/stands in front/.test(why))
      note(
        "warning",
        s,
        "view",
        why,
        "include that person in on, or move them",
      );
    if (/jump/.test(why) && !s.cross)
      note(
        "warning",
        s,
        "30 degrees",
        "angle and size are close to the previous shot of the same person",
        "change the size by two steps or show someone else between",
      );
    if (p && !s.cross && !p.cross) {
      const both = Object.keys(s.views).filter(
        (n) =>
          s.views[n]?.visible &&
          p.views[n]?.visible &&
          s.on.includes(n) &&
          p.on.includes(n),
      );
      for (const a of both)
        for (const b of both)
          if (a < b) {
            const [x, y] = [
              p.views[a].x - p.views[b].x,
              s.views[a].x - s.views[b].x,
            ];
            const moved = [a, b].some(
              (n) => length(sub(s.state[n].at, p.state[n].at)) > 0.3,
            );
            if (
              !moved &&
              x * y < 0 &&
              Math.min(Math.abs(x), Math.abs(y)) > 0.05
            )
              note(
                "error",
                s,
                "sides",
                `${a} and ${b} swap sides of the frame`,
                "keep the camera on one side of the line",
              );
          }
      const [a, b] = [p.on[0], s.on[0]];
      if (a !== b && s.state[a]?.gaze === b && s.state[b]?.gaze === a) {
        const [u, v] = [pointing(p.views[a]), pointing(s.views[b])];
        if (u === v && ["left", "right"].includes(u))
          note(
            "error",
            s,
            "eyeline",
            `${a} and ${b} talk to each other but both look ${u}`,
            "keep both cameras on one side of the line",
          );
      }
    }
    for (const [n, c] of Object.entries(s.after ?? {})) {
      const far = c.at ? length(sub(c.at, s.state[n].at)) : 0;
      if (far / s.seconds > 2.2)
        note(
          "error",
          s,
          "speed",
          `${n} covers ${far.toFixed(1)} m in ${s.seconds} s`,
          "give more seconds or a shorter way",
        );
      const next = shots[i + 1];
      const later = next?.scene === s.scene && next.after?.[n]?.at;
      if (far > 0.5 && later && !next.cross) {
        const dir = (q, to) => {
          const d = sub(to, q.state[n].at);
          return d[0] * q.cam.right[0] + d[1] * q.cam.right[1];
        };
        if (dir(s, c.at) * dir(next, later) < -0.1)
          note(
            "warning",
            next,
            "direction",
            `${n} moves the other way across the screen than in ${s.id}`,
            "turn the camera to the same side of the way",
          );
      }
    }
    // Between two shots things may change hands, but nobody may jump through the room.
    for (const [n, c] of Object.entries(s.before ?? {}))
      if (c.at && p && length(sub(c.at, s.left[n].at)) > 0.6)
        note(
          "warning",
          s,
          "place",
          `${n} has moved since ${p.id} and nobody saw it`,
          "show the way in after of the shot before, or cut away between",
        );
    for (const [n, c] of Object.entries(s.after ?? {}))
      for (const what of Object.values(c.holds ?? {}))
        if (what && !Object.values(s.state[n].holds).includes(what))
          note(
            "info",
            s,
            "still",
            `${n} has ${what} only at the end; the still shows the first moment without it`,
            "use before if the shot should open with it",
          );
    const held = {};
    for (const [n, state] of Object.entries(s.afterwards)) {
      for (const what of Object.values(state.holds)) {
        if (held[what])
          note(
            "error",
            s,
            "props",
            `${held[what]} and ${n} both hold ${what} at the end`,
            "clear one hand in after: null",
          );
        held[what] = n;
      }
      for (const [t, thing] of Object.entries(s.room.things ?? {}))
        if (
          state.pose !== "sitting" &&
          inside(state.at, thing, -0.05) &&
          (thing.lift ?? 0) < stature(story.people[n], state)
        )
          note(
            "error",
            s,
            "floor",
            `${n} stands inside ${t}`,
            "move one of them",
          );
      const [w, d] = s.room.size ?? [];
      if (
        w &&
        (state.at[0] < 0 ||
          state.at[1] < 0 ||
          state.at[0] > w ||
          state.at[1] > d)
      )
        note("error", s, "floor", `${n} is outside the room`, "check at");
    }
    if (s.say) {
      const need = speech(story, s.say.line);
      if (need > s.seconds)
        note(
          "error",
          s,
          "speech",
          `the line needs about ${need.toFixed(1)} s, the shot has ${s.seconds}`,
          "shorten the line or lengthen the shot",
        );
      if (
        s.on[0] !== s.say.who &&
        pointing(s.views[s.say.who] ?? { across: 0, toward: -1 }) === "away"
      )
        note(
          "warning",
          s,
          "speech",
          `${s.say.who} speaks with the back to us`,
          "fine for a reaction; otherwise show the speaker",
        );
    }
    const beats = s.action
      .split(/[.;]|, then |, rồi | and then | sau đó /i)
      .filter((v) => v.trim()).length;
    if (beats > 2 || beats / s.seconds > 0.7)
      note(
        "warning",
        s,
        "action",
        `${beats} actions in ${s.seconds} s; generators drop some`,
        "one main action a shot; split the rest",
      );
    if (difficulty(s) >= 5)
      note(
        "warning",
        s,
        "difficulty",
        "many people, hands or moves at once",
        "split it, or hold the camera still",
      );
    if (i > 1 && s.size === shots[i - 1].size && s.size === shots[i - 2].size)
      note(
        "warning",
        s,
        "sizes",
        `third ${s.size} shot in a row`,
        "change the size when the feeling changes",
      );
  });
  const scenes = [...new Set(shots.map((s) => s.scene))];
  for (const [n, room] of Object.entries(story.places ?? {})) {
    const own = shots.filter((s) => s.name === n);
    const blank = [...new Set(own.map((s) => s.wall))].filter(
      (w) => w && !room.walls?.[w],
    );
    if (own.length > 1 && blank.length)
      note(
        "warning",
        own[0],
        "walls",
        `the film looks at the ${blank.join(" and ")} side of ${n}, which has no text`,
        "say in walls what is there; generators repeat one background from every angle",
      );
  }
  for (const s of story.scenes)
    if (/\b(left|right)\b|trái|phải/i.test(s.light?.text ?? ""))
      found.push({
        level: "warning",
        shot: "-",
        rule: "light",
        text: "light.text names a side; the side changes with every camera",
        fix: "keep the kind of light in text and the place in from",
      });
  for (const k of scenes) {
    const own = shots.filter((s) => s.scene === k);
    if (
      own.length > 2 &&
      !own
        .slice(0, 3)
        .some((s) => ORDER.indexOf(s.size) >= ORDER.indexOf("full"))
    )
      note(
        "warning",
        own[0],
        "place",
        "the first three shots never show the place",
        "open or follow with a full or wide shot",
      );
  }
  for (const [n, p] of Object.entries(story.people ?? {})) {
    if (!p.wears)
      found.push({
        level: "warning",
        shot: "-",
        rule: "clothes",
        text: `${n} has no wears`,
        fix: "name the clothes with colours",
      });
  }
  return found;
}
