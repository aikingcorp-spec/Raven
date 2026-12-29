// One unbroken camera move past several workplaces, each with its own character and result.
block("tour", {
  about:
    "One unbroken camera flight past 2 to 5 workplaces. At each, a character does a job and hands it on.",
  beats: (s) => (s?.stops?.length ?? 3) * 5,
  look: "bright",
  mood: "groove",
  fields: {
    stops:
      "2 to 5 of { character, name, title, rows: [up to 4 short lines], pick: index of the row that matters, result } (required)",
  },
  build(el, s, film) {
    el.innerHTML = `<div class="light"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="rig"><div class="world"><svg class="wire" width="${s.stops.length * 1900}" height="1400"></svg>${s.stops
      .map(
        (p, i) =>
          `<div class="stop" style="left:${i * 1900}px;top:${[0, 230, -40, 210, 20][i]}px"><div class="who">${film.character(p.character)}</div><div class="tag">${esc(p.name ?? "")}</div><div class="panel${i % 2 ? "" : " day"}"><h3>${esc(p.title)}</h3>${(
            p.rows ?? []
          )
            .slice(0, 4)
            .map(
              (r, j) =>
                `<div class="row${j === p.pick ? " pick" : ""}">${esc(r)}</div>`,
            )
            .join(
              "",
            )}<div class="res">${esc(p.result ?? "")}</div></div></div>`,
      )
      .join("")}</div></div>`;
    const y = [0, 230, -40, 210, 20];
    $(".wire", el).innerHTML = s.stops
      .slice(1)
      .map((_, i) => {
        const a = [i * 1900 + 1560, y[i] + 620],
          b = [(i + 1) * 1900 + 260, y[i + 1] + 560];
        return `<path d="M${a} C${a[0] + 330} ${a[1] + 130} ${b[0] - 330} ${b[1] - 130} ${b}" pathLength="1"/>`;
      })
      .join("");
  },
  draw(el, s, t, d, k) {
    const n = s.stops.length;
    const each = d / n;
    const y = [0, 230, -40, 210, 20];
    light($(".light", el), k, t, d);
    dust($("canvas", el).getContext("2d"), k, t, 18);
    // Hold on a stop just long enough to read it, then travel. The camera never fully rests.
    const path = (f) =>
      keys(
        t,
        s.stops.flatMap((_, i) => [
          [i * each + (i ? 0.16 * each : 0), f(i, 0), ease.move],
          [(i + 1) * each - (i < n - 1 ? 0.2 * each : 0), f(i, 1), ease.line],
        ]),
      );
    const x = path((i, e) => i * 1900 + e * 70);
    const v = path((i, e) => y[i] + e * 12);
    const mid = Math.min(
      ...s.stops
        .slice(1)
        .map((_, i) => Math.abs(t - (i + 0.98) * each) / (0.2 * each)),
      9,
    );
    const z =
      mix(0.8, 1.04, ease.soft(clamp(mid))) *
      keys(t, [
        [0, 1.7],
        [0.6, 1, ease.out],
      ]);
    css($(".world", el), {
      transform: `translate(960px,540px) scale(${z.toFixed(4)}) rotate(${(Math.sin(t * 0.9) * 0.35).toFixed(3)}deg) translate(${-x - 960}px,${-v - 540}px)`,
    });
    $$(".wire path", el).forEach(
      (p, i) =>
        (p.style.strokeDashoffset =
          1 - ramp(t, (i + 0.74) * each, (i + 1.1) * each, ease.move)),
    );
    $$(".stop", el).forEach((e, i) => {
      const at = i * each + (i ? 0.02 * each : 0.1);
      act($(".who", e), t, {
        at: at + 0.12 * each,
        hop: [60, 14, 34][i % 3],
        seed: i * 2,
      });
      const rows = $$(".row", e);
      rows.forEach((r, j) => {
        const p = ramp(
          t,
          at + 0.1 * each + j * 0.07 * each,
          at + 0.1 * each + j * 0.07 * each + 0.3,
        );
        const off =
          s.stops[i].pick !== undefined && j !== s.stops[i].pick
            ? ramp(t, at + 0.48 * each, at + 0.6 * each)
            : 0;
        css(r, {
          opacity: p * (1 - off * 0.72),
          transform: `translateX(${(1 - p) * 60 - off * 16}px)`,
        });
        if (j === s.stops[i].pick)
          r.style.setProperty(
            "--on",
            ramp(t, at + 0.46 * each, at + 0.58 * each),
          );
      });
      pop($(".res", e), t, at + 0.6 * each, { from: 0.9, y: 24 });
    });
  },
  css: `.world{position:absolute;left:0;top:0;transform-origin:0 0}.wire{position:absolute;left:0;top:-200px;overflow:visible;margin-top:200px}.wire path{fill:none;stroke:var(--shell-3);stroke-width:7;stroke-linecap:round;stroke-dasharray:1;opacity:.75}.stop{position:absolute;width:1920px;height:1080px}.stop .who{position:absolute;left:150px;top:330px;width:400px}.stop .tag{position:absolute;left:150px;top:738px;width:400px;text-align:center;font-weight:800;font-size:44px;letter-spacing:-.03em;color:var(--shell-3)}.stop .panel{position:absolute;left:640px;top:205px;width:1080px;padding:50px 54px}.stop h3{font-size:54px;letter-spacing:-.04em;line-height:1.1;margin-bottom:28px}.row{position:relative;font-size:34px;letter-spacing:-.02em;padding:22px 28px;border-radius:22px;margin-top:14px;background:color-mix(in oklab,currentColor 6%,transparent)}.row.pick{font-weight:700;box-shadow:inset 0 0 0 calc(var(--on,0)*4px) var(--accent)}.res:empty{display:none}.res{margin-top:22px;display:inline-block;background:var(--accent-soft);color:var(--on-accent);font-weight:700;font-size:34px;letter-spacing:-.02em;padding:20px 30px;border-radius:22px}`,
  exit: ".stop:last-child .res",
  cues: (s, d) =>
    s.stops.flatMap((p, i) => {
      const e = d / s.stops.length;
      const at = i * e;
      return [
        ...(i ? [["whoosh", at - 0.2 * e, 0.4 * e]] : []),
        ["pop", at + 0.14 * e, i],
        ...(p.rows ?? [])
          .slice(0, 4)
          .map((_, j) => ["tick", at + 0.12 * e + j * 0.07 * e, j]),
        ...(p.result ? [["ding", at + 0.62 * e, i]] : []),
      ];
    }),
  blur: (s, d) => {
    const e = d / s.stops.length;
    return [
      [0, 0.5, 4],
      ...s.stops.slice(1).map((_, i) => [(i + 0.82) * e, (i + 1.14) * e, 6]),
    ];
  },
});
