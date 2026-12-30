// Paints a story reel: the room, things behind the speaker, the speaker, things in front of them.
// The script is read again in every worker, because motions are functions and cannot be sent.
import { find } from "./words.mjs";
import { direct, glide } from "./beats.mjs";
import { CLOSE, Stage, clamp, frames, mask, picture } from "./person.mjs";
import { part } from "./paint.mjs";

/** Frames that are only read before a shot, so that a cut inside a sentence cannot be seen. */
const WARM = 10;
const LOOK = {
  room: 0.86,
  ground: "blur",
  grade: { contrast: 1.05, colour: 0.96, warm: 2 },
};
const lerp = (a, b, k) => a + (b - a) * k;

export class Scene extends Stage {
  constructor(stage) {
    super({ ...stage, look: LOOK, big: [] });
    const files = stage.files;
    this.story = direct({
      ...stage.script,
      find,
      own: (what, f) => files[f],
      fail: (text) => {
        throw Error(text);
      },
    });
  }

  async open() {
    await super.open();
    const { W, H, w, h, d } = this;
    const { k } = d;
    this.unit = W / 1080;
    d.frame = this.board(W, H);
    d.behind = this.board(W, H);
    d.me = this.board(W, H);
    d.blurred = this.board(W, H);
    d.small4 = this.board(w, h);
    d.how = k.floatRoom(13);
    this.drawn = new Map();
    this.ground = await this.draw(this.story.ground, this.unit);
    this.shade = await this.draw(this.story.shade, this.unit / 4);
    return this;
  }
  /** Room for a picture, as bytes to fill and as pixels for the kernels. */
  board(w, h) {
    const raw = this.d.k.byteRoom(w * h * 4);
    return { w, h, raw, px: { at: raw.at, n: w * h } };
  }
  async draw(svg, scale) {
    const sized = svg.replace(
      /<svg ([^>]*?)width="([\d.]+)" height="([\d.]+)"/,
      (_, more, w, h) =>
        `<svg ${more}width="${w * scale}" height="${h * scale}"`,
    );
    const p = await picture(sized);
    const b = this.board(p.w, p.h);
    this.d.k.bytes(b.raw).set(p.data);
    return b;
  }
  /** Half-size copies, for pictures that are shown much smaller than they were drawn. */
  smaller(b) {
    if (b.half) return b.half;
    const [w, h] = [b.w >> 1, b.h >> 1];
    if (w < 8 || h < 8) return b;
    b.half = this.board(w, h);
    this.d.k.halve(b.px, b.w, b.half.px, w);
    return b.half;
  }

  /** Lays a picture on a frame: its middle at x, y, turned by r degrees, s times as large. */
  lay(to, b, x, y, { s = 1, r = 0, o = 1, clip, adds = 0 } = {}) {
    if (o <= 0.002 || s <= 0.002) return;
    const { k, how } = this.d;
    let scale = s;
    while (scale < 0.5 && this.smaller(b) !== b) {
      b = this.smaller(b);
      scale *= 2;
    }
    const a = (r * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a) / scale, Math.sin(a) / scale];
    const reach = [
      (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) * scale,
      (Math.abs(Math.sin(a)) * b.w + Math.abs(Math.cos(a)) * b.h) * scale,
    ].map((v) => v / 2 + 2);
    const own = [x - reach[0], y - reach[1], x + reach[0], y + reach[1]];
    const c = clip ?? [-9999, -9999, 9999, 9999, 0];
    // With a corner to round, the rectangle has to stay as it is.
    const see = c[4]
      ? c
      : [
          Math.max(own[0], c[0]),
          Math.max(own[1], c[1]),
          Math.min(own[2], c[2]),
          Math.min(own[3], c[3]),
          0,
        ];
    if (see[2] <= see[0] || see[3] <= see[1]) return;
    // From the middle of a pixel of the frame to the pixels of the picture.
    const [dx, dy] = [0.5 - x, 0.5 - y];
    k.floats(how).set([
      cos,
      -sin,
      sin,
      cos,
      cos * dx + sin * dy + b.w / 2 - 0.5,
      -sin * dx + cos * dy + b.h / 2 - 0.5,
      o,
      adds,
      ...see,
    ]);
    k.place(to.px, to.w, b.px, b.w, how);
    return own;
  }

  async sprites(t, layer, strength = 1) {
    const { d, unit, fps, W, H } = this;
    const { k } = d;
    for (const p of this.story.sprites) {
      if (p.layer !== layer || t < p.from || t >= p.to) continue;
      const now = p.at(t);
      const o = (now.o ?? 1) * strength;
      if (o <= 0.002) continue;
      let b = this.drawn.get(p.art);
      if (!b) {
        b = p.art.clip
          ? this.board(
              Math.round((p.art.w * unit) / 2) * 2,
              Math.round((p.art.h * unit) / 2) * 2,
            )
          : await this.draw(p.art.svg, unit);
        this.drawn.set(p.art, b);
      }
      if (p.art.clip) await this.film(p.art, b, t);
      // Fast things smear over half the time of a frame, as they do in a camera.
      const past = p.at(Math.max(p.from, t - 0.5 / fps));
      const way = Math.hypot(now.x - past.x, now.y - past.y) * unit;
      // What rests, or moves too fast for it to matter, lies on whole pixels: that is a plain copy.
      const whole = !now.r && (now.s ?? 1) === 1 && (way < 0.05 || way > 3);
      const place = (v) => {
        const on = (q, size) =>
          whole ? Math.round(q - size / 2) + size / 2 : q;
        return [
          on(v.x * unit, b.w),
          on(v.y * unit, b.h),
          { s: v.s, r: v.r, clip: v.clip?.map((q) => q * unit) },
        ];
      };
      if (way < 9 || p.art.clip) {
        const [x, y, more] = place(now);
        this.lay(d.frame, b, x, y, { ...more, o });
        continue;
      }
      const n = way < 24 ? 4 : way < 60 ? 8 : 16;
      const seen = [W, H, 0, 0];
      const pixels = k.bytes(d.blurred.raw);
      for (let i = 0; i < n; i++) {
        const [x, y, more] = place(
          p.at(Math.max(p.from, t - (0.5 / fps) * (i / (n - 1)))),
        );
        const own = this.lay(d.blurred, b, x, y, {
          ...more,
          o: 1 / n,
          // Shifted against each other, so that rounding takes nothing away.
          adds: (1 + (i * 256) / n) / 256,
        });
        if (own)
          [0, 1].forEach((q) => {
            seen[q] = Math.min(seen[q], own[q]);
            seen[q + 2] = Math.max(seen[q + 2], own[q + 2]);
          });
      }
      if (seen[2] <= seen[0]) continue;
      this.lay(d.frame, d.blurred, W / 2, H / 2, { o, clip: [...seen, 0] });
      const [y0, y1] = [
        clamp(Math.floor(seen[1]), 0, H),
        clamp(Math.ceil(seen[3]) + 1, 0, H),
      ];
      pixels.fill(0, y0 * W * 4, y1 * W * 4);
    }
  }
  /** The next frame of a clip that is shown inside the scene. */
  async film(art, b, t) {
    const { fps, d } = this;
    if (!art.run || art.owner !== this.shot) {
      const [x, y] = art.focus;
      const filter = `scale=${b.w}:${b.h}:force_original_aspect_ratio=increase:flags=bicubic,crop=${b.w}:${b.h}:(iw-ow)*${x}:(ih-oh)*${y},setsar=1,fps=${fps}`;
      art.owner = this.shot;
      art.run = frames(art.clip, filter, b.w, b.h, 1e6, [
        "-ss",
        String(art.in + Math.max(0, t - art.from)),
      ]);
      this.open_clips.push(art.run);
    }
    const { value } = await art.run.next();
    if (!value) return;
    const to = d.k.bytes(b.raw);
    for (let i = 0, j = 0; i < to.length; i += 4, j += 3) {
      to[i] = value[j];
      to[i + 1] = value[j + 1];
      to[i + 2] = value[j + 2];
      to[i + 3] = 255;
    }
  }

  /** One stretch of the reel. */
  async speaker(shot, out) {
    const { W, H, w, h, fps, look, d, story, unit } = this;
    const { k } = d;
    this.shot = shot;
    this.open_clips = [];
    this.lived = false;
    const [vw, vh] = shot.size;
    const cover = Math.max(W / vw, H / vh);
    const fit = Math.max(W / vw, Math.min(cover, (H * look.room) / vh));
    const near = clamp((0.27 * W) / (shot.wide * vw * fit), 1, 2.4);
    // Two framings hide the cuts, unless the face is large already.
    const close = shot.wide * vw * fit * near > 0.36 * W;
    const size = fit * near * (shot.near && !close ? CLOSE : 1);
    const [sw, sh] = [vw * size, vh * size].map((v) =>
      Math.max(2, Math.round(v / 2) * 2),
    );
    const x = Math.round(clamp(shot.face[0] * sw - W / 2, 0, sw - W));
    // The words push the head down, but the chin stays in the picture.
    const chin = 0.94 * H - shot.wide * sw * 1.6;
    const crown = Math.max(
      0.24 * H,
      Math.min(story.crown(...shot.span) * H, chin),
    );
    const row = Math.round(Math.min(shot.top * sh - crown, sh - H) / 2) * 2;
    const top = Math.max(0, -row);
    const rows = H - top;
    const count = Math.round(shot.duration * fps);
    const early = Math.min(
      WARM,
      Math.floor(shot.in * fps),
      shot.first ? 0 : WARM,
    );
    const filter = `scale=${sw}:${sh}:flags=bicubic,crop=${W}:${rows}:${x}:${Math.max(0, row)},setsar=1,fps=${fps}`;
    const enc = this.encoder(out, "rgb0");
    // In the card the whole head has to fit.
    const tall = shot.wide * sw * 1.55;
    const zoom = clamp(
      (story.below.h * unit * 0.84) / tall,
      (story.below.w * unit * 1.01) / W,
      1,
    );
    const headTop = Math.max(shot.top * sh - row, 0);
    let before = null;
    let f = shot.f0 - early;
    for await (const raw of frames(shot.src, filter, W, rows, count + early, [
      "-ss",
      String(shot.in - early / fps),
    ])) {
      const t = f / fps;
      const away = t >= story.gone;
      if (!away) {
        const m = await mask(raw, W, rows);
        if (before)
          for (let i = 0; i < m.length; i++)
            m[i] = m[i] * 0.72 + before[i] * 0.28;
        before = m;
        this.study(raw, rows, top, m, f);
        // The room is soft and hardly changes.
        if (f % 4 === 0 || !this.dressed) {
          k.join(d.small4.px, ...d.room);
          this.lay(d.small4, this.shade, w / 2, h / 2);
          this.dressed = true;
          this.wide = false;
        }
      }
      if (f >= shot.f0) {
        if (!away) this.lift(rows, top);
        await this.compose(t, { away, start: shot.start, zoom, headTop });
        await enc.put(k.bytes(d.frame.raw));
      }
      f++;
    }
    for (const run of this.open_clips) await run.return();
    await enc.close();
  }
  /** The speaker as a picture of the size of the frame. */
  lift(rows, top) {
    const { W, H, w, h, d, look } = this;
    const { k } = d;
    const { contrast, colour, warm } = look.grade;
    k.bytes(d.me.raw).fill(0, 0, top * W * 4);
    for (let y = top; y < H; y++) {
      const v = clamp(y / 4 - 0.375, 0, h - 1.001);
      const both = (p) => part(p, (v | 0) * w, w * 2, 4);
      const here = part(d.raw, (y - top) * W * 3, W * 3, 1);
      k.edge(
        d.alpha,
        here,
        both(d.slope),
        both(d.base),
        both(d.rough),
        w,
        v % 1,
      );
      k.cut(part(d.me.px, y * W, W, 4), here, d.alpha, contrast, colour, warm);
    }
  }

  async compose(t, { away, start, zoom, headTop }) {
    const { W, H, d, unit, story } = this;
    const { k } = d;
    let c = 0;
    for (const [a, b] of story.cards)
      c = Math.max(
        c,
        Math.min(glide((t - a) / 0.45), 1 - glide((t - b) / 0.4)),
      );
    const shrink = glide((t - (story.gone - 0.35)) / 0.35);
    // A slow push, and a jolt on the words that matter.
    let z = 1 + 0.018 * Math.min(4, Math.max(0, t - start));
    for (const hit of story.hits)
      if (t > hit) z += 0.035 * Math.exp(-(t - hit) * 5);
    const full = c <= 0.001 && shrink <= 0;
    if (full && !this.wide) {
      this.lay(d.behind, d.small4, W / 2, H / 2, { s: 4.03 });
      this.wide = true;
    }
    const frame = k.bytes(d.frame.raw);
    frame.set(
      k.bytes((full ? d.behind : this.ground).raw).subarray(0, frame.length),
    );
    if (!away) {
      const to = story.below;
      const e = 1 - shrink * 0.75;
      const [cx, cy] = [
        lerp(540, to.x + to.w / 2, c) * unit,
        lerp(H / 2, (to.y + to.h / 2) * unit, c),
      ];
      const [bw, bh] = [
        lerp(W, to.w * unit, c) * e,
        lerp(H, to.h * unit, c) * e,
      ];
      const clip = [
        cx - bw / 2,
        cy - bh / 2,
        cx + bw / 2,
        cy + bh / 2,
        lerp(0, 52 * unit, c) + shrink * 40 * unit,
      ];
      const s = lerp(z, zoom, c) * e;
      // The push grows out of the chest; in the card hair may go, the chin should stay.
      const py = lerp(H * 0.625, headTop, c);
      const ay = lerp(H * 0.625, (to.y + to.h * -0.03) * unit, c);
      const at = [W / 2, ay + (H / 2 - py) * s];
      const how = {
        s,
        o: 1 - clamp((t - (story.gone - 0.2)) / 0.2),
        ...(full ? {} : { clip }),
      };
      if (!full)
        this.lay(d.frame, d.small4, ...at, { ...how, s: how.s * 4.03 });
      const beside = 1 - clamp(c * 3);
      if (beside > 0) await this.sprites(t, "back", beside * (1 - shrink));
      this.lay(d.frame, d.me, ...at, how);
      if (beside > 0) await this.sprites(t, "front", beside * (1 - shrink));
    }
    await this.sprites(t, "top");
  }
}
