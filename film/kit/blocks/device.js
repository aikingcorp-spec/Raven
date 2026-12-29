// A phone flies in, turns to show its back and turns again. Characters can wait inside the glass back.
block("device", {
  about:
    "Product reveal. A 3D phone flies in, spins, its back turns to glass, words stand on both sides.",
  beats: 7,
  look: "paper",
  mood: "calm",
  fields: {
    left: "words left of the phone",
    right: "words right of it",
    character: "character on the screen",
    name: "name on the screen",
    sub: "line under the name",
    inside: "up to 3 characters seen through the back",
  },
  build(el, s, film) {
    const inside = (s.inside ?? []).slice(0, 3);
    el.innerHTML = `<div class="light"></div><div class="type side sl"></div><div class="type side sr"></div><div class="rig">${phone(`<div class="hello">${status("8:00")}<div class="who">${film.character(s.character)}</div><b>${esc(s.name ?? film.brand.name)}</b><small>${esc(s.sub ?? "")}</small></div>`, `<div class="logo">${film.mark}</div>${inside.length ? `<div class="xray">${inside.map((c, i) => `<div class="mate" style="top:${[238, 400, 584][i + (inside.length < 3 ? 1 : 0)]}px">${film.character(c)}</div>`).join("")}</div>` : ""}`)}</div>`;
    letters($(".sl", el), s.left ?? "");
    letters($(".sr", el), s.right ?? "");
    for (const q of [".sl", ".sr"]) fit($(q, el), 760);
  },
  draw(el, s, t, d, k) {
    light($(".light", el), k, t, d);
    const D = d / 4.6667;
    const T = t / D;
    const words = s.left || s.right;
    pose($(".rig", el), t, {
      x: keys(T, [
        [0, 900],
        [0.8, 0, ease.out],
      ]),
      y: keys(T, [
        [0, 900],
        [0.84, 0, ease.out],
      ]),
      rx: keys(T, [
        [0, 30],
        [0.95, 6, ease.out],
        [1.95, 0],
      ]),
      ry: keys(T, [
        [0, -70],
        [0.85, -22, ease.out],
        [1.4, 188],
        [2.15, 172, ease.line],
        [2.8, 360],
        [4.67, 376, ease.line],
      ]),
      rz: keys(T, [
        [0, 38],
        [0.84, 5, ease.out],
        [1.85, 0],
      ]),
      s: keys(T, [
        [0, 1.5],
        [0.84, 1.02, ease.out],
        [2, 1.08, ease.line],
        [2.45, words ? 0.6 : 0.98],
        [4.67, words ? 0.64 : 1.04, ease.line],
      ]),
      blur: keys(T, [
        [0, 20],
        [0.74, 0, ease.out],
      ]),
    });
    const x = $(".xray", el);
    if (x)
      x.style.clipPath = `circle(${keys(T, [
        [1.36, 0],
        [1.8, 640, ease.out],
      ])}px at 50% 54%)`;
    $$(".mate", el).forEach((m, i) =>
      act(m, t, { at: (1.55 + i * 0.1) * D, seed: i }),
    );
    act($(".hello .who", el), t, { at: 2.95 * D, hop: 18 });
    spell($(".sl", el), t, 2.1 * D);
    spell($(".sr", el), t, 2.3 * D, { gap: 0.045 });
  },
  css: `.side{top:540px;font-size:92px;transform:translateY(-50%);white-space:nowrap}.sl{right:1140px;text-align:right}.sr{left:1140px}.xray{position:absolute;inset:0;border-radius:inherit;overflow:hidden;background:radial-gradient(circle at 50% 56%,var(--pale) 0,var(--accent) 36%,var(--shell-1) 74%,var(--shell-3));box-shadow:inset 0 0 0 12px #ffffff14,inset 0 0 60px #0006}.mate{position:absolute;left:105px;width:190px}`,
  cues: (s, d) => {
    const D = d / 4.6667;
    return [
      ["whoosh", 0.75 * D, 0.7],
      ...(s.inside ?? [])
        .slice(0, 3)
        .map((_, i) => ["pop", (1.55 + i * 0.1) * D, i]),
      ["whoosh", 1.95 * D, 0.85],
      [
        "ticks",
        2.1 * D,
        String(s.left ?? "").length + String(s.right ?? "").length,
      ],
      ["pluck", 0, 0],
    ];
  },
  blur: (s, d) => {
    const D = d / 4.6667;
    return [
      [0, 0.85 * D, 4],
      [0.9 * D, 1.35 * D, 6],
      [2.1 * D, 2.8 * D, 4],
    ];
  },
});
