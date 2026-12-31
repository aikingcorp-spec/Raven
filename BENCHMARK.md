# Raven benchmarks

## Recovery from third-party motion graphics

Use the unmodified HyperFrames producer outputs (HeyGen, revision below).
Only decoded video enters the detector. Source timelines are for scoring.
Download separately from the repository and run from the Raven root with `raven` on PATH or `RAVEN` set to the binary.

```bash
fixtures=$(mktemp -d)
base=https://media.githubusercontent.com/media/heygen-com/hyperframes/805304e79d619f880949bf9d41e0eb5991dd93bf/packages/producer/tests
for name in many-cuts d3-adapter; do
  curl -fsSL "$base/$name/output/output.mp4" -o "$fixtures/$name.mp4"
done
node tests/recovery.mjs "$fixtures"
```

The runner verifies Git LFS SHA-256 digests. In [Magic Cut](https://github.com/heygen-com/hyperframes/blob/805304e79d619f880949bf9d41e0eb5991dd93bf/packages/producer/tests/many-cuts/src/script.js), 13 held styles switch at 0.2 s intervals. Score the 12 changes at zero-based frames 6 through 72 in steps of 6, verified by consecutive decoded frames with FFmpeg passthrough timing. The animated outro is not a switch between holds. The continuous D3 chart is a negative control. Count exact matches once and flag extras, including false cuts and wipes.

The detector measures isolated luma changes between stable frames. It cannot identify fonts, text, layers or objects. Elapsed time includes process startup and decoding.

## Blind motion comparison

Give each author the same brief, fonts, renderer settings and local dependencies.
Freeze their first submissions before rendering. Compare silent 16:9 exports:

```sh
node tools/compare-motion.mjs first.mp4 second.mp4 review
```

Share only review/pair.mp4 and the brief with reviewers. A is left and B is
right. Rate intent, composition, typography, pacing and finish separately,
allowing ties. Note the timestamp of a visible reason for each preference.
Unblind with review/key.json after votes are recorded. Distinct thumbnail
counts are diagnostic only. They cannot measure artistic quality or jitter.
Use the original exports to check small details lost at half resolution.

Keep generation and rendering costs separate. A single run per model measures
a first attempt, not model reliability. Record missing usage data as unknown.

## Kinetic typography and HTML checks

Use Node 24 and FFmpeg with libx264. Run from the repository root:

```sh
(cd examples/kinetic && npm ci && node render.mjs --preview preview.mp4)
(cd examples/kinetic && node render.mjs output.mp4)
(cd film && npm ci)
PUPPETEER_EXECUTABLE_PATH=/path/to/chrome node film/check.mjs /path/to/index.html 30
```

For timing and layout review, --preview draws at 960×540 and 30 fps with a
faster encoding preset. It samples the same animation clock every other frame.
Use the full export to check typography and one-frame defects.

The standalone six-second example draws Inter Tight glyph paths directly to
a Skia canvas at 1080p60. It streams RGBA frames to FFmpeg without a browser.
The stylized wing is an experimental graphic for this clip.

The separate HTML check runs trusted, local, single-root GSAP projects only.
It seeks the paused timeline at the export frame rate and reports CSS blur
and large rounded borders for inspection. Exit 1 indicates findings or an
execution error. A finding can be intentional. This check cannot inspect
canvas pixels, pseudo-elements, or the result of video compression.

### Kinetic timing sample

Linux, two CPU equivalents, six seconds of animated type, three fresh Node
processes per mode. Wall time includes encoding and output finalization.
The full-export runs alternated baseline/new, new/baseline, baseline/new.
All six full exports matched byte for byte. The preview was measured separately.

| Mode | Seconds | Median |
| --- | --- | --- |
| 1080p60 before direct buffers (01890cf) | 21.759, 20.216, 16.714 | 20.216 |
| 1080p60 direct buffers (cc478d4) | 17.237, 17.077, 17.797 | 17.237 |
| 540p30 preview | 4.039, 1.977, 2.283 | 2.283 |

This small sample measures one composition on a shared machine. Preview
reduces resolution, frame rate and encoding effort. It is not a full-quality
speed comparison.

### Optional fast encoding

Run `node render.mjs --fast fast.mp4` in examples/kinetic for 1080p60 with
x264 veryfast at CRF 15. The default stays medium. In one sequential test,
medium took 20.861 s and veryfast took 15.993 s. The files measured
3,138,444 and 3,514,589 bytes respectively. FFmpeg reported SSIM 0.998900
between decoded outputs. This changes compression and trades file size for
speed. Contention can outweigh the improvement on shared CPUs.

## Real footage

[Interview recipe](examples/interview/README.md) renders two cutaways over
continuous speech with timed Vietnamese captions. Two local exports took
12.803 and 14.201 seconds for 20 seconds of 720p30 output. The integration test checks all four planned cut boundaries and the final duration to catch any extra footage.

| HyperFrames workflow | Evidence in Raven | Still unverified |
| --- | --- | --- |
| HTML authoring and rendering | Upstream CLI bridge and moving title test | Cross-platform and GPU parity |
| Reverse video | Hard cuts, simple wipes, isolated graphic changes | Editable text, segmentation and motion paths |
| Captioned interviews | Timed ASS captions and B-roll over original audio | Automatic transcription and speaker tracking |
| Agent-authored graphics | Local 16:9 comparison and style checks | General creative preference across briefs |
| Registry, slideshows, Figma and 3D | No parity claim | Import, editing and export tests |

Before the frame scan, motion-check reports inline SVG fragment references
that resolve to zero or multiple elements in the page. The check covers local
href links and url fragments in attributes. When instantiating a mascot more
than once, prefix IDs and their references together. External stylesheets,
computed CSS references and IDs created after the scan are outside this check.

### Direct capture of a seekable project

Install the dependencies with `npm ci` under film and set
PUPPETEER_EXECUTABLE_PATH to a local Chrome executable. Put FFmpeg and ffprobe
on PATH. Use only trusted local HTML. The browser executes project JavaScript.

```sh
node film/render.mjs project/index.html new.mp4 [effects.wav]
```

This path does not call the HyperFrames CLI. It expects a single 1920×1080
root with data-composition-id, data-width, data-height, data-duration and
optional integer data-fps (default 30). The page registers a paused timeline
under window.__timelines using the root ID. Only seek-driven graphics are
supported. Real-time video elements and page audio are not synchronized.
The optional external audio is padded or trimmed to the frame duration.

Raven seeks each frame in Chrome, streams PNGs to FFmpeg and checks frame
count, dimensions and audio duration before publishing a new output. The
veryfast CRF 15 encoder settings differ from the HyperFrames delivery preset.
Do not use the wall times as an equal-quality renderer comparison.

### Review motion before delivery

From the repository root with the direct renderer dependencies, FFmpeg and
Rust installed, use new output paths for each run:

```sh
mkdir -p build
cargo build --release --manifest-path engine/Cargo.toml
node film/render.mjs --review project/index.html review.mp4 effects.wav
engine/target/release/raven review review.mp4 selected --window 30
node film/render.mjs --inspect project/index.html selected/full selected/frames.tsv
```

Use a fixed-size 1920×1080 composition with an untransformed root. Review
scales it into a 640×360 viewport, preserving frame rate and optional audio.
Responsive layout and viewport units can differ. Chrome Headless Shell can use
BeginFrame. A browser without that method falls back to screenshots.

FFmpeg decodes every frame to 320×180 RGB. The Rust scanner keeps the frame
with the largest absolute RGB change in each window of 30 frames, including
the final partial window. Sheets show these in reading order. The TSV also
flags low luminance range (under 12) separately. Inspect replays the original
timeline and captures the union of these zero-based indices at 1080p.
An intentional solid wipe can be flat. Changes outside the selected frames,
audio issues and compression artifacts still require review of the export.

On one 13 s, 30 fps UI animation using two CPU equivalents, review internally
measured 8.427, 9.165 and 7.969 seconds. The outputs were byte-identical.
Decoding, scanning and making a sheet took 0.438, 0.461 and 0.684 seconds.
A 1080p delivery render previously took 42.468 seconds. This comparison is
between different resolutions and does not establish faster 1080p encoding.

### Incremental text revisions

Use a private cache directory for a trusted, deterministic, seekable local
composition. Preload all assets before frame zero. Keep system fonts and
environment fixed. Clear the cache after changing either. PNGs persist until
removed. This path still encodes the entire movie and audio.

```sh
node film/render.mjs --cache ./frames index.html first.mp4 sound.wav
echo '{"id":"caption","text":"New title","from":234,"to":333}' > edit.json
node film/render.mjs --cache ./frames --patch edit.json index.html revised.mp4 sound.wav
node film/render.mjs --patch edit.json index.html reference.mp4 sound.wav
```

Use a static, text-only HTML element. Frames are zero-based with an exclusive
end. The replacement follows each seek and must have no effects outside the
interval. Changes to local page files invalidate the whole cache. Add
`--review` to all commands for a separate 640×360 cache. Before a miss, Chrome
repaints up to half a second of preceding frames to reduce compositor drift.
Use a clean render when exact reproduction matters.

One 13 s, 30 fps motion composition with audio at 1920×1080 took 39.334 s
to populate the cache. Revising 99 frames took 19.253 s with 291 reused
(including 15 warmup repaints), versus 38.469 s for the same revision from
scratch. Cache size after revision was 142 MiB. FFmpeg SSIM averaged 0.999963
(minimum 0.999517) across 390 frames. Audio packet hashes matched. The MP4
files differed. These are single runs on one host, not a general speed guarantee.

## Rust engine, two CPUs, no GPU

Shared AMD EPYC 9354P host limited to two CPUs, other work running at the same time. Three interleaved rounds, wall time, median. The engine uses the reduced static FFmpeg 9.1 bundle. "Before" is the single-command script in examples/taste with a 2018 FFmpeg build. That script also decodes each result once to count frames, and the looks and titles are similar and not identical, so compare workflows rather than encoders.

| Work | Seconds in each round | Median |
|---|---|---:|
| 14 edits of real footage at 540p, before | 67.0, 65.1, 65.1 | 65.1 |
| The same 14 jobs, empty cache | 58.7, 46.9, 68.6 | 58.7 |
| The same 14 jobs as 360p drafts, empty cache | 36.2, 21.4, 25.1 | 25.1 |
| The same 14 jobs again, all cached | 7.3, 1.8, 3.5 | 3.5 |
| One title changed in one job | 1.8, 2.1, 1.6 | 1.8 |
| 60 s interview, 1080p30, 20 captions, empty cache | 43.9, 51.7, 48.7 | 48.7 |
| The same interview, one caption changed | 6.1, 8.0, 5.8 | 6.1 |

The largest FFmpeg process used 219 MB in the interview. A newer FFmpeg alone did not help: the unchanged script took a median 67.8 s with the 2018 build and 82.3 s with 8.1 in a separate comparison.

120 random jobs with one edit each (`engine/fuzz.mjs`, seed 2026) gave cached results identical to clean renders, byte for byte. They re-encoded 198 of 519 segments.

A 13 s browser scene at 1080p30 (`film/render.mjs`) went from a median 37.2 s to 27.0 s in three rounds. The change combines uncapped Chrome frame rate, a CDP pipe, two browser pages and a faster x264 preset. The file grew from 2.1 to 8.6 MB. The second page starts only with 1 GB of free memory.

## Four models editing with the skill

One attempt each, same brief, same assets, medium or default effort. Scores come from one reviewer model that saw anonymous files, out of 50 per video.

| Model | Vertical ad | Interview | Total | Minutes |
|---|---:|---:|---:|---:|
| Gemini Hydrogen | 48 | 44 | 92 | 12 |
| GPT-6.1 Terra | 42 | 46 | 88 | 3 |
| Claude Haiku 5.5 | 41 | 41 | 82 | 8 |
| GPT-6 Luna | 33 | 27 | 60 | 9 |

Every model produced valid jobs. Luna replaced the logo with text after an engine defect blanked the final frame and the review sheets missed the settled logo, so part of its lower score is the tool's fault. Both are fixed. Files were rendered again with the fix before scoring. Review the videos before trusting a difference of a few points.

## Motion films from one reference

Five models received a reference film, a product fact sheet, brand files, a brief with seven required points, and `film`. No templates. One attempt each. One reviewer model scored anonymous files out of 90; sound was measured, not heard. The two anchors answered other briefs and were scored on craft only. The second anchor was made by Claude Opus 5.6 over three rounds, the last two after a critique by the same reviewer model.

| Film | Score | Model minutes | Seconds with almost no movement | Seconds mostly near black |
|---|---:|---:|---:|---:|
| Reference | 80 | | 0 | 0 |
| Opus anchor, three rounds | 80 | | 0 | 0 |
| Gemini Neon | 68 | 19 | 5.6 | 10.6 |
| Gemini Hydrogen | 52 | 17 | 7.0 | 16.2 |
| GPT-6.1 Terra | 51 | 6 | 13.4 | 0 |
| Claude Haiku 5.5 | 41 | 7 | 11.6 | 0 |
| GPT-6 Luna | 37 | 19 | 15.6 | 32.0 |

`film study` reports the last two columns for any draft. They are warnings: a held approval card or closing title can be still on purpose. Full HD exports with motion blur took 3 to 7 minutes on two free CPUs.

## The same story from a script

Three models that scored lowest when they drew a film themselves wrote a script for the same story instead. One reviewer model scored old and new films together without knowing which was which, out of 90. Sound was measured, not heard.

| Model | Drew the film | Wrote a script |
|---|---:|---:|
| Claude Haiku 5.5 | 33 | 61 |
| GPT-6 Luna | 31 | 60 |
| GPT-6.1 Terra | 50 | 56 |

In the same round the best hand-drawn film (Gemini Neon) scored 71 and the reference 82. Scores differ a few points between rounds. The reviewer noticed that the three scripted films look alike. Light now varies with the script, there is a second closing scene, and an approval can show the exact message; these changes came after the scores.

A 36.7 s film at 1080p30 with motion blur took 4 min 8 s on two CPUs without a GPU, down from 7 min 42 s for the first version of the same script.

## How small may the model be

Nine films about four real products of one company, one attempt each, low reasoning, same skill, same open brief (20 seconds, music, "make it great"), no template. The skill and tools changed between rounds: round 2 added `film review`, which names still stretches, tiny type and empty frames; round 3 added three ways to build a film and made `film final` refuse a slide show. Measured with `film review`; the last column is what a careful look at a sheet of 30 frames said, not blind.

| Round | Model | Film | In motion | Pictures | Longest picture | Verdict |
|---|---|---|---:|---:|---:|---|
| 1 | GPT-6.2 Sol | inbox | 23 % | 6 | 5.3 s | slides |
| 1 | GPT-6.2 Sol | morning | 21 % | 4 | 6.9 s | slides |
| 2 | GPT-6.2 Sol | morning | 24 % | 5 | 6.2 s | slides |
| 2 | GPT-6.2 Sol | code review | 63 % | 7 | 6.3 s | slides with a drift |
| 3 | GPT-6.2 Sol | code review | 54 % | 10 | 3.4 s | lively slides |
| 3 | GPT-6.2 Sol | topics | 79 % | 6 | 6.8 s | slides, passed with `--as-is` |
| 1 | Claude Sonnet 5.6 | morning | 67 % | 10 | 2.5 s | a film: the day grows along a branch |
| 1 | Claude Sonnet 5.6 | inbox | page elements | | | a film: a leaf sorts the letters |
| 2 | Claude Sonnet 5.6 | code review | 87 % | 11 | 4.0 s | a film: five letters bounce off a closed address |
| 2 | Claude Sonnet 5.6 | topics | 81 % | 9 | 2.4 s | a film: only news grows a leaf |

The tools moved Sol from still slides to moving slides. They did not give it an idea. Motion can be measured, an idea cannot: the topics film of Sol moves almost as much as that of Sonnet.

## Frames in Blood

Canvas films average several moments of a frame, turn them into YUV 4:2:0 and add a trace of noise against banding. These loops moved from JavaScript and FFmpeg into the Blood kernels in `paint/`. Two films of 9 seconds, 1080p30 with motion blur, two CPUs of a shared AMD EPYC 9354P with other work running, three interleaved rounds, median CPU seconds (user and system):

| Film | 0.7.0 | With the kernels |
|---|---:|---:|
| One | 45.3 | 39.4 |
| Two | 50.6 | 43.6 |

That is 13 to 14 % less. Wall times are left out because the host was busy. Most of what remains is Skia drawing the picture and x264.
