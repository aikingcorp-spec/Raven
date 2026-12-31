// Draws frames of one film and averages the moments of a frame.
import { parentPort, workerData } from "node:worker_threads";
import { load } from "./page.mjs";

const N = 1920 * 1080;
try {
  const { facts, draw } = load(workerData);
  parentPort.postMessage({ facts });
  const even = new Uint32Array(N);
  const odd = new Uint32Array(N);
  parentPort.on("message", ({ id, times, buffer }) => {
    try {
      const out = new Uint32Array(buffer ?? new ArrayBuffer(N * 4));
      const n = times.length;
      times.forEach((t, k) => {
        const d = draw(t);
        const p = new Uint32Array(d.buffer, d.byteOffset, N);
        // Two colours a number, 16 bits each: enough for 257 pictures.
        if (n === 1) out.set(p);
        else if (k)
          for (let i = 0; i < N; i++) {
            const v = p[i];
            even[i] += v & 0xff00ff;
            odd[i] += (v >>> 8) & 0xff00ff;
          }
        else
          for (let i = 0; i < N; i++) {
            const v = p[i];
            even[i] = v & 0xff00ff;
            odd[i] = (v >>> 8) & 0xff00ff;
          }
      });
      const half = n >> 1;
      if (n > 1)
        for (let i = 0; i < N; i++) {
          const a = even[i];
          const b = odd[i];
          out[i] =
            ((((b >>> 16) + half) / n) << 24) |
            ((((a >>> 16) + half) / n) << 16) |
            ((((b & 0xffff) + half) / n) << 8) |
            (((a & 0xffff) + half) / n);
        }
      // Behind a see-through canvas lies a page that is not known here.
      let solid = 0xff000000;
      for (let i = 0; i < N; i++) solid &= out[i];
      if (solid >>> 24 !== 255)
        throw Error("needs a browser for a see-through canvas");
      parentPort.postMessage({ id, buffer: out.buffer }, [out.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
