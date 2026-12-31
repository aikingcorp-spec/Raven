// Several workers that draw one film without a browser.
import { Worker } from "node:worker_threads";
import { createCanvas, ImageData, loadImage } from "@napi-rs/canvas";

const [W, H] = [1920, 1080];

function hire(file) {
  const worker = new Worker(new URL("./worker.mjs", import.meta.url), {
    workerData: file,
    // What the film prints would end in the middle of our own report.
    stdout: true,
  });
  const waiting = new Map();
  let id = 0;
  let ready;
  const facts = new Promise((yes, no) => (ready = { yes, no }));
  const fail = (error) => {
    ready.no(error);
    for (const { no } of waiting.values()) no(error);
    waiting.clear();
  };
  worker.on("message", (m) => {
    if (m.id === undefined)
      return m.facts ? ready.yes(m.facts) : fail(Error(m.error));
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.no(Error(m.error));
    else w?.yes(m.buffer);
  });
  worker.on("error", fail);
  worker.on("exit", () => fail(Error("a drawing worker stopped")));
  return {
    facts,
    draw: (times, { buffer, raw } = {}) =>
      new Promise((yes, no) => {
        waiting.set(++id, { yes, no });
        worker.postMessage({ id, times, buffer, raw }, buffer ? [buffer] : []);
      }),
    close: () => worker.terminate(),
  };
}

export async function crew(file) {
  const team = [hire(file)];
  const close = () => Promise.all(team.map((w) => w.close()));
  try {
    const facts = await team[0].facts;
    return {
      facts,
      close,
      /** The plain pixels of one moment. */
      one: (t) => team[0].draw([t], { raw: true }),
      /** Pictures in order. times(frame) lists the moments of a frame. */
      async *frames(count, size, times) {
        while (team.length < size) team.push(hire(file));
        const spare = [];
        const queue = [];
        let next = 0;
        const start = () => {
          const f = next++;
          const shot = team[f % size].draw(times(f), { buffer: spare.pop() });
          // Whoever takes this frame hears of a failure.
          shot.catch(() => {});
          queue.push(shot);
        };
        while (next < Math.min(count, size * 2)) start();
        while (queue.length) {
          const buffer = await queue.shift();
          yield Buffer.from(buffer);
          spare.push(buffer);
          if (next < count) start();
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** How far a drawn frame is from a browser's picture of it: the worst of 32 by 18 fields, 0 to 255.
 * Letters sit up to a pixel apart in the two, so each field may shift a little. */
export async function differs(buffer, picture) {
  const [w, h, field] = [480, 270, 15];
  const small = (from) => {
    const c = createCanvas(w, h);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(from, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  };
  const full = createCanvas(W, H);
  full
    .getContext("2d")
    .putImageData(new ImageData(new Uint8ClampedArray(buffer), W, H), 0, 0);
  const [a, b] = [small(full), small(await loadImage(picture))];
  const off = (x, y, dx, dy) => {
    let sum = 0;
    let n = 0;
    for (let j = y; j < y + field; j++)
      for (let i = x; i < x + field; i++) {
        const [u, v] = [i + dx, j + dy];
        if (u < 0 || v < 0 || u >= w || v >= h) continue;
        n++;
        for (let k = 0; k < 3; k++)
          sum += Math.abs(a[(j * w + i) * 4 + k] - b[(v * w + u) * 4 + k]);
      }
    return sum / n / 3;
  };
  let worst = 0;
  for (let y = 0; y < h; y += field)
    for (let x = 0; x < w; x += field) {
      let best = off(x, y, 0, 0);
      for (let dy = -1; dy < 2 && best > worst; dy++)
        for (let dx = -1; dx < 2; dx++)
          best = Math.min(best, off(x, y, dx, dy));
      worst = Math.max(worst, best);
    }
  return worst;
}
