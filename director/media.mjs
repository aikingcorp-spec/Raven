// One small contract for every way of making media: a picture or a clip goes in as words and
// files and comes out as one local file. Four routes cover the rest of the world:
//   command  any program: a vendor CLI, curl, a script, a local model
//   ai-sdk   any AI SDK provider package installed beside the project
//   hand     whoever can reach the tool makes it: an MCP tool, a website, a person
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FIELDS =
  "kind makes run result package export model options price price_per_second seconds pictures minutes".split(
    " ",
  );
export function media(file) {
  const all = JSON.parse(readFileSync(file, "utf8"));
  for (const [n, p] of Object.entries(all.providers ?? {})) {
    const bad = (t) => {
      throw Error(`providers.${n}: ${t}`);
    };
    for (const k of Object.keys(p))
      if (!FIELDS.includes(k))
        bad(`unknown field ${k}; known: ${FIELDS.join(", ")}`);
    if (!["command", "ai-sdk", "hand"].includes(p.kind))
      bad("kind is command, ai-sdk or hand");
    if (!["picture", "video", "answers"].includes(p.makes))
      bad("makes is picture, video or answers");
    if (p.kind === "command" && !Array.isArray(p.run))
      bad("run is a list: the program, then its arguments");
    if (p.kind === "ai-sdk" && !(p.package && p.model))
      bad("needs package and model");
    if (p.kind !== "hand" && !(p.price >= 0) && !(p.price_per_second >= 0))
      bad(
        "needs price or price_per_second in dollars; 0 for a local model or a paid plan",
      );
  }
  for (const use of ["picture", "video", "answers"]) {
    const name = all[use];
    if (name && all.providers?.[name]?.makes !== use)
      throw Error(`${use}: ${name} is not a provider that makes ${use}`);
  }
  return all;
}
export const price = (p, seconds) =>
  (p.price ?? 0) + (p.price_per_second ?? 0) * (seconds ?? 0);

/** Fills {name} in the arguments. A nested list repeats for each picture and vanishes without any. */
export function fill(run, values) {
  const put = (text, more = {}) =>
    text.replace(/\{(\w+)\}/g, (all, k) => {
      const v = { ...values, ...more }[k];
      if (v === undefined) throw Error(`nothing to put in ${all}`);
      return String(v);
    });
  return run.flatMap((a) =>
    typeof a === "string"
      ? [put(a)]
      : a.some((t) => t.includes("{picture}"))
        ? (values.pictures ?? []).flatMap((picture) =>
            a.map((t) => put(t, { picture })),
          )
        : a.some((t) => /\{(first|pictures)\}/.test(t)) && !values.first
          ? []
          : a.map((t) => put(t)),
  );
}

async function fetchTo(url, out) {
  if (!/^https:/.test(url)) throw Error("the result address is not https");
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw Error(`download failed with HTTP ${r.status}`);
  writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}

/** request: prompt, pictures, first, seconds, size, seed. Writes `out` or throws. */
export async function make(p, request, out) {
  const [w, h] = request.size;
  const divide = (a, b) => (b ? divide(b, a % b) : a);
  const g = divide(w, h);
  const values = {
    ...request,
    out,
    width: w,
    height: h,
    aspect: `${w / g}:${h / g}`,
    pictures: request.pictures?.map((v) => resolve(v)),
  };
  if (p.kind === "command") {
    const [program, ...args] = fill(p.run, values);
    const done = spawnSync(program, args, {
      encoding: "utf8",
      input: "",
      timeout: (p.minutes ?? 15) * 60_000,
      maxBuffer: 1 << 26,
    });
    if (done.error) throw Error(`${program}: ${done.error.message}`);
    if (done.status !== 0)
      throw Error(
        `${program} ended with ${done.status}: ${(done.stderr || done.stdout).trim().slice(-400)}`,
      );
    if (p.makes === "answers") return done.stdout;
    if (!existsSync(out)) {
      // Most tools print the address of the result, alone or inside JSON.
      const all = done.stdout.match(/https:\/\/[^\s"'<>\\]+/g) ?? [];
      const url =
        all
          .filter((u) =>
            (p.makes === "video"
              ? /\.(mp4|mov|webm)/i
              : /\.(png|jpe?g|webp)/i
            ).test(u),
          )
          .at(-1) ?? all.at(-1);
      if (!url) throw Error(`${program} wrote no file and printed no address`);
      await fetchTo(url, out);
    }
  } else {
    const need = createRequire(join(process.cwd(), "package.json"));
    const load = (n) => {
      try {
        return import(pathToFileURL(need.resolve(n)).href);
      } catch {
        throw Error(
          `${n} is not installed here; run npm install ai ${p.package}`,
        );
      }
    };
    const [ai, vendor] = [await load("ai"), await load(p.package)];
    const name =
      p.export ??
      p.package
        .split("/")
        .at(-1)
        .replace(/-(\w)/g, (_, c) => c.toUpperCase());
    const key = Object.keys(vendor).find(
      (k) => k.toLowerCase() === name.toLowerCase(),
    );
    const provider = vendor[key];
    if (!provider)
      throw Error(`${p.package} has no export ${name}; set export`);
    const method = p.makes === "video" ? "video" : "image";
    if (typeof provider[method] !== "function")
      throw Error(`${p.package} makes no ${p.makes}`);
    const shared = {
      aspectRatio: values.aspect,
      seed: request.seed,
      maxRetries: 0,
      providerOptions: p.options,
      abortSignal: AbortSignal.timeout((p.minutes ?? 15) * 60_000),
    };
    const bytes = (f) => readFileSync(f);
    if (p.makes === "video") {
      const { video } = await ai.experimental_generateVideo({
        ...shared,
        model: provider.video(p.model),
        prompt: request.prompt,
        duration: request.seconds,
        ...(request.first
          ? {
              frameImages: [
                { image: bytes(request.first), frameType: "first_frame" },
              ],
            }
          : {}),
      });
      writeFileSync(out, video.uint8Array);
    } else {
      const { image } = await ai.generateImage({
        ...shared,
        model: provider.image(p.model),
        prompt: request.pictures?.length
          ? { text: request.prompt, images: request.pictures.map(bytes) }
          : request.prompt,
      });
      writeFileSync(out, image.uint8Array);
    }
  }
  if (!statSync(out).size) throw Error("the result is empty");
}
