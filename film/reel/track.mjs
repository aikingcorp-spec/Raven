// The sound of a reel: the voice cut like the picture, music that steps back under it, effects.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { compose } from "../kit/sound.mjs";

export const RATE = 48000;

/** Writes sound.wav. `parts` are the stretches of the clip that stay, `cues` the effects. */
export function track({
  r,
  pcm,
  parts,
  fps,
  seconds,
  cues,
  scenes,
  dir,
  ff,
  own,
}) {
  const N = Math.round(seconds * RATE);
  const voice = new Float32Array(N);
  for (const p of parts) {
    const [src, dst, len] = [
      Math.round(p.a * RATE),
      Math.round((p.at / fps) * RATE),
      Math.round((p.n / fps) * RATE),
    ];
    for (let i = 0; i < len && dst + i < N; i++)
      voice[dst + i] =
        (pcm[src + i] ?? 0) * Math.min(1, i / 240, (len - i) / 240);
  }
  let peak = 0;
  for (const v of voice) peak = Math.max(peak, Math.abs(v));
  const gain = peak ? 0.7 / peak : 1;
  const wav = (b) =>
    new Int16Array(
      b.buffer.slice(b.byteOffset + 44, b.byteOffset + 44 + N * 4),
    );
  const effects = wav(
    compose({ bpm: 90, duration: seconds, scenes: [], cues }),
  );
  let music;
  if (r.music && r.music !== true) {
    const b = ff(
      "-stream_loop",
      "-1",
      "-i",
      own("music", r.music),
      "-t",
      String(seconds),
      "-ac",
      "2",
      "-ar",
      String(RATE),
      "-f",
      "s16le",
      "-",
    );
    music = new Int16Array(
      b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)),
    );
  } else if (r.music !== false)
    music = wav(
      compose({
        bpm: 92,
        duration: seconds,
        mood: r.mood ?? "bright",
        scenes: scenes ?? [{ start: 0, length: seconds, mood: "groove" }],
        cues: [],
      }),
    );
  const mix = Buffer.alloc(44 + N * 4);
  mix.write("RIFF", 0);
  mix.writeUInt32LE(36 + N * 4, 4);
  mix.write("WAVEfmt ", 8);
  mix.writeUInt32LE(16, 16);
  mix.writeUInt16LE(1, 20);
  mix.writeUInt16LE(2, 22);
  mix.writeUInt32LE(RATE, 24);
  mix.writeUInt32LE(RATE * 4, 28);
  mix.writeUInt16LE(4, 32);
  mix.writeUInt16LE(16, 34);
  mix.write("data", 36);
  mix.writeUInt32LE(N * 4, 40);
  let heard = 0;
  for (let i = 0; i < N; i++) {
    const v = voice[i] * gain;
    // Quick down, slow up.
    heard += (Math.abs(v) - heard) * (Math.abs(v) > heard ? 0.002 : 0.00004);
    const bed = 0.24 / (1 + heard * 14);
    for (const c of [0, 1]) {
      const m =
        ((music?.[i * 2 + c] ?? 0) / 32768) * bed +
        (effects[i * 2 + c] / 32768) * 0.4;
      mix.writeInt16LE(
        Math.round(Math.tanh(v + m) * 32000),
        44 + i * 4 + c * 2,
      );
    }
  }
  writeFileSync(join(dir, "mix.wav"), mix);
  ff(
    "-i",
    join(dir, "mix.wav"),
    "-af",
    "highpass=f=60,loudnorm=I=-14:TP=-1.2:LRA=9,aresample=48000",
    join(dir, "sound.wav"),
  );
}
