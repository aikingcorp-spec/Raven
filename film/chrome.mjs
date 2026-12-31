// The browser that draws films. Reels never need it.
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";

const path = process.env.PUPPETEER_EXECUTABLE_PATH ?? "";
/** Headless Shell draws one frame per request. Other builds draw more than they need. */
export const shell = /headless[-_]shell/.test(path);

export const found = existsSync(path);

export function need() {
  if (!found)
    throw Error(
      (path ? `There is no browser at ${path}. ` : "Films need a browser. ") +
        "Run the Raven installer again: bash raven-install.sh film. " +
        "Or set PUPPETEER_EXECUTABLE_PATH to Chrome or Chromium.",
    );
}

// Chrome and Chromium hang at start with this library loaded, which bot computers do.
function env() {
  const { LD_PRELOAD = "", ...rest } = process.env;
  const kept = LD_PRELOAD.split(/[: ]+/).filter(
    (file) => file && !file.endsWith("libnss_wrapper.so"),
  );
  return kept.length ? { ...rest, LD_PRELOAD: kept.join(":") } : rest;
}

export function launch(args = [], options = {}) {
  need();
  return puppeteer.launch({
    executablePath: path,
    pipe: true,
    env: env(),
    // A healthy answer takes under a few seconds.
    protocolTimeout: 30_000,
    ...options,
    args: [
      "--force-color-profile=srgb",
      // Letters on whole pixels stutter when they move.
      "--font-render-hinting=none",
      ...(process.env.FILM_CHROME_FLAGS ?? "").split(" ").filter(Boolean),
      ...args,
    ],
  });
}
