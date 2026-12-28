# Raven agent edit plan (v1)

The stable handoff is local media + JSON + an ordinary executable. No API keys, browser, network request, model SDK or background server at runtime.

1. **Inspect:** `rav inspect reference.mp4 report.json contacts`. Read the cut frames, excluded flashes, shot ranges, sheet frame IDs, and warnings. Open `contacts/contact.ppm`. `rav analyze` is a different, legacy wipe/rectangle timeline; use `transfer/render` for that format. No tool recovers source project files, original fonts, or hidden pixels.
2. **Measure:** `rav track reference.mp4 motion.json 150 70 218 14` samples a distinctive color in **decoded Y,U,V**, not an RGB hex code. Options: `--dense` for per-pixel sampling instead of the default ≤320-cell long edge. Measurements serialize normalized rectangles on inclusive time spans, a heuristic confidence and counts for missing/ambiguous frames. Two equally plausible disconnected islands abstain. Review visual evidence: large backgrounds, hue shifts and occlusion may confuse identity. An all-empty track is valid, **not** successful detection.
3. **Edit:** Write `raven.edit/v1` JSON (see below and the JSON schema). Use only local, authorized media. Clip bounds are **source frame indices [in,out)**. Layer keys are **global output frame indices**, inclusive. Positions are normalized left, top, width, height of the output canvas. Origins may leave the canvas (−4 through 4), sizes may exceed it (0 < size ≤ 4); only visible pixels are composited, without squeezing the asset to fit. Ease applies from a key to the next (`linear`, `smoothstep`, or `hold`); opacity ranges 0–1. Gaps between segments hide the asset. Later layers paint over earlier layers.
4. **Validate and render:** `rav validate edit.json`, then `rav compose edit.json output.mp4`. Validate checks syntax, ranges and file references; render also decodes and checks media compatibility and length. Composition intentionally exports **silent** H.264 MP4. `rav stamp target.mp4 track.json asset.ppm output.mp4` instead stamps a single component, preserving target AAC if present. Assets can be a static PNG (RGB, grayscale, indexed, or straight alpha; up to eight bits/channel), P6 PPM, P7 PAM, or an authored `.vector.json` shape/caption drawing. PNG and vector are decoded or rasterized in the Raven process. No automatic HTML recreation. Use `rav capabilities` to check optional shaped Unicode text support.
5. **Verify:** check decoded frame count, dimensions, motion at first/middle/last key and actual cut timing. Empty measurements, poor matches, unsupported effects and missing layers are findings; don't label the result a reproduction.

```json
{
  "schema": "raven.edit/v1",
  "fps": 30, "audio": "mute",
  "clips": [
    {"source": "opening.mp4", "in": 30, "out": 90},
    {"source": "closing.mp4", "in": 0, "out": 30}
  ],
  "layers": [
    {"asset": "brand.ppm", "segments": [{"keys": [
      {"frame": 3, "box": [0.10,0.25,0.30,0.20], "opacity": 0, "ease": "smoothstep"},
      {"frame": 21, "box": [0.25,0.25,0.30,0.20], "opacity": 1, "ease": "hold"},
      {"frame": 55, "box": [0.25,0.25,0.30,0.20]}
    ]}]}
  ]
}
```

For measured movement use `{"asset":"brand.ppm","track":"motion.json"}` instead. An external track's duration and frame rate must match the output sequence (not just the reference). Remap or trim measured frame indices explicitly when reordering. Validate checks disjoint ordered keys, bounds, opacity and ease; an asset must resolve beneath the plan directory, including through symlinks. This is **not a sandbox**; run untrusted media or projects in an isolated environment.

All clips share the same rate, canvas, pixel aspect ratio and color metadata. Render paths explicitly reject rotated/mirrored streams; bake orientation into a normalized copy first. New JSON/MP4 outputs stage on the destination filesystem and never intentionally overwrite an existing file. Unsupported edit fields (including misspelled layers, speed/pan/audio settings or key options) are errors, not silently ignored features. Use SDR BT.601/BT.709, even dimensions and fixed-rate 8-bit YUV420P; default color matrix for unspecified inputs is BT.601. No HDR/color-gamut conversion. Encoding restarts at output frame 0. Consecutive forward cuts on one source share a decoder. On longer eligible local H.264/avc1 MP4s, Raven can index compressed sample PTS, verify their constant-rate grid and seek to a verified IDR. It checks each emitted PTS against the ordinal table; an ambiguous random-access result is discarded and rerendered sequentially. Unsupported codecs, non-indexable containers and files larger than 512 MiB use frame-accurate sequential decode, not approximate seeking. Use `rav compose EDIT.json OUT.mp4 --linear` to force grouped sequential decoding. The JSON on stdout distinguishes decoded frames, indexed compressed packets and fallback counts. It does not count encoder work, and is not a duration estimate. Any actual changed-rate/unsupported frames still fail explicitly. There are no audio-layout edits yet. For source media use a copy normalized to the target specs when needed.

Agent integration: copy `skills/raven` to an agent that supports skills and point `RAVEN_BIN` or `PATH` at an installed executable. For any host with shell tools, providing the schema and commands is sufficient; a text-only model without an execution tool cannot render.

**Resource scope:** at most 16 megapixels per supplied artwork, 32 megapixels combined across distinct artwork. Repeated layers share the same decoded pixels. `validate` checks schema, timing and asset paths, not actual decodability; verify with a real render.

**Sampling:** Use `"sampling":"quality"` on small type/logos and `rav stamp target.mp4 track.json badge.pam result.mp4 --quality`. Each axis uses area averaging for reduction or bilinear enlargement. Alpha is premultiplied during filtering; fully transparent hidden RGB is irrelevant. This is SDR working-space filtering, not HDR/linear-light compositing. Nearest remains the default for pixel art and backward-compatible outputs. The included [pixel benchmark](../benchmarks/results/raster-quality-linux.json) compares decoded results against independently prefiltered artwork, not a subjective design score.

## Transitions between two real clips

An optional `transition` belongs to the **incoming** clip. It overlaps the final N source frames of the preceding clip with the first N of this one, so total output length is `Σ(out−in)−Σ(N)`. For example, two 24-frame clips and a four-frame overlap give **44** output frames. Output frames 20–23 combine A[20–23] and B[0–3] at incoming weights 20%, 40%, 60%, 80% for linear ease; output 24 is B[4]. Every global-time graphic is applied **after** this mix, never twice. Timings in original source files don't change.

```json
{"schema":"raven.edit/v1","fps":24,"audio":"mute","clips":[
  {"source":"A.mp4","in":0,"out":24},
  {"source":"B.mp4","in":0,"out":24,"transition":{"type":"dissolve","frames":4,"ease":"linear"}}
]}
```

Types: `dissolve`, `wipe-ltr`, `wipe-rtl`, `wipe-ttb`, `wipe-btt`; ease `linear` (default) or `smoothstep`. A wipe reveals the incoming plate in its named direction using the full-resolution luma boundary; 4:2:0 chroma cells crossing the boundary blend in proportion to coverage. The dissolve interpolates native SDR YUV sample values using fixed Q16 weights: this is a **sample-space**, not physically linear-light, crossfade. The first clip cannot have an incoming transition; successive overlaps cannot occupy the same source frame. Each overlap is 1–240 frames bounded by both clip lengths. Mixed source geometry, color metadata or frame-rate must be normalized before composing.

At most two source cursors run inside a transition. They stream one presentation frame each and use the same seek checks as hard cuts. Memory for the effect does not scale with overlap duration. No intermediate video, disk spool, or hidden audio track. `--linear` forces sequential source access for QA, **not** linear color.

## Authoring and delivery

A layer can refer directly to `badge.vector.json`; `rav vector badge.vector.json badge.pam` also writes a portable straight-RGBA raster for review. Shapes, fills and positions are fully editable. [Vector contract](VECTOR_ASSET.md). With a FreeType/HarfBuzz-enabled build you can set one line of UTF-8 using a specifically supplied, licensed project-relative font. No font downloads, fallback-font guessing, HTML, text extraction, fitting or CSS layout.

Use `logo.png` directly for an existing logo. Former P6/P7 artwork remains byte-compatible. PNG supports standard or unprofiled sRGB at ≤8 bits (including palette/grayscale color keys); APNG, alternate color profiles, tagged EXIF geometry, 16-bit and oversize inputs must be normalized deliberately first.

For progressive playback on a server without HTTP Range, append `--faststart` to compose, stamp or render. It relocates the completed MP4 movie index before its media payload; it does not make the actual codec faster. Default export layout is unchanged. Legacy render/stamp preserve the selected AAC packets, language, start offset and declared audio tail for supported MP4s; other audio streams are not preserved. Use an external audio editor to mix or retime; compose is explicitly silent.

## Retain a foreground on top of replacement artwork

`{"restore":"plate","matte":"popup-alpha.png","track":"popup-motion.json","sampling":"quality"}` is an explicit layer after a new background or card. It restores the **current output frame’s underlying plate**. If two clips are transitioning, that means their already-mixed plate; it never arbitrarily selects a source clip. It preserves new text appearing in a tracked popup because it does not replay a frozen crop. The matte uses its **alpha** (not luminance) × track opacity; supply straight RGBA/PAM/PNG or an explicitly authored vector silhouette. RGB-only inputs are refused as mattes; an explicitly supplied alpha channel containing only 255 restores a full rectangle. Outside the rect/in a gap, the preceding layers show through. Layers after this layer still draw on top.

Only frames with an active restore hold a reference to the original plate. 4:2:0 chroma is restored using the mean coverage of corresponding four luma samples. A matte is supplied by the editor: Raven does not infer the unseen background or extract a perfectly clean foreground from already flattened translucent edges. Such edges may carry their old background colour.
