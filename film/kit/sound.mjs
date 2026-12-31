// Original music and effects from the same script, so sound and picture share every cue.
const R = 48000;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
// Four-bar loops: chord, bass, plucked line. Plucks stay on a five-note scale and never clash.
const MOODS = {
  warm: {
    bars: [
      [[57, 60, 64, 71], 45],
      [[53, 57, 60, 64], 41],
      [[55, 60, 64, 74], 48],
      [[55, 59, 62, 69], 43],
    ],
    scale: [69, 72, 74, 76, 79, 81, 84],
  },
  bright: {
    bars: [
      [[60, 64, 67, 74], 48],
      [[57, 60, 64, 69], 45],
      [[53, 57, 60, 67], 41],
      [[55, 59, 62, 69], 43],
    ],
    scale: [72, 74, 76, 79, 81, 84, 86],
  },
  deep: {
    bars: [
      [[50, 57, 60, 65], 38],
      [[53, 57, 60, 67], 41],
      [[48, 55, 60, 64], 36],
      [[55, 58, 62, 69], 43],
    ],
    scale: [62, 65, 67, 69, 72, 74, 77],
  },
};

export function compose({
  bpm,
  duration,
  mood = "warm",
  scenes,
  cues,
  seed = 7,
  // Films with their own cues place every hit themselves.
  bare = false,
}) {
  const N = Math.round(R * duration);
  const B = 60 / bpm;
  const pair = () => [new Float32Array(N + R * 4), new Float32Array(N + R * 4)];
  const [music, fx, wet, drums] = [pair(), pair(), pair(), pair()];
  let sd = seed;
  const rnd = () =>
    ((sd = Math.imul(sd, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
  const add = (b, i, v, p = 0) => {
    if (i < 0 || i >= b[0].length) return;
    b[0][i] += v * Math.min(1, 1 - p);
    b[1][i] += v * Math.min(1, 1 + p);
  };
  function voice(at, len, f, { g = 1, p = 0, w = 0.2, to = fx } = {}) {
    const a = Math.round(at * R);
    const n = Math.round(len * R);
    for (let i = 0; i < n; i++) {
      const v = f(i / R, i / n) * g;
      add(to, a + i, v, p);
      if (w) add(wet, a + i, v * w, p);
    }
  }
  function pluck(at, m, g = 0.3, { p = 0, w = 0.35, len = 1.8 } = {}) {
    const n = Math.round(R / hz(m));
    const d = new Float32Array(n);
    let l = 0;
    for (let i = 0; i < n; i++) d[i] = l += (rnd() - l) * 0.6;
    let i = 0;
    let prev = 0;
    voice(
      at,
      len,
      (t) => {
        const v = d[i];
        d[i] = (v + prev) * 0.4985;
        prev = v;
        i = (i + 1) % n;
        return v * Math.min(1, t * 900);
      },
      { g, p, w, to: music },
    );
  }
  const kick = (at, g = 0.8) => {
    let ph = 0;
    voice(
      at,
      0.42,
      (t) => {
        ph += (2 * Math.PI * (46 + 120 * Math.exp(-t * 34))) / R;
        return (
          Math.sin(ph) * Math.exp(-t * 8.5) + (t < 0.004 ? rnd() * 0.3 : 0)
        );
      },
      { g, w: 0.02, to: drums },
    );
  };
  const clap = (at, g = 0.34) => {
    let a = 0,
      b = 0;
    voice(
      at,
      0.24,
      (t) => {
        const n = rnd();
        a += (n - a) * 0.42;
        b += (a - b) * 0.12;
        return (
          (a - b) *
          2 *
          (t < 0.011 || (t > 0.017 && t < 0.026) || t > 0.032
            ? Math.exp(-Math.max(0, t - 0.032) * 21)
            : 0.1)
        );
      },
      { g, w: 0.45, to: drums },
    );
  };
  const hat = (at, g, l, p) => {
    let a = 0;
    voice(
      at,
      l * 4,
      (t) => {
        const n = rnd();
        a += (n - a) * 0.5;
        return (n - a) * Math.exp((-t / l) * 1.4);
      },
      { g, p, w: 0.06, to: drums },
    );
  };
  function whoosh(
    at,
    len,
    g = 0.4,
    { peak = 0.62, hi = 0.16, p0 = -0.4, p1 = 0.4 } = {},
  ) {
    let a = 0,
      b = 0;
    voice(
      at,
      len,
      (t, u) => {
        const e = u < peak ? (u / peak) ** 2.4 : ((1 - u) / (1 - peak)) ** 1.7;
        const c = 0.012 + hi * e;
        a += (rnd() - a) * c;
        b += (a - b) * c * 0.16;
        return (a - b) * e * 3;
      },
      { g, p: (p0 + p1) / 2, w: 0.25 },
    );
  }
  const hit = (at, g = 1) => {
    let ph = 0,
      a = 0;
    voice(
      at,
      1.5,
      (t) => {
        ph += (2 * Math.PI * (34 + 70 * Math.exp(-t * 16))) / R;
        a += (rnd() - a) * 0.09 * Math.exp(-t * 4);
        return (
          Math.tanh(Math.sin(ph) * Math.exp(-t * 3) * 1.6) +
          a * Math.exp(-t * 7) * 2.2
        );
      },
      { g: g * 0.62, w: 0.3 },
    );
  };
  const tone = (at, m, g = 0.12, len = 0.6, { p = 0, k = 7 } = {}) =>
    voice(
      at,
      len,
      (t) =>
        (Math.sin(2 * Math.PI * hz(m) * t) +
          0.32 * Math.sin(2 * Math.PI * hz(m) * 2.756 * t) * Math.exp(-t * 16) +
          0.18 * Math.sin(4 * Math.PI * hz(m) * t)) *
        Math.min(1, t * 500) *
        Math.exp(-t * k),
      { g, p, w: 0.4 },
    );
  const tick = (at, f = 2400, g = 0.05, p = 0) =>
    voice(
      at,
      0.03,
      (t) => (Math.sin(2 * Math.PI * f * t) + rnd() * 0.5) * Math.exp(-t * 220),
      { g, p, w: 0.12 },
    );
  const pop = (at, g = 0.24, f = 420, p = 0) => {
    let ph = 0;
    voice(
      at,
      0.13,
      (t) => {
        ph += (2 * Math.PI * (f + f * 1.1 * (1 - Math.exp(-t * 45)))) / R;
        return Math.sin(ph) * Math.exp(-t * 30) * Math.min(1, t * 700);
      },
      { g, p, w: 0.22 },
    );
  };
  function pad(at, len, notes, g = 0.045, cut = 0.09) {
    notes.forEach((m, j) => {
      let s = 0;
      const o = [0, 0.31, 0.62].map((x, q) => ({
        ph: (x + j * 0.17) % 1,
        f: hz(m) * (1 + (q - 1) * 0.0042),
      }));
      voice(
        at,
        len,
        (t, u) => {
          let v = 0;
          for (const w of o) {
            w.ph = (w.ph + w.f / R) % 1;
            v += w.ph * 2 - 1;
          }
          s += (v - s) * cut * (0.55 + 0.45 * Math.sin(Math.PI * u));
          return s * Math.min(1, t * 1.8) * Math.min(1, (len - t) * 2.2);
        },
        { g, p: j % 2 ? -0.35 : 0.35, w: 0.4, to: music },
      );
    });
  }
  const bass = (at, len, m, g = 0.17) => {
    let ph = 0,
      s = 0;
    voice(
      at,
      len,
      (t) => {
        ph = (ph + hz(m) / R) % 1;
        s +=
          (Math.sin(2 * Math.PI * ph) + 0.35 * (ph < 0.5 ? 1 : -1) - s) * 0.07;
        return (
          s *
          Math.min(1, t * 160) *
          Math.min(1, (len - t) * 40) *
          Math.exp(-t * 0.9)
        );
      },
      { g, w: 0, to: music },
    );
  };

  const { bars, scale } = MOODS[mood] ?? mood;
  const kicks = [];
  const at = (t) =>
    scenes.find((s) => t >= s.start - 1e-3 && t < s.start + s.length - 1e-3);
  const beats = Math.round(duration / B);
  const loudFrom = scenes.find((s) => s.mood === "groove")?.start ?? 0;
  for (let b = 0; b < beats; b++) {
    const t = b * B;
    const s = at(t);
    if (!s || s.mood === "silent") continue;
    const [chord, root] = bars[Math.floor(b / 4) % bars.length];
    const inBar = b % 4;
    const last = t + 4 * B > duration;
    if (inBar === 0 || t - s.start < B / 2) {
      const len = Math.min((4 - inBar) * B, s.start + s.length - t) + 0.05;
      if (s.mood !== "rise")
        pad(
          t,
          len,
          chord.map((m) => (m < 52 ? m + 12 : m)),
          s.mood === "hold" ? 0.028 : 0.046,
          s.mood === "hold" ? 0.03 : 0.09,
        );
    }
    if (
      s.mood === "groove" ||
      (s.mood === "resolve" && t - s.start < s.length * 0.55)
    ) {
      const full = s.mood === "groove";
      for (const x of [0, 0.5])
        if (
          inBar === 0
            ? x === 0
            : inBar === 1
              ? x === 0.5
              : inBar === 2 && x === 0
        ) {
          kick(t + x * B, full ? 0.8 : 0.5);
          kicks.push(t + x * B);
        }
      if (inBar % 2) clap(t, full ? 0.34 : 0.2);
      for (let i = 0; i < 4; i++)
        hat(
          t + (i * B) / 4 + (i % 2 ? 0.03 : 0),
          (i === 2 ? 0.11 : 0.05) * (full ? 1 : 0.6),
          i === 2 ? 0.07 : 0.03,
          i % 2 ? 0.3 : -0.2,
        );
      bass(t, B * 0.62, root);
      if (inBar === 2 || inBar === 3)
        bass(t + B / 2, B * 0.42, root + (inBar === 3 ? 12 : 0));
      for (const h of [0, 0.5])
        pluck(
          t + h * B,
          scale[(b * 3 + (h ? 2 : 0) + Math.floor(b / 4)) % scale.length],
          h ? 0.3 : 0.42,
          { p: h ? 0.42 : -0.42, len: 1.4 },
        );
    } else if (s.mood === "calm" || s.mood === "resolve") {
      if (!last || inBar < 2)
        pluck(t, scale[(b * 2 + 1) % scale.length], 0.3, {
          p: b % 2 ? 0.3 : -0.3,
          len: 2.2,
        });
    }
  }
  // Every scene opens with a hit; the first groove gets a breath and a lift before it.
  const drops = [];
  scenes.forEach((s, i) => {
    if (!i || bare) return;
    const big = s.start === loudFrom || s.mood === "resolve";
    hit(s.start, big ? 1 : s.mood === "hold" ? 0.45 : 0.7);
    if (s.mood === "groove" || s.mood === "resolve") kicks.push(s.start);
    whoosh(s.start - (big ? 0.8 : 0.4), big ? 0.8 : 0.4, big ? 0.55 : 0.3, {
      peak: 0.96,
      hi: big ? 0.3 : 0.2,
      p0: 0,
      p1: 0,
    });
    if (big && s.start > 1.5) drops.push(s.start);
  });
  const quiet = [];
  const n5 = (i) => scale[((i % scale.length) + scale.length) % scale.length];
  const play = {
    blip: (t, x) => {
      tone(t, n5(Math.round(x * 17) * 3) + 12, 0.05 + x * 0.05, 0.34, {
        p: rnd() * 0.7,
        k: 11,
      });
      pop(t, 0.1, 520 + x * 380, rnd() * 0.6);
      whoosh(t + 0.1, 0.4, 0.08 + x * 0.1);
    },
    rise: (t, d) => {
      let ph = 0;
      voice(
        t,
        d,
        (x, u) => {
          ph += (2 * Math.PI * (38 + u * u * 60)) / R;
          return Math.sin(ph) * (0.25 + 0.6 * u * u) * Math.min(1, x * 3);
        },
        { g: 0.4, w: 0.1 },
      );
      for (const f of [45, 52, 57]) {
        let q = 0,
          s = 0;
        voice(
          t,
          d,
          (x, u) => {
            q = (q + hz(f + u * u * 12) / R) % 1;
            s += (q * 2 - 1 - s) * (0.01 + 0.2 * u * u);
            return s * u * u;
          },
          { g: 0.16, p: (f - 52) / 12, w: 0.4 },
        );
      }
      whoosh(t + d * 0.62, d * 0.38, 0.7, {
        peak: 0.97,
        hi: 0.34,
        p0: 0,
        p1: 0,
      });
    },
    ticks: (t, n) => {
      for (let i = 0; i < Math.min(n, 30); i++)
        tick(t + i * 0.024, 1900 + i * 40, 0.05, -0.4 + i * 0.03);
    },
    tick: (t, i) => tick(t, 2100 + i * 260, 0.09, i % 2 ? 0.3 : -0.3),
    pop: (t, i) => {
      pop(t, 0.3, 340 + i * 60, -0.3 + (i % 3) * 0.3);
      tone(t, n5(i * 2) + 12, 0.05, 0.5);
    },
    ding: (t, i) => {
      tone(t, n5(i + 4), 0.14, 1);
      tone(t, n5(i + 4) + 7, 0.08, 1.1);
    },
    note: (t, i) => {
      tone(t, 81 + i * 0, 0.16, 0.5);
      tone(t + 0.085, 88, 0.16, 0.8);
    },
    whoosh: (t, d = 0.5) => whoosh(t, d, 0.4),
    count: (t, d) => {
      for (let i = 0; i < 24; i++)
        tick(
          t + d * (1 - (1 - i / 24) ** 0.55),
          1600 + i * 62,
          0.05,
          rnd() * 0.3,
        );
    },
    slide: (t, d) => {
      let ph = 0;
      voice(
        t,
        d,
        (x, u) => {
          ph += (2 * Math.PI * (180 + u * u * 760)) / R;
          return Math.sin(ph) * u * (1 - u) ** 0.12 * 0.8;
        },
        { g: 0.13, w: 0.4 },
      );
    },
    run: (t, d) => {
      for (let i = 0; i < 7; i++)
        pluck(t + (i * d) / 7, scale[i], 0.2, { p: 0.6 - i * 0.2, len: 0.7 });
    },
    cascade: (t, d) => {
      for (let i = 0; i < 20; i++) {
        tone(t + (i * d) / 20, n5(i) + (i > 9 ? 12 : 0), 0.06, 0.3, {
          p: Math.sin(i) * 0.7,
          k: 12,
        });
        tick(t + (i * d) / 20, 2200 + i * 90, 0.04);
      }
    },
    heart: (t, d) => {
      for (let x = 0; x < d - 0.3; x += B)
        for (const g of [0, 0.2]) {
          let ph = 0;
          voice(
            t + x + g * B * 1.6,
            0.3,
            (y) => {
              ph += (2 * Math.PI * (44 + 40 * Math.exp(-y * 40))) / R;
              return Math.sin(ph) * Math.exp(-y * 14);
            },
            { g: g ? 0.3 : 0.5, w: 0.1 },
          );
        }
    },
    hush: (t, d) => quiet.push([t, t + d]),
    click: (t) => {
      tick(t, 1500, 0.4);
      pop(t, 0.35, 240);
    },
    release: (t) => {
      hit(t, 0.9);
      for (let i = 0; i < 5; i++)
        pluck(t + i * 0.05, scale[i + 1], 0.32, {
          p: -0.4 + i * 0.2,
          len: 2.4,
        });
      kicks.push(t);
    },
    pluck: (t) => {
      for (let i = 0; i < 3; i++)
        pluck(t + i * 0.13, scale[i * 2], 0.3, { p: i * 0.3 - 0.3 });
    },
    mark: (t) => {
      for (let i = 0; i < 5; i++) {
        pop(t + i * 0.06, 0.2, 300 + i * 70, -0.4 + i * 0.2);
        pluck(t + i * 0.06, scale[Math.min(6, i + 1)], 0.28, {
          p: -0.4 + i * 0.2,
          len: 2.4,
        });
      }
    },
  };
  // Single notes and drums, for a tune of one's own.
  const own = {
    kick: (t, x) => {
      kick(t, x.gain ?? 0.8);
      kicks.push(t);
    },
    clap: (t, x) => clap(t, x.gain),
    hat: (t, x) => hat(t, x.gain ?? 0.1, x.long ?? 0.04, x.pan ?? 0),
    hit: (t, x) => hit(t, x.gain),
    string: (t, x) =>
      pluck(t, x.note ?? 69, x.gain ?? 0.35, { p: x.pan, len: x.long }),
    bell: (t, x) => tone(t, x.note ?? 81, x.gain, x.long ?? 1, { p: x.pan }),
    bass: (t, x) => bass(t, x.long ?? B * 0.6, x.note ?? 45, x.gain),
    pad: (t, x) =>
      pad(t, x.long ?? B * 4, [x.note ?? [57, 60, 64]].flat(), x.gain),
  };
  for (const [name, t, x] of cues)
    if (own[name]) own[name](t, x ?? {});
    else play[name]?.(t, x);

  // Room: four combs and two allpasses a side.
  const room = (src, off) => {
    const o = new Float32Array(src.length);
    for (const d of [1687, 1601, 2053, 2251]) {
      const n = d + off,
        b = new Float32Array(n);
      let i = 0,
        l = 0;
      for (let j = 0; j < src.length; j++) {
        const y = b[i];
        l = y * 0.7 + l * 0.3;
        b[i] = src[j] + l * 0.84;
        o[j] += y * 0.25;
        i = (i + 1) % n;
      }
    }
    for (const d of [347, 113]) {
      const n = d + off,
        b = new Float32Array(n);
      let i = 0;
      for (let j = 0; j < o.length; j++) {
        const y = b[i],
          x = o[j];
        b[i] = x + y * 0.5;
        o[j] = y - x * 0.5;
        i = (i + 1) % n;
      }
    }
    return o;
  };
  const rooms = [room(wet[0], 0), room(wet[1], 37)];
  const duck = new Float32Array(N).fill(1);
  for (const a of kicks)
    for (let i = 0; i < R * 0.26; i++) {
      const j = Math.round(a * R) + i;
      if (j < N)
        duck[j] = Math.min(duck[j], 0.42 + 0.58 * (i / R / 0.26) ** 1.3);
    }
  for (const d of drops)
    for (let i = 0; i < R * 0.45; i++) {
      const j = Math.round((d - 0.45) * R) + i;
      if (j >= 0 && j < N) duck[j] *= Math.max(0.05, 1 - (i / R) * 7);
    }
  for (const [a, b] of quiet)
    for (let j = Math.round(a * R); j < Math.min(N, b * R); j++) duck[j] *= 0.6;
  const out = Buffer.alloc(44 + N * 4);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + N * 4, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(R, 24);
  out.writeUInt32LE(R * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    const end = Math.max(0, Math.min(1, (duration - 0.03 - i / R) / 0.9));
    for (const c of [0, 1])
      out.writeInt16LE(
        Math.round(
          Math.tanh(
            (music[c][i] * duck[i] * 1.05 +
              drums[c][i] * 0.92 +
              fx[c][i] * 0.9 +
              rooms[c][i] * 0.55) *
              end *
              1.25,
          ) *
            0.86 *
            32767,
        ),
        44 + i * 4 + c * 2,
      );
  }
  return out;
}
