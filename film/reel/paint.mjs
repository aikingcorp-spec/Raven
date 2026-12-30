// The loops over every pixel of a speaker reel, written in Blood (see `paint/`) and run as WebAssembly.
import { readFileSync } from "node:fs";

const code = readFileSync(new URL("../assets/paint.wasm", import.meta.url));

/** The kernels and their memory. A buffer is { at, n }: where it lies and how many elements it has. */
export async function kernels() {
  const { exports: e } = (await WebAssembly.instantiate(code, {})).instance;
  e.__wasm_call_ctors?.();
  const room = (n, size) => {
    const at = e.blood_alloc(n * size, 16) >>> 0;
    if (!at) throw Error("no memory for a picture of " + n * size + " bytes");
    return { at, n };
  };
  // The memory moves when it grows, so views are made when they are needed.
  const view = {
    bytes: (b) => new Uint8Array(e.memory.buffer, b.at, b.n),
    floats: (b) => new Float32Array(e.memory.buffer, b.at, b.n),
  };
  const run = {};
  for (const [name, f] of Object.entries(e))
    if (name.startsWith("raven_"))
      // Buffers go over as their address and length, numbers as they are.
      run[name.slice(6)] = (...args) => {
        const flat = [];
        for (const a of args)
          if (typeof a === "number") flat.push(a);
          else flat.push(a.at, a.n);
        return f(...flat);
      };
  return {
    ...run,
    ...view,
    byteRoom: (n) => room(n, 1),
    floatRoom: (n) => room(n, 4),
    free: (b, size = 1) => e.blood_free(b.at, b.n * size),
  };
}
/** A stretch of a buffer. `size` is 1 for bytes and 4 for floats. */
export const part = (b, from, n, size) => ({ at: b.at + from * size, n });
