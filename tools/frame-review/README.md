# Frame review on a CPU

From the repository root, use a local build for the machine doing the review.

```sh
mkdir -p build
rustc --edition=2021 --test tools/frame-review/main.rs -o build/frame-review-test
build/frame-review-test
rustc --edition=2021 -O -C target-cpu=native tools/frame-review/main.rs -o build/frame-review
bash tools/frame-review/review.sh input.mp4 new-review-directory 24
```

Omit `-C target-cpu=native` for a binary that will move between CPU models. Use an optimized build in either case.

## Reproduction notes

Feed the same raw 320×180 RGB24 stream to each binary on stdin. Capture stdout as raw thumbnails and stderr as the TSV report. Compare both files with `cmp`. Keep decoding outside this measurement. Time direct MP4 review separately to include decode and scaling.

On an EPYC 9354P with a two-CPU quota, Rust 1.63, five interleaved runs on 2,616 thumbnails from the 14 taste examples gave these wall times, including file I/O on a warm filesystem.

| Scanner | Median | Range |
| --- | ---: | ---: |
| Previous loop, -O | 602 ms | 570–635 ms |
| Separate delta and early contrast exit, -O | 202 ms | 184–219 ms |
| Same change, -O and native CPU | 131 ms | 107–179 ms |

Both output files matched byte for byte across all three builds. These numbers exclude FFmpeg and image sheet encoding. The contrast shortcut helps most when a frame quickly spans 12 luminance levels. Near-flat frames still require a full contrast scan.
