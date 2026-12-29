// A wall of waiting items turns calm in a wave while the number falls to zero.
block("clear", {
  about:
    "Before and after in one shot. A wall of waiting items turns calm in a wave while a big number falls to zero.",
  beats: 4,
  look: "brand",
  mood: "groove",
  fields: {
    from: "starting number (required)",
    label: "words under the number (required)",
    done: "words at zero (required)",
  },
  build(el, s) {
    el.innerHTML = `<div class="layer deep"></div><div class="cells">${"<i></i>".repeat(112)}</div><div class="type num"></div><div class="type cap"></div>`;
    el.cells = $$(".cells i", el).map((e, i) => {
      const [c, r] = [i % 16, i >> 4];
      css(e, { left: 92 + c * 110 + "px", top: 92 + r * 132 + "px" });
      return { e, d: Math.hypot(c - 7.5, (r - 3) * 1.25), i };
    });
  },
  draw(el, s, t, d, k) {
    $(".deep", el).style.background =
      `radial-gradient(circle at 50% 50%, ${lch(0.38, 0.07, k.h)}, ${lch(0.19, 0.03, k.h)} 60%, ${lch(0.12, 0.02, k.h)})`;
    const wave = keys(t, [
      [d * 0.12, -1],
      [d * 0.76, 10.5, ease.soft],
    ]);
    let left = 0;
    for (const { e, d: r, i } of el.cells) {
      const a = ramp(t, r * 0.012, r * 0.012 + 0.26, ease.back);
      const f = clamp((wave - r) / 1.1);
      const p = Math.sin(Math.PI * f);
      if (f < 0.5) left++;
      const dim = r < 2.9 ? 0.1 : 1;
      css(e, {
        background:
          f < 0.5
            ? lch(
                0.72 - hash(i + 3) * 0.1,
                0.15,
                58,
                (0.5 + 0.4 * hash(i + 3)) * dim,
              )
            : `color-mix(in oklab, var(--accent-soft) ${((0.2 + 0.16 * hash(i + 9) + p * 0.7) * dim * 100).toFixed(1)}%, transparent)`,
        transform: `scale(${a * (1 + p * 0.34)}) rotate(${(hash(i) - 0.5) * (1 - f) * 13}deg)`,
      });
    }
    const n = Math.round((s.from * left) / 112);
    const num = $(".num", el);
    num.textContent = number(n);
    css(num, {
      transform: `translate(-50%,-50%) scale(${keys(t, [
        [0, 1.24],
        [0.42, 1, ease.out],
        [d, 1.07, ease.line],
      ])})`,
      color: n ? lch(0.86, 0.12, 72) : "var(--accent-soft)",
    });
    const cap = $(".cap", el);
    cap.textContent = n ? s.label : s.done;
    css(cap, {
      opacity: n ? 1 : ramp(t, d * 0.74, d * 0.84),
      color: n ? k.soft : k.ink,
      fontSize: n ? "48px" : "64px",
    });
  },
  css: `.cells i{position:absolute;width:86px;height:64px;border-radius:26px 26px 26px 7px}.cells i:after{content:"";position:absolute;left:18px;top:20px;width:50px;height:7px;border-radius:4px;background:#0000003d;box-shadow:0 15px #00000026}.num{left:960px;top:492px;font-size:250px;font-variant-numeric:tabular-nums;text-shadow:0 0 80px #0009}.cap{left:0;right:0;top:640px;text-align:center;letter-spacing:-.025em;text-shadow:0 0 40px #000b}`,
  cues: (s, d) => [
    ["cascade", d * 0.14, d * 0.6],
    ["ding", d * 0.77, 2],
  ],
});
