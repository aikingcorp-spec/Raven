// The camera dives into a chat, follows each message, then a card, then a thumb closes the deal.
block("chat", {
  about:
    "Close-up of a chat inside the phone. The camera follows the messages, a card counts up, a slider confirms.",
  beats: 11,
  look: "bright",
  mood: "groove",
  fields: {
    character: "who answers",
    name: "name in the header (required)",
    role: "line under the name",
    from: "who writes",
    ask: "their message (required)",
    answer: "the reply, typed live (required)",
    card: "{ tag, title, note, label, value, suffix }",
    action: "words on the slider",
  },
  build(el, s, film) {
    const c = s.card;
    const screen = `${status("9:41")}<div class="ch-head"><div class="face-dot who">${film.character(s.character)}</div><div><b>${esc(s.name)}</b><small>${esc(s.role ?? "")}</small></div></div><div class="ch-body"><div class="ch-from">${esc(s.from ?? "")}</div><div class="msg them m1">${esc(s.ask)}</div><div class="msg dots"><i></i><i></i><i></i></div><div class="msg me m2"><span class="ghost">${esc(s.answer)}</span><span class="typed"></span></div>${c ? `<div class="ch-card"><div class="ch-tag"><span>${esc(c.tag ?? "")}</span></div><b>${esc(c.title)}</b><small>${esc(c.note ?? "")}</small>${c.value !== undefined ? `<div class="ch-sum"><small>${esc(c.label ?? "")}</small><strong></strong></div>` : ""}</div>` : ""}${s.action ? `<div class="slide"><div class="slid"></div><span>${esc(s.action)}</span><div class="knob"><svg viewBox="0 0 24 24"><path d="m7 6 6 6-6 6M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>` : ""}</div>`;
    el.innerHTML = `<div class="light"></div><canvas class="dust" width="1920" height="1080"></canvas><div class="rig">${phone(screen, `<div class="logo">${film.mark}</div>`, 5)}</div><div class="haze"></div>`;
    // Layout positions steer the camera, whatever the length of the copy.
    const mid = (q) => {
      const e = $(q, el);
      if (!e) return 0;
      let y = e.offsetHeight / 2;
      for (let p = e; p && !p.classList.contains("screen"); p = p.offsetParent)
        y += p.offsetTop;
      return y;
    };
    el.at = {
      m1: mid(".m1"),
      m2: mid(".m2"),
      card: mid(".ch-card") || mid(".m2"),
      slide: mid(".slide") || mid(".ch-card") || mid(".m2"),
    };
  },
  draw(el, s, t, d, k) {
    light($(".light", el), k, t, d);
    dust($("canvas", el).getContext("2d"), k, t, 16);
    const u = d / 11;
    const a = el.at;
    const low = (y) => Math.max(236, y);
    const S = keys(t, [
      [0, 0.9],
      [0.15 * u, 0.93, ease.line],
      [1.5 * u, 2.25],
      [4.6 * u, 2.38, ease.line],
      [5.9 * u, 2.05],
      [7.6 * u, 2.12, ease.line],
      [8.8 * u, 2.3],
      [d, 2.42, ease.line],
    ]);
    const fy = keys(t, [
      [0, 418],
      [0.15 * u, 418],
      [1.5 * u, low(a.m1)],
      [2.4 * u, low(a.m1) + 8, ease.line],
      [3.4 * u, low((a.m1 + a.m2) / 2)],
      [4.6 * u, low((a.m1 + a.m2) / 2) + 10, ease.line],
      [5.9 * u, low((a.m2 + a.card) / 2 + 30)],
      [7.6 * u, low((a.m2 + a.card) / 2 + 44), ease.line],
      [8.8 * u, low((a.card + a.slide) / 2)],
      [d, low((a.card + a.slide) / 2) + 8, ease.line],
    ]);
    pose($(".rig", el), t, {
      y: (418 - fy) * S,
      s: S,
      rx: keys(t, [
        [0, 10],
        [1.5 * u, 0, ease.out],
      ]),
      ry: keys(t, [
        [0, 24],
        [1.5 * u, -4, ease.out],
        [5 * u, 3],
        [d, -3],
      ]),
      blur: keys(t, [
        [0, 9],
        [0.24, 0, ease.out],
      ]),
    });
    pop($(".m1", el), t, 1 * u);
    const dots = $(".dots", el);
    const typing = t > 2 * u && t < 3 * u;
    css(dots, {
      display: typing ? "flex" : "none",
      top: $(".m2", el).offsetTop + 8 + "px",
    });
    $$("i", dots).forEach(
      (e, i) =>
        (e.style.transform = `translateY(${-6 * Math.max(0, Math.sin(t * 11 - i * 0.8))}px)`),
    );
    pop($(".m2", el), t, 3 * u);
    $(".typed", el).textContent = s.answer.slice(
      0,
      Math.floor(ramp(t, 3.08 * u, 4.6 * u, ease.line) * s.answer.length),
    );
    const c = $(".ch-card", el);
    if (c) pop(c, t, 5 * u);
    const sum = $(".ch-sum strong", el);
    if (sum) {
      sum.textContent = number(s.card.value * ramp(t, 5.3 * u, 6.9 * u), {
        suffix: s.card.suffix,
      });
      sum.style.color = t > 6.85 * u ? "var(--accent-soft)" : "";
    }
    const slide = $(".slide", el);
    if (slide) {
      pop(slide, t, 6 * u, { from: 0.94, y: 20 });
      const v = keys(t, [
        [9.1 * u, 0],
        [9.5 * u, 0.12],
        [10.75 * u, 1],
      ]);
      const far = slide.offsetWidth - 72;
      $(".knob", el).style.transform = `translateX(${v * far}px)`;
      css($(".slid", el), {
        width: 72 + v * far + "px",
        opacity: clamp(v * 6),
      });
      $("span", slide).style.opacity = 1 - v * 1.9;
    }
  },
  exit: ".knob",
  css: `.ch-head{position:absolute;z-index:4;top:0;left:0;right:0;height:130px;padding:58px 20px 0;display:flex;gap:12px;background:linear-gradient(#0b0d0a 82%,#0b0d0a00)}.ch-head b{display:block;font-size:22px;line-height:26px}.ch-head small{font-size:14px;color:#a9ada1}.ch-body{position:absolute;left:18px;right:18px;top:142px}.ch-from{font-size:13px;color:#a9ada1;margin:0 0 6px 8px;min-height:18px}.msg{font-size:20px;line-height:27px;letter-spacing:-.015em;padding:13px 18px;border-radius:25px;width:max-content;max-width:300px}.them{background:#2a2d27;border-bottom-left-radius:7px;transform-origin:0 100%}.me{position:relative;background:var(--accent-soft);color:var(--on-accent);font-weight:600;border-bottom-right-radius:7px;margin:14px 0 0 auto;transform-origin:100% 100%}.ghost{visibility:hidden}.typed{position:absolute;left:18px;right:18px;top:13px}.dots{position:absolute;right:0;background:color-mix(in oklab,var(--accent) 22%,#0b0d0a);display:flex;gap:7px;height:46px;align-items:center}.dots i{width:9px;height:9px;border-radius:50%;background:var(--accent-soft)}.ch-card{margin-top:16px;border-radius:28px;background:#1d201b;box-shadow:inset 0 0 0 1.5px #ffffff1c;padding:18px 20px}.ch-tag{font:700 12.5px Film;letter-spacing:.1em;color:#a9ada1;margin-bottom:10px;text-transform:uppercase}.ch-card>b{display:block;font-size:24px;letter-spacing:-.03em;line-height:29px}.ch-card>small{display:block;color:#a9ada1;font-size:15px;margin-top:4px}.ch-sum{border-top:1.5px solid #ffffff17;margin-top:14px;padding-top:12px;display:flex;justify-content:space-between;align-items:center}.ch-sum small{font-size:15px;color:#a9ada1}.ch-sum strong{font-size:34px;letter-spacing:-.04em;font-variant-numeric:tabular-nums}.slide{position:relative;margin-top:16px;height:72px;border-radius:36px;background:#1d201b;box-shadow:inset 0 0 0 1.5px #ffffff1c;overflow:hidden}.slide span{position:absolute;left:78px;right:12px;top:23px;text-align:center;font-weight:600;font-size:19px;color:#c7cabf}.slid{position:absolute;left:0;top:0;bottom:0;border-radius:36px;background:linear-gradient(90deg,var(--shell-1),var(--accent))}.knob{position:absolute;left:6px;top:6px;width:60px;height:60px;border-radius:50%;background:var(--accent-soft);color:var(--on-accent);padding:15px}`,
  cues: (s, d) => {
    const u = d / 11;
    return [
      ["whoosh", 0.05, 1.3 * u],
      ["pop", 1 * u, 0],
      ["pop", 3 * u, 2],
      ["ticks", 3.08 * u, 20],
      ["pop", 5 * u, 1],
      ...(s.card?.value !== undefined
        ? [
            ["count", 5.3 * u, 1.6 * u],
            ["ding", 6.9 * u, 0],
          ]
        : []),
      ["whoosh", 7.6 * u, 1.1 * u],
      ...(s.action ? [["slide", 9.2 * u, 1.5 * u]] : []),
    ];
  },
  blur: (s, d) => {
    const u = d / 11;
    return [
      [0, 1.5 * u, 6],
      [2.4 * u, 3.4 * u, 4],
      [4.6 * u, 5.9 * u, 6],
      [7.6 * u, 8.8 * u, 4],
    ];
  },
});
