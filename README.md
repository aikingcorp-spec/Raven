# Raven

[Native edit/inspection workflow](docs/EDITING.md) · [Machine-readable schema](schemas/edit-v1.json) · [Agent skill](skills/raven/SKILL.md) · [Measured tracking benchmark](benchmarks/results/track-linux.json)

[Reproducible engineering evidence](docs/PROOF.md) · [Current source-to-replacement editing contract](docs/EDITING.md)

**Raven is a local video workbench for coding agents.** Give it an authorized reference and replacement assets. It can find shot boundaries, measure supported transitions and component motion, create and validate an editable timeline, and render an MP4. No API key or paid video model is required. It **does not** reconstruct arbitrary videos or claim to match HyperFrames across its feature set.

- **Analyze:** `rav inspect` returns frame times, cuts, uncertain review windows and a contact sheet. See [what it misses](docs/INSPECT.md).
- **Measure and author:** follow a marked or unmarked component; use [authorized source plates](docs/FIT_TRANSITION.md) to fit a supported wipe or dissolve. Supply [editable vectors, captions or SVG paths](docs/VECTOR_ASSET.md). Graphics can [rotate around an authored pivot](docs/ROTATE.md).
- **Edit:** [normalize mismatched camera/phone sources](docs/PREPARE.md) into new silent working plates, then trim, reorder, transition and composite on one timeline. Matching AAC input can instead use the direct source-audio editing path. The normalizer is an optional build capability; inspect `rav capabilities`.
- **Use with an agent:** [install the CLI and skill](docs/agent-integration.md), check the local binary with the included doctor, save the JSON plan and inspect the rendered result. The native commands run in-process with FFmpeg; optional research/installer scripts use Python, some call a local FFmpeg CLI. No model provider is integrated into the core.

## Native editing path (0.2)

Inspect hard cuts vs flashes, recover a colored component’s motion, reorder clips and keyframe product artwork. `rav compose` performs a single final picture encode, with mute or explicit source audio. Existing wipe commands stay compatible. Feed a frozen reference, proposed JSON and reviewable evidence to your agent; this does **not** reconstruct arbitrary original design layers or claim HyperFrames parity. See the [worked schema](docs/EDITING.md), [inspection evidence and limitations](docs/INSPECT.md) and [clean agent install](docs/agent-integration.md). For small lettering or logos set `sampling: "quality"` per layer to area-filter downscales, or use `rav stamp ... --quality`. Default nearest sampling remains suitable for pixel art. [Rebuild the 24-second VNBot product video](examples/vnbot-launch/) from the pinned public components and a six-clip native edit.

[Rebuild the alternative cut](examples/vnbot-launch/README-transition.md): two intentional overlaps across the same six real product plates, with a new 554-frame output and decoded-pixel verification. Raven supports horizontal/vertical wipes and dissolves between actual clips, then reapplies artwork on the final output clock. [Transition details](docs/EDITING.md#transitions-between-two-real-clips).

Native overlays: place PNGs directly, import a supported [solid SVG path](docs/VECTOR_PATH.md), or author editable [vector shapes + Unicode captions](docs/VECTOR_ASSET.md). Given an authorized source frame, [recover an editable flat callout](docs/CALLOUT.md) with a known label/font or no text. This is a measured fit, not an inferred design system. Use `rav capabilities` to check exactly which features this binary provides.

Reference transitions: [measure a supported wipe/dissolve on authorized footage and transfer its duration, direction and easing to another edit](docs/FIT_TRANSITION.md). Transfer refuses unsupported or ambiguous cases; one matching frame is not enough.

## Build and test

Debian / Ubuntu

```sh
sudo apt-get install g++ cmake make ffmpeg libavcodec-dev libavformat-dev libavutil-dev libswscale-dev nlohmann-json3-dev
bash tests/smoke.sh
```

For native text, also install the FreeType and HarfBuzz development packages (Debian: `libfreetype-dev libharfbuzz-dev`). Configure `-DRAV_TEXT_BACKEND=ON` to require shaping, `OFF` for shapes-only; default AUTO enables it when both libraries are found. No font assets are bundled.

macOS with Xcode command line tools

```sh
brew install cmake ffmpeg nlohmann-json
CMAKE_PREFIX_PATH="$(brew --prefix ffmpeg):$(brew --prefix nlohmann-json)" bash tests/smoke.sh
```

Windows from MSYS2 UCRT64

```sh
pacman -S --needed mingw-w64-ucrt-x86_64-{gcc,cmake,ninja,ffmpeg,nlohmann-json}
bash tests/smoke.sh
```

Windows (MSYS2 UCRT64), macOS, Ubuntu and the Linux Blood build [all passed hosted CI on cc17319](https://github.com/tonynak04-source/Raven/actions/runs/52373696790). That identifies a particular commit, not every optional feature or a guarantee about later code. Check the jobs on the SHA you install. The Linux test includes a 90-frame synthetic video, AAC payload comparison, both wipe directions, an isolated cut and an invalid time check. The executable needs a shared FFmpeg build with libx264. Check the licensing of your chosen FFmpeg and encoder build before redistributing binaries.

## Use

Run in a fresh directory for output files. Existing outputs are refused.

```sh
build/rav analyze reference.mp4 timeline.json
build/rav transfer timeline.json new.json 1 120 2 255
build/rav render target.mp4 new.json final.mp4
build/rav analyze final.mp4 check.json
```

The transfer command takes zero-based wipe index and destination frame pairs. Each destination anchors the first fully covered frame. The example uses transitions two and three from a reference with at least three transitions. For a quick test use examples/vnbot.json in place of timeline.json and any 30 fps compatible input at least 9 s long. Render examples/transfer.json for a custom color and an animated progress line. Use examples/recolor.json on the 18 s VNBot clip to overlay violet wipes.

The source media remains external. Keyframes store frame, coverage fraction and edge (left=true means fill from the left). color_yuv is an 8-bit triple in the destination's YUV space. Rects interpolate normalized [x,y,width,height] with cubic ease-out, from start through end inclusive. The renderer draws wipes in order then rectangles. Cut candidates are informational. The legacy analyze command does not reconstruct visible text, mascots or occluded pixels. Recoloring overlays a measured area, so a thin border may remain. Empty out-of-range sections in legacy wipe edits simply have no effect. Native edits and JSON outputs are staged; existing terminal output paths are never deliberately overwritten.

## Scope

For rendering, use trusted local CFR inputs of constant even size, 8-bit yuv420p. Legacy renders and stamps pass through the FFmpeg-selected audio stream if AAC (or accept no audio); other tracks are not preserved. Source A/V offsets are applied at mux precision, not rounded to a full video frame. For progressive delivery, append `--faststart`. Compose is **muted by default**; set `"audio":"source"` for [verified AAC-LC trims and crossfades](docs/EDITING.md#source-audio-in-a-multi-clip-edit) on supported media. Delivery output is H.264 MP4, veryfast CRF 18. `rav compose … --encode preview` is a separate faster, lower-fidelity layout draft; never judge final small type from it. No subtitle or chapter preservation. Rotated/mirrored inputs are refused for rendering; normalize them first. Mixed sample aspect ratios are rejected. The inspector can analyze VFR and other native pixel formats, subject to documented limits. Match input and project fps. The analyzer samples up to 240 columns by 36 rows per frame and stores column summaries for the duration of the clip. Designed for short clips. Analysis and export are separate passes. There is no full-resolution layer solver. Similar colored backgrounds can skew the edge, and plain flashes, dissolves, vertical wipes or wipes without a fully covered frame can be missed.

## Engineering direction

1. Add held-out labeled clips covering different widths, fps, backgrounds and negative examples. Score edge error and timing separately.
2. Recover independent moving regions via feature tracking, robust transforms and curve fitting. Add confidence and a retained-footage fallback for ambiguous regions.
3. Evaluate ThorVG for vector, SVG and Lottie overlays, then profile frame copies and pixel conversion before adding GPU backends. Evaluate Highway for portable SIMD only if measured kernels dominate.
4. Keep Blood or Rattle benchmark experiments isolated until a measured kernel improves throughput at equal accuracy and all target builds pass.

References: [FFmpeg](https://ffmpeg.org/doxygen/7.1/group__lavc__encdec.html), [ThorVG](https://github.com/thorvg/thorvg), [Highway](https://github.com/google/highway). FFmpeg and nlohmann/json are core dependencies. Native shape drawing needs no extra dependency; optional UTF-8 caption shaping uses FreeType + HarfBuzz.

## Blood experiment on Linux

Install Blood v0.0.25 from the official anomalyco/blood release and use Clang 19 with the Linux dependencies above. Keep the compiler and its bundled std-store together. Set BLOOD_CC to your Clang executable if it is not on PATH. Run from the repository root.

```sh
cmake -S . -B build-blood -DCMAKE_BUILD_TYPE=Release -DRAV_BLOOD=ON
cmake --build build-blood
build-blood/rav analyze VNBot-Brand-Motion.mp4 recovered.json
build-blood/rav render VNBot-Brand-Motion.mp4 examples/recolor.json edited.mp4
bash tests/compare.sh VNBot-Brand-Motion.mp4
```

The comparison requires both build/rav and build-blood/rav. It alternates execution order and checks the complete JSON and encoded MP4 byte for byte in each round. The reference video is external. For a self-contained input, generate one with the ffmpeg command from tests/smoke.sh and use the 30 fps file as the argument.

The experimental Linux build uses Blood for plane sampling, column statistics and solid rectangle fills on decoded YUV buffers, through a generated C header and a shared library. Frames stay in process. Column samples are copied to small work buffers. C++ handles timeline logic, cut and wipe inference, CLI, JSON and codec coordination. FFmpeg handles codecs and muxing. The selftest exercises generic C++ detection logic. The end-to-end comparison specifically exercises the Blood code path. No Rattle toolchain is required. This is a research build for trusted test inputs.

See [what the Blood backend actually executes](benchmarks/kernel-profile/) for independently instrumented call counts, paired renders, and limits.
