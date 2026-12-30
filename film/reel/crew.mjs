// Paints the shots of a look, several at once: every shot is its own file.
import { once } from "node:events";
import { availableParallelism } from "node:os";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { LOOKS } from "./looks.mjs";
import { Stage } from "./person.mjs";
import { Scene } from "./scene.mjs";

/** `shots` is [{ kind: "speaker" | "card", out, ... }]. */
export async function paint(stage, shots) {
  const queue = shots
    .map((s, i) => i)
    .sort((a, b) => shots[b].duration - shots[a].duration);
  // Each painter and its two FFmpeg need about 750 MB.
  const room = Math.floor(process.availableMemory() / 8e8);
  const hands = Math.max(
    1,
    Math.min(shots.length, availableParallelism(), room, 6),
  );
  let done = 0;
  const work = async () => {
    const worker = new Worker(new URL(import.meta.url), { workerData: stage });
    try {
      while (queue.length) {
        const i = queue.shift();
        worker.postMessage(shots[i]);
        const [reply] = await once(worker, "message");
        if (reply) throw Error(reply);
        console.error(`painted ${++done} of ${shots.length} shots`);
      }
    } catch (error) {
      queue.length = 0;
      throw error;
    } finally {
      await worker.terminate();
    }
  };
  await Promise.all(Array.from({ length: hands }, work));
}

if (!isMainThread) {
  const stage = workerData.script
    ? new Scene(workerData)
    : new Stage({ ...workerData, look: LOOKS[workerData.look] });
  const ready = stage.open();
  parentPort.on("message", async (shot) => {
    try {
      await ready;
      await stage[shot.kind](shot, shot.out);
      parentPort.postMessage(null);
    } catch (error) {
      parentPort.postMessage(error.message);
    }
  });
}
