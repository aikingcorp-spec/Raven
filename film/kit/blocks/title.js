// One statement, big. As plain letters or as a track matte: moving light seen through the words.
block("title", {
  about:
    "One short statement filling the frame. style matte shows moving light, a picture or a video through the letters.",
  beats: 3,
  look: "paper",
  mood: "calm",
  fields: {
    text: "up to about 28 letters a line, \\n breaks a line (required)",
    style: "letters or matte",
    fill: "for matte: a video or picture",
    kicker: "small line above",
  },
  build(el, s) {
    el.innerHTML = `<div class="light"></div>${s.style === "matte" ? `<canvas class="layer fillc" width="1920" height="1080"></canvas><div class="layer matte"><div class="type big"></div></div>` : `<div class="type big"></div>`}<div class="kick"></div>`;
    const b = letters($(".big", el), s.text);
    b.style.fontSize = s.style === "matte" ? "330px" : "150px";
    fit(b, 1660, 760);
    $(".kick", el).textContent = s.kicker ?? "";
  },
  draw(el, s, t, d, k, film) {
    light($(".light", el), k, t, d);
    const b = $(".big", el);
    const matte = s.style === "matte";
    // A matte dives through its letters at the end, so the next scene opens from inside them.
    const z = keys(t, [
      [0, matte ? 1.12 : 0.93],
      [matte ? d - 0.55 : d, matte ? 1 : 1.05, ease.line],
      [d, matte ? 7 : 1.05, ease.in],
    ]);
    css(b, {
      transform: `translate(-50%,-50%) scale(${z})`,
      color: matte ? "#fff" : k.ink,
    });
    spell(b, t, 0.06, { gap: matte ? 0.03 : 0.022 });
    css($(".kick", el), {
      color: k.soft,
      opacity: ramp(t, 0.3, 0.6),
      top: 540 - b.offsetHeight / 2 - 70 + "px",
    });
    if (matte) {
      const c = $(".fillc", el).getContext("2d");
      if (!film.footage(s.fill, c, t, d)) {
        const g = c.createLinearGradient(
          t * 260 - 300,
          0,
          1500 + t * 260,
          1080,
        );
        [0, 0.3, 0.55, 0.8, 1].forEach((p, i) =>
          g.addColorStop(
            p,
            lch(
              [0.5, 0.86, 0.66, 0.93, 0.55][i],
              [0.12, 0.17, 0.15, 0.08, 0.13][i],
              k.h + [0, 14, -26, 30, -10][i],
            ),
          ),
        );
        c.fillStyle = g;
        c.fillRect(0, 0, 1920, 1080);
      }
      css($(".matte", el), {
        background: k.dark ? "#000" : "#fff",
        color: k.dark ? "#fff" : "#000",
      });
      b.style.color = k.dark ? "#fff" : "#000";
    }
  },
  css: `.big{left:960px;top:540px;text-align:center;white-space:nowrap}.scene[data-type=title] .kick{left:0;right:0;text-align:center}.fillc{mix-blend-mode:normal}.matte{mix-blend-mode:multiply}.scene[data-dark="1"] .matte{mix-blend-mode:multiply}.scene[data-dark="0"] .matte{mix-blend-mode:screen}`,
  cues: (s, d) => [
    ["ticks", 0.06, String(s.text).length],
    ...(s.style === "matte" ? [["whoosh", d - 0.7, 0.7]] : []),
  ],
  blur: (s, d) => (s.style === "matte" ? [[d - 0.5, d, 6]] : []),
});
