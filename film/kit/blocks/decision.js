// Everything stops. A card waits, the pointer hesitates, then one choice sets the film moving again.
block("decision", {
  about:
    "Tension. Music drops out, a card waits for a person, the pointer hesitates over one option and chooses another.",
  beats: 9,
  look: "brand",
  mood: "hold",
  fields: {
    character: "who asks",
    title: "what will happen (required)",
    note: "details, amount, who receives it",
    message:
      "the exact text or order that will go out, so the viewer sees what is approved",
    waiting: "words while it waits",
    options: "2 or 3 button texts, first is the main one (required)",
    choose: "index of the choice, default 0",
    done: "words after the choice (required)",
    then: "up to 3 results that follow",
  },
  build(el, s, film) {
    el.innerHTML = `<div class="light"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="layer dim"></div><div class="wave"></div><div class="panel ask"><div class="who">${film.character(s.character)}</div><div class="pill wait">${esc(s.waiting ?? "")}</div><h2>${esc(s.title)}</h2><p>${esc(s.note ?? "")}</p>${s.message ? `<blockquote>${esc(s.message)}</blockquote>` : ""}<div class="opts">${s.options.map((o) => `<div class="opt">${esc(o)}</div>`).join("")}</div><div class="done"><svg viewBox="0 0 48 48"><path d="m13 25 8 8 15-18" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>${esc(s.done)}</div></div><div class="then">${(
      s.then ?? []
    )
      .slice(0, 3)
      .map((x) => `<div class="panel">${esc(x)}</div>`)
      .join(
        "",
      )}</div><svg class="hand" viewBox="0 0 24 24"><path d="M5 3v17l4.600-4.200 3 6.600 3-1.300-3-6.500h6.300z" fill="#fff" stroke="#111" stroke-width="1.300" stroke-linejoin="round"/></svg>`;
    fit($("h2", el), 1010, 160);
    const quote = $("blockquote", el);
    if (quote) {
      $(".ask", el).classList.add("tall");
      fit(quote, 1012, 170);
    }
    el.spots = $$(".opt", el).map((o) => spot(o, el, 0.62, 0.66));
  },
  draw(el, s, t, d, k) {
    const yes = s.choose ?? 0;
    const press = d * 0.64;
    const after = ramp(t, press, press + 0.5);
    light($(".light", el), k, t, d, { x: 1330, y: 260 });
    dust($("canvas", el).getContext("2d"), k, t * mix(0.35, 1, after), 24);
    // The room darkens while nothing is decided.
    $(".dim", el).style.background =
      `rgba(0,0,0,${mix(0, 0.5, ramp(t, 0.3, d * 0.3, ease.soft)) * (1 - after)})`;
    const [cx, cy] = el.spots[yes];
    const other =
      el.spots[
        yes ? 0 : Math.min(el.spots.length - 1, 1 + (el.spots.length > 2))
      ];
    const results = (s.then ?? []).length;
    const slide = results ? ramp(t, press + 0.45, press + 1.05, ease.move) : 0;
    const zoom = keys(t, [
      [0, 0.8],
      [0.5, 0.97, ease.out],
      [press - 0.1, 1.1, ease.line],
      [press + 0.07, 1.07, ease.out],
      [press + 0.5, 1.02, ease.out],
      [d, 1.0, ease.line],
    ]);
    const tilt = keys(t, [
      [0, 14],
      [0.6, 0, ease.out],
    ]);
    const card = $(".ask", el);
    css(card, {
      opacity: ramp(t, 0, 0.18),
      transform: `perspective(1800px) translateX(${-slide * 330}px) scale(${zoom * (1 - slide * 0.14)}) rotateX(${tilt}deg) rotateY(${Math.sin(t * 0.8) * 1.6}deg)`,
    });
    act($(".ask .who", el), t, { at: press + 0.05, hop: 40 });
    $(".wait", el).style.opacity =
      (0.55 + 0.45 * Math.cos(t * 5)) * (1 - after);
    $$(".opt", el).forEach((o, i) => {
      const down =
        i === yes
          ? 1 - 0.07 * Math.sin(Math.PI * clamp((t - press + 0.08) / 0.24))
          : 1;
      const hover = i === yes ? ramp(t, press - 0.5, press - 0.2) : 0;
      css(o, {
        transform: `scale(${down})`,
        opacity: 1 - ramp(t, press + 0.12, press + 0.32),
        filter: `brightness(${1 + hover * 0.16})`,
      });
    });
    const done = $(".done", el);
    css(done, {
      opacity: ramp(t, press + 0.2, press + 0.4),
      transform: `translateY(${(1 - ramp(t, press + 0.2, press + 0.6)) * 26}px)`,
    });
    $("path", done).style.strokeDashoffset =
      1 - ramp(t, press + 0.3, press + 0.65);
    const w = ramp(t, press, press + 1);
    css($(".wave", el), {
      left: cx + "px",
      top: cy + "px",
      transform: `translate(-50%,-50%) scale(${w * 26})`,
      opacity: w && 1 - w,
    });
    // The pointer drifts to the other option, waits there, then crosses over.
    const at = (i) =>
      keys(t, [
        [d * 0.16, [1700, 1130][i]],
        [d * 0.3, other[i]],
        [d * 0.44, other[i] + 8, ease.line],
        [press - 0.16, [cx, cy][i]],
        [press + 0.6, [cx, cy][i] + 14, ease.line],
      ]);
    css($(".hand", el), {
      left: at(0) * 1 + "px",
      top: at(1) + "px",
      opacity:
        ramp(t, d * 0.16, d * 0.2) * (1 - ramp(t, press + 0.3, press + 0.6)),
      transform: `scale(${1 - 0.14 * Math.sin(Math.PI * clamp((t - press + 0.08) / 0.24))})`,
    });
    $$(".then .panel", el).forEach((p, i) => {
      const a = press + 0.75 + i * 0.2;
      const q = ramp(t, a, a + 0.5);
      css(p, { opacity: q, transform: `translateX(${(1 - q) * 120}px)` });
    });
  },
  css: `.ask.tall{top:120px;height:840px}.ask blockquote{margin-top:26px;padding:26px 32px;border-radius:26px 26px 26px 8px;background:#2a2e27;font-size:36px;line-height:1.35;letter-spacing:-.02em}.ask{position:absolute;left:390px;top:215px;width:1140px;height:650px;padding:58px 64px}.ask .who{position:absolute;right:54px;top:44px;width:150px}.ask .wait{position:absolute;left:64px;top:54px;font-size:25px;padding:11px 22px;border-radius:30px}.ask .wait:empty{display:none}.ask h2{margin-top:92px;font-size:74px;line-height:1.08;letter-spacing:-.045em;max-width:850px;display:inline-block}.ask p{font-size:36px;color:#b9bdb1;margin-top:22px;letter-spacing:-.02em}.opts{position:absolute;left:64px;right:64px;bottom:58px;display:flex;gap:18px}.opt{flex:1 1 auto;text-align:center;padding:30px 24px;border-radius:26px;font-size:32px;font-weight:700;letter-spacing:-.025em;background:#2a2e27;white-space:nowrap}.opt:first-child{background:var(--accent-soft);color:var(--on-accent)}.done{position:absolute;left:64px;right:64px;bottom:58px;height:100px;border-radius:26px;background:var(--accent-soft);color:var(--on-accent);font-size:40px;font-weight:800;letter-spacing:-.03em;display:flex;align-items:center;justify-content:center;gap:18px}.done svg{width:54px}.done path{stroke-dasharray:1}.hand{position:absolute;width:74px;height:74px;filter:drop-shadow(0 8px 14px #0009)}.wave{position:absolute;width:90px;height:90px;border-radius:50%;border:5px solid var(--accent-soft)}.then{position:absolute;left:1210px;top:330px;width:590px;display:flex;flex-direction:column;gap:24px}.then .panel{padding:32px 36px;font-size:36px;font-weight:700;letter-spacing:-.025em;line-height:1.2}`,
  exit: ".done svg",
  cues: (s, d) => [
    ["hush", 0, d * 0.64],
    ["heart", 0.4, d * 0.6],
    ["click", d * 0.64, 0],
    ["release", d * 0.64, 0],
    ["whoosh", d * 0.64 + 0.3, 0.7],
    ...(s.then ?? [])
      .slice(0, 3)
      .map((_, i) => ["ding", d * 0.64 + 0.85 + i * 0.2, i]),
  ],
  blur: (s, d) =>
    s.then?.length ? [[d * 0.64 + 0.45, d * 0.64 + 1.05, 4]] : [],
});
