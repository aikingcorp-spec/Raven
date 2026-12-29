// Bars grow in depth while the camera slides along them to the one that matters.
block("chart", {
  about:
    "A figure. Bars grow while the camera slides along them and lands on the last one. Use only real numbers.",
  beats: 5,
  look: "brand",
  mood: "groove",
  fields: {
    title: "what is measured (required)",
    values: "3 to 8 numbers (required)",
    labels: "a word per bar",
    suffix: "unit after the number",
    source: "where the numbers come from",
  },
  build(el, s) {
    el.innerHTML = `<div class="light"></div><div class="rig"><div class="bars">${s.values.map((v, i) => `<div class="bar${i === s.values.length - 1 ? " top" : ""}" style="left:${i * 210}px"><div class="fig"></div><b></b><span>${esc(s.labels?.[i] ?? "")}</span></div>`).join("")}</div></div><div class="type ct"></div><div class="src">${esc(s.source ?? "")}</div>`;
    letters($(".ct", el), s.title);
    fit($(".ct", el), 1500, 220);
  },
  draw(el, s, t, d, k) {
    light($(".light", el), k, t, d);
    const max = Math.max(...s.values);
    const n = s.values.length;
    const x = keys(t, [
      [0, 300],
      [d * 0.62, -(n - 1) * 210 + 900],
      [d, -(n - 1) * 210 + 860, ease.line],
    ]);
    $(".bars", el).style.transform = `translate3d(${x}px,960px,${keys(t, [
      [0, -500],
      [d * 0.62, 160],
      [d, 220, ease.line],
    ])}px) rotateY(${keys(t, [
      [0, -28],
      [d * 0.62, -9],
    ])}deg)`;
    $$(".bar", el).forEach((b, i) => {
      const p = ramp(t, 0.2 + (i * d * 0.5) / n, 0.2 + (i * d * 0.5) / n + 0.7);
      $(".fig", b).style.height = (p * 560 * s.values[i]) / max + "px";
      const e = $("b", b);
      e.textContent = number(s.values[i] * p, { suffix: s.suffix });
      css(e, {
        bottom: (p * 560 * s.values[i]) / max + 18 + "px",
        opacity: clamp(p * 3),
      });
    });
    spell($(".ct", el), t, 0.05);
    css($(".ct", el), { color: k.ink });
    css($(".src", el), { color: k.soft });
  },
  css: `.bars{position:absolute;left:0;top:0;transform-style:preserve-3d}.bar{position:absolute;bottom:0;width:160px;color:#f4f5ec}.fig{position:absolute;left:0;bottom:0;width:160px;border-radius:26px 26px 0 0;background:linear-gradient(var(--shell-1),var(--shell-3))}.top .fig{background:linear-gradient(var(--accent-soft),var(--accent))}.bar b{position:absolute;left:-40px;right:-40px;text-align:center;font-size:46px;letter-spacing:-.04em;font-variant-numeric:tabular-nums}.top b{color:var(--accent-soft);font-size:70px}.bar span{position:absolute;left:-30px;right:-30px;top:18px;text-align:center;font-size:28px}.ct{left:110px;top:90px;font-size:88px;white-space:nowrap}.src{position:absolute;right:80px;bottom:36px;font-size:24px}`,
  cues: (s, d) =>
    s.values
      .map((_, i) => ["pop", 0.3 + (i * d * 0.5) / s.values.length, i % 5])
      .concat([["ding", d * 0.62, 1]]),
  blur: (s, d) => [[d * 0.16, d * 0.46, 4]],
});
