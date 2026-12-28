# VNBot · Ca sáng / Morning shift
A local, silent, 24-second Vietnamese product film, a compact agent-editing fixture and a reproducible native edit decision list. No required model calls. This example **executes the original landing-page component renderer** and **uses Raven for the final timeline and tracked end card**. It does not claim that Raven redesigned the page from a random reference video.

## What gets rendered
This directory intentionally contains **source only**. All paths under `out/` below are generated locally; no upstream UI files, footage, fonts, tokens or logos are checked into Raven.

## What to open after following the recipe
- `out/VNBot-Ca-Sang-Blood.mp4`: final 1280×720, 24 fps, 576 frames, H.264. No audio data (including hidden tracks).
- `out/VNBot-QC.jpg` and `out/VNBot-Before-After.jpg`: six decoded final frames and three before/after end-card comparisons.
- `out/edit-endcard.json`: editable six-clip timeline; relative paths; end exclusive frame intervals. `out/endcard-track.json` is measured from the deliberate marker. `out/endmark.ppm` is the actual VNBot wordmark rendered from its SVG.
- `out/VNBot-mini-Blood.mp4`, `out/edit-mini.json`: 48-frame test with a deliberate appearance, occlusion, reacquisition and disappearance. This tests reference-assisted editing, **not** general recognition of arbitrary objects.
- `out/VNBot-Ca-Sang.mp4`: authored comparison/reference with HTML-generated end card. `out/plate-*.mp4`: six unbranded-end-card source clips from the original components. These are sources, not the final render.
- `out/heldout-motion.mp4`: separately assembled nine-second, same-palette/shifting-motion reference with authored truth in a separate file. Do not open `out/heldout-*json` or `hard_case.py` before a blind test.

## No private data
No login, session, screenshots from customer workspaces, third-party music, model or paid inference. The UI is VNBot's **public promotional demo** with its own fictional example data, not a running private VNBot tenant.

## Real origins, separated
Pinned public source: https://github.com/aikingcorp-spec/VNBot/tree/9d274e386b3db39f7b5e1714c4ed78283c10cdc2
1. `apps/www/landing-v2/product-showcase.mjs` is invoked unmodified in `build.mjs` with the real `html.mjs` and `icons.mjs`; `.mini-room`, `.mini-schedule`, `.mini-decision`, `.mini-files` nodes are mounted directly into the film. Captions not used in the film are given empty text; the visible component example text is emitted by the upstream function. The composer adds layout and motion; it does not invent its own chat transcript. Four relevant components, not the whole product frontend.
2. Upstream landing CSS is included **before** original film overrides (scale, spacing and animation). Be Vietnam Pro and mascot WebP files are from `apps/www/public/landing`; the real light/dark wordmark SVG files from `apps/web/public/brand`. React 19.3.1, React-DOM 19.3.1, Lucide React 1.70.0 locked with npm integrity entries.
3. The VNBot source describes its own additions/modifications as **AGPL-3.0-only** and includes Apache-2.0 upstream notice. This standalone companion keeps the demo and its pinned fetch recipe separate from the generic renderer. It does not relicense VNBot code, grant trademark rights or change Raven's license. See `licenses/` after fetching, font OFL and named upstream materials. Marketing labels, director's camera, rhythms and transitions in `scene.html` are original for this example.
4. `prepare.py` fetches only a small, explicit set of pinned public files. Downloaded inputs are SHA-256 checked against `source-digests.json`; an unexpected cached file is rejected. It never fetches a commercial soundtrack or paid footage. This directory does not vendor VNBot or bundle browser, dependencies or FFmpeg binaries.

## Reproduce
From a fresh copy of the example on a disposable dev machine, not a production VPS:

```sh
python3 -m pip install -r requirements.txt
python3 prepare.py
npm ci --prefix src/apps/web --ignore-scripts --no-audit --no-fund
node build.mjs
# Python deps at capture time: playwright 1.62.0, Pillow 13.0.0, numpy 2.3.5.
# Install matching dependencies in your venv if missing. Requires FFmpeg/ffprobe,
# headless Chromium, Python >=3.10, Node supporting ES modules.
export CHROMIUM=/absolute/path/to/chrome
RAV=/absolute/path/to/build-blood/rav
python3 render.py --render
"$RAV" inspect out/VNBot-Ca-Sang.mp4 out/inspect-html-reference.json out/inspect-html-shots
python3 render_native.py "$RAV"
python3 verify.py
python3 hard_case.py "$RAV" my-build
```

Already have your own generated source plates? No browser/dependencies needed to rerender the final:
```sh
/path/to/rav validate out/edit-endcard.json
/path/to/rav compose out/edit-endcard.json out/my-fresh-cut.mp4
```
Raven intentionally refuses to replace an existing output. Choose a fresh filename or clean output directory. The two artifacts at 24 fps are deterministic in timing and geometry; encoded bytes depend on codec/platform versions. `verify.py`'s proof-sheet label font uses the standard DejaVu Sans location on Debian. A visually different Chromium version may change rasterization. Native input clips must match dimensions, fps and color metadata.

## Actual measurements on the Dot cloud machine
- Browser authoring/capture of six clean plates: **49.926s**. Original editorial reference capture (separate pass): 40.14s. Both are offline and have different purposes.
- Blood-backed marker extraction: **0.802s** for the 24s reference (640×360); composition and final encode at 720p: **3.011s**. One local run, not a cross-engine speed claim.
- Exact marker geometry on 76/76 present frames (500 preceding absent), and 37/37 present in the two-second fixture. Evidence: report-endcard.json/report-mini.json. This is controlled matte-assisted tracking, not semantic tracking.
- Independent encoded-video verification sampled 18 frames: unchanged shots mean RGB error 0.34–0.86/255 vs encoded source plates; overwritten region mean change 25.86–35.02 vs frame background 0.03–0.12. No audio stream.
- Baseline natural-cut detection on the 24s **unmarked** reference scored 4/5 real cuts with **3 false positives** on flash tails (one pale→pale cut missed). See `verification.json`. Do not use the authored edit plan as detection ground truth input. The held-out comparison is separate. This does not establish HyperFrames parity.

