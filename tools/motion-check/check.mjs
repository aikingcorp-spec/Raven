import puppeteer from "puppeteer-core";
import { pathToFileURL } from "node:url";

const [file, rate = "30"] = process.argv.slice(2);
const fps = Number(rate);
if (!file || !Number.isInteger(fps) || fps < 1 || fps > 120)
  throw Error("Expected index.html [fps]");
const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(pathToFileURL(file).href);
  const report = await page.evaluate(async (fps) => {
    await document.fonts.ready;
    const root = document.querySelector("[data-composition-id]");
    const tl = window.__timelines[root.dataset.compositionId];
    const frames = Math.round(Number(root.dataset.duration) * fps);
    if (!tl || !(frames > 0)) throw Error("Missing timeline or duration");
    // Repeated inline icons share the page's fragment namespace.
    const ids = new Map();
    for (const node of document.querySelectorAll("[id]")) {
      ids.set(node.id, (ids.get(node.id) ?? 0) + 1);
    }
    const fragments = new Map();
    for (const el of root.querySelectorAll("svg, svg *")) {
      for (const { localName, value } of el.attributes) {
        const refs = [
          ...value.matchAll(/url\(\s*["']?#([^"')\s]+)["']?\s*\)/g),
        ].map((m) => m[1]);
        if (localName === "href" && value.startsWith("#"))
          refs.push(value.slice(1));
        for (const ref of refs) {
          const count = ids.get(ref) ?? 0;
          if (count !== 1) fragments.set(ref, count);
        }
      }
    }
    tl.seek(0.000001, true);
    const flags = new Map();
    for (let i = 0; i < frames; i++) {
      tl.seek(i / fps, true);
      for (const el of root.querySelectorAll("*")) {
        if (
          !el.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        )
          continue;
        const s = getComputedStyle(el);
        const blur = Number(/blur\(([\d.]+)px\)/.exec(s.filter)?.[1] || 0);
        const round =
          parseFloat(s.borderRadius) >= 50 && parseFloat(s.borderTopWidth) > 0;
        if (!blur && !round) continue;
        const name = el.id ? "#" + el.id : el.tagName + "." + el.className;
        const key =
          name + " " + (round ? "rounded border " : "") + (blur ? "blur" : "");
        const entry = flags.get(key) ?? {
          key,
          first: i,
          last: i,
          count: 0,
          maxBlur: 0,
        };
        entry.last = i;
        entry.count++;
        entry.maxBlur = Math.max(entry.maxBlur, blur);
        flags.set(key, entry);
      }
    }
    return {
      frames,
      flags: [...flags.values()],
      invalidSvgTargets: Object.fromEntries(fragments),
    };
  }, fps);
  console.log(JSON.stringify(report, null, 2));
  if (report.flags.length || Object.keys(report.invalidSvgTargets).length)
    process.exitCode = 1;
} finally {
  await browser.close();
}
