// The browser that draws films. Reels never need it.
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";

const path = process.env.PUPPETEER_EXECUTABLE_PATH ?? "";
/** Headless Shell draws one frame per request. Other builds draw more than they need. */
export const shell = /headless[-_]shell/.test(path);

export function need() {
  if (!existsSync(path))
    throw Error(
      (path ? `There is no browser at ${path}. ` : "Films need a browser. ") +
        "Run the Raven installer again: bash raven-install.sh film. " +
        "Or set PUPPETEER_EXECUTABLE_PATH to Chrome or Chromium.",
    );
}

export function launch(args = [], options = {}) {
  need();
  return puppeteer.launch({
    executablePath: path,
    pipe: true,
    ...options,
    args: [
      "--force-color-profile=srgb",
      ...(process.env.FILM_CHROME_FLAGS ?? "").split(" ").filter(Boolean),
      ...args,
    ],
  });
}
