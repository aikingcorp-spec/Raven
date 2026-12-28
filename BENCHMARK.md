# Linux CPU smoke benchmark

Debian 13 x86-64, AMD EPYC 9V74 shared environment, GCC 14.2 Release, FFmpeg 7.1.6, 4 decoder and 4 encoder threads. VNBot-Brand-Motion.mp4, 1920x1080 at 30 fps, 540 frames, H.264/AAC. Wall time measured around individual CLI processes. Three runs of each command using fresh output names. Results are workload-specific and affected by system load.

| Operation | Seconds | Median | Peak RSS across runs |
|---|---|---|---|
| analyze reference.mp4 project.json | 1.919, 1.256, 1.543 | 1.543 s | 56,932 KiB |
| render reference.mp4 examples/recolor.json out.mp4 | 6.676, 6.049, 3.826 | 6.049 s | 319,428 KiB |

The first command measures sparse analysis of all frames. The second decodes existing footage, overlays color, encodes H.264 and remuxes AAC. It is not equivalent to generating a composition from source. Peak RSS is the cumulative child maximum reported after each group. Timing excludes build, manual project editing and QA.

Five wipes in the known source between six scenes. Detected full-coverage intervals, inclusive, were 88–90, 201, 303, 394, 463–464. This tests event count and approximate timing on one known clip. The detector was developed with access to the reference, so this is not a blind evaluation.

Transferred indices 1 and 2 onto a second 360-frame VNBot clip. Reanalysis recovered full frames 120 and 255 as requested. The independent smoke test uses FFmpeg testsrc2 and recovers frames 30 and 60. Both source and edited 18 s clips have 540 frames and matching AAC packet payload hashes.
