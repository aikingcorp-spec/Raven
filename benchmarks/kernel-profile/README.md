# What actually runs in Blood?

This is a boundary measurement, not a leaderboard. Raven uses FFmpeg/libav for video decoding, MP4 muxing and libx264 encoding. In the Blood build the dissolve calls a Blood primitive once per Y/U/V plane. A hard cut has no dissolve. A matching opaque final file alone does not prove which language performed the work, so this test checks the **actual C-ABI calls**, not just the backend name.

## Reproduce on Linux

Requirements: Python 3.9+, FFmpeg CLI with libx264, GNU-compatible C/C++ compiler and linker, and the same Raven source configured twice via **CMake Unix Makefiles** (Release). Use the same FFmpeg and optional library configuration for both, with only `RAV_BLOOD` different. Build the Blood backend using the repository's documented toolchain. No network is used by the profile harness. Run these commands from the repository root:

```bash
cmake -G 'Unix Makefiles' -S . -B build-portable -DCMAKE_BUILD_TYPE=Release -DRAV_BLOOD=OFF
cmake -G 'Unix Makefiles' -S . -B build-blood -DCMAKE_BUILD_TYPE=Release -DRAV_BLOOD=ON
cmake --build build-portable && cmake --build build-blood
python3 benchmarks/kernel-profile/freeze.py build-portable build-blood /tmp/rav-profile-bin
python3 benchmarks/kernel-profile/measure.py /tmp/rav-profile-bin /tmp/rav-profile-run --rounds 5
```

Use fresh output directories. The measured case sizes are 1280×720/24 fps: two animated test plates, 272 output frames, with no blend, a 120-frame blend or a 240-frame blend. To add the **real VNBot 554-frame edit**, prepare `purposeful.json` and its six video plates using [the product example](../../examples/vnbot-launch/README-transition.md). Pass `--product-plan /path/to/out/transitions/purposeful.json` to `measure.py`. Source media is not bundled here. Regenerating it with different codecs, fonts, renderer or browser builds may change raw video: by default each run compares paired outputs, not another machine's output hash.

## Read the results

- Each workload rotates through both regular binaries and a third **metered Blood** binary. It reuses the exact same compiled Raven object and original shared Blood library; GNU ld's `--wrap` only records the four public kernel calls and direct libav calls from that object. Original executables remain untouched. The independently observed plane calls, scalar YUV samples, decoded and encoded frames must agree with the application counters and the authored timeline.
- `--profile` on an uninstrumented executable reports wall time inside Raven's phases. The dissolve kernel time is **already in** transition time; do not add it again. The independent linker timings count synchronous time spent in each C-ABI call including waits on its worker pool, **not** all worker CPU. Process CPU and wall are reported separately; operations in different threads may overlap.
- `results.json` in the evidence directory contains every measured run and per-primitive timing. Verify compact summaries with `python3 benchmarks/kernel-profile/summary.py /tmp/rav-profile-run/results.json compact.json`. Every matched output must be **identical MP4 bytes** for a given plan; the first repetition also decodes and hashes every frame. No film file needs to be published to reproduce synthetic comparisons.
- To prove the option is opt-in and compare profiler overhead separately: use a fresh output directory with `--no-profile --direct-only`. Raw timing is hardware- and load-dependent. The exercise does **not** show that the entire stack is Blood, that it is intrinsically faster than C++, or that independently rebuilding FFmpeg produces identical containers. Different correct metadata (e.g. chroma siting) can legitimately change file hashes without changing raw YUV.

## Observed result (x86-64 Linux, 5 repetitions)

The [full per-repetition timings, compiler-object identities, input hashes and FFI/FFmpeg counts](results-linux.json) are included. Everything in a row produced identical MP4 bytes across all 15 renders. On the product film the decoded checksum matches the earlier 554-frame release despite a subsequently corrected chroma-location tag.

| Workload (output) | Real Blood plane calls | YUV samples processed | Blood blend median | Share of the render¹ | Whole run, fallback / Blood |
|---|---:|---:|---:|---:|---:|
| VNBot film, 554f / 12f dissolve | 36 | 16,588,800 | 6.2 ms | 0.28% | 2.54 / 2.35 s |
| 720p hard cut, 272f | 0 | 0 | 0 ms | 0% | 2.22 / 1.94 s |
| 720p 120f dissolve, 272f | 360 | 165,888,000 | 122.9 ms | 4.76% | 2.43 / 2.64 s |
| 720p 240f dissolve, 272f | 720 | 331,776,000 | 185.8 ms | 7.33% | 2.56 / 2.28 s |

¹ Median of within-run ratios on unwrapped Blood; whole-run figures are medians including process launch. The independent FFI wrapper verifies counts, not zero-cost timing. In the VNBot case submitting frames to the encoder and muxing consumed a median **1.87 seconds**; the Blood operation was a real but small part of the edit. The 120-frame test ran slower end-to-end with Blood, and the hard-cut timings move even with zero Blood work. **This does not establish a general whole-program speedup.** These measurements trace compose/dissolve only, not analyzing, mask tracking or drawing rectangles in other commands.

A separate [24-render control without profiling](results-linux-profile-off.json) verified that both binaries omitted the profile JSON and that all four output files and decoded pixel checksums still matched the profiled runs. It was a separate block under variable load, **not** a causal estimate of the profiler's overhead. The portable public measurement harness also reproduced all three synthetic results with its separately relinked meter.
