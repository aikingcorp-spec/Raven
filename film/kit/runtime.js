// Drawing helpers shared by every block. Everything is a function of time.
const clamp = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, p) => a + (b - a) * p;
const ease = {
  out: (x) => 1 - (1 - x) ** 4,
  in: (x) => x ** 3,
  move: (x) => x * x * x * (x * (6 * x - 15) + 10),
  back: (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2,
  soft: (x) => x * x * (3 - 2 * x),
  line: (x) => x,
};
const ramp = (t, a, b, e = ease.out) => e(clamp((t - a) / (b - a)));
/** Keys are [time, value, ease into this key]. */
function keys(t, list) {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++)
    if (t < list[i][0]) {
      const [t0, v0] = list[i - 1];
      const [t1, v1, e = ease.move] = list[i];
      return mix(v0, v1, e((t - t0) / (t1 - t0)));
    }
  return list.at(-1)[1];
}
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 31.7) * 43758.5453;
  return x - Math.floor(x);
};
const css = (el, style) => Object.assign(el.style, style);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const $ = (q, el) => el.querySelector(q);
const $$ = (q, el) => [...el.querySelectorAll(q)];
const number = (v, { prefix = "", suffix = "" } = {}) =>
  prefix + String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ".") + suffix;

/** Lightness 0 to 1, chroma, hue in degrees. */
function lch(l, c, h, a = 1) {
  return `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)} / ${a})`;
}
/** Light and colour of a scene, built from the brand hue so scenes differ but belong together. */
function look(name, hue, seed = 0) {
  const set = {
    brand: { h: hue, dark: true },
    cool: { h: 195 + 55 * seed, dark: true },
    warm: { h: 40 + 36 * seed, dark: true },
    bright: { h: hue, dark: false },
    paper: { h: hue, dark: false },
  }[name];
  const h = set.h;
  if (name === "paper")
    return {
      dark: false,
      ink: lch(0.2, 0.03, h),
      soft: lch(0.45, 0.03, h),
      h,
      paper: true,
      flip: seed < 0.5,
    };
  return {
    dark: set.dark,
    ink: set.dark ? lch(0.97, 0.012, h) : lch(0.2, 0.03, h),
    soft: set.dark ? lch(0.85, 0.03, h) : lch(0.35, 0.04, h),
    h,
    flip: seed < 0.5,
  };
}
/** An off-centre lamp, a rim glow and a floor. Never one flat circle. */
function light(el, k, t, d, { x = 1290, y = 300 } = {}) {
  // Slow light in steps of a tenth of a second lets Chrome reuse the painted layer.
  t = Math.round(t * 10) / 10;
  // Each film is lit from its own side.
  const side = (v) => (k.flip ? 100 - v : v);
  const px = k.flip ? 1920 - x - 90 * (t / d) : x + 90 * (t / d);
  const py = y + 50 * (t / d);
  const { h } = k;
  if (k.paper) {
    const warm = 1 - ramp(t, 0, Math.min(1.8, d), ease.soft);
    el.style.background = `radial-gradient(circle at ${side(mix(50, 34, warm))}% ${mix(46, 24, warm)}%, ${lch(0.995, 0.006, h)} 0, ${lch(0.975, 0.014, h)} ${mix(38, 44, warm)}%, ${lch(mix(0.85, 0.89, warm), mix(0.022, 0.09, warm), h)} 118%)`;
  } else if (!k.dark) {
    el.style.background = `radial-gradient(ellipse 1500px 460px at ${side(62)}% 112%, ${lch(0.42, 0.075, h)} 0, transparent 100%), radial-gradient(circle at ${side(28)}% 22%, ${lch(0.97, 0.05, h)} 0, ${lch(0.83, 0.13, h)} 34%, ${lch(0.6, 0.12, h)} 70%, ${lch(0.44, 0.08, h)} 100%)`;
  } else {
    el.style.background = `radial-gradient(ellipse 620px 720px at ${px}px ${py}px, ${lch(0.975, 0.05, h)} 0, ${lch(0.76, 0.14, h, 0.8)} 44%, transparent 100%), radial-gradient(ellipse 1560px 940px at ${px + (k.flip ? 430 : -430)}px ${py + 220}px, ${lch(0.52, 0.11, h, 0.7)} 0, transparent 100%), radial-gradient(ellipse 1500px 420px at ${side(66)}% 108%, ${lch(0.82, 0.14, h, 0.33)} 0, transparent 100%), linear-gradient(${112 + t * 2}deg, ${lch(0.17, 0.03, h)}, ${lch(0.25, 0.05, h)} 58%, ${lch(0.13, 0.02, h)})`;
  }
}
/** Out-of-focus dust in front of the light. */
function dust(ctx, k, t, n = 22) {
  ctx.clearRect(0, 0, 1920, 1080);
  if (k.paper) return;
  for (let i = 0; i < n; i++) {
    const z = hash(i + 200);
    const r = 10 + z * z * 62;
    const x = ((hash(i + 210) * 2300 + t * (18 + z * 90)) % 2200) - 140;
    const y =
      ((((hash(i + 220) * 1300 - t * (10 + z * 46)) % 1300) + 1300) % 1300) -
      110;
    ctx.fillStyle = lch(
      0.9,
      0.12,
      k.h,
      (0.05 + 0.15 * hash(i + 230)).toFixed(3),
    );
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fill();
  }
}

/** One span per letter, kept in words so lines never break inside one. */
function letters(el, text) {
  el.classList.add("letters");
  el.innerHTML = String(text)
    .normalize("NFC")
    .split("\n")
    .map((line) =>
      line
        .split(" ")
        .map(
          (w) =>
            `<span class="w">${[...w].map((c) => `<span class="l">${esc(c)}</span>`).join("")}</span>`,
        )
        .join(" "),
    )
    .join("<br>");
  return el;
}
/** Letters rise, turn and sharpen one after another, then leave upwards. */
function spell(
  el,
  t,
  at,
  { gap = 0.024, d = 0.42, y = 0.75, leave = 1e9 } = {},
) {
  $$(".l", el).forEach((c, i) => {
    const p = ramp(t, at + i * gap, at + i * gap + d);
    const q = ramp(t, leave + i * 0.01, leave + i * 0.01 + 0.2, ease.in);
    const b = (1 - p) * 0.1 + q * 0.09;
    css(c, {
      transform:
        p < 1 || q > 0
          ? `translateY(${((1 - p) * y - q * 0.6).toFixed(3)}em) rotate(${((1 - p) * 14).toFixed(2)}deg)`
          : "none",
      opacity: clamp(p * 1.5) * (1 - q),
      filter: b > 0.004 ? `blur(${b.toFixed(3)}em)` : "none",
    });
  });
}
/** Shrinks type until it fits its box, so long copy never leaves the frame. */
function fit(el, width, height = 1e9) {
  let size = parseFloat(getComputedStyle(el).fontSize);
  while (size > 18 && (el.scrollWidth > width || el.offsetHeight > height)) {
    size *= 0.95;
    el.style.fontSize = size + "px";
  }
}
function pop(el, t, at, { y = 46, from = 0.72, d = 0.34 } = {}) {
  const p = ease.back(clamp((t - at) / d));
  css(el, {
    transform: `translateY(${(1 - p) * y}px) scale(${mix(from, 1, p)})`,
    opacity: t < at ? 0 : clamp((t - at) / 0.1),
  });
}

/** A phone with a rounded metal body, buttons and lenses. 400 by 836 units.
 * Each slice of the body costs time: use few when the phone never turns far. */
function phone(screen, back, slices = 9) {
  const edges = Array.from({ length: slices }, (_, i) => {
    const z = -15 + (i * 30) / (slices - 1);
    const b = Math.min(1, Math.max(0, Math.abs(z) - 9) / 6);
    return `<div class="edge" style="inset:${((1 - Math.sqrt(1 - b * b)) * 5).toFixed(2)}px;transform:translateZ(${z}px)"></div>`;
  }).join("");
  const lens = [0, 1]
    .map(
      (j) =>
        [0, 1, 2, 3]
          .map(
            (i) =>
              `<div class="ring" style="top:${15 + j * 92}px;transform:translateZ(${6 + i * 3}px)"></div>`,
          )
          .join("") +
        `<div class="lens" style="top:${20 + j * 92}px;transform:translateZ(17px)"></div>`,
    )
    .join("");
  return `<div class="phone">${edges}<div class="btn" style="top:190px;height:54px;left:-4px"></div><div class="btn" style="top:262px;height:54px;left:-4px"></div><div class="btn" style="top:386px;height:92px;right:-4px"></div><div class="face front"><div class="screen">${screen}</div><div class="glare"></div></div><div class="face back">${back}<div class="glare"></div></div><div class="camera"><div class="plate"></div>${lens}</div></div>`;
}
/** Places a phone and lets its metal and glass answer to the angle. The camera is hand held. */
function pose(
  rig,
  t,
  { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1, blur = 0 },
) {
  const p = $(".phone", rig);
  x += (Math.sin(t * 1.7) + 0.6 * Math.sin(t * 2.9 + 1)) * 2.2;
  y += (Math.sin(t * 1.3 + 2) + 0.6 * Math.sin(t * 3.1)) * 1.9;
  rz += 0.11 * Math.sin(t * 1.1 + 0.6);
  const a = ((ry % 360) + 360) % 360;
  const m = (a * 1.15 + rz * 1.4) % 180;
  const g = ((a + rx * 0.8) * 2.2) % 200;
  p.style.transform = `translate3d(${x}px,${y}px,${z}px) scale(${s}) rotateZ(${rz}deg) rotateX(${rx}deg) rotateY(${ry}deg)`;
  p.style.setProperty(
    "--metal",
    `linear-gradient(${98 + rz * 0.6}deg,#2a2d29 0,#7f8580 ${m * 0.22}%,#eef1ea ${m * 0.22 + 7}%,#5b605a ${m * 0.22 + 16}%,#212420 ${46 + m * 0.1}%,#4b504a 70%,#d3d8ce ${84 + m * 0.08}%,#3a3e39 100%)`,
  );
  p.style.setProperty("--spin", a * 2.4 + "deg");
  for (const e of $$(".glare", p))
    e.style.background = `linear-gradient(112deg,transparent ${g - 46}%,rgba(255,255,245,.2) ${g - 24}%,rgba(255,255,245,.05) ${g - 18}%,transparent ${g + 6}%)`;
  rig.style.filter = blur > 0.2 ? `blur(${blur.toFixed(2)}px)` : "none";
}
/** Characters hop on their cue, sway a little and blink. */
function act(el, t, { at = 0, hop = 26, seed = 0 } = {}) {
  const j = Math.sin(Math.PI * clamp((t - at) / 0.36));
  const w = 1 - Math.abs((((t + seed * 0.7 + 1.1) % 2.6) - 0.09) / 0.09);
  el.style.transform = `translateY(${-hop * j}px) rotate(${Math.sin(t * 2.6 + seed) * 2.5}deg)`;
  for (const e of $$("[id$=eyes]", el))
    css(e, {
      transformBox: "fill-box",
      transformOrigin: "50% 50%",
      transform: `scaleY(${1 - 0.9 * clamp(w)})`,
    });
}
const status = (time) =>
  `<div class="status"><b>${esc(time)}</b><i></i><svg viewBox="0 0 60 20"><path d="M2 16h4v-5H2zM9 16h4V8H9zM16 16h4V4h-4z"/><rect x="34" y="5" width="20" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="36" y="7" width="13" height="7" rx="1.5"/></svg></div>`;

const blocks = {};
/** fields: what a script may write. build: markup once. draw: one moment. cues: sounds in seconds. blur: fast moments. */
const block = (name, spec) => (blocks[name] = spec);

/** Where an element sits in the scene before any movement. */
function spot(e, el, fx = 0.5, fy = 0.5) {
  let x = e.offsetWidth * fx;
  let y = e.offsetHeight * fy;
  for (let p = e; p && p !== el; p = p.offsetParent) {
    x += p.offsetLeft;
    y += p.offsetTop;
  }
  return [x, y];
}
