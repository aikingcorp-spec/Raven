// A closing without a phone: the characters jump in large, the mark lands above them.
block("cast", {
  about:
    "Closing, second style. Two to five characters jump in large under the mark, one line and an address. Use it instead of end when the characters carried the story.",
  beats: 7,
  look: "paper",
  mood: "resolve",
  fields: {
    line: "one sentence (required)",
    url: "address or next step (required)",
    characters: "2 to 5 characters (required)",
  },
  build(el, s, film) {
    const crew = s.characters.slice(0, 5);
    el.innerHTML = `<div class="light"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="logo mark2">${film.logo}</div><div class="type cl"></div><div class="type cu"></div>${crew.map((c) => `<div class="big-who"><i></i><div class="who">${film.character(c)}</div></div>`).join("")}`;
    letters($(".cl", el), s.line);
    letters($(".cu", el), s.url);
    fit($(".cl", el), 1640, 150);
  },
  draw(el, s, t, d, k) {
    light($(".light", el), k, t, d);
    dust($("canvas", el).getContext("2d"), k, t, 16);
    css(el, { color: k.ink });
    const m = $(".mark2", el);
    const p = ramp(t, 0.02, 0.6);
    const u = ramp(t, 0.9, 1.7, ease.move);
    css(m, {
      top: mix(540, 190, u) + "px",
      opacity: clamp(p * 2),
      transform: `translate(-50%,-50%) scale(${mix(1.5, 1, p) * mix(1, 0.62, u)})`,
      filter: p < 0.97 ? `blur(${(1 - p) * 14}px)` : "none",
    });
    spell($(".cl", el), t, 1.5, { gap: 0.016 });
    spell($(".cu", el), t, 2.1, { gap: 0.03 });
    css($(".cu", el), {
      color: k.dark ? "var(--accent-soft)" : "var(--shell-1)",
    });
    const who = $$(".big-who", el);
    who.forEach((e, i) => {
      const a = 1.15 + i * 0.14;
      const q = clamp((t - a) / 0.5);
      const gap = Math.min(350, 1640 / who.length);
      const x = 960 + (i - (who.length - 1) / 2) * gap;
      const up = Math.sin(Math.PI * q) * 210;
      css(e, {
        left: x - 150 + "px",
        top: mix(1130, 690, ease.out(q)) - up * (1 - q) + "px",
      });
      act($(".who", e), t, {
        at: 3.2 + i * 0.16 + Math.floor(Math.max(0, t - 3.2) / 2.6) * 2.6,
        hop: 46,
        seed: i,
      });
      $("i", e).style.transform = `scale(${mix(0.4, 1, q)}, ${mix(0.4, 1, q)})`;
    });
  },
  css: `.mark2{position:absolute;left:960px;width:900px;color:inherit}.cl{left:140px;right:140px;top:318px;text-align:center;font-size:92px;white-space:nowrap}.cu{left:0;right:0;top:472px;text-align:center;font-size:54px;letter-spacing:-.01em}.big-who{position:absolute;width:300px}.big-who>i{position:absolute;left:40px;right:40px;bottom:14px;height:26px;border-radius:50%;background:#00000022}`,
  cues: (s) => [
    ["mark", 0.02, 0],
    ["whoosh", 0.8, 0.8],
    ...s.characters.slice(0, 5).map((_, i) => ["pop", 1.35 + i * 0.14, i]),
    ["ticks", 1.5, String(s.line).length],
    ["ding", 2.3, 2],
  ],
  blur: () => [[1.1, 1.9, 4]],
});
