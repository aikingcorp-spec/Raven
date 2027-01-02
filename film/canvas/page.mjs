// A film page without a browser, for films that are one canvas. It knows the little of a page
// that such films use. Anything else throws, and then a browser draws the film.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import {
  createCanvas,
  DOMMatrix,
  DOMPoint,
  GlobalFonts,
  Image,
  ImageData,
  loadImage,
  Path2D,
} from "@napi-rs/canvas";
import { parseHTML } from "linkedom";

const [W, H] = [1920, 1080];
const unknown = (what) => Error(`needs a browser for ${what}`);

/** An object that throws for everything it does not have, so nothing goes wrong in silence. */
const strict = (target, name) =>
  new Proxy(target, {
    get(o, k) {
      if (k in o || typeof k === "symbol") return o[k];
      throw unknown(`${name}.${k}`);
    },
  });

const EM = ["middle", "top", "bottom"];
const MEASURES = [
  "width",
  "actualBoundingBoxLeft",
  "actualBoundingBoxRight",
  "actualBoundingBoxAscent",
  "actualBoundingBoxDescent",
  "fontBoundingBoxAscent",
  "fontBoundingBoxDescent",
];

/** Type written while someone listens, see listen(). */
let seen = null;
/** Corners of a text in its canvas, its height there and how visible it is. */
function place(g, text, x, y) {
  const box = g.measureText(text);
  const m = g.getTransform();
  const [l, r] = [
    x - box.actualBoundingBoxLeft,
    x + box.actualBoundingBoxRight,
  ];
  const [t, b] = [
    y - box.actualBoundingBoxAscent,
    y + box.actualBoundingBoxDescent,
  ];
  const points = [
    [l, t],
    [r, t],
    [r, b],
    [l, b],
  ].map(([u, v]) => [m.a * u + m.c * v + m.e, m.b * u + m.d * v + m.f]);
  const [xs, ys] = [0, 1].map((i) => points.map((p) => p[i]));
  const size = Number(/([\d.]+)px/.exec(g.font)?.[1] ?? 0);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
    size: size * Math.hypot(m.c, m.d),
    alpha: g.globalAlpha,
  };
}

/** Skia paints a filled pattern many times slower than the same tiles as pictures. */
function context(g) {
  let tile = null;
  // Skia puts "middle", "top" and "bottom" elsewhere than browsers do. They are worked out here
  // from the em square, and Skia only ever writes on the plain baseline or the two it agrees on.
  let line = "alphabetic";
  const stack = [];
  const baseline = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(g),
    "textBaseline",
  );
  const setLine = (v) => {
    line = v;
    baseline.set.call(g, EM.includes(v) ? "alphabetic" : v);
  };
  Object.defineProperty(g, "textBaseline", { get: () => line, set: setLine });
  const measure = g.measureText;
  const drop = () => {
    if (!EM.includes(line)) return 0;
    const m = measure.call(g, "x");
    const [up, low] = [m.fontBoundingBoxAscent, m.fontBoundingBoxDescent];
    const size = Number(/([\d.]+)px/.exec(g.font)?.[1] ?? 10);
    const [a, d] = [up, low].map((v) => (v / (up + low)) * size);
    return { middle: (a - d) / 2, top: a, bottom: -d }[line];
  };
  g.measureText = (text) => {
    const m = measure.call(g, text);
    const by = drop();
    if (!by) return m;
    const made = {};
    for (const k of MEASURES) made[k] = m[k];
    for (const k of ["actualBoundingBox", "fontBoundingBox"]) {
      made[k + "Ascent"] -= by;
      made[k + "Descent"] += by;
    }
    return made;
  };
  const { save, restore, fillRect, createPattern, drawImage } = g;
  const style = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(g),
    "fillStyle",
  );
  const tiles = new WeakMap();
  g.createPattern = (from, repeat) => {
    const picture = native(from);
    const p = createPattern.call(g, picture, repeat);
    if (repeat === "repeat" || !repeat) tiles.set(p, picture);
    return p;
  };
  Object.defineProperty(g, "fillStyle", {
    get: () => style.get.call(g),
    set(v) {
      tile = (typeof v === "object" && v && tiles.get(v)) || null;
      style.set.call(g, v);
    },
  });
  g.save = () => {
    stack.push([tile, line]);
    save.call(g);
  };
  g.restore = () => {
    restore.call(g);
    if (stack.length) [tile, line] = stack.pop();
  };
  g.fillRect = (x, y, w, h) => {
    const m = tile && g.getTransform();
    if (
      !m ||
      m.a !== 1 ||
      m.d !== 1 ||
      m.b ||
      m.c ||
      m.e % 1 ||
      m.f % 1 ||
      tile.width * tile.height < 4096 ||
      g.shadowBlur
    )
      return fillRect.call(g, x, y, w, h);
    save.call(g);
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    const [tw, th] = [tile.width, tile.height];
    for (let j = Math.floor(y / th) * th; j < y + h; j += th)
      for (let i = Math.floor(x / tw) * tw; i < x + w; i += tw)
        drawImage.call(g, tile, i, j);
    restore.call(g);
  };
  g.drawImage = (from, ...rest) => drawImage.call(g, native(from), ...rest);
  for (const name of ["fillText", "strokeText"]) {
    const write = g[name];
    g[name] = (text, x, y, ...rest) => {
      seen?.push({ g, text: String(text), at: place(g, String(text), x, y) });
      return write.call(g, text, x, y + drop(), ...rest);
    };
  }
  return g;
}

const natives = new WeakMap();
const native = (thing) => natives.get(thing) ?? thing;

function canvas(w = 300, h = 150) {
  const c = createCanvas(w, h);
  const get = c.getContext;
  let g = null;
  c.getContext = (kind, options) => {
    if (kind !== "2d") throw unknown(kind);
    // The tools here read and write c.data() directly, without what `options` tune.
    return (g ??= context(get.call(c, "2d", options)));
  };
  c.style = {};
  c.dataset = {};
  c.tagName = "CANVAS";
  c.setAttribute = (k, v) => {
    if (k === "width" || k === "height") c[k] = Number(v);
    else if (k === "style") c.style.cssText = v;
    else c[k] = v;
  };
  return c;
}

/** The path of any SVG shape as M, L, Q, C and Z, moved by its own transforms. */
function shape(el) {
  const n = (k, d = 0) => Number(el.getAttribute(k) ?? d);
  const p = new Path2D(
    el.localName === "path" ? (el.getAttribute("d") ?? "") : "",
  );
  switch (el.localName) {
    case "path":
      break;
    case "rect": {
      const [rx, ry] = [el.getAttribute("rx"), el.getAttribute("ry")];
      const r = Number(rx ?? ry ?? 0);
      if (rx !== null && ry !== null && rx !== ry)
        throw unknown("oval corners");
      p.moveTo(n("x") + r, n("y"));
      if (r)
        p.roundRect(
          n("x"),
          n("y"),
          n("width"),
          n("height"),
          Math.min(r, n("width") / 2, n("height") / 2),
        );
      else p.rect(n("x"), n("y"), n("width"), n("height"));
      break;
    }
    case "circle":
      p.arc(n("cx"), n("cy"), n("r"), 0, 2 * Math.PI);
      p.closePath();
      break;
    case "ellipse":
      p.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, 2 * Math.PI);
      p.closePath();
      break;
    case "line":
      p.moveTo(n("x1"), n("y1"));
      p.lineTo(n("x2"), n("y2"));
      break;
    case "polygon":
    case "polyline": {
      const v = (el.getAttribute("points") ?? "").match(/[-+.\deE]+/g) ?? [];
      for (let i = 0; i + 1 < v.length; i += 2)
        p[i ? "lineTo" : "moveTo"](Number(v[i]), Number(v[i + 1]));
      if (el.localName === "polygon") p.closePath();
      break;
    }
    default:
      throw unknown(`the outline of <${el.localName}>`);
  }
  return p;
}
const flats = new WeakMap();
/** Points along a shape with the length up to each; a jump between parts adds none. */
function flat(el) {
  if (flats.has(el)) return flats.get(el);
  const points = [];
  let [x, y, x0, y0, length] = [0, 0, 0, 0, 0];
  const to = (a, b) => {
    length += Math.hypot(a - x, b - y);
    [x, y] = [a, b];
    points.push([length, x, y]);
  };
  for (const [, c, rest] of shape(el)
    .toSVGString()
    .matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const v = (rest.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
    const step = { M: 2, L: 2, Q: 4, C: 6, Z: 1 }[c];
    if (c === "Z") to(x0, y0);
    for (let i = 0; c !== "Z" && i + step <= v.length; i += step) {
      const q = v.slice(i, i + step);
      if (c === "M") {
        [x, y, x0, y0] = [q[0], q[1], q[0], q[1]];
        points.push([length, x, y]);
      } else if (c === "L") to(q[0], q[1]);
      else {
        const [ax, ay] = [x, y];
        for (let k = 1; k <= 24; k++) {
          const t = k / 24;
          const s = 1 - t;
          if (c === "Q")
            to(
              s * s * ax + 2 * s * t * q[0] + t * t * q[2],
              s * s * ay + 2 * s * t * q[1] + t * t * q[3],
            );
          else
            to(
              s ** 3 * ax +
                3 * s * s * t * q[0] +
                3 * s * t * t * q[2] +
                t ** 3 * q[4],
              s ** 3 * ay +
                3 * s * s * t * q[1] +
                3 * s * t * t * q[3] +
                t ** 3 * q[5],
            );
        }
      }
    }
  }
  const made = { points, length };
  flats.set(el, made);
  return made;
}
function pointAt(el, at) {
  const { points, length } = flat(el);
  const want = Math.max(0, Math.min(length, at));
  let [low, high] = [0, points.length - 1];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (points[mid][0] < want) low = mid + 1;
    else high = mid;
  }
  const [l1, x1, y1] = points[low] ?? [0, 0, 0];
  const [l0, x0, y0] = points[low - 1] ?? [l1, x1, y1];
  const k = l1 > l0 ? (want - l0) / (l1 - l0) : 1;
  return new DOMPoint(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k);
}
/** Position of an element in its drawing. Only useful next to that of its `svg`. */
function matrix(el) {
  let m = new DOMMatrix();
  for (let e = el; e && e.localName !== "svg"; e = e.parentElement) {
    let own = new DOMMatrix();
    for (const [, name, args] of (e.getAttribute("transform") ?? "").matchAll(
      /(\w+)\s*\(([^)]*)\)/g,
    )) {
      const v = args.match(/[-+.\deE]+/g).map(Number);
      const next = {
        translate: () => new DOMMatrix([1, 0, 0, 1, v[0], v[1] ?? 0]),
        scale: () => new DOMMatrix([v[0], 0, 0, v[1] ?? v[0], 0, 0]),
        matrix: () => new DOMMatrix(v),
        rotate: () => {
          const a = (v[0] * Math.PI) / 180;
          const [c, s, x, y] = [Math.cos(a), Math.sin(a), v[1] ?? 0, v[2] ?? 0];
          return new DOMMatrix([
            c,
            s,
            -s,
            c,
            x - c * x + s * y,
            y - s * x - c * y,
          ]);
        },
      }[name];
      if (!next) throw unknown(`transform ${name}`);
      own = own.multiply(next());
    }
    m = own.multiply(m);
  }
  return m;
}

/** Loads a film. Gives its facts and draw(t), which returns the pixels of that second. */
export async function load(file) {
  const base = pathToFileURL(resolve(file));
  const local = (url) => {
    const at = new URL(url, base);
    if (at.protocol !== "file:") throw unknown(`${at.protocol} files`);
    return fileURLToPath(at);
  };
  const html = readFileSync(file, "utf8");
  const { document: dom } = parseHTML(html);
  const root = dom.querySelector("[data-composition-id]");
  if (!root) throw unknown("this page");

  const css = [...dom.querySelectorAll("style")]
    .map((s) => s.textContent)
    .join("\n");
  for (const [, face] of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
    const family = /font-family\s*:\s*["']?([^;"']+)/.exec(face)?.[1].trim();
    const url = /url\(\s*["']?([^"')]+)/.exec(face)?.[1];
    if (!family || !url) throw unknown("this font");
    if (!GlobalFonts.registerFromPath(local(url), family))
      throw unknown(`the font ${url}`);
  }

  // Pictures are decoded in the background. One that is drawn too early would be missing.
  const decoded = new Map();
  await Promise.all(
    [...dom.querySelectorAll("img[src]")].map(async (el) => {
      const src = el.getAttribute("src");
      decoded.set(src, await loadImage(readFileSync(local(src))));
    }),
  );
  const pending = [];

  const on = [];
  const wrapped = new WeakMap();
  const wrap = (el) => {
    if (!el) return null;
    if (el === root) return film;
    if (wrapped.has(el)) return wrapped.get(el);
    let made = el;
    if (el.localName === "canvas") {
      made = canvas(
        Number(el.getAttribute("width") ?? 300),
        Number(el.getAttribute("height") ?? 150),
      );
    } else if (el.localName === "img") {
      const picture = decoded.get(el.getAttribute("src"));
      made = strict(
        {
          width: picture.width,
          height: picture.height,
          naturalWidth: picture.width,
          naturalHeight: picture.height,
          complete: true,
          dataset: el.dataset,
          getAttribute: (k) => el.getAttribute(k),
          decode: () => Promise.resolve(),
        },
        "img",
      );
      natives.set(made, picture);
    } else if (el.closest("svg")) {
      const drawing = el.closest("svg");
      made = strict(
        {
          localName: el.localName,
          tagName: el.tagName,
          id: el.id,
          dataset: el.dataset,
          textContent: el.textContent,
          getAttribute: (k) => el.getAttribute(k),
          hasAttribute: (k) => el.hasAttribute(k),
          cloneNode: (deep) => wrap(el.cloneNode(deep)),
          setAttribute: (k, v) => el.setAttribute(k, v),
          removeAttribute: (k) => el.removeAttribute(k),
          remove: () => el.remove(),
          get outerHTML() {
            return el.outerHTML;
          },
          querySelector: (q) => wrap(el.querySelector(q)),
          querySelectorAll: (q) => [...el.querySelectorAll(q)].map(wrap),
          getTotalLength: () => flat(el).length,
          getPointAtLength: (at) => pointAt(el, at),
          getScreenCTM: () => matrix(el),
          getCTM: () => matrix(el),
          get ownerSVGElement() {
            return el === drawing ? null : wrap(drawing);
          },
          get children() {
            return [...el.children].map(wrap);
          },
          get parentElement() {
            return el === drawing ? null : wrap(el.parentElement);
          },
        },
        "svg",
      );
    } else made = strict({ dataset: el.dataset, style: {} }, el.localName);
    wrapped.set(el, made);
    return made;
  };
  const append = (...list) => {
    for (const c of list) {
      if (c?.tagName !== "CANVAS") throw unknown("elements in the film");
      if (!on.includes(c)) on.push(c);
      c.remove = () => on.splice(on.indexOf(c), 1);
    }
    return list[0];
  };
  const film = strict(
    {
      append,
      appendChild: append,
      dataset: root.dataset,
      style: {},
      clientWidth: W,
      clientHeight: H,
      offsetWidth: W,
      offsetHeight: H,
      querySelector: (q) => wrap(root.querySelector(q)),
      get children() {
        return on;
      },
    },
    "film",
  );
  for (const el of root.children) append(wrap(el));

  const face = { load: () => Promise.resolve(), status: "loaded" };
  const fonts = {
    status: "loaded",
    ready: Promise.resolve(),
    load: () => Promise.resolve([face]),
    check: () => true,
    *[Symbol.iterator]() {},
    forEach() {},
  };
  const known = {
    window: globalThis,
    self: globalThis,
    document: strict(
      {
        fonts,
        readyState: "complete",
        addEventListener() {},
        documentElement: strict({ style: {} }, "html"),
        body: strict({ style: {} }, "body"),
        querySelector: (q) => wrap(dom.querySelector(q)),
        querySelectorAll: (q) => [...dom.querySelectorAll(q)].map(wrap),
        getElementById: (id) => wrap(dom.getElementById(id)),
        createElement(name) {
          if (name !== "canvas") throw unknown(`<${name}>`);
          return canvas();
        },
      },
      "document",
    ),
    OffscreenCanvas: function (w, h) {
      return canvas(w, h);
    },
    /** new Image() with a local file or a data address. It is there at once. */
    Image: class {
      onload = null;
      complete = false;
      #src = "";
      get src() {
        return this.#src;
      }
      set src(url) {
        this.#src = url;
        const data = url.startsWith("data:")
          ? Buffer.from(
              decodeURIComponent(url.slice(url.indexOf(",") + 1)),
              /;base64,/.test(url.slice(0, url.indexOf(",") + 1))
                ? "base64"
                : "utf8",
            )
          : readFileSync(local(url));
        const ready = loadImage(data).then((picture) => {
          natives.set(this, picture);
          this.complete = true;
          this.width = this.naturalWidth = picture.width;
          this.height = this.naturalHeight = picture.height;
          this.onload?.();
        });
        this.decode = () => ready;
        pending.push(ready);
      }
      addEventListener(kind, work) {
        if (kind === "load") this.onload = work;
      }
    },
    XMLSerializer: class {
      serializeToString(el) {
        return el.outerHTML;
      }
    },
    Path2D,
    DOMMatrix,
    DOMPoint,
    ImageData,
    innerWidth: W,
    innerHeight: H,
    devicePixelRatio: 1,
    addEventListener() {},
  };
  for (const name of [
    "getComputedStyle",
    "requestAnimationFrame",
    "createImageBitmap",
    "matchMedia",
    "XMLHttpRequest",
    "FontFace",
    "fetch",
    "setTimeout",
    "setInterval",
  ])
    known[name] = function () {
      throw unknown(name);
    };
  for (const [k, value] of Object.entries(known))
    Object.defineProperty(globalThis, k, {
      value,
      writable: true,
      configurable: true,
    });

  for (const s of dom.querySelectorAll("script")) {
    const type = s.getAttribute("type");
    if (type && type !== "text/javascript") throw unknown(`${type} scripts`);
    const src = s.getAttribute("src");
    vm.runInThisContext(
      src ? readFileSync(local(src), "utf8") : s.textContent,
      { filename: src ?? "index.html" },
    );
  }
  // Loading one may start the next.
  for (let i = 0; i < pending.length; i++) await pending[i];
  const { compositionId, duration, width, height, fps } = root.dataset;
  const line = globalThis.__timelines?.[compositionId];
  if (!line?.seek || !line.paused()) throw unknown("this timeline");
  const facts = {
    duration: Number(duration),
    width: Number(width),
    height: Number(height),
    fps: Number(fps ?? 30),
    shutter: globalThis.__shutter ?? [],
  };
  // The same priming the browser gets.
  line.seek(0.000001, true);
  const draw = (t) => {
    line.seek(t, true);
    const [c] = on;
    if (!on.length)
      throw Error(
        "the film has no canvas yet: make one with layer() and film.append() it",
      );
    if (on.length !== 1 || c.width !== W || c.height !== H)
      throw unknown("more than one full canvas");
    const odd = Object.entries(c.style).find(
      ([k, v]) =>
        v &&
        !["position", "display", "left", "top", "width", "height"].includes(k),
    );
    if (odd) throw unknown(`canvas style ${odd[0]}`);
    return c.data();
  };
  return {
    facts,
    draw,
    /** The type that draw(t) writes straight onto the film. */
    listen(t) {
      seen = [];
      draw(t);
      const film = on[0].getContext("2d");
      const found = seen.filter((s) => s.g === film);
      seen = null;
      return found.map(({ text, at }) => ({ text, ...at }));
    },
  };
}
