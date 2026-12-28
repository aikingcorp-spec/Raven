# Follow a component in ordinary video

`rav follow` takes a user- or agent-selected rectangle on a **real, unmarked** frame. The result is an editable sequence of measured rectangles, including gaps for nonmatches. No mask, fixed target colour, browser DOM, AI provider or account is required. It is a native CPU appearance tracker, not semantic object recognition.

```sh
# Example: in reference.mp4, the card begins at (10%, 30%), occupies 30% x 26%.
# FRAME is zero-based; X,Y are the top-left, not the centre.
rav follow reference.mp4 card.track.json 0 0.10 0.30 0.30 0.26
rav validate card.track.json
```

Supply an axis-aligned, fully visible initial rectangle around **the component**, not around its shadow, surrounding devices, or an entire window when you want one button. A crop with separately identifiable text, icons or edges is preferable to a blank surface. Initial rectangle must span 8×8 internal samples (e.g. ≥16×16 source pixels at 1280×720). Forward only: frames before the seed remain untracked. Output uses **source-normalized** XYWH; full object extents can move outside the viewport. A negative origin is meaningful and must not be clamped before computing source texture coordinates. Check the existing CLI help and `docs/EDITING.md` for stamping/composition.

## How it measures

1. Decode fixed-rate, fixed-size, even-dimension 8-bit YUV420p frames via the engine's shared FFmpeg reader. Use luma normally. For a near-isoluminant seed, select Cb or Cr only when its spatial variation substantially exceeds luma. The chosen `signal_plane` is frozen. A lightweight plane and summed-area table cap the longer analysis dimension at 768 samples. No image-sequence temporary files.
2. Sample a coarse 5×5 and fine 12×12 appearance descriptor. Match centred luminance, edge direction and moderate contrast change. An exterior band can support a changing surface; it cannot alone validate an impostor.
3. Search a bounded translation/scale neighbourhood; refine distinct candidates. Keep one immutable reference and one recent trusted appearance rather than continuously replacing the only reference. A low-scoring or ambiguous match closes the current segment.
4. Local feature patches on the most recent accepted frame give a second position/scale estimate. Robustly fit a similarity motion from pairs, reject outliers and refine with an affine transform only if feature positions sufficiently span two dimensions. Use the stable seed to counter accumulated relative-motion drift.
5. Following a miss, test a wider field and bounded scale family. The wide search is sparse/periodic while absent; large displacement or occlusion may yield a delayed or missed reappearance. No keys are invented to bridge gaps.

## Use the evidence, not just the word “confidence”

- `confidence` is an appearance score, **not** a calibrated probability, pixel-accuracy bound, alpha, or likelihood of semantic identity.
- `evidence.class: user-seed` is the supplied anchor, not a measured discovery.
- `cross-checked`: independent short-term motion and appearance estimates agree within 3 source pixels (maximum centre-coordinate or half-size difference), the immutable seed is still strongly supported, and sufficiently many features agree. It is agreement between methods, **not** proof that either estimate matches the outline.
- `coarse`: candidate for an approximate crop, callout or editorial hint. `review`: weak agreement, poor similarity or reacquisition; ask for a new anchor when this matters.
- `motion_fit_rms_px` measures error of tracked features against the local motion fit, **not** true object-boundary error. Missing evidence is `null`, never silently treated as zero.
- For precisely replacing a tilted screen, do not treat an AABB as a surface: a tight rectangle still cannot encode corner correspondence, perspective, nonrigid deformation, masks or occlusion geometry. Use verified corners/mattes, or ask for another sample. Seeds flat in all three planes only emit the supplied anchor. Independent confirmation is required for a pixel-precise claim.

## Reproduce or challenge the feature

Run `python3 tests/follow.py ./build/rav --keep /tmp/raven-follow-trials` from the checkout. FFmpeg CLI with libx264 and Python 3 stdlib are the only test dependencies. The script creates original labelled clips using a deterministic seeded generator. `--seed NUMBER` changes compact artwork. It checks low-contrast textured UI on a moving backdrop, translation/zoom, partial clipping, temporary invisibility with remote reacquisition, identical nearby alternatives a flat non-informative seed, and chroma-only artwork. With `--keep`, each run creates its own subdirectory. Misses are **zero IoU**, not silently dropped. Frame counts and timing include the whole clip, not just successful detections.

Optional external references (do not install for ordinary Raven use): in an isolated environment with `opencv-contrib-python-headless==4.12.0.88`, run:

```sh
python3 tests/follow.py --opencv csrt --input reference.mp4 --output csrt.json --box .1 .3 .3 .26
python3 tests/follow.py --opencv ncc  --input reference.mp4 --output ncc.json  --box .1 .3 .3 .26
```

CSRT uses its upstream defaults. NCC uses `TM_CCOEFF_NORMED` with frozen scale, whole-image search and a minimum score of 0.70. Both process the same source aspect ratio and analysis ceiling; their Python/decoder/frontend differs from the native C++ binary. Timing comparisons are observations, not isolated kernel benchmarks.

## Provenance

Original tracker implementation; no OpenCV tracker code is copied or linked into Raven. Primary background: [OpenCV's normalized template matching methods](https://docs.opencv.org/4.x/de/da9/tutorial_template_matching.html), [Baker & Matthews on geometric image alignment](https://www.ri.cmu.edu/publications/lucas-kanade-20-years-on-a-unifying-framework/). The latter surveys a related family; Raven does not implement the Lucas–Kanade algorithm. OpenCV is used **only** for the optional reference comparison. The engine's existing FFmpeg build/licensing and redistribution requirements still apply.

## Frozen visual trials (2026-12-29)

A separate evaluator generated compressed unmarked videos and browser-geometry truth; the tracker received only each video and one seed box. A was used for development. B/C were initially withheld, then rescored across iterations. D was presented after freezing the last tracker binary. This small, related set of UI clips is **not** a benchmark for live action or arbitrary editing. Missing detections count as zero in mean IoU. An IoU hit means the candidate overlaps, not that the four edges align at pixel level.

| Clip / native dimensions | Visible | Raven IoU≥.75 | CSRT | Fixed NCC | Raven mean IoU (miss=0) | Raven median centre error, detected only |
|---|---:|---:|---:|---:|---:|---:|
| A: tilted chat surface, changing inner text; 1280×720 | 122 | 122 | 120 | 1 | .8062 | 12.16 px |
| B: moving, occluded, clipped; 640×360 | 134 | 125 | 83 | 25 | .8964 | 1.16 px |
| C: distinct approval panel; 1280×720 | 110 | 110 | 110 | 4 | .8178 | 9.46 px |
| D: held-out portrait interface; 640×800 | 83 | 83 | 40 | 83 | .9827 | 2.06 px |

False boxes during full absence: B, Raven 0/10, CSRT 10/10, NCC 0/10; D, Raven 0/52, CSRT 48/52, NCC 3/52. A and C have no absent frames, so not applicable. On 50 partially occluded/clipped B frames, Raven recovered 43 at IoU ≥.5. D NCC reached the overlap threshold on 83/83, but had median centre error 21.42 px; CSRT's D centre error was 16.48 px. These comparisons scope the claims to specific clips and settings.

For A/B/C, median process wall times including decoding for three warm runs after a first invocation were 1.139s (122 frames), 1.190s (144), 1.049s (110). For D (135 frames), a single native run took .903s, CSRT 51.49s, NCC .590s. Differences include decoder/frontend implementation. Shared machine CPU load, IO/cache, compiler and codecs affect timing. No Hyperframes throughput comparison is implied.

Important iteration: an immutable seed alone emitted 7/122 boxes on A; adding recent appearance yielded 122 detections but median centre error **52.10 px**. A second geometric motion estimate reduced drift. Agreement still does **not** establish 3 px precision: on B, 91/99 cross-checked detections had centres within 3 px but only 48/99 achieved that bound simultaneously on centre and all four edges. A selected no such frames; C's sole selected frame failed that strict criterion. D's four edges were within 3 px on only 49/83 measured frames (46/77 frames marked cross-checked).

In the synthetic 320×180 suite, 64/64 low-contrast and 47/47 equal-luma chroma-only visible frames reached IoU≥.5; 56/57 in the clipped/return case (one-frame delayed reacquisition). The seven ambiguous twin frames and five hidden chroma frames produced no false boxes. These are controlled regressions, not independent generalization evidence.
