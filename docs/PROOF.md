# Raven development evidence

**Question:** can an agent recover part of an authorized reference edit, reuse it on other media, and deliver a movie with objectively measured fidelity? These are checkout-specific developer observations, not customer benchmarks, universal model rankings, or proof of the original authoring files.

The public, source-only [VNBot example](../examples/vnbot-launch/) fetches its pinned, attributed inputs and mounts the **real product components**. It does not vendor their code into the engine. Results that need an external authorized reference say so. The rest of the tests generate their own media locally. Install instructions and CLI limitations are in [EDITING](EDITING.md), [INSPECT](INSPECT.md) and the [agent guide](agent-integration.md). We did not merge the feature branch as part of the experiment.

## Checkpoint chain

Times are from Git commits on 29 December 2026 in Vietnam (UTC+7). Reviews and fits were performed by workers with different roles; GitHub commit identity or working time is **not** an authentication mechanism for an AI model, nor evidence of production readiness.

| Local time | Commit | Work and evidence |
|---|---|---|
| 01:56 | [6b4c9af](https://github.com/tonynak04-source/Raven/commit/6b4c9af) | Engine/inspection: decode reference, fit motion, generate timeline and produce real MP4 with native/Blood paths. |
| 02:04 | [de70201](https://github.com/tonynak04-source/Raven/commit/de70201) | Independent QA: reject misspelled plan properties, unsupported media and invalid paths rather than publishing a wrong edit; cropped RGBA support. |
| 02:05 | [55f4d30](https://github.com/tonynak04-source/Raven/commit/55f4d30) | Demo: source-only reproducible six-plate product video; no uploaded source videos, fonts or executables needed in Git. |
| 02:10 | [588cca7](https://github.com/tonynak04-source/Raven/commit/588cca7) | Engine/performance: verify AVC access points against presentation ordinals and keep output pixel identity on reordered NTSC/B-frame edits. |
| 02:15 | [2d9b89e](https://github.com/tonynak04-source/Raven/commit/2d9b89e) | Graphics/agent UX: area-filter downsized artwork and sample actual source YUV. Check [seek measurements](../benchmarks/results/seek-linux.json) and [resampling tests](../tests/resample.py). |
| 02:23 | [c889f48](https://github.com/tonynak04-source/Raven/commit/c889f48) | Engine/visual review: stream a true two-clip transition, export exact source frames, honor reviewed cuts and keep unsupported whole edits out of the output. |
| 02:30 | [0b969a6](https://github.com/tonynak04-source/Raven/commit/0b969a6) | Graphics/QA: encode editable shapes and Unicode captions, load PNG assets with alpha; AAC packet passthrough retained its original clicks, selected language and track duration. |
| 02:42 | [e991c6b](https://github.com/tonynak04-source/Raven/commit/e991c6b) | Reverse analysis: fit/reapply a measured transition and flat callout. Graphics: real SVG-path importer and authorized alpha-matte foreground restore. Instrumentation: real Blood calls and repeated comparisons, including a negative speed result. |
| 02:45 | [471e0fb](https://github.com/tonynak04-source/Raven/commit/471e0fb) | Installer: fix a real malformed Unicode-path smoke command; optionally refuse a dirty or unexpected source revision. See [its exact hosted jobs](https://github.com/tonynak04-source/Raven/actions/runs/52371803213). |

| 02:56 | [cc17319](https://github.com/tonynak04-source/Raven/commit/cc17319) | Native Windows UTF-8 argv/path conversion resolved; [all four exact hosted jobs passed](https://github.com/tonynak04-source/Raven/actions/runs/52373696790). Included real installed Unicode filenames, source AAC and guarded text relabel; this commit predates later rotation and normalization. |

A later green run on one OS does not turn an earlier failed job or a queued macOS job into a pass. Use the **Checks on the exact SHA** you plan to ship. A release license and binary distribution choices are separate from these engineering results.

## Results that change a decision

1. **Don't port everything for speed.** On a 554-frame product edit, the Blood blend really ran 36 times and processed 16,588,800 YUV samples. Its 6.20ms median was only **0.28%** of render wall time; submitting frames to libx264 and muxing took about 1.87s. On an intentionally longer 120-frame dissolve, end-to-end Blood was *slower* than portable despite identical bytes. [60 paired profiles and 24 controls](../benchmarks/kernel-profile/).
2. **Fix wasted decoding first.** Retrieving six late slices of one 60s/720p clip fell from 8,347 to 91 decoded video frames: median **12.482 → 0.428s**, same MP4 and decoded pixels. This is sparse-edit speedup against previous Raven, not preview speed across every source or superiority over HyperFrames. [Raw runs](../benchmarks/results/seek-linux.json). `python3 tests/seek.py build/rav --require-index` also validates frame-order identity from independent pixel barcodes.
3. **A valid video can be the wrong edit.** A real withheld screen montage yielded only **2/4 true cuts plus 3 false**; the open HyperFrames comparator found **4/4 plus 2 false**. In contrast, a reviewed rank-and-confirm pass can reorder a reference into an actual MP4. Report candidate review burden and abstentions alongside precision. [Inspector evidence; exact scope and comparator versions](INSPECT.md).
4. **Reverse design is possible inside a defined family.** A true VNBot product transition transfer recovered a 13-frame right-to-left wipe and 17-frame smooth dissolve, but refused a third unsupported push/slide. The new authorized plates yielded 148 output frames and full-frame YUV error **0.266/255** vs the independent oracle. The whole reference cannot be reproduced with these two primitives; the full-range request must not silently succeed. [Independent observed evidence](../benchmarks/results/transition-fit-vnbot-blind.json).
5. **Keep source and pixel evidence separate.** A portal can import actual licensed logo path geometry; that isn't reconstructing the same curves from a screenshot. Conversely, a supplied flat component/text/font can be *fitted* to observed pixels without reading the original DOM; this cannot identify a font, hidden CSS, or responsive behavior. [SVG contract](VECTOR_PATH.md), [known-input callout reconstruction](CALLOUT.md), [tracker results on four genuine UI clips](FOLLOW.md).
6. **Agents need verifiable results, not a provider-specific API.** Supply a frozen local CLI and a plain skill, not an assumption about network/UI access. The same held-out task was attempted at three reasoning settings. [Ground-truth generator](../benchmarks/agent-eval/), [scorer](../benchmarks/agent-eval/score-render.py), [individual receipts](../benchmarks/results/inspect/). One task/one run per setting cannot rank models in general. A separate clean install test actually uses an installed binary from a path containing spaces and Unicode.

7. **Source windows can save decode work without guaranteeing a corresponding wall speedup.** [42 paired renders](../benchmarks/audio-windows/) produced identical files. The repeated late one-source edit decoded 43,108 → 5,519 AAC blocks but took 1.382 → 1.186s; alternating two sources took 1.648 → 0.813s, while the fractional-rate case was nearly unchanged.
8. **A preview is not a final render.** On the 554-frame product clip, explicitly choosing ultrafast CRF32 cut median time from 3.40 to 1.97s at a similar size, but worsened small-type edge error and lowered luma PSNR by 5.32 dB. [Actual matched trials](../benchmarks/encode-profiles/).
9. **Physical frame checks matter.** An independent 58-frame product-card rotation test found alpha footprint IoU .970 and mean visible RGB error 6.51/255. Nearest sampling gave 13.45 and the wrong pivot 68.85. These are planar transformations, not inferred camera perspective. [Transform contract](ROTATE.md). Separately, [source preparation](PREPARE.md) was checked against real source frame timestamps, signed display rotations, nonsquare pixels and actual color ramps rather than filename/codec labels.

## Recheck with local fixtures

```sh
bash tests/smoke.sh
python3 tests/robustness.py build/rav
python3 tests/seek.py build/rav --require-index
python3 tests/transition_cases.py build/rav
python3 tests/frame_preview.py build/rav
python3 tests/restore_layers.py build/rav
python3 tests/av_delivery.py build/rav
python3 tests/vector_path.py build/rav
python3 tests/callout.py build/rav
python3 tests/fit_transition.py build/rav
python3 tests/agent_install.py build
```

Some suites need Python 3 and an FFmpeg CLI with libx264 in addition to the linked FFmpeg libraries. A portable build need not have Blood or optional font shaping; use `rav capabilities`. Supply an authorized font explicitly for the text-specific cases. Browser/UI demos have their own source and setup instructions. No attribution of independent benchmark numbers to other products is implied unless the particular comparison, workload and implementation are named.
