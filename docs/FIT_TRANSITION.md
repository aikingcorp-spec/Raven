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
