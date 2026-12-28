# Which x264 preset should an editing agent request?

The benchmark varies **only** the x264 speed preset at CRF 18 and four encoder threads. It compares the actual native Raven editing path to a separate FFmpeg CLI pass with identical input pixels. It never changes the installed engine, uses real pre-encode image data rather than an already-lossy export as the visual reference, and includes no downloaded music, customer content or paid services.

## Reproduce

Requires Linux, CMake Unix Makefiles native C++ build, GNU-compatible compiler/linker, FFmpeg CLI (libx264 and SSIM), Python ≥3.9 and NumPy. Use fresh output directories and enough local disk for raw YUV (about 2 GB for these captures). Keep raw media out of Git.

~~~sh
B=benchmarks/encode-profiles
python3 "$B/check_metrics.py"
python3 "$B/probe.py" build-portable /work/preset-probe
python3 "$B/capture.py" build-portable /path/to/purposeful.json /work/scene
python3 "$B/capture.py" build-portable /path/to/actual-VNBot-app/edit.json /work/app
python3 "$B/capture.py" build-portable /path/to/120.json /work/motion
python3 "$B/run.py" /work/preset-probe/rav-preset-probe /work/study --rounds 4 \
  --case scene /work/scene /path/to/purposeful.json \
  --case app /work/app /path/to/actual-VNBot-app/edit.json \
  --case motion /work/motion /path/to/120.json
python3 "$B/quality.py" /work/study --case scene /work/scene --case app /work/app --case motion /work/motion
python3 "$B/summarize.py" /work/study results.json
~~~

*scene* is the 554-frame, 1280×720 VNBot launch reel and its six plates ([example](../../examples/vnbot-launch/README-transition.md)). *app* is the 506-frame portrait VNBot UI at 960×1200 with a quote, approval card and real interface text. Use an authorized local input for redistributing any example. *motion* is the 272-frame 1280×720 moving test chart, not natural camera footage: generate the paired plates and 120-frame dissolve timeline using [the synthetic generator](../kernel-profile/measure.py). For a stand-alone, smaller run, supply just one capture and EDL through one --case option. Names other than *scene* or *app* do not use these content-specific regions of interest.

### What is measured

- The capture wrapper copies only the visible Y/U/V planes actually accepted by libx264. No stride padding or MP4 packets go into the reference. Original Raven output in the capture is hashed as a default regression target.
- A separate linked native probe uses the same Raven object; when libx264 is opened the only replacement is its preset. Unchanged *veryfast* must reproduce the original MP4 **exactly** for every input and repetition. Native wall includes source reading, decoding, edits, encoding and MP4. The smaller native submit-encode/mux timer includes codec waits, not total CPU consumed by background workers.
- A second path uses FFmpeg CLI reading that exact raw image buffer, without recompositing it. The raw input and output explicitly carry the original matrix, range and chroma siting. Setting the output tags alone can trigger a hidden pixel conversion. Encoded containers may differ, but the comparison only qualifies if the decoded pictures match bit for bit across both routes.
- Four repetitions rotate preset order; each route has its own timings and sizes. Encoded outputs must be deterministic within each route/preset. Untimed quality comparison decodes every frame (not just keyframes), computes separate Y/U/V PSNR, structural similarity, fifth-percentile frame quality, then scores high-gradient edges within rectangles of real text/controls selected from the source before comparing the encodes. Edge error is a proxy, **not** a guarantee of readability on a particular phone or an OCR test. A known-answer test checks exact and deliberately perturbed lossless frames.

## Observed, not promised

[96 counterbalanced runs and all 24 decoded quality records](results-linux.json). Native four-run medians on one shared Linux host, presets at identical CRF 18. Entries: **ultrafast / veryfast (default) / faster / medium**.

| Input | Wall seconds | MP4 size, decimal MB | luma PSNR, dB |
|---|---|---|---|
| 554f product (1280×720) | 2.01 / 3.23 / 4.57 / 6.32 | 10.83 / 2.40 / 2.57 / 2.75 | 53.52 / 48.41 / 49.98 / 50.71 |
| 506f live app UI (960×1200) | 4.05 / 5.51 / 6.28 / 6.94 | 6.44 / 1.96 / 1.97 / 1.98 | 56.81 / 48.79 / 50.78 / 51.75 |
| 272f moving chart (1280×720) | 1.27 / 2.88 / 3.84 / 7.09 | 13.32 / 5.65 / 5.99 / 6.18 | 54.79 / 48.10 / 49.65 / 49.61 |

A fixed CRF did **not** give fixed fidelity or fixed bitrate across x264 presets. Ultrafast CRF18 is a poor default here: it stored 4.51× the launch bytes for most of a second saved per three seconds of rendering. On the chart, medium was much slower than faster but not better on the reported luma metric. No general preset or product-wide throughput claim follows from this sample.

### Separate time-and-layout preview

[32 additional native renders](results-preview-linux.json) compare standard veryfast/18 to three preregistered ultrafast choices (CRF 24, 28, 32). Choose solely by nearest **file size on the six-plate launch reel**; score fidelity and evaluate the independent motion corpus after choosing. Result: **ultrafast CRF32**. This is **not** a substitute for the standard master.

| Input | Standard → preview wall | Standard → preview bytes | luma PSNR | UI p95 absolute luma error |
|---|---|---|---|---|
| Product | 3.40 → 1.96s | 2,398,771 → 2,368,991 | 48.41 → 43.09dB | 7 → 10 |
| Moving chart | 2.83 → 1.12s | 5,646,176 → 4,367,414 | 48.10 → 42.71dB | n/a |

All published trials keep dimensions, timestamps and edits fixed. No downscaled-video option is implied. In the independent [production-binary cross-check](results-production-preview.json), all decoded pixels of both presets on the launch and chart matched the earlier probe and both default MP4 hashes were unchanged. To assess fine text use a one-to-one *crop from the standard export*, not a compressed draft thumbnail:

~~~sh
rav compose edit.json standard.mp4
rav compose edit.json draft.mp4 --encode preview
rav frame standard.mp4 215 text.png --crop-px 645 303 467 224
python3 benchmarks/encode-profiles/preview-bracket.py /work/preset-probe/rav-preset-probe /work/preview \
  --case scene /work/scene /path/to/purposeful.json \
  --case motion /work/motion /path/to/120.json --rounds 4
~~~

The named experimental product crop showed the message content still readable, but quieter background detail and weaker fine input-control edges in the draft. This is one spot check, not a whole-reel/phone readability claim. Linux timings varied between trials; inspect individual repetitions in the JSON, and run the experiment on your own workload.
