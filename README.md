# Raven

Linux-first experiment in recovering editable motion from finished videos. One C++20 CLI links FFmpeg directly. It samples decoded YUV planes to infer solid horizontal wipes and isolated luminance cuts, serializes the animation, and paints measured keyframes or animated rectangles into a target video. CPU only. No browser, Python runtime, model server or intermediate PNG sequence.

## Build and test

Debian / Ubuntu

```sh
sudo apt-get install g++ cmake make ffmpeg libavcodec-dev libavformat-dev libavutil-dev nlohmann-json3-dev
bash tests/smoke.sh
```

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

Windows and macOS are CI targets pending verification. The Linux test includes a 90-frame synthetic video, AAC payload comparison, both wipe directions, an isolated cut and an invalid time check. The executable needs a shared FFmpeg build with libx264. Check the licensing of your chosen FFmpeg and encoder build before redistributing binaries.

## Use

Run in a fresh directory for output files. Existing outputs are refused.

```sh
build/rav analyze reference.mp4 timeline.json
build/rav transfer timeline.json new.json 1 120 2 255
build/rav render target.mp4 new.json final.mp4
build/rav analyze final.mp4 check.json
```

The transfer command takes zero-based wipe index and destination frame pairs. Each destination anchors the first fully covered frame. The example uses transitions two and three from a reference with at least three transitions. For a quick test use examples/vnbot.json in place of timeline.json and any 30 fps compatible input at least 9 s long. Render examples/transfer.json for a custom color and an animated progress line. Use examples/recolor.json on the 18 s VNBot clip to overlay violet wipes.

The source media remains external. Keyframes store frame, coverage fraction and edge (left=true means fill from the left). color_yuv is an 8-bit triple in the destination's YUV space. Rects interpolate normalized [x,y,width,height] with cubic ease-out, from start through end inclusive. The renderer draws wipes in order then rectangles. Cut candidates are informational. The CLI does not regenerate visible text, mascots or occluded pixels. Recoloring overlays a measured area, so a thin border may remain. Empty out-of-range sections simply have no effect. An encode failure can leave an incomplete file.

## Scope

Use trusted local CFR inputs of constant even size, 8-bit yuv420p and first audio track AAC or no audio. Output is H.264 MP4, veryfast CRF 18. No subtitles, chapter or orientation metadata preservation. Match input and project fps. The analyzer samples up to 240 columns by 36 rows per frame and stores column summaries for the duration of the clip. Designed for short clips. Analysis and export are separate passes. There is no full-resolution layer solver. Similar colored backgrounds can skew the edge, and plain flashes, dissolves, vertical wipes or wipes without a fully covered frame can be missed.

## Engineering direction

1. Add held-out labeled clips covering different widths, fps, backgrounds and negative examples. Score edge error and timing separately.
2. Recover independent moving regions via feature tracking, robust transforms and curve fitting. Add confidence and a retained-footage fallback for ambiguous regions.
3. Evaluate ThorVG for vector, SVG and Lottie overlays, then profile frame copies and pixel conversion before adding GPU backends. Evaluate Highway for portable SIMD only if measured kernels dominate.
4. Keep Blood or Rattle benchmark experiments isolated until a measured kernel improves throughput at equal accuracy and all target builds pass.

References: [FFmpeg](https://ffmpeg.org/doxygen/7.1/group__lavc__encdec.html), [ThorVG](https://github.com/thorvg/thorvg), [Highway](https://github.com/google/highway). Only FFmpeg and nlohmann/json are dependencies of this prototype.
