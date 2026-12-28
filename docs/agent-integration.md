# Give an agent the local Raven editor

Raven is an executable, not a hosted model. Install it on the **machine that agent commands run on**. A binary on a laptop is not automatically visible in a remote Codex, Claude, Pi or VNBot session. The agent needs a shell/command tool, read access to authorized inputs, and write access to the project output. No API key, daemon, browser or model account is needed for Raven itself.

## 1. Build into a private directory

Tested route: Linux x86-64. Start with a trusted checkout of the exact revision and its separately installed build dependencies. Do this on a development machine, **not a busy VPS that serves customers**. If you already have a verified binary, skip this section.

```sh
python3 scripts/raven_agent.py install --source . --build-dir .raven-agent-build --prefix .raven-agent-install
```

This standard-library helper builds the portable kernels with CMake, installs into a new local prefix and runs the full render smoke. It does not install packages, change global settings, download third-party code, or configure any model. Both named directories must be unused and have existing parents. A successful run returns JSON with the binary/skill/helper paths, binary SHA-256, executable size and smoke evidence. Set `--cmake /absolute/path/to/cmake` for a separately installed CMake; use `CMAKE_PREFIX_PATH` or your platform's documented environment for matching dependency locations. Add `--media-prep on` to require native normalization (optional matching libswscale development library and FFV1 encoder; Debian dev package `libswscale-dev`), or `--media-prep off` to omit it in a shape/editor-only installation. Add `--text on` to require actual FreeType+HarfBuzz font shaping (separately installed development libraries), or `--text off` for a shape-only build without these optional libraries. The default is auto-detection; report the actual capability, not the requested setting. Build concurrency defaults to 2 (`--jobs 1` through `--jobs 4`); a separate build machine is preferred. An interrupted/failed build leaves the selected directories for inspection; use fresh paths after fixing the actual error.

**Pinned source install (recommended for a shared agent kit):** choose the exact full commit SHA your team verified. A known-good checkpoint is below: `cc17319612577dddf549a8a24c4d24796527af55` passed the native Ubuntu, Windows, macOS and Debian Blood jobs in [this actual GitHub Actions run](https://github.com/tonynak04-source/Raven/actions/runs/52373696790). This does not claim that every later commit passes or that the platform client auto-discovers Raven. A separate clean text-enabled Linux source installation of that revision took 58.952 s on its measured cloud builder, installed 24 files totaling 1,157,350 bytes before its generated receipt (excluding system dependencies and build tree), and verified all payload hashes. Other toolchains can take different time/space.

```sh
git clone https://github.com/tonynak04-source/Raven Raven
cd Raven
REV="cc17319612577dddf549a8a24c4d24796527af55"
git checkout --detach "$REV"
python3 scripts/raven_agent.py install --source . --expect-revision "$REV" --build-dir ../raven-build-verified --prefix ../raven-install-verified
```

The explicit pin is checked before building. A different HEAD, changed tracked/nonignored files, or missing Git checkout metadata is refused; the helper never resets, fetches or changes your source. Use a clean clone rather than a worktree being edited by another agent. Tracked source is checked again after the build. The source pin is not a guarantee about external system libraries/compiler versions or ignored files; build prerequisites must still match. To require native text at this checkpoint, append `--text on`; that needs local FreeType and HarfBuzz development libraries. Later helper commands in this guide may postdate this tested checkpoint: always inspect the installed binary capabilities/help/schema rather than assuming the latest guide applies.

A verified helper install writes a local `share/raven/install-receipt.json` inside its chosen prefix with source revision metadata, binary hash, actual advertised CLI capabilities and smoke results, optional helper/dependency availability, and per-file SHA-256/bytes for the installed payload. The footprint excludes the receipt itself, build directory, symlinks and system shared libraries. A direct manual CMake install does not automatically create this helper-specific receipt. No API keys, model credentials or external account actions are part of installation.


**Manual fallback (no Python required for building):**

```sh
(
  set -eu
  build="$PWD/.raven-agent-build"
  prefix="$PWD/.raven-agent-install"
  test ! -e "$build" && test ! -L "$build" || { echo "choose a fresh build directory" >&2; exit 1; }
  test ! -e "$prefix" && test ! -L "$prefix" || { echo "choose a fresh prefix" >&2; exit 1; }
  cmake -S . -B "$build" -DCMAKE_BUILD_TYPE=Release -DRAV_BLOOD=OFF -DCMAKE_INSTALL_PREFIX="$prefix"
  cmake --build "$build" --config Release --parallel 2
  cmake --install "$build" --config Release --prefix "$prefix"
)
```

Dependencies: C++20 compiler, CMake ≥3.20 and a generator (e.g. Make/Ninja); nlohmann/json headers, FFmpeg development headers/libraries for **avformat, avcodec and avutil**. Encoding requires libx264 support in the FFmpeg runtime that Raven actually loads. A standalone `ffmpeg` program on PATH is neither sufficient for compiling nor required for running the native editor. On Debian-family systems the relevant dev packages are `nlohmann-json3-dev`, `libavformat-dev`, `libavcodec-dev`, `libavutil-dev`; provide these on the build machine rather than modifying a production VPS. The optional agent helper below requires Python 3.9+ standard library, no pip packages. Do not bundle FFmpeg, encoders or a Blood toolchain without reviewing their respective redistribution terms.

macOS and Windows are build targets: a Linux run does not establish either native platform. See the workflow on the **exact revision** for tested OS/dependency versions. On Windows use the documented UCRT64 toolchain, keep its shared DLLs discoverable and use the installed `bin/rav.exe`. On macOS Homebrew prefixes may need `CMAKE_PREFIX_PATH`. If an OS build/test wasn't run, report it as unverified. Experimental Blood builds are Linux-specific; this setup doesn't download Blood and deliberately builds the portable kernels.

## 2. Prove the agent's environment can render

Run in the actual sandbox/session, not just on the host. Use the explicit executable path. Examples below assume you are still in the Raven checkout.

```sh
python3 scripts/raven_agent.py doctor --binary "$PWD/.raven-agent-install/bin/rav" --smoke
```

Exit 0 plus JSON `ok:true` means the named executable produced the reported result. The default checks version, required commands, edit schema, advertised native capabilities and built-in selftest; a render smoke is separate. With `--smoke`, the helper manufactures its own eight-frame reference, follows a moving patch, inserts a new white raster both with `stamp` and with `compose`, reopens both MP4s and checks all 16 overlay placements against the known trajectory within 2 px. A third render places four translucent/opaque bands partly off-screen: two visible bands must occupy the expected bounds across eight frames, and the cropped red band must never appear. It uses a disposable directory and no external media, FFmpeg CLI or network. When advertised, `swatch` is checked against exact uniform and mixed ROI values, and `frame` against the known frame ordinal, timestamp, PPM colors and PNG header/metadata. For advertised crop output, smoke checks native crop RGB against the full same-frame preview. The independent frame-preview regression decodes both image formats and compares actual pixels; header checks alone are not that test. For a build advertising native PNG and shapes, smoke also renders those actual assets with clipping/alpha and checks the known shape placement. When the EDL schema supports an incoming transition, it renders a 14-frame two-clip dissolve and, with swatch available, verifies the expected intermediate luma values; advertised faststart is checked by actual top-level MP4 atom order. When a restore layer is supported, it restores three alpha coverage levels from the original current plate and checks decoded luma. Text shaping is reported by capability but not tested with a real font without a caller-provided authorized font. A green smoke proves this tiny SDR path, **not** style fidelity, client discovery or arbitrary-video compatibility. The returned binary hash lets a report distinguish installed executables even if several have the same version string; command names come from that executable's help, not a hardcoded marketing list. The listed commands are discoverable, not each individually exercised by the smoke. For diagnostics the helper honors an explicit `--binary`, then `RAVEN_BIN`, then `rav` on PATH. A broken explicit path is an error, not an invitation to use a different binary. The helper never edits PATH or shell profiles.

## 3. Connect one agent, or just call the binary

* **Any shell-capable agent:** give it the absolute path, a local project directory and the standalone `skills/raven/SKILL.md`. No plugins needed. Check `rav schema` for the format understood by this **binary**.
* **Agents with skill discovery (Codex, Claude Code, Pi, etc.):** choose a skills root your particular installation is configured to read. Prefer a workspace-scoped root. This command copies **only** Raven's own `SKILL.md` into its `raven/` subfolder. Identical attachments are idempotent. An existing customized skill, an unexpected file, symlink or reparse point is left untouched. Exact bytes are compared, including line endings. This is a trusted local installation tool, not a hostile filesystem sandbox. No credentials, global config, hooks or permissions are changed.

  ```sh
  python3 scripts/raven_agent.py connect --skill skills/raven/SKILL.md --skills-root "/absolute/path/to/your/existing/skills-root"
  ```

  If using the installed prefix, the skill is under `share/raven/skills/raven/SKILL.md`. Start or refresh the agent session according to its own instructions; successful copying **does not prove the model discovered the skill**. Ask it to print its Raven executable path/version and then run the smoke itself. If discovery is unavailable, explicitly give the host the skill text and the executable path.

**Try this as a first task:** “Use the supplied local Raven executable. Inspect the attached reference, return actual dimensions/fps and three observed frame numbers. Use my replacement asset on a compatible target, deliver the editable plan and playable MP4, then check the rendered frame count and the overlay before/middle/after. If a boundary or motion cannot be measured reliably, show the gap.” The host must be allowed to run the command; no chat-only model can do it merely by reading a skill.

### What three independent downstream agent tests showed

Freshly installed Linux prefixes and copied skills were provided to three independent Sol 6.2 Low consumers without source code or fixture-generation scripts. Each had a different controlled 48-frame reference containing a moving colored block, seven-frame absence, same transparent three-bar replacement, and an existing deliverable to preserve.

* All three consumers returned an editable plan, track and new MP4. An independent decoder scored all 41 visible shapes with mean and worst IoU 1.0, all seven absence frames had no stray white pixels, and original input SHA-256s were unchanged in all runs. Each output was 128×80 at 24 fps, 48 frames, silent H.264.
* The first measured the color by raw FFmpeg/Python extraction; the second used the new `swatch` command to confirm the selected color but still decoded raw frame pixels to select its rectangle. Native swatch alone did **not** eliminate manual region selection. The third used the new native `frame` PNG with visual ROI selection and `swatch`, then native tracking/composition. External FFmpeg/ffprobe were used only for post-render independent QC, not reference measurement or creating the edit. Successful native invocations were 9, 11 and 15, respectively (the third included five frame previews). Actual elapsed task times were about 90s, 60s and 76.6s, including environment discovery and write approvals. The third task explicitly preferred the native visual route; different fixture content, setup and prompt are not a causal speed benchmark.
* These are explicit installed-skill invocations of controlled symbolic fixtures, not client auto-discovery or general media/model quality tests.


## Normalize incompatible media explicitly

An inspector result is not proof the clip can be edited. If the installed capability `prepare_media:true` is available, use the native opt-in normalization for compatible authorized SDR source media, e.g.:

```sh
rav prepare-media original.mp4 compatible.mkv --width 1280 --height 720 --fps 30/1 --fit contain --mute
```

Choose a deliberate output canvas and cadence (even dimensions, fit contain or centered cover). The operation writes a new progressive square-pixel 8-bit limited BT.709 YUV420P FFV1 Matroska intermediate plus a machine-readable `raven.prepare/v1` receipt on stdout. The file is losslessly encoded **after** resample, display geometry and color transformations; transformed pixels and retimed display samples are not universally lossless. The mapping lists half-open output-frame runs with actual source ordinal/PTS. Use it to remap measured source timing; the newest displayed frame at each destination time wins, with no interpolation. Source sample aspect ratio is applied before supported display rotation. Contain adds padding; cover crops the result—review geometry before composing.

The mandatory `--mute` is an explicit discard-of-audio choice; preserve the original unchanged and do not use this command to silently remove sound the caller wishes to retain. Use an appropriate authorized synchronized-audio workflow when required. Known HDR/wide-gamut or unsupported transfer metadata is refused, not tone-mapped. Add `--assume-bt709` only when the source is independently known to be compatible SDR BT.709 and tags are missing; do not force it on merely to get past an error. Normalization needs optional local libswscale development/runtime support and an installed FFmpeg FFV1 encoder. Older or minimal builds may not advertise it. Test the actual output; the tiny installation smoke covers known SDR cadence/mapping, not general color-science validation. See [PREPARE.md](PREPARE.md) for the exact format limits and separate source tests.


## Native frame → swatch → track

First inspect the reference, then use the actual installed CLI to create a selected-frame visual preview:

```sh
rav frame reference.mp4 24 observed.png
```

Open the PNG in your agent's image viewing tool. Native `frame` reports the actual decoded frame index, presentation timestamp, source dimensions and preview dimensions (long edge ≤960). Its visual output is raw coded pixels without letterboxing; orientation/SAR transforms and HDR tone mapping are not applied. Normalize any box picked in this image by the **preview dimensions**; e.g. an 80×40 interior at x=120,y=80 in a 480×270 preview gives `[0.25,0.296296,0.166667,0.148148]`.

```sh
rav swatch reference.mp4 24 0.25 0.296296 0.166667 0.148148
```

When the linked FFmpeg lacks PNG encoding, use `rav frame reference.mp4 24 observed.ppm`. To repackage identical P6 preview pixels into a PNG without an external media CLI, invoke the optional installed helper at its actual path:

```sh
python3 scripts/raven_agent.py png observed.ppm observed.png
# works on contacts/contact.ppm too; use a fresh output filename
```

This Python helper requires only the standard library, rejects malformed/oversized previews (>4 megapixels) and existing output paths. It makes no color conversions. If the image is downsampled, fine UI components may be lost; select a larger visible patch, not a fabricated boundary. For tiny UI elements, use the advertised source-crop option to avoid losing detail in a full-frame preview:

```sh
rav frame reference.mp4 24 detail.png --crop-px 840 320 400 220
```

Coordinates are coded integer source pixels, half-open fully in-frame XYWH. The crop is sampled at original resolution when both dimensions are ≤960, otherwise it is reduced to the same bounded preview. The JSON tells you the source crop and exact coordinate mapping. To choose a swatch/track box from the crop, add its origin and scale appropriately: for a preview box `[x,y,w,h]`, crop `[cx,cy,cw,ch]`, preview size `[pw,ph]` and coded source size `[sw,sh]`, use `[(cx+x*cw/pw)/sw,(cy+y*ch/ph)/sh,w*cw/pw/sw,h*ch/ph/sh]`. Do not treat normalized crop coordinates as full-video coordinates. A smaller native crop may improve visual readability; it is not text recognition or semantic identification.

A text-only agent may ask for a known ROI or run authorized local pixel analysis when a distinctive seed can be established; adapting to lack of vision is separate from verifying renderer capability.

Read `median_yuv` as three integer arguments for `rav track`. It uses decoded frame bytes, not a screen color or RGB conversion. The ROI must be fully visible; `roi_pixels` reports its rounded half-open rectangle. `samples` never exceeds 4096; for a large region it is a regular-grid approximation, not exhaustive. P10, P90, MAD and joint near-median fraction expose noisy/mixed regions. A high fraction is **not** calibrated tracker confidence; `mixed_roi=true` is a prompt to sample a cleaner region or use appearance tracking. Source color metadata is reported without conversion. Strict native swatch/track expect even fixed-format CFR YUV420P; a broad inspector pass (or full-range `yuvj420p`) is not enough. Sampling stops at the chosen frame, so early success cannot verify the rest of a VFR clip.

For a measured dense track, `rav simplify motion.json sparse.json 0.75 0.01` (if available) bounds geometric difference from the input at integer-frame times, preserving gaps; a tiny positional change can still move a crisp raster edge. `rav compose` uses nearest-neighbor sampling by default. If the current schema lists `"sampling":"quality"`, opt individual layers in for smoother scaled artwork; similarly `rav stamp ... --quality` if advertised by help. Compare actual frames. Don't represent these as source-motion accuracy or guaranteed aesthetics.


## Optional helpers: review cuts, fit transitions, make editable assets

The installed helper inventory reports whether optional script files are present and their external programs are on PATH, **not** whether those programs or scripts have completed a test. Use installed paths under `share/raven/tools/`, or the matching checkout paths under `scripts/`. Core native editing does not require these utilities or a separate FFmpeg executable.

| Task | Optional local command | What it actually does |
|---|---|---|
| Visual adjudication of cuts | `python3 scripts/cut-contact-windows.py ref.mp4 proof-new --native /path/to/rav --include-hard --include-transients` | Creates a new folder with locally decoded PNG proof windows and a hash-bound decision template. Needs `ffmpeg` and `ffprobe`. |
| Apply the reviewed edit | `python3 scripts/review-to-plan.py project/ref.mp4 proof-new/index.json decisions.json project/reviewed.json --rav /path/to/rav` | Requires all automatic hard candidates to be explicitly reviewed. Use `--order 5,1,4` to reorder approved shots; uncertain rows block export. The resulting EDL stays editable and the receipt preserves source/decision hashes. Needs `ffprobe`. |
| Transfer a bracketed observed transition | `python3 scripts/fit-transition.py ref.mp4 --from 61 --to 98 --out transition.json` | Requires at least three stable frames at each end; indices inclusive, 9–112 total. Fits directional wipe/dissolve timing/ease only when distinguished by the evidence. Needs `ffmpeg` and `ffprobe`. |
| Identify original transition sources | `python3 scripts/rank-known-sources.py ref.mp4 --manifest sources.json --from 61 --to 98 --out ranking.json` | Ranks 2–16 explicitly authorized, compatible candidate source paths; no crawl, retrieval or guessing identity when evidence is ambiguous. Needs `ffmpeg`, `ffprobe`. |
| Fit a transition from two known originals | `python3 scripts/fit-known-transition.py ref.mp4 --left original-a.mkv --right original-b.mkv --from 61 --to 98 --out fit.json` | Aligns moving originals and compares actual composite pixels, or abstains. Supports a bound ranking receipt (see FIT_TRANSITION.md). This is not flatten-only arbitrary moving-source recovery. Needs `ffmpeg`, `ffprobe`. |
| Whole authorized clip review | `python3 scripts/timeline-evidence.py scan ref.mp4 new-scan --rav /path/to/rav` | Joins native hard candidates, gradual nominations/fits and actual visual proof. Bounded frame count; not a semantic detector. Resolve a copied decision template before plan export. Needs `ffmpeg`, `ffprobe`, Raven. |
| Portable visual review packet | `python3 scripts/timeline-pack.py new-scan/index.json new-review.zip --max-groups 12` | Local hash-bound ZIP of review images/index/template; omitted or unresolved groups are not silently approved. Contains source pixels even without the full video; only give to authorized partners/agents. Python stdlib. |
| Apply multiple measured transition fits | `python3 scripts/transfer-transitions.py ref.mp4 targets.json project/edit.json --end 148 --fit first.json --fit second.json --rav /path/to/rav` | Uses all investigated reports, including abstentions. Any unresolved bracket intersecting the requested range blocks export; same reference hash, compatible target clips and actual source timing required. Needs `ffprobe`. |
| Import authorized vector art | `python3 scripts/import-svg.py logo.svg logo.vector.json --width 627 --height 187` | Converts an explicitly supported solid-path SVG subset to native geometry, rejecting external resources and unsupported features. Python standard library only. Read VECTOR_PATH.md. |
| Optional second hard-cut detector | `python3 scripts/crosscheck-cuts.py ref.mp4 cross-new.json --rav /path/to/rav --hyperframes /path/to/hyperframes` | Runs an already installed local HyperFrames CLI as a separate observer, not its hosted reverse service. Does not download it or treat agreement as ground truth; requires `ffprobe`. |

Read [INSPECT.md](INSPECT.md) before visual adjudication: review actual proof images and write source-bound verdicts, not a guessed list of cuts. If the source has audio, review-to-plan refuses a silent export unless `--allow-mute` is explicitly appropriate to the task. Resolve uncertain or missing windows before export; preserve both the original report and the decision receipt. Review plans are supported on compatible local CFR SDR inputs, not every format inspection accepts.

Read [FIT_TRANSITION.md](FIT_TRANSITION.md) for whole-clip scan → explicit visual resolve → source-bound plan, review budget handling, and observed transition fitting. Internal scripts `timeline-proof-images.py` and `timeline-ranking.py` need to remain alongside their installed helpers; do not run them as standalone tools. A visual packet contains source-derived pixels and is not automatically safe to upload. Its result may be `abstained`; the best candidate is not automatically permission to choose an effect. On `fitted` only, copy `incoming_clip_transition` to the incoming clip in the editable plan. Real overlap subtracts frames, so fix global layer timing and check output duration.

For static graphic assets, first run `rav capabilities` (if available). Native unprofiled/sRGB still PNG works only within documented format limits; use locally authorized artwork. Use `rav vector caption.vector.json caption.pam` or a direct `.vector.json` asset for editable rectangle/rounded panel/circle shapes. Text nodes require an actual caller-authorized font inside the project and a build advertising `vector_text: freetype+harfbuzz`; no font fetching is implied. See [VECTOR_ASSET.md](VECTOR_ASSET.md). The shapes/text are static artwork; layer timeline controls motion. Where the native build accepts paths and the bundled `import-svg.py` is present, a supported self-contained solid-path SVG may be imported into native editable geometry instead of redrawing a genuine logo. See [VECTOR_PATH.md](VECTOR_PATH.md). Unsupported SVG features are refused, not silently approximated. A shapes-only build does not silently approximate text. Use an authorized rendered caption if text shaping is unavailable.


If the exact installed CLI advertises `fit-callout`, use its narrower inverse-fitting path for a panel, not an arbitrary UI screenshot:

```sh
rav fit-callout reference.mp4 24 320 200 260 100 inferred.vector.json
```

Choose one high-contrast opaque flat rounded/rectangular panel; coded crop must be within the supported 16–768×14–384 pixel bounds and include at least two pixels of uniform backdrop around every edge. This outputs observations and an editable vector only when the heuristic returns `status:"fit"`; exit 3 with no asset means abstention, not permission to invent a shape. Supply exact authorized text and a permitted font explicitly via `--text LINE --font relative/font.ttf` if you want to fit a known line on a text-enabled build. It does not recognize text/font names from pixels, infer hidden layers or export an arbitrary design as source. Compare the regenerated artwork to native crop evidence. When the compiled capability `relabel:true` is advertised, copy-only text editing can be guarded directly:

```sh
rav relabel inferred.vector.json revised.vector.json --from "OLD" --to "NEW"
```

The new file must be beside the original so the authorized relative font path stays valid. One exact matched text node is required; duplicate or missing labels and explicit width-guard violations are refused. The engine renders/checks the changed label in the declared font, keeping the fitted baseline, anchor, alignment and all non-text properties. A measured optical ink-center difference from new glyphs/diacritics is not permission to move the baseline. Review a real decoded result; request a deliberate layout edit only when appropriate.


To retain existing foreground content above replacement artwork, use an editor-supplied alpha matte if the current edit schema supports restore layers:

```json
{"restore":"plate","matte":"foreground.pam","track":"motion.json","sampling":"quality"}
```

Place it after the replacement layer. The matte alpha (not luminance) times the track opacity restores the base before all overlays; after a transition, that base is the actual mixed plate. An opaque alpha rectangle restores the whole tracked region. Empty gaps restore nothing. Later graphic layers may still cover it. RGB-only mattes are invalid; use a permitted RGBA PNG/PAM or authored vector silhouette. A flattened clip does not recover a clean hidden background or a perfect translucent foreground; provide the matte. Review original/new boundaries in actual decoded frames.

To exercise the real source package without another build, use `python3 tests/agent_install.py <configured-built-directory>` on the exact checkout. It installs into an unused Unicode/spaced prefix, compares installed support files byte-for-byte, runs the installed diagnostic and verifies attachment idempotency plus preservation of a customized skill. The native matrix must actually pass on each platform before claiming package support; a canceled job is not a pass.


If the binary advertises `planar_key_rotation` and the current EDL schema includes the corresponding key fields, `angle` is continuous clockwise degrees in output pixel space and `anchor` is the pivot in normalized unrotated layer coordinates. This authors an explicit planar animation; it does not infer rotation/3D perspective from flat footage. Query the actual schema for allowed values and verify rendered edges, opacity and offscreen behavior. Use `rav compose ... --profile` only if advertised to measure that run's native stages; it is not a hardware-independent or model-latency benchmark.


### Audio is an explicit delivery choice

The default edit plan uses `"audio":"mute"`. If the exact executable's schema advertises `"source"` as an alternative and the caller wants existing authorized media audio, that mode can trim/crossfade compatible AAC-LC source tracks (44.1/48kHz, supported mono/stereo layout, sufficiently covered selected intervals). Check the working build's [EDITING.md](EDITING.md). It is not general multitrack mixing, arbitrary source formats, soundtrack generation or source-material recovery. Legacy stamp/render can preserve the selected supported AAC track. Never silently substitute silence when the requested result must retain audio; report an incompatibility and use an appropriate authorized audio-preserving local editing workflow. Native prepare-media always explicitly discards audio and is not that workflow.


## Common failures

| Symptom | Next step |
|---|---|
| Installer says CMake or a dependency is missing | Supply CMake 3.20+, C++20 compiler, FFmpeg dev headers/shared libraries and nlohmann/json in the build environment. A media CLI alone is insufficient. |
| Missing `inspect`, `track` or `compose` | Check the absolute path and `--version`. A v0.1 binary is not the new build. |
| Codec library/DLL missing or no H.264 encoder | Install/rebuild against matching system FFmpeg shared libraries with libx264; check the **agent's** loader path and permissions. |
| Smoke passes, downloaded reference fails | Inspect source pixel format/rate/color metadata and unsupported audio. When the selected footage may be silent, explicitly prepare an authorized disposable copy to compatible CFR YUV420P; otherwise arrange synchronized audio-preserving normalization. Keep the original. |
| “asset must be a file under the project directory” | Put the target, asset and track below the plan directory, not elsewhere behind an external symlink. |
| Frame preview seems rotated or color-inaccurate | Inspect reported display/SAR/HDR warnings. Use coded coordinates, or normalize a copy; PNG is lossless only relative to the preview RGB, not the source video. |
| Track exits 0 but misses component | Check `summary.measured` and evidence. Use `rav swatch ref.mp4 FRAME X Y W H` if this build advertises it: frame is zero-based and box normalized to coded pixels. Sample a uniform interior; mixed regions may produce a non-existent median tuple. Use `follow` for distinctive textured cards. |
| Connect refuses to replace a skill | Compare the existing file and opt in to an upgrade. Never delete someone else's customization to make a script turn green. |

For cut lists, inline keyframes, easing, clip compatibility and scope see [the editing guide](EDITING.md). Remove an installation by inspecting and removing only your chosen versioned prefix/skill; no system service needs stopping.
