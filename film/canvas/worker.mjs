// Draws frames of one film, averages the moments of a frame and hands over what the encoder wants.
import { parentPort, workerData } from "node:worker_threads";
import { kernels, part } from "../reel/paint.mjs";
import { load } from "./page.mjs";

const [W, H] = [1920, 1080];
const N = W * H;
try {
  const { facts, draw } = await load(workerData);
  const k = await kernels();
  const room = (n, size) => ({ at: k.byteRoom(n * size).at, n });
  const sum = room(N, 8);
  const art = room(N, 4);
  const spare = room(W * 2, 2);
  const out = room(N * 1.5, 1);
  // Rounding with a little noise hides the steps in soft gradients, as film grain does.
  const NOISE = 1 << 16;
  const grain = room(NOISE + W * 2, 4);
  {
    let seed = 7;
    const any = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const table = new Int32Array(
      k.bytes({ at: grain.at, n: 1 }).buffer,
      grain.at,
      grain.n,
    );
    const black = 16.5 * 65536;
    for (let i = 0; i < NOISE; i++)
      table[i] = black + (any() + any() - 1) * 65536;
    table.copyWithin(NOISE, 0, W * 2);
  }
  parentPort.postMessage({ facts });

  /** One frame as YUV 4:2:0, BT.709, limited range. */
  function frame(times) {
    // More would not fit into the 16 bits of a sum.
    if (times.length > 16) throw Error("needs a browser for so much blur");
    times.forEach((t, i) => {
      k.bytes({ at: art.at, n: N * 4 }).set(draw(t));
      k.gather(sum, art, i ? 0 : 1);
    });
    // Behind a see-through canvas lies a page that is not known here.
    if (!k.solid(sum, times.length))
      throw Error("needs a browser for a see-through canvas");
    let r = Math.round(times[0] * 1e4) + 1;
    for (let y = 0; y < H; y += 2) {
      r = (r * 48271) % 2147483647;
      k.planes(
        part(sum, y * W, W * 4, 8),
        part(sum, (y + 1) * W, W * 4, 8),
        spare,
        times.length,
        part(grain, r % NOISE, W * 2, 4),
        part(out, y * W, W, 1),
        part(out, (y + 1) * W, W, 1),
        part(out, N + (y * W) / 4, W / 2, 1),
        part(out, N * 1.25 + (y * W) / 4, W / 2, 1),
      );
    }
    return k.bytes(out);
  }

  parentPort.on("message", ({ id, times, buffer, raw }) => {
    try {
      const made = raw ? draw(times[0]) : frame(times);
      const copy = new Uint8Array(buffer ?? new ArrayBuffer(made.length));
      copy.set(made);
      parentPort.postMessage({ id, buffer: copy.buffer }, [copy.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
