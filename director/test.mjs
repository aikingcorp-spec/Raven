import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fill } from "./media.mjs";
import { exam, mark, repair, visible } from "./prompt.mjs";
import { check } from "./rules.mjs";
import { load } from "./story.mjs";
import { side } from "./world.mjs";

const example = JSON.parse(
  readFileSync(new URL("../examples/story/story.json", import.meta.url)),
);
const dir = mkdtempSync(join(tmpdir(), "director-"));
let n = 0;
const read = (change = () => {}) => {
  const story = structuredClone(example);
  change(story, story.scenes[0]);
  const file = join(dir, `${n++}.json`);
  writeFileSync(file, JSON.stringify(story));
  return load(file);
};
const errors = (s) =>
  check(s)
    .filter((f) => f.level === "error")
    .map((f) => f.rule);

test("the example has no errors and stays on one side of the line", () => {
  const s = read();
  assert.deepEqual(errors(s), []);
  const sides = s.shots.map((v) =>
    side(v.state.lan.at, v.state.tuan.at, v.cam.at),
  );
  assert.equal(new Set(sides).size, 1);
  for (const v of s.shots)
    if (visible(v).length === 2) assert.equal(visible(v)[0][0], "tuan");
});
test("a forced camera across the line is an error, a reason allows it", () => {
  const over = (_, scene) =>
    (scene.side = "left") &&
    Object.assign(scene.shots[4], { camera_at: [2.2, 0.2, 1.5] });
  assert.ok(errors(read(over)).includes("line"));
  assert.ok(
    !errors(
      read(
        (a, scene) => (
          over(a, scene),
          (scene.shots[4].cross = "the mood turns")
        ),
      ),
    ).includes("line"),
  );
});
test("speech, speed, props and furniture are counted", () => {
  assert.ok(
    errors(read((_, s) => (s.shots[1].seconds = 1))).includes("speech"),
  );
  assert.ok(
    errors(
      read(
        (_, s) =>
          (s.shots[0].after = { tuan: { at: [5.5, 0.2] } }) &&
          (s.shots[0].seconds = 1),
      ),
    ).includes("speed"),
  );
  assert.ok(
    errors(read((_, s) => delete s.shots[4].after.lan)).includes("props"),
  );
  assert.ok(
    errors(read((_, s) => (s.people.lan.at = [2.1, 2.5]))).includes("floor"),
  );
});
test("state is carried to the next shot", () => {
  const s = read();
  assert.equal(s.shots[3].state.lan.holds.right, "a glass of iced milk coffee");
  assert.equal(s.shots[5].state.lan.holds.right, undefined);
  assert.equal(
    s.shots[5].state.tuan.holds.right,
    "a glass of iced milk coffee",
  );
});
test("before changes hands between two shots", () => {
  const s = read((_, scene) => {
    delete scene.shots[2].after;
    scene.shots[3].before = { lan: { holds: { both: "a glass" } } };
  });
  assert.deepEqual(s.shots[2].afterwards.lan.holds, {});
  assert.equal(s.shots[3].state.lan.holds.both, "a glass");
  assert.ok(exam(s, s.shots[3]).some((q) => q.id === "holds-lan-both"));
});
test("eyes follow a person who moves", () => {
  const s = read(
    (_, scene) =>
      (scene.shots[0].after = { tuan: { at: [2.95, 4], faces: "lan" } }),
  );
  assert.ok(s.shots[1].state.lan.faces > 30);
});
test("mistakes in the file name their place", () => {
  assert.throws(
    () => read((_, s) => (s.shots[2].sized = 1)),
    /scenes\[0\]\.shots\[2\]: unknown field sized/,
  );
  assert.throws(
    () => read((_, s) => (s.people.lan.faces = "minh")),
    /scenes\[0\]\.people\.lan\.faces: minh/,
  );
});
test("answers are marked against the plan", () => {
  const s = read();
  const questions = exam(s, s.shots[1]);
  const right = Object.fromEntries(questions.map((q) => [q.id, q.want]));
  assert.equal(mark(questions, right).pass, true);
  assert.equal(mark(questions, { ...right, left: "lan" }).pass, false);
  assert.match(
    repair(mark(questions, { ...right, left: "lan" }).wrong),
    /TUAN must be on the left/,
  );
  assert.equal(mark(questions, {}).pass, false);
});
test("arguments are filled without a shell", () => {
  const run = ["x", "{prompt}", ["-i", "{picture}"], ["--first", "{first}"]];
  assert.deepEqual(fill(run, { prompt: "a; rm $(b)", pictures: ["1", "2"] }), [
    "x",
    "a; rm $(b)",
    "-i",
    "1",
    "-i",
    "2",
  ]);
  assert.throws(() => fill(["{nothing}"], {}), /nothing to put/);
});
