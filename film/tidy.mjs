// What films leave behind, and when it goes. Only things this program made and wrote down
// are ever removed. Finished films, reels and the user's own files are never on the list.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

const DAY = 86_400_000;
const state =
  process.env.RAVEN_STATE_DIR ??
  join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "raven");
const list = join(state, "made.jsonl");
const settings = join(state, "tidy.json");

const read = () => {
  try {
    return {
      on: false,
      days: 7,
      ...JSON.parse(readFileSync(settings, "utf8")),
    };
  } catch {
    return { on: false, days: 7 };
  }
};

/** Writes down a file or folder. kind: scratch, draft, project or film. */
export function made(kind, path) {
  try {
    const at = join(realpathSync(dirname(resolve(path))), basename(path));
    const s = lstatSync(at);
    const entry = { kind, path: at, time: Date.now(), inode: s.ino };
    if (kind === "scratch") entry.pid = process.pid;
    if (s.isFile()) Object.assign(entry, { size: s.size, changed: s.mtimeMs });
    mkdirSync(state, { recursive: true });
    appendFileSync(list, JSON.stringify(entry) + "\n");
  } catch {
    // Without a list nothing is tidied. That must not stop a film.
  }
}

/** A working folder that is found again if this process is killed. */
export function scratch(start) {
  const dir = mkdtempSync(start);
  made("scratch", dir);
  return dir;
}

/** Newest change and size of everything inside. */
function weigh(path) {
  const s = lstatSync(path);
  let [last, bytes] = [s.mtimeMs, s.isDirectory() ? 0 : s.size];
  if (s.isDirectory())
    for (const name of readdirSync(path)) {
      const inner = weigh(join(path, name));
      last = Math.max(last, inner.last);
      bytes += inner.bytes;
    }
  return { last, bytes };
}

const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/** Left by a killed run. The hour is for runs in another container, which look dead from here. */
const broken = (e) => !running(e.pid) && e.last < Date.now() - DAY / 24;

/** Everything on the list that is still what was written down. */
function known() {
  let lines = [];
  try {
    lines = readFileSync(list, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
  const items = new Map();
  for (const line of lines) {
    try {
      const e = JSON.parse(line);
      const s = lstatSync(e.path);
      // Replaced or edited by someone: no longer ours to remove.
      if (s.ino !== e.inode) continue;
      if (
        e.size !== undefined &&
        (s.size !== e.size || s.mtimeMs !== e.changed)
      )
        continue;
      const { last, bytes } = weigh(e.path);
      // Someone worked on what we built, so it counts as a project now.
      const edited =
        e.kind === "draft" && s.isDirectory() && last > e.time + 2000;
      items.set(e.path, {
        ...e,
        kind: edited ? "project" : e.kind,
        bytes,
        last: Math.max(last, e.time),
      });
    } catch {
      // Moved, removed or unreadable.
    }
  }
  // A folder stays as long as a finished film lies in it.
  const all = [...items.values()];
  const films = all.filter((e) => e.kind === "film");
  return all.map((e) => ({
    ...e,
    holds: films.some((f) => f.path.startsWith(e.path + sep)),
  }));
}

/** Removes what is older than so many days. Projects only when asked. */
function sweep({ days, drafts, projects }) {
  const before = Date.now() - days * DAY;
  const kept = [];
  const gone = [];
  for (const e of known()) {
    const due =
      !e.holds &&
      (e.kind === "scratch"
        ? broken(e)
        : { draft: drafts, project: projects }[e.kind] && e.last <= before);
    if (due)
      try {
        rmSync(e.path, { recursive: true, force: true });
        gone.push(e);
        continue;
      } catch {
        // Try again next time.
      }
    kept.push(e);
  }
  if (gone.length || existsSync(list)) {
    const next = `${list}.${process.pid}`;
    writeFileSync(
      next,
      kept
        .map(
          ({ bytes: _, last: __, holds: ___, ...e }) =>
            JSON.stringify(e) + "\n",
        )
        .join(""),
    );
    renameSync(next, list);
  }
  return gone;
}

const mb = (items) =>
  Math.round(items.reduce((sum, e) => sum + e.bytes, 0) / 1e5) / 10;

/** After every command: folders of killed runs, and old drafts when that is switched on. */
export function after() {
  try {
    const { on, days, projects } = read();
    const gone = sweep({ days, drafts: on, projects: on && projects });
    if (gone.length)
      console.error(`tidied ${gone.length} old items, ${mb(gone)} MB`);
  } catch {
    // Tidying never spoils a finished film.
  }
}

/** Finished segments of edits, which \`raven\` keeps to be quick the next time. */
function segments(raven) {
  try {
    return JSON.parse(
      execFileSync(raven, ["gc", "--cache-max", "0"], { encoding: "utf8" }),
    ).freed;
  } catch {
    return 0;
  }
}

export function tidy(word, days, { projects, raven }) {
  const save = (s) => {
    mkdirSync(state, { recursive: true });
    writeFileSync(settings, JSON.stringify(s) + "\n");
  };
  if (word === "off") save({ ...read(), on: false });
  else if (word === "on") {
    const n = days === undefined ? 7 : Number(days);
    if (!(n >= 0.01 && n <= 3650)) throw Error("days must be 0.01 to 3650");
    save({ on: true, days: n, projects: Boolean(projects) });
  } else if (word === "now") {
    const gone = sweep({ days: 0, drafts: true, projects });
    const freed = segments(raven);
    return {
      removed: gone.map((e) => e.path),
      mb: Math.round((mb(gone) + freed / 1e6) * 10) / 10,
    };
  } else if (word) throw Error("film tidy [on DAYS | off | now] [--projects]");
  const s = read();
  const items = known().filter(
    (e) => !e.holds && (e.kind !== "scratch" || broken(e)),
  );
  const group = (kind) => {
    const some = items.filter((e) => e.kind === kind);
    return { mb: mb(some), paths: some.map((e) => e.path) };
  };
  return {
    automatic: s.on
      ? `drafts ${s.projects ? "and projects " : ""}go after ${s.days} days without a change, at the next film command`
      : "off",
    drafts: group("draft"),
    projects: group("project"),
    broken_runs: group("scratch"),
  };
}
