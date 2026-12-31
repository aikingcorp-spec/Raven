// Whether the browser in PUPPETEER_EXECUTABLE_PATH can draw here. The installer asks this.
import { launch } from "./chrome.mjs";

try {
  const browser = await launch([], { timeout: 25_000 });
  const page = await browser.newPage();
  await page.goto("data:text/html,<p>ready");
  await page.screenshot();
  await browser.close();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
