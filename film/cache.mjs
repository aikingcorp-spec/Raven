import { createHash, randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function fingerprint(page) {
  const assets = new Set();
  let locked = 0;
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("data:")) return;
    assets.add(url);
  });
  const digest = createHash("sha256");
  return {
    directory(root, settings) {
      for (const url of [...assets].sort()) {
        if (!url.startsWith("file:"))
          throw Error("Cache requires local page assets");
        digest.update(url).update(
          createHash("sha256")
            .update(readFileSync(fileURLToPath(url)))
            .digest(),
        );
      }
      const dir = join(
        root,
        digest.update(JSON.stringify(settings)).digest("hex"),
      );
      mkdirSync(dir, { recursive: true });
      locked = assets.size;
      return dir;
    },
    check() {
      if (assets.size !== locked)
        throw Error("Cache requires assets loaded before frame zero");
    },
  };
}

export function saveFrame(file, data) {
  const temp = file + "-" + randomUUID();
  writeFileSync(temp, data);
  renameSync(temp, file);
}
