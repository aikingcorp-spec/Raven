# Transfer an observed dissolve or wipe to different footage

**Input:** an original/authorized video and a **rough window** around one change,
including at least three relatively still frames of the old image at the start
and three of the new image at the end. **Output:** ranked, measured
hypotheses and, only if the evidence distinguishes one, an editable transition
object for the incoming clip of a native Raven edit plan.

No model key, network, template or music needed. Locally requires Python 3,
FFmpeg and ffprobe. This is **not** full-video event discovery, an HDR workflow,
optical flow, segmentation or a general reverse-engineer of effects.

```sh
python3 scripts/fit-transition.py reference.mp4 --from 61 --to 98 --out transition.json
```

Indices on the command line are 0-based and **inclusive**. The report uses the
half-open `best_mixed_source_range`, source SHA-256, exact decoded PTS and
timebase. A `fitted` result contains `incoming_clip_transition`, for example:

```json
{"type":"wipe-ltr","frames":12,"ease":"smoothstep"}
```

Copy that object into the **second/incoming** clip as its `transition`.
Example: A[0,50), B[0,44) and a 12-frame transition yield **82 output frames**;
the overlap is timeline [38,50). At the same frame rate the same duration
transfers. At a different rate, explicitly decide whether to preserve seconds or
frames. Set source ranges accordingly. Native composition currently needs
compatible SDR YUV420 input plates, matching geometry/color metadata and
cadence. Production footage may need an explicitly acknowledged conversion.

On `abstained`, the editable object is **null**. Rows in `ranked_models`
remain evidence for a human/agent to inspect; the first row is a hypothesis,
**not** permission to insert a practically indistinguishable curve.

## What is measured

1. Decode only the selected video's display-order samples inside the requested
   bracket (decoded from the beginning to retain exact indexing). Inspect
   presentation timestamps including B-frame reordering; reject nonincreasing
   timestamps and cadences that deviate from nominal by over one time-base tick
   in the bracket. We do not infer an entire asset is CFR from one bracket.
2. Downsample to 48×28 YUV444 planes via area scaling. Form robust old/new
   endpoint images from the median of their first/last three frames. Sampling
   uses coded coordinates and gamma-encoded values, not scene-linear light.
3. Compare actual pixels at every selected frame against ten models: dissolve
   and incoming wipe entering from either side of either axis, each with
   linear progress or cubic smoothstep. Decode once. Per-row/column prefix
   sums make a wipe trial a constant number of arithmetic operations rather
   than a re-render. Search all integer starts and durations leaving the three
   stable samples on each side; use 193 progress levels.
4. Rank each type/curve by window RMS normalized to the endpoint difference.
   Report relative error of every frame, competing curve, competing family,
   alternate timing and best pure cut. The abstention policy rejects weak
   image contrast, unstable shoulders, ambiguous timing/family/ease, short
   underidentified transitions and substantial model mismatch. These are
   empirical screening thresholds, **not calibrated statistical confidence**.
   Cross-fades of two plates that happen to differ only inside one narrow
   region, moving cameras, oncoming text or color grades can be ambiguous.
5. Current bracket range: 9–112 frames, within the first million decoded
   frames. Unchanged endpoints and a hard cut do not provide enough evidence
   for a transition effect. HDR and rotated media require an explicit
   normalized copy; no audio is read or reconstructed. Files are never
   overwritten. Local file hashing and decoding from the start count against
   real application latency, especially for late brackets in long media.

## Reproduce measurements

```sh
python3 tests/fit_transition.py /path/to/rav --evidence my-results.json
# Optional separately generated public-domain moving-camera negative:
python3 tests/fit_transition.py /path/to/rav --camera-b /path/to/camera-B.mp4 --evidence camera-and-synthetic.json
```

[Test authoring code](../tests/fit_transition.py) generates lossless masked/blended
source plates separately from the fitter and renderer, using rational progress.
It applies the fitted edit to **different** target plates with native `rav
compose`, then compares all decoded target frames to an independent oracle with
pixel error and frame count. One finite fixture set does not establish recovery
on arbitrary video. The camera montage generator and its three original
public-domain sources are documented separately in [INSPECT.md](INSPECT.md).

See [per-case receipts](../benchmarks/results/transition-fit.json), including
source and output hashes, frame-wise image errors, explicit abstentions and
the moving-camera hypothesis ranking.

## Build a source-bound edit from multiple fits

Supply **all investigated brackets, including abstentions**; no system can infer an omitted
measurement just from its absence. Create an ordered `targets.json` array with one local
normalized clip per plateau: `[{"source":"a.mp4","in":0},{"source":"b.mp4","in":0},{"source":"c.mp4","in":0}]`.
These paths are relative to the **new plan's** project directory. The reference and target
inputs are never modified; a distinct target source needn't have the same content.

```sh
python3 scripts/transfer-transitions.py reference.mp4 targets.json project/edit.json \
  --start 0 --end 148 --fit wipe.json --fit dissolve.json --fit unknown-later.json --rav /path/to/rav
rav compose project/edit.json project/result.mp4
```

Here `--end` is **exclusive**. The tool derives native incoming effects and source
plate trims from the reference clock. It refuses a result that overlaps an abstained
bracket, cuts through a fitted transition, uses a different reference SHA, extends
past available/verified input frames, mixes rates or color metadata, or overwrites a
file. Its independent `.transfer.json` receipt retains all investigated decisions,
including effects omitted from the requested range. The renderer is silent: target
audio requires explicit `--allow-mute`. A fresh media decode is needed to verify frames;
the current utility caps target/reference prefixes at 100,000 frames each. It does not
claim to locate effects outside the supplied brackets.
Regression: `python3 tests/transfer_transitions.py /path/to/rav`.

**Observed on actual commercial-style UI footage.** A different editor supplied
an unseen 216-frame clip containing genuine public VNBot UI artwork. Given only
three rough windows, the frozen fitter recovered a 13-frame linear right-to-left
wipe at [37,50), and a 17-frame smoothstep dissolve at [101,118). It **abstained**
on a cosine push-slide; moving pixels are not a wipe. The editor independently
rendered three new target artworks with its own RGB compositor. A native Blood
render derived entirely from the two accepted receipts reproduced the first 148
frames at **0.266/255 mean absolute YUV error, 48.00 dB PSNR**. The deliberately
opposite wipe was 40.43/255 mean error on that overlap versus 0.237 fitted;
a linear instead of smoothstep dissolve gave 2.19 versus 0.560. The largest
single edge sample difference was 172, so this is not lossless reproduction.
The unapproved full-length plan **did not export**.
[Raw fits, measured-output/independent-oracle hashes, rejected effects, and metrics for every frame](../benchmarks/results/transition-fit-vnbot-blind.json).

The separate original synthetic test recovered type, ease, exact start and
duration in 10/10 fixed-plate cases at 24, 25, 30 and 30000/1001 fps. Ten
new-target MP4s, 304 total frames: mean absolute YUV error 0.321/255;
worst single-frame mean 0.773. Six ill-posed/unsupported controls abstained.
Public-domain moving camera-B's top-ranked guess equaled its editor's actual
10-frame linear fade, but smoothstep over 14 frames had nearly identical
normalized residual, so no editable effect was emitted.

## Scan the entire authorized clip before picking an edit

```sh
# Complete picture scan, native hard-cut candidates + measured gradual transitions.
python3 scripts/timeline-evidence.py scan reference.mp4 new-scan --rav /path/to/rav
# Optional portable reviewer packet. Never uploads or transfers data by itself.
python3 scripts/timeline-pack.py new-scan/index.json new-review.zip
# Review exact image samples; fill a COPY of decisions-template.json.
python3 scripts/timeline-evidence.py resolve reference.mp4 new-scan/index.json decisions.json approved-events.json
# Transfer only the selected, supported portion to independently authored assets.
python3 scripts/timeline-evidence.py plan reference.mp4 new-scan/index.json decisions.json \
  targets.json project/plan.json --start 0 --end 134 --rav /path/to/rav
rav compose project/plan.json project/result.mp4
```

The gradual prefilter runs once across every frame (default at most 4,096 source frames,
configurable up to 12,000), compares temporal step energy at five noise floors, and
nominates multi-frame changes between relatively stable visually distinct plateaus.
Every proposed bracket is fit to the same bounded model space above. It **does not**
emit an effect merely because a video changes. Neighboring/nested review-only hypotheses
are grouped with native hard-looking points; if a complete measured primitive explains
nested active spans, those alternate proposals remain in the raw gradual report rather
than creating duplicate editable events. All fitted and hard evidence remains
separately identified for adjudication. See `new-scan/gradual/index.json` for raw
candidate/alternate measurements.

Review images derive from actual decoded source frames (preserve aspect ratio,
192px maximum edge per cell by default). A group can contain multiple true or false
edit suggestions. Exact predecessor/current pairs for every hard-looking candidate are
retained; supplemental sheets handle crowded groups. Review original playback or
request a larger image before deciding when low-resolution previews are insufficient.
Do not claim that a confident group accounts for every frame outside its pictured
candidates. `timeline-pack.py` creates a hash-verified, deterministic visual-only ZIP
(index, decision template, instructions, PNGs and manifest). It deliberately excludes
the full video, editable targets, unrelated files and bulky intermediate diagnostics.
**Images themselves still contain source data**; only share/upload them to an authorized
model/recipient. The returned JSON binds the exact original evidence-index bytes.
No automatic LLM, upload, authentication or hidden OCR provider is required.

Decision per group: `keep` with explicit event IDs; `no_edit` for same-shot motion;
`unsupported` for a real effect with no faithful native representation; `uncertain`
when evidence is inadequate. For a group with both resolvable and unresolved changes,
use `mixed` with disjoint nonempty `keep` and `block` lists of IDs and a concrete visual
observation. A hard-looking frame inside a wipe is not a second edit unless visually
supported. Unknown-motion candidates cannot be selected as native effects. Rejecting
a nuisance group leaves a written evidence trail. Selection across unresolved
windows, including individual blocked atoms in a mixed group, is refused.
A conservative review group may block more time than the true unsupported effect.

Whole-timeline goal is an editable timeline and explicit gaps, **not** automatic
general motion graphics reverse-engineering:

- Independent R06 unmarked 312-frame genuine VNBot montage: no locator windows supplied.
  Scanner recovered both authored native transitions (29f linear dissolve, 14f smoothstep
  TTB wipe) with exact first frame, family and curve, and nominated unsupported iris
  for review rather than forcing a false effect. Four nuisance motion hypotheses
  from a camera push and popup also required review. The gradual-only tool doesn't
  nominate the hard f260 cut; combining native hard detector supplies such boundaries.
  [Frozen gradual predictions and exact unsealed labels](../benchmarks/results/whole-transition-scan-blind.json).
- Separate R07 blind 253-frame film: six automatically nominated review groups.
  Fresh Sol 6.2 Low reviewed just these groups (reported around 35 seconds) before
  the independent author revealed an EDL. All five real editorial events appeared
  in the proposed groups; reviewer accepted the two true cuts and exact two native
  effects, rejected a camera zoom, marked an unsupported 13-frame Y-axis flip.
  Neither whole source video nor expected edit timings were given to the reviewer.
  No primitive was exported for the flip and full-length render refused.
  Six new independent VNBot-derived target plates then tested **two actual native
  Blood MP4s**: prefix [0,134), 134 frames, hard cut 44 and smoothstep dissolve
  [81,102), mean absolute YUV error **0.243260/255**; suffix [167,253), 86
  frames, hard cut 181 and linear wipe [216,227), mean **0.130621/255**.
  Individual overlaps 0.503864 / 0.134139. Conservative block [134,167) omitted
  explicitly; no placeholder or invented transition. Visual-only local ZIP 453,535
  bytes excluding full source. [Full frozen scan, reviewed choices, independent
  target oracle metrics and all relevant hashes](../benchmarks/results/whole-timeline-vnbot-blind.json).
- Genuine moving public-domain camera stress: no dependable gradual fit on
  these camera assemblies. One continuous 250-frame shot produced 13 weak/ambiguous
  motion nominations within 3 image groups, zero false fitted effects and zero
  hard cuts. The earlier 240-frame camera A true hard cuts all appear in three
  grouped review bundles, but there are 11 distracting gradual proposals.
  Camera B true returning cutaway [38,40), a moving ten-frame dissolve, and abrupt
  shot reframing remain nontrivial to disambiguate; the 9 unresolved proposals and
  five discrete candidates group into two. More review remains necessary.
  [All raw camera candidates and reproduction](../benchmarks/results/inspect/camera-whole-timeline.json).
  Low visual burden in one case does not establish universal quality.

Reproduce the original-fixture workflow and compact packet guard tests:
`python3 tests/timeline_evidence.py /path/to/rav`.

### Review less without quietly approving omitted pictures

    python3 scripts/timeline-pack.py new-scan/index.json reviewer.zip --max-groups 4

The optional fixed visual budget ranks groups before truth is known:
supported native fits/hard-looking candidates first, weak native points second,
unresolved motion next. Among unknown-motion groups, stronger endpoint change
relative to neighboring motion and agreement across noise floors provides a
heuristic rank. Use the maximum constituent evidence, not count of redundant
hypotheses. This is a ranking aid, not a calibrated probability. Every deferred
row is explicitly uncertain; omitted images cannot be treated as no_edit.
Archive bytes are not LLM token counts.

Post-hoc R07 ranking: top4 includes the four valid supported events but defers
the unsupported flip; top5 adds the flip, top6 adds same-shot zoom. Budget-4
archive 235,810 bytes versus all six images 453,535 bytes.

R08 independent full moving-browser film (197 frames, zero hard cuts, one true
19f smoothstep dissolve between continuously moving app screens): 9 uncertain
motion nominations compact to4 groups, no editable fit. Both preregistered
budgets4 and8 saturate at4 groups (337,533-byte archive). Fresh Sol Low reviewer
rejected three same-shot motion groups, observed overlapping different UI in
the fourth and refused an unsupported transfer. The real editable event was
nominated with an atom having IoU .25, but exact native effect recovery was
**0/1 from the flattened-only video**. No false primitive was exported. Reported
visual review approximately8s +11s setup. [Frozen full scan, fixed budget scores,
review and actual labels](../benchmarks/results/whole-timeline-moving-r08.json).

**Versioned unresolved guard.** A candidate bracket may start after the real
transition or end too early. New timeline evidence v2 blocks8 additional frames
at each end of any unresolved bracket by default; scan accepts --guard-frames N
(0..96), and plan accepts --extra-guard-frames N without shrinking its frozen
rule. R08 raw [105,155) missed the true start103; v2 guard [97,163) covers this
particular event. V1 frozen receipts retain prior zero-guard semantics. A guard
is still **not proof** a partial selection outside it is clean. Watch source
and render near chosen boundaries.

The joined scan verifies monotonic decoded timestamps at nominal cadence within
one container tick, even for Matroska 1ms quantization alternating 41/42-step
PTS at24fps. Native inspect's nonuniform physical interval flag is retained;
genuine variable-rate timing is refused. A real continuous 70-frame product
scroll produced 0 hard cuts, 0 fitted effects, 2 unknown-motion groups
([negative evidence](../benchmarks/results/inspect/real-scroll-control.json)).

## If you have original moving source clips

Flattened endpoint pixels do not reveal how hidden original footage moved. If
you actually have both original clean clips, align them in time and measure
each composite using the two changing original source frames:

    python3 scripts/fit-known-transition.py authorized-reference.mp4 \
      --left original-outgoing.mkv --right original-incoming.mkv \
      --from 24 --to 71 --out known-fit.json

Inputs explicitly authorized local assets. Same actual constant frame cadence,
coded geometry, display aspect and SDR color metadata. First/last three frames
in the inclusive rough bracket must be unblended pictures of the outgoing and
incoming source. Their positions in those source files need not be supplied.
No crop, perspective change, retimed playback, interpolation, audio
reconstruction or search over undisclosed files is attempted.

1. Decode both originals and selected bracket onto the same sample lattice;
   compare three-frame shoulders to every allowable integer source offset.
   Current exact best-and-runner-up search uses nonnegative squared error over
   nested subsets as rigorous lower bounds; no closer match can be lost by the
   pruning. Identical decoded sequences are computed once but distinct offset
   aliases remain (near-duplicate timing abstains).
2. Refuse weak/ambiguous source matches. Measure every actual composite against
   aligned original changing source pixels. Search integer starts/durations,
   native direction/type/ease. Do not emit a primitive if residual is high or a
   runner-up is too close.
3. Known-source report binds reference and both source hashes, exact offsets
   relative to the reference-zero clock, ranked residuals, source overlap
   ranges and recommended source trims for **the measured bracket only**. On
   abstained result the effect is null. For repeating constant still plates
   use endpoint-only fitter if exact original trim is unknowable/irrelevant.
4. Pass accepted report as --fit to transfer-transitions.py. The editor
   explicitly chooses new target in-points. For same-source reconstruction,
   use the measured recommended original in-points. Target geometry may
   differ from reference, but inputs must be mutually compatible. Never
   silently reinterpret declared display aspect.

If neither source is identified, rank an **explicit** local manifest (2..16
project-relative media paths) against the pure shoulders first:

    # candidates.json = ["take-01.mkv","take-02.mkv","take-03.mp4"]
    python3 scripts/rank-known-sources.py authorized-reference.mp4 \
      --manifest candidates.json --from 24 --to 71 --out source-ranking.json

This selects candidates, not edits. Explicit files only, default4,096 frames
per source and 32,768 cumulative conservative frame budget. Near-identical
source takes can make selection ambiguous even when byte hashes differ.
Repeated exact-file aliases do not vote twice. Potentially compatible sources
which were not fully examined inhibit claimed unique selection. Normalize
different cadence, display rotation, coded geometry or color metadata only via
explicit copies. If budget exhausted, narrow approved list or explicitly revise
limits. No directory crawl, retrieval, upload or remote model. A selected pair
still needs known-source fit and actual-render QC.

**Measured evidence.**

- R08 post-unseal regression: reversed original source order rejected. Actual
  clean moving sources and rough [97,162] bracket recovered exactly19f
  smoothstep dissolve [103,122), offsets0/−93. Actual native Blood66f
  original-bracket reconstruction mean absolute YUV error **0.504848/255**,
  overlap .593131 vs independently edited flattened original.
- R09 independent blind moving reference: exactly16f RTL smoothstep wipe
  [38,54), source offsets +19/−13, original overlap A[57,73), B[25,41), before
  unseal. Deliberate 0.72×/1.24× time-warp and wrong source controls abstained.
  Actual transfer to two additional independently authored moving target clips:
  initial native plan correctly refused incompatible SAR20:21 vs3:7; author
  confirmed square-coded pixel oracle, so new lossless FFV1 setsar=1 target
  copies explicitly generated, without resizing or mutating originals.
  48-frame Blood native output vs independently rendered target oracle:
  **0.905330/255** mean absolute YUV error (overlap16f .954361, worst whole-frame
  mean1.062114, peak sample169), PSNR41.91dB. Not lossless pixel equivalence.
- Post-label exact branch-bound search reproduced R09 offsets, trim fields and
  effect. Five compatible real candidate files ranked on both shoulders (533
  decoded source frames), including three distractors, selected correct two.
  Two synthetic moving-source controls at24 and30000/1001fps recover exact
  offset/family/timing, actual native new-target renders and reject wrong,
  reversed, same-rate-retimed and repeated-frame source identity ambiguity.
  Different file bytes with identical picture content inhibit cross-file selection.

[Raw original/blind fits, exact schedules, actual frame metrics, target
normalization hashes and explicit source ranking](../benchmarks/results/known-moving-plates.json).
Reproduce with python3 tests/fit_known_transition.py /path/to/rav.

### Measured anchor search cost (not full video render)

The exact lower-bound matcher was paired with an independent exhaustive
pure-Python search over identical decoded UI thumbnails. At 12,000 candidate
frames with repeated moving distractors and a unique matching anchor, new
alignment 0.0601s versus exhaustive24.44s; both return the exact same nearest
and runner-up offsets and residuals. At4,096 frames with deliberately
near-identical UI sample perturbations outside the coarse subset, new 0.35286s
versus exhaustive11.57s, exact same top two and truthful ambiguity.
These are sampled-pixel alignment kernel timings on the same worker, not
full real-video decode, optimized native C++, search of the internet, or total
editor speed. Repeated decoded sequences are deduplicated for computation only;
all distinct time offsets remain. The source-seed decode is separately timed.
[Full sizes, exact brute results, peak RSS and adverse near-tie cases](../benchmarks/results/known-anchor-search.json).

### Complete source-manifest to actual video workflow

Instead of manually copying pair names from a ranking result, use the original
manifest and bound ranking receipt directly:

    python3 scripts/fit-known-transition.py authorized-reference.mp4 \
      --ranked-sources source-ranking.json --manifest candidates.json \
      --out known-fit.json

It validates the ranking/manifest/reference hashes and **all** listed source
candidate bytes, including unselected distractors; a changed take requires
ranking again. The same pure-anchor bracket is retained. Then generate a
targets JSON for the new creative assets with chosen in-frame anchors (e.g.
same ordinals as recommended original source ranges for an exact transfer
test), pass the known fit receipt to transfer-transitions.py, and compose.

On the post-label R09 integration test, two complete runs started from the
same five compatible real UI source candidates (533 decoded source frames),
selected the two originals automatically, measured the fit, built a new plan
for separately authored moving targets, encoded a real Blood native MP4,
and decoded every frame against the independent oracle. Rank, fit, plan,
transfer receipt, result MP4 and comparison hashes were **identical across
the two repeats**. Actual 48-frame target MAE .905330/255, as before.

Whole wall through actual output file: **12.825s / 12.139s**.
By stage, fresh processes on the same worker:
rank6.63/6.19s, known fit2.67/2.62s, transfer validation2.39/2.44s and
native compose0.91/0.71s. Independent full-frame oracle QA afterward1.08/1.29s.
Linux child peak RSS from wait-reported stage measurements about39.6 MiB
for rank,40 MiB for fit,59.2 MiB for native render (not aggregate concurrent RAM).
These results cover a finite clip/source library, not cloud LLM inference or
arbitrary-duration editing. The measured bottleneck here is candidate
decode/matching and repeated verification; the native compositor itself is not
where most workflow time went.

[Repeatable per-stage timings, exact artifact fingerprints and full quality
metrics](../benchmarks/results/known-workflow-timing.json). Reproducer:
benchmarks/known-workflow.py (explicit local source manifest, normalized
independent fresh target clips, and target-oracle bracket required).

### Faster single-process source rank and fit (optional)

    python3 scripts/rank-known-sources.py authorized-reference.mp4 \
      --manifest candidates.json --from 24 --to 71 --out source-ranking.json \
      --fit-out known-fit.json

Keeps only the current winning at most two decoded source thumbnail arrays in
the same invocation, with an explicit 64MiB retained-source allowance by
default, plus the bounded reference bracket. Use --max-reuse-mib 0 to verify
or run with no retained source arrays; larger clips over the allowance are
decoded fresh during fit. The total live working set also includes the current
source under inspection, exact search and actual decoded input buffers; the
reuse cap is not a total-process RAM cap. No thumbnail disk cache or network
access. Bounded proof JSON is written separately. Unresolved source selection
writes a valid ranking with no fit file. Recheck all original candidate SHA-256
before and after fitting, including unselected distractors; same deterministic
fit/plan receipts as separate calls.

Five interleaved complete R09 executions (separate, combined64, combined0,
combined64, separate) produced **identical rank, fit, target plan, transfer
receipt, encoded file and independent decoded comparison bytes**. Actual wall
through the native 48-frame MP4: 12.163s / 9.301s / 10.105s / 9.170s / 11.842s.
Median of two separate calls 12.003s, median of two bounded-reuse calls9.236s
(23.1% observed reduction); zero-cap fallback10.105s. About990,720 bytes of
chosen source thumbnail data/accounting retained in this real clip test.
Linux peak child RSS for the combined rank+fit stage about40MiB, similar to
separate stages. All stages include actual media read/hash verification and plan
validation; independent oracle QA follows. Single worker, two repeats per
main mode, not a universal performance promise.

[Actual interleaved timing, reuse diagnostics, RSS and identical artifacts](../benchmarks/results/known-workflow-memory-reuse.json).
