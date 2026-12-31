// Words and their times from a Vietnamese voice, on this computer. The programs and the model are
// downloaded once, when first needed: 94 MB, fixed versions, checked. Nothing is uploaded.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const HUB =
  "https://huggingface.co/doanhlt/cabin-asr-vi-zipformer-offline-r3/resolve/2f38c476eb1ec934d080cd03100e8210bb4e50a8/package/";
const NPM = "https://registry.npmjs.org/";
const MODEL = {
  encoder: [
    "encoder-epoch-12-avg-8.int8.onnx",
    "a4132df2d857d55c8eb6cf14683c624060d5aee0bf8425785bc33753341cbdc2",
  ],
  decoder: [
    "decoder-epoch-12-avg-8.onnx",
    "54b5856ed2184b77bda4af90ba62bbfeaac958320b349039ecdb38486942f596",
  ],
  joiner: [
    "joiner-epoch-12-avg-8.int8.onnx",
    "abbcdddbbc6674499a709e1cff4cceb315fbff7f8e7bcf939348ccee2e3efac9",
  ],
  tokens: [
    "tokens.txt",
    "f536d03c2e95ebd2930cf0abec88e823bd17d3c1933da7ae6a82db3b80605e15",
  ],
};
const SILERO = [
  "https://raw.githubusercontent.com/snakers4/silero-vad/7e30209a3e901f9842f81b225f3e93d8199902b1/src/silero_vad/data/silero_vad.onnx",
  "1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3",
];
const PROGRAMS = {
  "sherpa-onnx-node":
    "0e843137db4beaf61519041dbb3e319055e1c5e6f89f89f47fe69f8f3a806c8a",
  "sherpa-onnx-linux-x64":
    "12ea991d3532b9f0780071e52d706ff744b3badacd54600652ea667e9a98c7ab",
  "sherpa-onnx-linux-arm64":
    "ac29f524c3746ad7f3ec97c5a6ee90fdae5b4bcf74c08aae558f8f89f3d26a19",
};
const VERSION = "2.0.4";

async function fetched(url, sha, file) {
  console.error("downloading " + url.split("/").at(-1));
  const answer = await fetch(url).catch((e) => {
    throw Error(`cannot download ${url}: ${e.cause?.message ?? e.message}`);
  });
  if (!answer.ok) throw Error(`cannot download ${url}: ${answer.status}`);
  const data = Buffer.from(await answer.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== sha)
    throw Error("wrong checksum for " + url);
  writeFileSync(file, data);
}

/** The folder with programs and model; complete or not there at all. */
async function tools() {
  if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch))
    throw Error("listening works on Linux only; bring a transcript or an SRT");
  const root =
    process.env.RAVEN_VOICE_DIR ?? join(homedir(), ".cache/raven-voice/vi-1");
  if (existsSync(root)) return root;
  mkdirSync(dirname(root), { recursive: true });
  const dir = mkdtempSync(root + "-");
  try {
    for (const [name, sha] of Object.values(MODEL))
      await fetched(HUB + name, sha, join(dir, name));
    await fetched(...SILERO, join(dir, "silero_vad.onnx"));
    for (const name of [
      "sherpa-onnx-node",
      "sherpa-onnx-linux-" + process.arch,
    ]) {
      const tar = join(dir, name + ".tgz");
      await fetched(
        `${NPM}${name}/-/${name}-${VERSION}.tgz`,
        PROGRAMS[name],
        tar,
      );
      const to = join(dir, "node_modules", name);
      mkdirSync(to, { recursive: true });
      const done = spawnSync("tar", [
        "xzf",
        tar,
        "-C",
        to,
        "--strip-components=1",
      ]);
      if (done.status !== 0) throw Error("cannot unpack " + name);
      rmSync(tar);
    }
    // Somebody else may have finished first.
    if (!existsSync(root)) renameSync(dir, root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return root;
}

const sampleRate = 16000;
const windowSize = sampleRate / 100;
const maxSamples = sampleRate * 20;

async function loadRecognizer() {
  const dir = await tools();
  const sherpa = createRequire(join(dir, "package.json"))("sherpa-onnx-node");
  const model = Object.fromEntries(
    Object.entries(MODEL).map(([k, [name]]) => [k, join(dir, name)]),
  );
  const { tokens, ...transducer } = model;
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: { transducer, tokens, numThreads: 2, provider: "cpu" },
    decodingMethod: "greedy_search",
  });
  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: join(dir, "silero_vad.onnx"),
        threshold: 0.45,
        minSilenceDuration: 0.45,
        minSpeechDuration: 0.096,
        windowSize: 512,
        maxSpeechDuration: 20,
      },
      sampleRate,
      numThreads: 1,
      provider: "cpu",
    },
    24,
  );
  return { recognizer, vad };
}

function rmsFrames(samples) {
  const result = [];
  for (let offset = 0; offset < samples.length; offset += windowSize) {
    let sum = 0;
    const end = Math.min(samples.length, offset + windowSize);
    for (let i = offset; i < end; i++) sum += samples[i] ** 2;
    result.push(Math.sqrt(sum / (end - offset)));
  }
  return result;
}

function voicedFrames(levels) {
  const sorted = levels.toSorted((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const strong = sorted[Math.floor(sorted.length * 0.9)];
  const gate = Math.max(0.0015, Math.min(2.5 * floor, 0.12 * strong));
  return levels.map(
    (level, i) =>
      level >= gate && (levels[i - 1] >= gate || levels[i + 1] >= gate),
  );
}

function roundSeconds(seconds) {
  return Math.round(seconds * 1000) / 1000;
}

function recognizeSpeech(recognizer, samples, offset, earliest) {
  const voiced = voicedFrames(rmsFrames(samples));
  const first = voiced.indexOf(true);
  if (first < 0) return [];
  const last = voiced.lastIndexOf(true);
  const origin = Math.max(0, first - 8) * windowSize;
  const stop = Math.min(samples.length, (last + 9) * windowSize);
  const stream = recognizer.createStream();
  stream.acceptWaveform({
    sampleRate,
    samples: samples.subarray(origin, stop),
  });
  recognizer.decode(stream);

  const result = recognizer.getResult(stream);
  if (!result.text.trim()) return [];
  if (result.tokens.length !== result.timestamps.length) {
    throw new Error("Recognizer returned text without usable token times.");
  }

  const words = [];
  for (const [i, token] of result.tokens.entries()) {
    const time = result.timestamps[i] + origin / sampleRate;
    if (!Number.isFinite(time))
      throw new Error("Recognizer returned an invalid token time.");
    // SentencePiece emits a space or ▁ before a new syllable.
    const parts = token.replaceAll("▁", " ").split(/(\s+)/u);
    for (const part of parts) {
      if (!part) continue;
      if (!part.trim()) {
        if (words.at(-1)?.word) words.push({ word: "", start: time });
        continue;
      }
      const current = words.at(-1) ?? { word: "", start: time };
      if (!words.length) words.push(current);
      if (!current.word) current.start = time;
      current.word += part;
    }
  }
  if (!words.at(-1)?.word) words.pop();
  if (
    words
      .map((item) => item.word)
      .join(" ")
      .normalize("NFC") !==
    result.text.trim().replace(/\s+/gu, " ").normalize("NFC")
  ) {
    throw new Error("Recognizer token boundaries do not match the transcript.");
  }

  const limit = stop / sampleRate;
  let previous = Math.min(earliest - offset, limit);
  for (const word of words) {
    word.start = Math.max(previous, Math.min(word.start, limit));
    previous = word.start;
  }
  return words.map(({ word, start }, i) => {
    let end = words[i + 1]?.start ?? limit;
    const beginFrame = Math.floor(start * 100);
    let endFrame = Math.min(voiced.length, Math.floor(end * 100));
    while (endFrame > beginFrame && !voiced[endFrame - 1]) endFrame--;
    if (endFrame > beginFrame && end - endFrame / 100 >= 0.08) {
      end = endFrame / 100;
    }
    return {
      word: word.normalize("NFC").toLowerCase(),
      start: roundSeconds(offset + start),
      end: roundSeconds(offset + end),
    };
  });
}

function recognizeSamples({ recognizer, vad }, samples, offset = 0) {
  vad.reset();
  for (let i = 0; i < samples.length; i += 512) {
    vad.acceptWaveform(samples.subarray(i, i + 512));
  }
  vad.flush();

  const words = [];
  let previousEnd = 0;
  while (!vad.isEmpty()) {
    const segment = vad.front();
    const start = Math.max(previousEnd, segment.start - 1920);
    const end = segment.start + segment.samples.length;
    const earliest = offset + Math.max(start, segment.start - 640) / sampleRate;
    const speech = samples.subarray(start, end);
    for (const word of recognizeSpeech(
      recognizer,
      speech,
      offset + start / sampleRate,
      earliest,
    )) {
      words.push(word);
    }
    previousEnd = end;
    vad.pop();
  }
  return words;
}

function quietCut(samples) {
  const levels = rmsFrames(samples);
  let best = Infinity;
  let cut = levels.length - 3;
  for (let i = levels.length - 300; i < levels.length - 3; i++) {
    const energy =
      levels[i - 2] + levels[i - 1] + levels[i] + levels[i + 1] + levels[i + 2];
    if (energy <= best) {
      best = energy;
      cut = i;
    }
  }
  return cut * windowSize;
}

/** [{ word, start, end }] in seconds: lower case, no punctuation. */
export async function listen(file, ff) {
  const raw = ff(
    ...["-copyts", "-start_at_zero", "-i", file, "-map", "0:a:0", "-vn"],
    ...[
      "-af",
      "aresample=async=1:first_pts=0",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "f32le",
      "-",
    ],
  );
  const samples = new Float32Array(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~3)),
  );
  if (!samples.length) throw Error("the clip has no sound");
  const tool = await loadRecognizer();
  const words = [];
  for (let at = 0; at < samples.length; ) {
    const part = samples.subarray(at, at + maxSamples);
    const n = at + maxSamples < samples.length ? quietCut(part) : part.length;
    words.push(...recognizeSamples(tool, part.subarray(0, n), at / sampleRate));
    at += n;
  }
  return words;
}
