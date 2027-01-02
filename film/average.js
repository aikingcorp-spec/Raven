// Motion blur for films drawn on one canvas. The page adds up the moments itself, so the
// browser takes one picture of the result instead of one of every moment.
window.averageRaven = (() => {
  const W = 1920;
  const H = 1080;
  const root = document.querySelector("[data-composition-id]");
  let canvas, read, shown, show, sums, before;
  /** Whether the frame is this canvas and nothing else. */
  function alone() {
    const [c] = root.children;
    if (root.childElementCount !== 1 || c.tagName !== "CANVAS") return false;
    if (c.width !== W || c.height !== H) return false;
    const r = c.getBoundingClientRect();
    if (r.x || r.y || r.width !== W || r.height !== H) return false;
    for (let e = c; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (
        s.opacity !== "1" ||
        s.visibility !== "visible" ||
        [s.filter, s.transform, s.clipPath, s.maskImage].some(
          (v) => v !== "none",
        ) ||
        s.mixBlendMode !== "normal" ||
        s.borderRadius !== "0px" ||
        ["::before", "::after"].some(
          (p) => !["none", "normal"].includes(getComputedStyle(e, p).content),
        )
      )
        return false;
    }
    for (const e of document.body.querySelectorAll("*")) {
      if (root.contains(e) || e.contains(root) || e === shown) continue;
      const b = e.getBoundingClientRect();
      if (
        b.width &&
        b.height &&
        b.right > 0 &&
        b.bottom > 0 &&
        b.left < W &&
        b.top < H
      )
        return false;
    }
    canvas = c;
    return true;
  }
  function average(times) {
    if (!alone()) return false;
    if (!shown) {
      read = new OffscreenCanvas(W, H).getContext("2d", {
        willReadFrequently: true,
      });
      read.globalCompositeOperation = "copy";
      shown = document.createElement("canvas");
      shown.width = W;
      shown.height = H;
      shown.style.cssText =
        "position:fixed;left:0;top:0;z-index:2147483647;display:none";
      document.body.append(shown);
      show = shown.getContext("2d");
      sums = [new Uint32Array(W * H), new Uint32Array(W * H)];
    }
    // Two colours a number, 16 bits each: enough for 257 pictures.
    const [even, odd] = sums;
    let solid = 0xff000000;
    times.forEach((t, k) => {
      window.seekRaven(t);
      read.drawImage(canvas, 0, 0);
      const p = new Uint32Array(read.getImageData(0, 0, W, H).data.buffer);
      if (k)
        for (let i = 0; i < p.length; i++) {
          const v = p[i];
          solid &= v;
          even[i] += v & 0xff00ff;
          odd[i] += (v >>> 8) & 0xff00ff;
        }
      else
        for (let i = 0; i < p.length; i++) {
          const v = p[i];
          solid &= v;
          even[i] = v & 0xff00ff;
          odd[i] = (v >>> 8) & 0xff00ff;
        }
    });
    // What shines through a transparent canvas is not known here.
    if (solid >>> 24 !== 255) return false;
    const n = times.length;
    const half = n >> 1;
    const out = new Uint32Array(W * H);
    for (let i = 0; i < out.length; i++) {
      const a = even[i];
      const b = odd[i];
      out[i] =
        (0xff000000 |
          ((((a >>> 16) + half) / n) << 16) |
          ((((b & 0xffff) + half) / n) << 8) |
          (((a & 0xffff) + half) / n)) >>>
        0;
    }
    show.putImageData(
      new ImageData(new Uint8ClampedArray(out.buffer), W, H),
      0,
      0,
    );
    return alone();
  }
  return (times) => {
    if (before === false) return false;
    if (shown) shown.style.display = "none";
    if (!times) return true;
    let done = false;
    try {
      done = average(times);
    } catch (error) {
      // Photos from files may be shown but not read back. The browser takes every moment then.
      if (error.name !== "SecurityError") throw error;
    }
    if (done) shown.style.display = "block";
    // Once a film shows more than its canvas, do not try every frame.
    else before = false;
    return done;
  };
})();
