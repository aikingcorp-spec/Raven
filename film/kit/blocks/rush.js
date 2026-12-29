// Cards fly at the viewer faster and faster while a counter climbs.
block("rush", {
  about:
    "Opening. Short lines people send fly at the camera, faster and faster, with a rising count.",
  beats: 4,
  look: "brand",
  mood: "rise",
  fields: {
    items: "6 to 18 short lines (required)",
    count: "number the counter reaches",
    label: "words after the count",
    footage: "optional video or picture behind it",
  },
  build(el, s) {
    const items = Array.from(
      { length: 18 },
      (_, i) => s.items[i % s.items.length],
    );
    el.innerHTML = `<div class="light"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="rig">${items.map((b, i) => `<div class="bub${i % 4 === 1 ? " hot" : ""}"><i style="background:${lch(0.72, 0.13, (i * 67) % 360)}"></i>${esc(b)}</div>`).join("")}</div><div class="count type"></div><div class="layer white"></div>`;
  },
  draw(el, s, t, d, k, film) {
    const u = t / d;
    light($(".light", el), k, t, d, { x: 1200, y: 420 });
    const c = $("canvas", el).getContext("2d");
    c.clearRect(0, 0, 1920, 1080);
    if (film.footage(s.footage, c, t, d)) {
      c.globalCompositeOperation = "multiply";
      c.fillStyle = lch(0.62, 0.12, k.h);
      c.fillRect(0, 0, 1920, 1080);
      c.globalCompositeOperation = "source-over";
    }
    const T = t + 1.1 * Math.max(0, t - d * 0.22) ** 2.2;
    for (let n = 0; n < 58; n++) {
      const l = (90 + hash(n + 50) * 520) * (1 + u * 3.4);
      const x =
        ((hash(n + 20) * 3200 + T * (900 + hash(n + 90) * 2600)) % 3600) - 900;
      const g = c.createLinearGradient(x - l, 0, x, 0);
      g.addColorStop(0, lch(0.95, 0.09, k.h, 0));
      g.addColorStop(
        1,
        lch(
          0.97,
          0.05,
          k.h,
          ((0.05 + hash(n + 70) ** 3 * 0.75) * clamp(t * 3)).toFixed(3),
        ),
      );
      c.fillStyle = g;
      c.fillRect(x - l, hash(n) * 1080, l, 1.2 + hash(n + 33) ** 5 * 30);
    }
    $$(".bub", el).forEach((b, n) => {
      const at = d * (0.1 + 0.68 * (1 - (1 - n / 18) ** 1.5));
      const p = (t - at) / mix(0.95, 0.46, n / 18);
      b.style.display = p > 0 && p < 1.02 ? "flex" : "none";
      if (!(p > 0 && p < 1.02)) return;
      const a = n * 2.399 + 0.5;
      const r = 230 + hash(n + 4) * 330;
      const blur = Math.max(0, 0.24 - p) * 26 + Math.max(0, p - 0.74) * 36;
      css(b, {
        transform: `translate(-50%,-50%) translate3d(${Math.cos(a) * r * 1.55}px,${Math.sin(a) * r * 0.86}px,${mix(-2600, 1900, p ** 1.25)}px) rotateZ(${(hash(n) - 0.5) * 12}deg) rotateY(${(hash(n + 6) - 0.5) * 24}deg)`,
        opacity: clamp(p * 6) * clamp((1.02 - p) * 9),
        filter: blur > 0.3 ? `blur(${blur.toFixed(2)}px)` : "none",
      });
    });
    const e = $(".count", el);
    e.textContent = s.count
      ? number(
          keys(t, [
            [d * 0.12, 0],
            [d * 0.86, s.count, ease.in],
          ]),
        ) +
        (t > d * 0.86 ? "+" : "") +
        " " +
        (s.label ?? "")
      : "";
    css(e, {
      opacity: ramp(t, d * 0.12, d * 0.2),
      transform: `scale(${1 + 0.1 * Math.max(0, 1 - ((t * 7) % 1) * 2) * clamp(u * 2 - 1)})`,
    });
    $(".white", el).style.background = lch(
      0.99,
      0.012,
      k.h,
      ramp(t, d * 0.9, d, ease.in).toFixed(3),
    );
  },
  css: `.bub{position:absolute;left:960px;top:540px;white-space:nowrap;display:flex;gap:16px;align-items:center;font-size:40px;font-weight:600;letter-spacing:-.025em;padding:20px 34px 20px 20px;border-radius:50px 50px 50px 14px;background:#f5f5eef2;color:#1f211c;box-shadow:0 22px 60px #0008}.bub.hot{background:var(--accent-soft);color:var(--on-accent)}.bub i{width:54px;height:54px;border-radius:50%}.count{right:92px;top:66px;font-size:52px;color:var(--accent-soft);z-index:3;text-shadow:0 0 26px #000b}`,
  cues: (s, d) => [
    ...Array.from({ length: 18 }, (_, n) => [
      "blip",
      d * (0.1 + 0.68 * (1 - (1 - n / 18) ** 1.5)),
      n / 18,
    ]),
    ["rise", 0, d],
  ],
  blur: (s, d) => [[d * 0.55, d, 6]],
});
