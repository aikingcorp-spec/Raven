// Word times from any transcript, and where the speaker is silent.
import { readFileSync } from "node:fs";

const clock = (s) => {
  const [, h, m, sec] = /(?:(\d+):)?(\d+):(\d+(?:[.,]\d+)?)/.exec(s);
  return (h ?? 0) * 3600 + m * 60 + Number(sec.replace(",", "."));
};
/** Shares a line's time among its words by length, on the parts where someone speaks. */
export function share(text, start, end, voiced) {
  const list = text.trim().split(/\s+/).filter(Boolean);
  const weigh = list.map(
    (w) => 1.2 + w.length + (/[.,!?;:]$/.test(w) ? 1.5 : 0),
  );
  const all = weigh.reduce((a, b) => a + b, 0);
  const own = voiced
    ? voiced
        .map(([a, b]) => [Math.max(a, start), Math.min(b, end)])
        .filter(([a, b]) => b - a > 0.02)
    : [];
  const spans = own.length ? own : [[start, end]];
  const total = spans.reduce((t, [a, b]) => t + b - a, 0);
  const place = (part) => {
    let left = part * total;
    for (const [a, b] of spans) {
      if (left <= b - a + 1e-9) return a + left;
      left -= b - a;
    }
    return spans.at(-1)[1];
  };
  let sum = 0;
  return list.map((word, i) => {
    const from = place(sum / all);
    sum += weigh[i];
    return { word, start: from, end: place((sum - 1e-6) / all) };
  });
}

/** Voice makers often give a time for every character. */
function spell({
  characters,
  character_start_times_seconds: from,
  character_end_times_seconds: to,
}) {
  const out = [];
  let open = false;
  characters.forEach((c, i) => {
    if (!c.trim()) return void (open = false);
    if (!open) out.push({ word: "", start: from[i], end: to[i] });
    open = true;
    out.at(-1).word += c;
    out.at(-1).end = to[i];
  });
  // Directions such as [laughs] are not said.
  let inside = false;
  return out.filter(({ word }) => {
    const hide = inside || word.startsWith("[");
    if (hide) inside = !/\][.,!?]*$/.test(word);
    return !hide;
  });
}

/** Whisper, ElevenLabs and HeyGen style JSON, character times, SRT, VTT or a plain script. */
export function read(file, voiced) {
  const text = readFileSync(file, "utf8").replace(/^﻿/, "");
  if (/\.(srt|vtt)$/i.test(file))
    return text
      .split(/\r?\n\s*\r?\n/)
      .filter((b) => b.includes("-->"))
      .flatMap((block) => {
        const rows = block.trim().split(/\r?\n/);
        const at = rows.findIndex((r) => r.includes("-->"));
        const [a, b] = rows[at].split("-->").map(clock);
        return share(
          rows
            .slice(at + 1)
            .join(" ")
            .replace(/<[^>]+>/g, ""),
          a,
          b,
          voiced,
        );
      });
  // A script without times: right for a voice that was made from it.
  if (/\.(txt|md)$/i.test(file)) {
    if (!voiced?.length)
      throw Error(`${file} has no times and the voice is silent`);
    return share(text, voiced[0][0], voiced.at(-1)[1], voiced);
  }
  const data = JSON.parse(text);
  const letters = data.alignment ?? data;
  if (letters.characters && letters.character_start_times_seconds)
    return spell(letters);
  const list = Array.isArray(data)
    ? data
    : (data.words ??
      data.segments?.flatMap(
        (s) => s.words ?? share(s.text, s.start, s.end, voiced),
      ));
  if (!list) throw Error(`${file} has neither words nor segments`);
  return list
    .filter((w) => w.type !== "spacing" && w.type !== "audio_event")
    .map((w) => ({
      word: String(w.word ?? w.text).trim(),
      start: w.start,
      end: w.end,
    }))
    .filter((w) => w.word && Number.isFinite(w.start) && w.end >= w.start);
}

/** Stretches with a voice, from loudness alone. `pcm` is mono. */
export function speech(pcm, rate) {
  const step = Math.round(rate / 50);
  const level = [];
  for (let i = 0; i + step <= pcm.length; i += step) {
    let sum = 0;
    for (let j = i; j < i + step; j++) sum += pcm[j] ** 2;
    level.push(Math.sqrt(sum / step));
  }
  const sorted = [...level].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.05)] ?? 0;
  const top = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const gate = Math.max(floor * 2.2, top * 0.09, 0.002);
  const out = [];
  level.forEach((v, i) => {
    if (v < gate) return;
    const t = i / 50;
    const last = out.at(-1);
    // Gaps inside a word are shorter than this.
    if (last && t - last[1] < 0.16) last[1] = t + 0.02;
    else out.push([t, t + 0.02]);
  });
  return out.filter(([a, b]) => b - a > 0.06);
}

export const plain = (s) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** First and last word of a phrase, searched from a word on. */
export function find(words, phrase, from = 0) {
  const want = plain(phrase).split(" ");
  const have = words.map((w) => plain(w.word).replaceAll(" ", ""));
  for (let i = from; i + want.length <= have.length; i++)
    if (want.every((w, j) => have[i + j] === w))
      return [i, i + want.length - 1];
  return null;
}
