# Inspect a reference, then verify the edit

`rav inspect source.mp4 shots.json [new-contact-dir]` analyzes local decoded frames. It does **not** identify logos, fonts, human intent or arbitrary editable layers. If provided, the directory gets a real RGB `contact.ppm`; map tiles to `.contacts[].frame`. For convenient viewing, convert with `ffmpeg -i contact.ppm -frames:v 1 review.png`. This is a bounded **overview of up to 12 scenes**, not evidence of every transition.

**Coordinates/time.** `cuts[].frame` is the 0-based first frame of the new scene; shot ends are exclusive. `time_s` is decoded presentation time relative to the first video frame. `fps` is the container/decoder's nominal rate, not a replacement for source timestamps on VFR input. A repeated/nonmonotonic timestamp is refused. Nonuniform intervals are reported even when quantization may have introduced them. Never use the audio end as the video end.

**Format scope.** Inspect accepts common 8/10-bit planar YUV, grayscale and packed RGB; VFR detection was tested separately from strict CFR render. Source must be a supported, valid local file. Contacts are raw coded-pixel previews; display-matrix rotation/mirroring and non-square pixel aspect are flagged but not applied. HDR contacts are not tone-mapped. An inspect pass is not a guarantee Raven can compose/edit that same format.

**Evidence, not certainty.** A cut candidate is a local spike in color/texture change, not a probability or proof. A transient can be a flash *or* a true inserted shot that returns to its start. Changing a tiny label can be visually indistinguishable from authoring a new scene. Inspect shot edges, not just representative tile images. A measured ROI or human/agent check is needed before editing ambiguous windows. Use `track` or `follow` when the task is moving a specific layer, and verify its time/position in the actual rendered output.

## What we measured

Actual public `hyperframes@0.10.80 measure cuts` versus native Raven inspection. Both use the same local pixels. HyperFrames also matches returning shot layouts via its CLI; the tools do not perform identical work. No subscription, reverse-session call, cloud render, network AI, or external music was involved.

| Fixture | Fresh CLI median, Raven / HF | Same resident process after warmup, Raven / HF |
|---|---:|---:|
| 6s, 640×360, 180 frames | 0.099 / 0.988 s | 0.039 / 0.271 s |
| 60s, 1920×1080, 1800 frames | 2.261 / 3.751 s | 2.307 / 2.942 s |

Tiny input magnifies startup. On the long clip, the resident ratio is **1.28×**, not “10× the speed of HyperFrames.” Even the resident measure includes ffprobe/FFmpeg launches used by HF. This is **not** an end-to-end RAV benchmark, compositor speed, hardware-general result, or evidence about generative-model performance. Native snapshot v1 (fresh-process) and v2 (resident) predate the broader VFR inspector; source/binary hashes in reports. Shared AMD EPYC 7763 x86-64, four CPUs affinity, FFmpeg 7.1.6, GCC 14.2, Node 24.24. P95 from seven/nine runs is descriptive, not a population estimate.

**Failure matters:** nine synthetic fixtures matched the native hard-cut labels, including chroma-only cuts missed by the gray comparison. On the third *independently authored, previously unseen* VNBot UI montage, however, native v4 recovered **2 of 4** true cuts with **3 false**; the official HF baseline recovered **4 of 4** with **2 false**. Do not imply feature parity. Preserve first blind measurements and report any later tuned score separately. Per-file labels, timings, binary hashes, and three consumer-render pixel checks: [reports](../benchmarks/results/inspect).

## Reproduce

- Light regression: `bash tests/inspect.sh /path/to/rav`. Multi-case positive/negative matrix: `python3 tests/inspect_matrix.py --rav /path/to/rav --out /tmp/raven-matrix-new`.
- PTS/pixel tests: `python3 tests/inspect_formats.py /path/to/rav`.
- Optional reference baseline: separately install the **public** `hyperframes@0.10.80` package. Pass its binary to `tests/inspect_matrix.py --hyperframes …`. Do not invoke the hosted Reverse feature.
- Fresh-process paired microbenchmark: `python3 tests/bench_inspect.py video.mp4 /path/to/rav /path/to/hyperframes new-results`.
- Warm mode: compile [resident/native.cpp](../benchmarks/inspect-resident/native.cpp) against `src` with the same FFmpeg/nlohmann flags as Raven. Then run `python3 benchmarks/inspect-resident/pair.py /path/to/native node_modules/hyperframes/dist warm.json short.mp4 long.mp4`. Both tools stay loaded and open a fresh decoder per input. The JS harness imports the actual published cuts handler (pinned package internals, not a stable API).
- Long input was ten repeats of the local six-second reference upscaled to 1080p via bicubic, re-encoded H.264 CRF18 veryfast. It is deliberately *not* ten independent projects.

## Upstream research, not a vendored RAV service

Original native implementation. At [HyperFrames f02db133](https://github.com/heygen-com/hyperframes/tree/f02db1338e9a4c9ead4dd6132cd2658b6555841c), the [local cut detector](https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/measure/cuts.ts) uses grayscale scene signatures and neighborhood changes; [curve analysis](https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/measure/curve.ts) measures ROI geometry/easing; [frame diff](https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/measure/diff.ts) checks corresponding frames and weak tiles. The [RAV workflow](https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/skills/reverse-any-video/SKILL.md) and [Pro session bootstrap](https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/commands/reverse/start.ts) are distinct from the local public measurement commands. The project's [Apache-2.0 license](https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/LICENSE) does not automatically cover third-party assets or hosted service access.

## What an editor should do with a borderline result

1. Start with `cuts` (conservative automatic hard boundaries) and `non_cuts` (a transient return can also be a very short intentional cutaway). A cut's `signal` distinguishes a global color change from a distributed layout change.
2. Inspect `review_candidates` separately. Up to 24 windows are ranked by relative change versus the surrounding decoded frames. These are **not calibrated probabilities**. A `relative_change_below_cut_gate` is *not* auto-split. A `hard_candidate_or_exposure` is already present among cuts and might be changing light, not a new shot.
3. Look at the **actual before / on / after pictures**, not only the scores. Example, with installed `rav` and FFmpeg (no network, Python packages, or cloud accounts):
   ```sh
   python3 scripts/cut-contact-windows.py ref.mp4 review-new --native /path/to/rav --include-hard
   # Or specify just the frames the editor wants to check:
   python3 scripts/cut-contact-windows.py ref.mp4 review-selected --frames 41,97,140
   ```
   Read the PNGs with `index.json`. Columns are frame offsets **−8, −2, −1, 0, +2, +8**; the **fourth** is the proposed first frame. A blank post-EOF cell is marked null. Stable animation inside the same scene is usually not a cut. If the six samples are insufficient, play the actual excerpt or abstain. There is no automatic audio analysis: `audio.stream_present` only says whether a stream exists, not whether it contains audible material.
4. Optional independently installed, public `hyperframes@0.10.80`:
   ```sh
   python3 scripts/crosscheck-cuts.py ref.mp4 cross-new.json --rav /path/to/rav --hyperframes /path/to/hyperframes
   python3 scripts/cut-contact-windows.py ref.mp4 cross-review-new --report cross-new.json --include-hard
   ```
   Native frame-vs-HF comparison refuses variable/intermittent video timestamps, different extents/rates or multiple video streams. Each tool processes the same local bytes; SHA-256 ties the two reports and optional sheet to the clip. Agreement is **not** correctness: both previously miscalled a shared exposure change in C. A union is a **review list**, not an EDL.
5. Only after visual adjudication use trusted shot edges to seed and trim an independent component track. A correct cut says nothing about the identity of an element, its precise opacity, transforms, or easing. Verify rendered positions **inside** each shot before trusting the transfer.

### Evidence by task, not one headline

Exact frame matches; entries are **TP / FP / FN**, not a perceptual score. None of these tests involves protected music.

| Corpus / protocol | Native | Public HF 0.10.80 | Interpretation |
| --- | --- | --- | --- |
| Promo A, first→after development | 4/3/1 → 5/0/0 | 5/0/0 | Tuning clip, not blind |
| Motion B, v2 blind→after v4 | 4/1/0 → 4/0/0 | 4/0/0 | Do not report tuned result as blind |
| Same-palette C, v4 blind; subsequently v5 | 2/3/2 | 4/2/0 | HF recovered more of the actual edits |
| Three new ordinary procedural layouts, **calibration** | 12/0/0 | 6/0/6 | Not unseen data |
| Three new procedural layouts, withheld seeds/shape mapping | 11/1/1 | 6/0/6 | One generator, not three separate commercial projects |
| Real mounted VNBot UI film D, 506 frames, predictions sealed before EDL | 4/0/0 | 4/1/0 | Single newly edited film. HF's extra at frame 284 was a headline easing in |

[Source fixture hashes, raw predictions & blind visual observations](../benchmarks/results/inspect). On D, a fresh Sol 6.2 Low reviewer and a fresh High reviewer both classified 8/8 **preselected** strip centers correctly (4 true cuts / 4 non-cuts). They did not have to discover which windows to inspect. The same film was used for one tracker subclip; do not count it as an independent second production.

Current v6 **resident**, 7 interleaved pairs after warmup: Raven / public HF **0.055 / 0.303s** on the six-second clip, **2.530 / 3.692s** on the 60s 1080p clip, **0.658 / 1.085s** on the actual 506-frame vertical promo. No contacts or visual agent included. These are different run dates/loads from the earlier v2 row; do not infer a version-to-version speed gain from their ratios. [Raw times, hashes and individual cut outputs](../benchmarks/results/inspect/resident-v6.json).

Reproduce layout samples with `python3 tests/inspect_layout_corpus.py NEW_CORPUS` and `python3 tests/inspect_score_corpus.py NEW_CORPUS /path/to/rav out.json --hyperframes /path/to/hyperframes`. This generator uses Pillow and the Debian DejaVu Sans path; it is **not** required to use Raven. Additional regression: `tests/inspect_clock.py` (B-frame presentation order, rotation/SAR warnings, long-held VFR frame, duplicated PTS), `tests/inspect_crosscheck.py`, and `tests/inspect_contacts.py` (actual before/after pixel reads, source binding, no overwrites).
