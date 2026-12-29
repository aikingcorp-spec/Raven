# Reuse-first editing experiment

## Run the bridge

Requires Node 24, Chrome, FFmpeg and ffprobe on Linux. Install the tested renderer and animation dependency outside the project.

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" hyperframes@0.10.81 gsap@3.14.2
export PATH="$deps/node_modules/.bin:$PATH"
bash tests/hyperframes.sh "$deps/node_modules/gsap/dist/gsap.min.js"
cp -r examples/hf examples/hf-job.json "$deps/"
cp "$deps/node_modules/gsap/dist/gsap.min.js" "$deps/hf/"
node tools/hyperframes.mjs "$deps/hf-job.json" result.mp4
```

Use trusted projects only. HTML executes code and can fetch external assets. This local experiment provides no sandbox. Do not expose it as a remote service. The job selects a project relative to the job file, draft or delivery quality, and 1–8 workers. The caller selects a new MP4 destination. Progress goes to stderr. Success emits JSON on stdout with the renderer wall time in milliseconds and probed stream metadata. The destination filesystem needs hard links.

## What to reuse

- [HyperFrames](https://github.com/heygen-com/hyperframes/tree/805304e79d619f880949bf9d41e0eb5991dd93bf) owns HTML timing, capture, audio and encoding. Keep the CLI boundary. The source snapshot has 9 examples, 213 blocks and 239 components. Review assets and fonts separately before redistributing. Use its launch and vertical guides to design the next two fixtures.
- Keep FFmpeg for cuts and muxing. Preserve Raven's existing motion analysis. Try [Vork](https://github.com/voyager-so/vork) sessions for repeated GPU previews and [Bloodshot](https://github.com/anomalyco/bloodshot) for compositing. Test [Bob](https://github.com/Bndrwe/bob) with one animated GLB before making any Rattle build a dependency.
- Start a maintained fork only for a measured limitation that configuration or an upstream patch cannot solve. Record the base SHA, licenses, patch delta, parity test and rebase owner. Keep each upstream independent.

## Product and model evaluation

[Descript](https://help.descript.com/getting-started/get-started-with-descript) connects transcript edits to cuts. [Runway](https://dev.runway.com/learn/edit-and-finish-video-api) offers generative edits via API. Test demand for replayable local edits with a product promo, a captioned interview and a vertical cutdown. Preserve source assets and let the editor approve a timestamped edit list before rendering. This bridge accepts prepared projects only.

Give each model identical assets, prompts and a constrained edit schema. Run three trials per brief. Record first-pass valid jobs, human corrections, cost, time to approved preview and final render time separately. Reject unknown assets and unsupported effects before execution. Model output must never select executables or host paths.

## First smoke measurements

Linux, two CPU equivalents, software graphics, one worker, draft, 640×360 at 30 fps for two seconds. The stock CLI and bridge produced identical decoded pixels across all 60 frames. With Chrome the bridge measured 11.876 s around the CLI process. Setting HYPERFRAMES_BROWSER_PATH to Chrome Headless Shell gave 6.852 s in a later run. Both logged screenshot capture. These are individual observations with uncontrolled cache and load, not a speedup claim.

Next alternate five runs of each browser on the same host with identical fonts and assets. Report median wall time, peak RSS, decoded frame parity and audio sync. Repeat on 1080p footage and a single-title revision before evaluating GPU capture or a fork.
