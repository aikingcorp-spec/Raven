// The mark assembles, slides aside, a phone rises over a glowing horizon, and the last frame says what to do.
block("end", {
  about:
    "Closing. The mark lands, one line and an address appear, a phone rises over a glowing horizon. Holds to the last frame.",
  beats: 8,
  look: "brand",
  mood: "resolve",
  fields: {
    line: "one sentence (required)",
    url: "address or next step (required)",
    character: "on the phone",
    characters: "up to 3 standing on the horizon",
  },
  build(el, s, film) {
    const crew = (s.characters ?? []).slice(0, 3);
    const hello = (c) =>
      `<div class="hello">${status("9:41")}<div class="who">${film.character(c)}</div><b>${esc(film.brand.name)}</b></div>`;
    el.innerHTML = `<div class="layer sky"></div><div class="layer shade"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="rig r2">${phone("", `<div class="logo">${film.mark}</div>`)}</div><div class="rig r1">${phone(hello(s.character), "")}</div><div class="layer hill"></div>${crew.map((c) => `<div class="crew who">${film.character(c)}</div>`).join("")}<div class="logo mark">${film.logo}</div><div class="type el"></div><div class="type eu"></div>`;
    letters($(".el", el), s.line);
    letters($(".eu", el), s.url);
    fit($(".el", el), 930, 150);
  },
  draw(el, s, t, d, k) {
    const h = k.h;
    const u = ramp(t, 0.95, 1.95, ease.move);
    const v = ramp(Math.round(t * 15) / 15, 0.95, 1.95, ease.move);
    const slow = Math.round(t * 15) / 15;
    const glow = ramp(slow, 0.05, 1.9, ease.soft);
    const p = ramp(t, 0.02, 0.6, ease.out);
    $(".sky", el).style.background =
      `radial-gradient(ellipse 1300px 1000px at ${mix(960, 1330, u)}px ${mix(560, 430, u)}px, ${lch(mix(0.78, 0.98, glow), mix(0.13, 0.06, glow), h)} 0, ${lch(0.74, 0.14, h)} ${mix(20, 34, u)}%, ${lch(0.38, 0.075, h)} 68%, ${lch(0.15, 0.025, h)} 112%)`;
    $(".shade", el).style.background =
      `radial-gradient(ellipse ${mix(760, 860, v)}px ${mix(330, 450, v)}px at ${mix(960, 460, v)}px 545px, ${lch(0.17, 0.04, h, 0.66 * p)} 0, ${lch(0.17, 0.04, h, 0.42 * p)} 45%, transparent 100%)`;
    dust($("canvas", el).getContext("2d"), k, t, 14);
    const m = $(".mark", el);
    const w = mix(820, 600, u);
    css(m, {
      left: mix(550, 130, u) + "px",
      top: mix(540, 408, u) + "px",
      width: w + "px",
      opacity: clamp(p * 2),
      transform: `translateY(-50%) scale(${mix(1.5, 1, p)})`,
      filter: p < 0.97 ? `blur(${(1 - p) * 14}px)` : "none",
    });
    const y = 408 + m.offsetHeight / 2;
    css($(".el", el), { top: y + 34 + "px" });
    spell($(".el", el), t, 1.65, { gap: 0.016 });
    css($(".eu", el), { top: y + 52 + $(".el", el).offsetHeight + "px" });
    spell($(".eu", el), t, 2.25, { gap: 0.03 });
    const f = 0.5 * Math.sin(t * 1.1);
    pose($(".r1", el), t, {
      x: keys(t, [
        [1, 250],
        [2.45, 330, ease.out],
        [d, 322, ease.line],
      ]),
      y: keys(t, [
        [1, 1100],
        [2.35, 70, ease.out],
        [d, 48, ease.line],
      ]),
      z: 60,
      rx: keys(t, [
        [1, 34],
        [2.45, 8, ease.out],
      ]),
      ry: keys(t, [
        [1, -190],
        [2.5, -24, ease.out],
        [d, -15, ease.line],
      ]),
      rz:
        keys(t, [
          [1, 26],
          [2.45, 13, ease.out],
        ]) + f,
      blur: keys(t, [
        [1, 7],
        [1.75, 0, ease.out],
      ]),
    });
    pose($(".r2", el), t, {
      x: keys(t, [
        [1.15, 700],
        [2.65, 640, ease.out],
        [d, 652, ease.line],
      ]),
      y: keys(t, [
        [1.15, 1050],
        [2.55, -40, ease.out],
        [d, -62, ease.line],
      ]),
      z: -260,
      rx: 10,
      ry: keys(t, [
        [1.15, 10],
        [2.65, 204, ease.out],
        [d, 196, ease.line],
      ]),
      rz:
        keys(t, [
          [1.15, 30],
          [2.55, -13, ease.out],
        ]) - f,
      blur: keys(t, [
        [1.15, 8],
        [2, 0, ease.out],
      ]),
    });
    css($(".hill", el), {
      background: `radial-gradient(ellipse 1500px 470px at 1240px 1130px, ${lch(0.15, 0.03, h)} 0, ${lch(0.3, 0.06, h)} 56%, ${lch(0.72, 0.14, h)} 70.500%, ${lch(0.92, 0.1, h, 0.35)} 73%, transparent 80%)`,
      transform: `translateY(${keys(t, [
        [0, 170],
        [2, 0, ease.out],
        [d, -10, ease.line],
      ])}px)`,
    });
    $$(".crew", el).forEach((e, i) => {
      const a = 2.5 + i * 0.13;
      const X = [372, 548, 716][i];
      const Y = 1149 - 350 * Math.sqrt(1 - ((1240 - X) / 1118) ** 2);
      act(e, t, { at: a, hop: 0, seed: i });
      css(e, {
        left: X - 82 + "px",
        top: mix(1120, Y - 140, ease.back(clamp((t - a) / 0.45))) + "px",
      });
      e.style.transform += ` rotate(${[-13, -8, -4][i]}deg)`;
    });
  },
  css: `.mark{position:absolute;color:#f6f7f0}.el{left:134px;font-size:57px;font-weight:600;letter-spacing:-.03em;color:#f6f7f0}.eu{left:136px;font-size:48px;letter-spacing:-.01em;color:var(--accent-soft)}.crew{position:absolute;width:164px}`,
  cues: (s, d) => [
    ["mark", 0.02, 0],
    ["whoosh", 1, 1.2],
    ["ticks", 1.65, String(s.line).length],
    ...(s.characters ?? [])
      .slice(0, 3)
      .map((_, i) => ["pop", 2.55 + i * 0.13, i]),
  ],
  blur: () => [[1, 2.2, 4]],
});
