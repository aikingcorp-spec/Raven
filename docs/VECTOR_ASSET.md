# Editable native overlay assets: shapes and real text

An agent can create editable typography, callout badges, panels and diagrams
without a browser, screenshot, generated SVG or manually painted raster file.
This is the **asset authoring** stage. Animation is the existing
`raven.track/v1` / `raven.edit/v1` timeline; vector artwork itself is
currently static. Text uses real font glyphs and shaping when the build
supports it, rather than code-drawn letter approximations.

```sh
rav capabilities
rav vector caption.vector.json caption.pam
# A .vector.json is also a directly usable asset.
rav stamp plate.mp4 motion.track.json caption.vector.json edited.mp4
```

A complete native overlay, `caption.vector.json`:

```json
{
  "schema":"raven.vector/v1",
  "width":640,"height":150,
  "background":[0,0,0,0],
  "shapes":[
    {"type":"roundrect","x":2,"y":2,"width":636,"height":146,"radius":24,"fill":[255,255,255,238]},
    {"type":"circle","cx":38,"cy":37,"radius":7,"fill":[36,209,114,255]},
    {"type":"text","x":64,"y":48,"size":20,"font":"fonts/Regular.ttf","text":"VNBot • CA SÁNG","fill":[20,104,59,255]},
    {"type":"text","x":28,"y":105,"size":37,"font":"fonts/Regular.ttf","text":"Một câu hỏi. Hai đồng đội.","fill":[28,28,28,255]}
  ]
}
```

Supply a font with permission to use it under the project directory. The
engine does not find or download fonts. Removing both text nodes gives a
valid shape-only asset.

## Contract

- Canvas pixels, origin upper-left; fractional coordinates are supported. The independent timeline still expresses XYWH in normalized output coordinates.
- `background` is optional, defaults transparent black. Colors are exactly four integer bytes **[R,G,B,A]**, not hexadecimal strings, CSS, or opacity fractions.
- `rect`: `x,y,width,height,fill`. `roundrect`: same plus `radius`, limited to half the shorter side automatically. `circle`: `cx,cy,radius,fill`.
- Shape order is painter order. Rectangles use left/top inclusive and right/bottom exclusive sampling; circle boundary samples are included. Antialiasing uses the deterministic 4×4 midpoint coverage grid; source-over operates on straight RGBA with sufficient integer intermediate precision before each quantization. Transparent pixels have zero RGB.
- Negative initial coordinates and off-canvas shapes clip predictably. No writing outside the allocated canvas. Shape geometry is in an RGB byte color space, not a linear-light, ICC-managed or HDR vector renderer.
- `text`: `x,y,size,font,text,fill`, optional `direction` (`auto`, `ltr` or `rtl`). Size in pixels, x is the left-side glyph-run pen origin (not a centre or right anchor), y is **baseline**, positive down. Render only one horizontal line/run per text item. Split mixed scripts/directional runs into separately positioned nodes. No bidi paragraph layout, line wrapping, align/anchor magic, automatic font fallback, emoji bitmap font, vertical type or HTML/CSS. A missing glyph is an error; mixed strong scripts are rejected rather than silently guessed.
- Repeat font paths to reuse a face within one asset. Loaded font path is relative to the spec file's directory; absolute paths, escape paths and symlinks resolving outside that directory fail.
- Canvas dimensions ≤8192 each, total ≤16,777,216 px. At most 4096 items and 200 million bounded raster-work units. Text line ≤16384 UTF-8 bytes, ≤8192 shaped glyphs per line, ≤65536 per asset; font bytes ≤32 MiB per file, ≤32 distinct faces / 96 MiB per asset. Host FreeType and HarfBuzz still process complex font files, so use trusted fonts; arithmetic/I/O limits are not a sandbox for an arbitrary malformed font.
- The direct file CLI also enforces a 1 MiB spec cap and refuses overwriting existing output. The compositor caches distinct artwork under its separate layer allocation ceiling.

## Build options and provenance

Geometry is original C++ and needs no graphics library. Optional text uses
FreeType + HarfBuzz via their public interfaces. Configure
`-DRAV_TEXT_BACKEND=ON` to require both installed development packages,
`AUTO` to detect them or use shape-only, or `OFF` for a shape-only build.
Use `rav capabilities` to determine whether text is enabled in the compiled
binary. A shape-only build refuses text with a clear error; it never emits
placeholder glyphs. It is also valid to supply a correctly generated PAM/PNG
from another editor.

Reference material: [FreeType glyph metrics and rendering](https://freetype.org/freetype2/docs/tutorial/step2.html),
[HarfBuzz shaping overview](https://harfbuzz.github.io/getting-started.html),
[FreeType/HarfBuzz integration](https://harfbuzz.github.io/integration-freetype.html).
Native code uses these licensed libraries at build/runtime; no third-party
implementation copied into Raven. FreeType is offered under its FreeType
license or GPLv2; HarfBuzz uses a permissive MIT-style license. Consult the
respective [FreeType license documentation](https://freetype.org/license.html)
and [HarfBuzz COPYING](https://github.com/harfbuzz/harfbuzz/blob/main/COPYING)
when redistributing binaries with those libraries. No fonts are distributed
by this generic feature. Windows/macOS text configuration is supported via
the dependency discovery contract but has **not** been executed by the local
Linux benchmark. Actual native platform tests are separate.

## Reproducible verification

```sh
python3 tests/vector_asset.py ./build/rav
# On a text-enabled build, explicitly supply a font you have the right to use.
python3 tests/vector_asset.py ./build/rav \
  --font /path/to/DejaVuSans.ttf --keep /tmp/vector-checks
# Optional independent text layout reference (Pillow with libraqm installed).
python3 tests/vector_asset.py ./build/rav \
  --font /path/to/DejaVuSans.ttf --pillow-reference
```

The Python oracle uses exact rational alpha composition and a separately
written mathematical coverage test, not Raven's pixels as its own expected
output. 17 small raster fixtures (including 12 random-seeded overlays) pass
byte-for-byte for all RGBA components. Rejection tests cover unsupported
fields, malformed coordinates/colors, oversized canvases, existing-output
refusal, missing fonts, path escapes, unsupported glyphs and script runs.
The text test renders Vietnamese accents using DejaVu Sans; NFC and NFD
equivalent text gives identical bytes and an integer placement shift gives
the same alpha bitmap shifted by that amount. Compared with independently
assembled Pillow RAQM positioning (same font, different hinting/raster
settings) thresholded alpha-mask IoU: English 0.905, Vietnamese 0.879,
Arabic 0.976; maximum observed text bounding-edge offset 1 px. The optional
reference comparison is not a claim of browser-font or codec pixel parity.
