// A calm lock screen. Finished work arrives as a small stack.
block("notify", {
  about:
    "Relief. A lock screen rises in warm light, results arrive one after another, one line sums it up.",
  beats: 5,
  look: "warm",
  mood: "groove",
  fields: {
    time: "clock text",
    date: "small line under it",
    app: "sender name",
    character: "icon",
    notes: "2 or 3 of [title, detail] (required)",
    line: "the sentence to remember, \\n breaks it (required)",
  },
  build(el, s, film) {
    el.innerHTML = `<div class="light"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="rig">${phone(
      `<div class="lock">${status("")}<div class="clock">${esc(s.time ?? "9:41")}</div><div class="date">${esc(s.date ?? "")}</div>${s.notes
        .slice(0, 3)
        .map(
          ([a, b]) =>
            `<div class="note"><div class="face-dot who">${film.character(s.character)}</div><div><small>${esc(s.app ?? film.brand.name)}</small><b>${esc(a)}</b><p>${esc(b ?? "")}</p></div></div>`,
        )
        .join(
          "",
        )}<div class="line">${esc(s.line).replace(/\n/g, "<br>")}</div></div>`,
      "",
      5,
    )}</div><div class="haze"></div>`;
    fit($(".line", el), 372, 100);
  },
  draw(el, s, t, d, k) {
    light($(".light", el), k, t, d);
    dust($("canvas", el).getContext("2d"), k, t, 26);
    pose($(".rig", el), t, {
      y: keys(t, [
        [0, 1250],
        [0.62, 372, ease.out],
        [d, 340, ease.line],
      ]),
      rx: keys(t, [
        [0, 34],
        [0.8, 3, ease.out],
        [d, 0],
      ]),
      ry: keys(t, [
        [0, -10],
        [d, 4],
      ]),
      s: keys(t, [
        [0, 1.55],
        [d, 1.64, ease.line],
      ]),
      blur: keys(t, [
        [0, 11],
        [0.42, 0, ease.out],
      ]),
    });
    const notes = $$(".note", el);
    const at = notes.map((_, i) => d * (0.13 + (0.52 * i) / notes.length));
    notes.forEach((e, i) => {
      const p = ease.back(clamp((t - at[i]) / 0.4));
      const over = at.slice(i + 1).reduce((n, a) => n + ramp(t, a, a + 0.3), 0);
      css(e, {
        zIndex: i,
        opacity: clamp((t - at[i]) / 0.12) * (1 - Math.max(0, over - 1.5)),
        transform: `translateY(${(1 - p) * 64 - over * 12}px) scale(${mix(0.82, 1, p) * (1 - over * 0.055)})`,
        filter: `brightness(${1 - over * 0.22})`,
      });
    });
    const q = ramp(t, d * 0.28, d * 0.42);
    css($(".line", el), {
      opacity: q,
      transform: `translateY(${(1 - q) * 40}px)`,
    });
  },
  css: `.lock{position:absolute;inset:0;background:radial-gradient(circle at 60% 0,oklch(.45 .08 58),oklch(.2 .03 58) 58%)}.clock{position:absolute;top:92px;left:0;right:0;text-align:center;font-size:88px;font-weight:600;letter-spacing:-.055em;line-height:90px}.date{position:absolute;top:186px;left:0;right:0;text-align:center;font-size:17px;opacity:.8}.note{position:absolute;left:14px;right:14px;top:234px;height:96px;border-radius:27px;background:oklch(.36 .05 58);box-shadow:0 10px 26px #0006,inset 0 0 0 1.2px #ffffff1f;padding:13px 14px;display:flex;gap:12px}.note .face-dot{width:44px;height:44px;border-radius:13px;margin-top:10px}.note small{font-size:13px;opacity:.72}.note b{display:block;font-size:17.5px;letter-spacing:-.025em;line-height:22px;white-space:nowrap}.note p{font-size:15px;opacity:.82;white-space:nowrap}.line{position:absolute;top:360px;left:6px;right:6px;text-align:center;font-weight:800;font-size:34px;line-height:1.2;letter-spacing:-.045em}`,
  cues: (s, d) => {
    const n = Math.min(3, s.notes.length);
    return [
      ["whoosh", 0, 0.62],
      ...Array.from({ length: n }, (_, i) => [
        "note",
        d * (0.13 + (0.52 * i) / n),
        i,
      ]),
    ];
  },
  blur: () => [[0, 0.6, 4]],
});
