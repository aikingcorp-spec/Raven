// Plays the compiled script. Scenes start on beats. A matte or a shape carries the eye across a cut.
const stage = document.getElementById("film");
const script = window.SCRIPT;
const LEAD = 0.36;
const film = {
  brand: script.brand,
  logo: script.logo,
  mark: script.mark,
  character: (name) =>
    (script.characters[name] ?? script.mark).replace(
      /ID-/g,
      `c${(film.count = (film.count ?? 0) + 1)}-`,
    ),
  footage(name, c, t, d) {
    const list = film.frames[name];
    if (!list) return false;
    const img =
      list[Math.min(list.length - 1, Math.max(0, Math.floor(t * 30)))];
    const s =
      Math.max(1920 / img.naturalWidth, 1080 / img.naturalHeight) *
      (1.04 + (0.14 * Math.max(0, t)) / d);
    c.drawImage(
      img,
      960 - (img.naturalWidth * s) / 2,
      540 - (img.naturalHeight * s) / 2,
      img.naturalWidth * s,
      img.naturalHeight * s,
    );
    return true;
  },
  frames: Object.fromEntries(
    Object.keys(script.footage).map((k) => [
      k,
      $$(`img[data-of="${CSS.escape(k)}"]`, document),
    ]),
  ),
};
const scenes = script.scenes.map((s, i) => {
  const b = blocks[s.type];
  const k = look(s.look ?? b.look, script.hue, script.seed);
  const el = document.createElement("section");
  el.className = "scene";
  el.dataset.type = s.type;
  el.dataset.dark = k.dark ? "1" : "0";
  css(el, { display: "block", color: k.ink, zIndex: i });
  el.style.setProperty("--haze", lch(k.dark ? 0.6 : 0.86, 0.11, k.h, 0.5));
  stage.append(el);
  return { s, b, k, el };
});
const disc = document.createElement("div");
css(disc, {
  position: "absolute",
  borderRadius: "50%",
  zIndex: 99,
  background: "var(--accent-soft)",
  display: "none",
});
stage.append(disc);
/** Centre and radius of the thing a scene ends on. */
function anchor(scene) {
  const e = scene.b.exit && $(scene.b.exit, scene.el);
  if (!e) return { x: 960, y: 540, r: 20 };
  const b = e.getBoundingClientRect();
  return {
    x: b.x + b.width / 2,
    y: b.y + b.height / 2,
    r: Math.max(12, Math.min(b.width, b.height) / 2),
  };
}
let ready = false;
function seek(T) {
  if (!ready) {
    // Blocks measure their type, so build them once fonts are loaded.
    for (const x of scenes) x.b.build(x.el, x.s, film);
    ready = true;
  }
  disc.style.display = "none";
  scenes.forEach(({ s, b, k, el }, i) => {
    const next = scenes[i + 1];
    const via = next?.s.via;
    const lead = i && ["iris", "shape", "whip"].includes(s.via) ? LEAD : 0;
    const on =
      T >= s.start - lead - 1e-6 && (T < s.start + s.length - 1e-6 || !next);
    el.style.display = on ? "block" : "none";
    if (!on) return;
    const t = T - s.start;
    b.draw(el, s, t, s.length, k, film);
    css(el, { clipPath: "none", webkitMaskImage: "none", transform: "none" });
    if (t < 0) {
      const p = (t + LEAD) / LEAD;
      const from = anchor(scenes[i - 1]);
      if (s.via === "whip")
        el.style.transform = `translateX(${(1 - ease.move(p)) * 1920}px)`;
      else if (s.via === "shape") {
        const w = 40 + ease.in(p) * 14000;
        css(el, {
          webkitMaskImage: `url("${script.shape}")`,
          webkitMaskRepeat: "no-repeat",
          webkitMaskSize: `${w}px ${w}px`,
          webkitMaskPosition: `${from.x - w * 0.52}px ${from.y - w * 0.5}px`,
        });
      } else
        el.style.clipPath = `circle(${from.r + ease.in(p) * 2300}px at ${from.x}px ${from.y}px)`;
    } else if (
      i &&
      s.via === "cut" &&
      t < 0.3 &&
      !["end", "cast"].includes(s.type)
    )
      el.style.transform = `scale(${1 + 0.05 * (1 - ramp(t, 0, 0.3))})`;
    if (next && via === "whip" && t > s.length - LEAD)
      el.style.transform = `translateX(${-ease.move((t - s.length + LEAD) / LEAD) * 1920}px)`;
    // The shape this scene ends on travels to where the next one begins.
    if (next?.b.entry && via === "match" && t > s.length - 0.3) {
      const p = ease.move((t - s.length + 0.3) / 0.3);
      const a = anchor(scenes[i]);
      const e = next.b.entry;
      const [x, y, r] = [mix(a.x, e.x, p), mix(a.y, e.y, p), mix(a.r, e.r, p)];
      css(disc, {
        display: "block",
        left: x - r + "px",
        top: y - r + "px",
        width: r * 2 + "px",
        height: r * 2 + "px",
      });
    }
  });
  const end = script.duration;
  stage.style.filter =
    T > end - 0.45
      ? `brightness(${1 - ramp(T, end - 0.42, end, ease.soft)})`
      : "none";
}
window.__shutter = script.shutter;
window.__timelines = { film: { paused: () => true, seek } };
