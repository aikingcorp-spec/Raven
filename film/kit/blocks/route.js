// A dot becomes a traveller: macro with drawing guides, then the camera pulls back over a night city.
block("route", {
  about:
    "Delivery or progress. A dot in macro, the camera pulls back over a night city while it runs its route.",
  beats: 4,
  look: "cool",
  mood: "groove",
  fields: {
    label: "small line, what is moving",
    title: "words when it arrives (required)",
  },
  build(el, s) {
    el.innerHTML = `<canvas class="dust" width="1920" height="1080"></canvas><div class="kick">${esc(s.label ?? "")}</div><div class="type arr"></div>`;
    letters($(".arr", el), s.title);
    fit($(".arr", el), 900);
  },
  entry: { x: 1310, y: 700, r: 76 },
  draw(el, s, t, d, k) {
    const g = $("canvas", el).getContext("2d");
    const road = [
      [0, 0],
      [-150, 0],
      [-150, 170],
      [-420, 170],
      [-420, -120],
      [-640, -120],
      [-640, 300],
      [-900, 300],
    ];
    const u = d / 2.6667;
    const z = keys(t, [
      [0, 5.2],
      [0.45 * u, 4.95, ease.line],
      [1.2 * u, 1.05],
      [d, 0.95, ease.line],
    ]);
    const px = keys(t, [
      [0.45 * u, 1310],
      [1.2 * u, 1420],
      [d, 1396, ease.line],
    ]);
    const py = keys(t, [
      [0.45 * u, 700],
      [1.2 * u, 470],
    ]);
    const main = "#dff27a";
    const accent =
      getComputedStyle(el).getPropertyValue("--accent-soft") || main;
    g.setTransform(1, 0, 0, 1, 0, 0);
    const bg = g.createRadialGradient(px, py, 0, px, py, 1700);
    bg.addColorStop(0, lch(0.44, 0.07, k.h));
    bg.addColorStop(0.45, lch(0.27, 0.05, k.h));
    bg.addColorStop(1, lch(0.15, 0.03, k.h));
    g.fillStyle = bg;
    g.fillRect(0, 0, 1920, 1080);
    g.save();
    g.translate(px, py);
    g.scale(z, z);
    for (let a = -14; a < 8; a++)
      for (let b = -8; b < 8; b++) {
        const n = a * 31 + b * 17 + 500;
        const [x, y] = [a * 135 - 55, b * 115 - 45];
        if (
          hash(n) > 0.86 ||
          (x + 120) * z + px < 0 ||
          x * z + px > 1920 ||
          (y + 95) * z + py < 0 ||
          y * z + py > 1080
        )
          continue;
        g.fillStyle =
          hash(n + 21) > 0.9
            ? lch(0.85, 0.12, 75, 0.2)
            : lch(0.8, 0.06, k.h, (0.05 + 0.07 * hash(n + 3)).toFixed(3));
        g.beginPath();
        g.roundRect(x, y, 111 * (hash(n + 8) > 0.8 ? 0.45 : 1), 91, 9);
        g.fill();
      }
    g.lineJoin = g.lineCap = "round";
    g.strokeStyle = accent;
    g.globalAlpha = 0.22;
    g.lineWidth = 15;
    g.beginPath();
    road.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
    g.stroke();
    g.globalAlpha = 1;
    const long = road
      .slice(1)
      .map((p, i) => Math.hypot(p[0] - road[i][0], p[1] - road[i][1]));
    let left =
      ramp(t, 0.85 * u, 1.6 * u, ease.move) * long.reduce((a, b) => a + b);
    let dot = road[0];
    g.lineWidth = 11;
    g.beginPath();
    g.moveTo(...dot);
    for (let i = 0; i < long.length && left > 0; i++) {
      const f = clamp(left / long[i]);
      dot = [
        mix(road[i][0], road[i + 1][0], f),
        mix(road[i][1], road[i + 1][1], f),
      ];
      g.lineTo(...dot);
      left -= long[i];
    }
    if (dot !== road[0]) g.stroke();
    const pin = ramp(t, 0.95 * u, 1.25 * u, ease.back);
    g.save();
    g.translate(...road.at(-1));
    g.scale(pin, pin);
    g.strokeStyle = g.fillStyle = "#f4f5ec";
    g.lineWidth = 4;
    g.beginPath();
    g.arc(0, 0, 27, 0, 7);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 11, 0, 7);
    g.fill();
    const w = ramp(t, 1.58 * u, 2.05 * u);
    g.globalAlpha = 1 - w;
    g.beginPath();
    g.arc(0, 0, 27 + w * 130, 0, 7);
    g.stroke();
    g.restore();
    g.fillStyle = accent;
    g.beginPath();
    g.arc(...dot, mix(14.6, 17, ramp(t, 0.6, 1.1)), 0, 7);
    g.fill();
    g.restore();
    const c = ramp(t, 0.2 * u, 0.65 * u) * (1 - ramp(t, 0.8 * u, 1.1 * u));
    if (c > 0) {
      const f = z / 4.95;
      g.strokeStyle = `rgba(244,245,236,${0.72 * c})`;
      g.lineWidth = 2;
      for (const r of [176 * f, 430 * f]) {
        g.beginPath();
        g.arc(px, py, r, -1.57, -1.57 + 6.283 * c);
        g.stroke();
        for (let q = 0; q < 4; q++) {
          const b = 9 * c;
          const [x, y] = [
            px + Math.cos(q * 1.571) * r,
            py + Math.sin(q * 1.571) * r,
          ];
          g.fillStyle = lch(0.15, 0.03, k.h);
          g.fillRect(x - b, y - b, b * 2, b * 2);
          g.strokeRect(x - b, y - b, b * 2, b * 2);
        }
      }
      g.globalAlpha = 0.45;
      g.beginPath();
      g.moveTo(px - 2000 * c, py);
      g.lineTo(px + 2000 * c, py);
      g.moveTo(px, py - 1200 * c);
      g.lineTo(px, py + 1200 * c);
      g.stroke();
      g.globalAlpha = 1;
    }
    css($(".kick", el), {
      opacity: ramp(t, 0.95 * u, 1.2 * u),
      transform: `translateX(${(1 - ramp(t, 0.95 * u, 1.3 * u)) * -50}px)`,
    });
    spell($(".arr", el), t, 1.5 * u, { gap: 0.018, d: 0.26 });
  },
  css: `.scene[data-type=route] .kick{left:112px;top:108px;color:var(--accent-soft)}.arr{left:106px;top:150px;font-size:112px;color:#f4f5ec;white-space:nowrap}`,
  cues: (s, d) => {
    const u = d / 2.6667;
    return [
      ["tick", 0.2 * u, 0],
      ["tick", 0.32 * u, 2],
      ["tick", 0.44 * u, 4],
      ["whoosh", 0.45 * u, 0.75 * u],
      ["run", 0.85 * u, 0.7 * u],
      ["ding", 1.58 * u, 0],
    ];
  },
  blur: (s, d) => {
    const u = d / 2.6667;
    return [[0.45 * u, 1.2 * u, 6]];
  },
});
