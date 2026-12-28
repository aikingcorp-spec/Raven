# Turn a dense motion track into editable keyframes

```sh
rav simplify reference.track.json sparse.track.json 0.75 0.01
rav validate sparse.track.json
```

This asks for **no more than 0.75 source pixels** on each of the left/top/right/bottom box edges and **0.01 opacity** difference at every visible integer video frame, compared with the input track. It is not a bound against what the camera really saw. The input must state `source_size: [width, height]` in pixels. Angles/corners aren't silently fitted. Using the track on a larger output canvas scales the error.

- Segments and gaps remain separate, including single-frame detections. Transparent visible frames are not turned into absent gaps.
- Dense geometry is approximated using a streaming five-coordinate slope corridor. A candidate chord must satisfy all preceding per-frame edge and opacity bounds. If it cannot, the most recent feasible endpoint becomes a key.
- The source's actual linear, hold or smoothstep interpolation is evaluated at frame time, not just at its stored keys. The outgoing candidate chords are linear. An input segment is kept unchanged if replacing it would add keys, or if verifying the numerical output would exceed the bound. Zero/zero returns the original segment geometry and easing.
- The process visits O(visible frames), not O(video frames inside absent gaps). No recursive scan of every key against every other key. Verification is exhaustive for the integer-frame render semantics.
- Existing exact measurement keyframes may retain `confidence` and `evidence`. New intermediate keys are interpolated controls, **not** measurements; Raven does not manufacture evidence for them. Source measurement totals appear under `simplification.source_summary`; do not count the remaining sparse keys as the number of originally measured frames.
- Reported `max_edge_error_px` and `max_opacity_error` are *observed bounds* for this output. Error in reconstructed source video pixels depends on image content, compositing and codec. Identical geometry yields identical raster positions, but a subpixel difference can move a crisp edge by a whole pixel after rounding.
- Simpler files can have larger total JSON bytes on a tiny path: diagnostics cost a fixed number of bytes. Compactor is geometry-preserving, not a general-purpose file compressor.

To rerun independent sampling, gap/easing/opacity cases and decoded-pixel equality on an actual H.264 render:
```sh
python3 tests/simplify.py ./build/rav --keep /tmp/raven-simplify-test
```

## What the bound buys

For initial editorial work try **0.75 source pixels / 0.01 opacity**, not as a perceptual guarantee. For a crisp logo/UI outline compare real frames, then reduce tolerance or retain the input when exactness matters.

- Smooth 300-key synthetic move: 25 keys, compact JSON 43,843→4,211 bytes; observed maximum 0.734 px edge and 0.005983 opacity.
- Constant gapped witness: 29→4 keys, all 32 decoded rendered YUV frames were byte-identical (SHA-256 `95784c3f81c04e65a294101789bf4025922a7aba23b538d6864dde26bc7f2ff0`).
- Actual unmarked VNBot B component: **127→106 keys**, compact JSON 43,153→36,564 bytes (15.3% fewer); max edge deviation 0.701 px on the native 640×360 canvas. In separate H.264 renders with the same transparent/opaque calibration decal, 29/144 decoded frames were identical. Mean absolute YUV code difference 0.364/255; 0.625% of samples differed by >4; **worst individual sample difference: 166**. No universal 10× compression or byte-identical visual output.
- Byte comparisons use identical minified serialization. Raven's pretty JSON output can be larger than a minified source.
