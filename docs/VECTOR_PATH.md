# Import a self-contained logo as editable, native geometry

The path feature keeps genuine logo outlines and colors rather than
substituting a font or approximating letters with rectangles. It renders
on the CPU with no browser, AI API, SVG renderer library or optional text
backend. Only the supported subset below is accepted.

~~~sh
python3 scripts/import-svg.py your-logo.svg actual-logo.vector.json \
  --width 627 --height 187
rav vector actual-logo.vector.json actual-logo.pam
# Use actual-logo.vector.json directly as an existing edit-plan layer asset.
rav stamp plate.mp4 logo.track.json actual-logo.vector.json edited.mp4
~~~

No automatic fetching, no remote resources. Only use a logo or design you
have the right to use. This operation does not change the logo's authorship,
trademark rights or license. Generic Raven includes no external logo files.
The existing separate VNBot demo has a pinned public asset-fetch recipe,
not a change to the Raven engine's licensing.

## Explicit subset (not arbitrary SVG)

The stdlib Python importer accepts one UTF-8 document ≤1 MiB, explicit
viewBox and root mapping xMidYMid meet. Elements: root svg, nested
g, path. Solid fill values: #rgb, #rgba, #rrggbb, #rrggbbaa, black,
white, none. Inherit fill, fill-rule and fill-opacity normally.
Path-only opacity is supported; group opacity is **refused** because
multiplying opacity into individual child paths changes overlapping artwork.
Nested transforms accept only translate, scale, matrix. Transforms and
viewBox are composed into the native affine. Root transform, SVG strokes,
gradients, CSS, classes, clipping/masking, image/use/text elements,
scripts, foreign objects, processing instructions, XML DTD/entities,
external URLs, unknown tags and unknown attributes all fail instead of
silently rendering incomplete art. Each error identifies the source
element where possible. For such artwork supply a raster image produced
by a suitable renderer, or extend this explicit contract under review.

Raven path commands: M L H V Q C Z and their lower-case relative forms.
Implicit repeated parameter groups are supported, including subsequent
moveto pairs interpreted as lineto. A fill implicitly closes its open
contour. Numbers may be signed, fractional or scientific notation.
Unsupported A/S/T and all other instructions are rejected. Import
preflight verifies syntax; native renderer additionally validates
transformed extents and complexity. Both stages refuse unsupported input.

## Native schema extension

~~~json
{
  "schema":"raven.vector/v1","width":180,"height":100,
  "shapes":[
    {
      "type":"path", "source_id":"original-mark",
      "d":"M8 50 Q35 10 80 50 C100 73 137 74 173 39 L173 84 H8 Z",
      "fill":[36,209,114,220],
      "fill_rule":"nonzero",
      "transform":[1,0,0,1,0,0]
    }
  ]
}
~~~

fill_rule defaults to nonzero; evenodd is explicit. source_id is
optional diagnostic metadata. Optional transform is the affine
[a,b,c,d,e,f], mapping (x,y) to (a*x+c*y+e,b*x+d*y+f) in final canvas
coordinates. Colors follow docs/VECTOR_ASSET.md (straight RGBA bytes).
Native paths, circles, rectangles, rounded rectangles and explicitly
configured real-font text can appear together, in painter order.

Native adaptive de Casteljau subdivision controls each curve in final
pixel coordinates: a segment stops when the distance of its control
points to the chord is ≤0.1px. The nonzero/evenodd fill consumes the
flattened edges using a 4× horizontal-by-vertical sample coverage grid.
Half-open scanline edges avoid double-counting shared vertices; pixels
outside the viewport are dropped and partially covered pixels blend via
the existing source-over operation. This is deterministic sampled AA,
not perfect analytic coverage or guaranteed Chromium byte parity.

Bounds include 1 MiB SVG/spec, 4096 XML elements, XML nesting ≤24, ≤32
transform operations per transform list, 65,536 path argument bytes,
8,192 command groups, 65,536 flattened line segments per path, recursion
depth ≤18, transformed points/coefficient magnitude limited to
±65,536, 8192px maximum dimension and 16 megapixel canvas. Active edge
sorting, parsed/flattened geometry and sample/pixel traversal consume the
existing per-asset work budget. No recursion through references, CSS,
external image resources or font substitution.

## Independent checks and comparisons

~~~sh
python3 tests/vector_path.py ./build/rav
# Optional browser comparison runs local prevalidated SVG in static img
# data, with all request routes aborted. Chromium/Pillow/Playwright are
# optional for the audit, never runtime engine dependencies.
python3 tests/vector_path.py ./build/rav --chromium /path/to/chrome \
  --logo /authorized/wordmark-light.svg --logo /authorized/wordmark-dark.svg
~~~

Original tests independently use signed cross-product winding tests and
exact rational compositing. There are fourteen pixel-exact polygon/affine
fixtures (including mixed native circle/path artwork), equivalent
absolute/relative quadratic/cubic paths, and fail-closed syntax, XML,
resource, transform and complexity cases. Two additional original static
SVGs with Bézier holes, nested transforms, alpha, mirrored contours and
nonzero/evenodd fill were compared with Chromium at 101×80, 201×157 and
403×313; alpha-mask IoU at 128/255 threshold ranged .9933–.9986 and
mean alpha code error .121–.638/255.

The actual authorized VNBot public wordmark light/dark source at pinned
[VNBot commit 9d274e3](https://github.com/aikingcorp-spec/VNBot/tree/9d274e386b3db39f7b5e1714c4ed78283c10cdc2)
has viewBox -0.3 10.1 313.2 93.5; exactly two paths, containing M/H/V/L/Q/Z
for the letters and M/C/Z plus a translation for the green mark. No actual
SVG gradient is present. Independent Chromium static rendering comparison,
same original path source, both variants:

| Canvas | IoU alpha≥128 | Soft-alpha IoU | Mean alpha code error /255 |
|---|---:|---:|---:|
| 157×47 | .979798 | .983539 | 1.525952 |
| 313×94 | .992234 | .992429 | .696724 |
| 627×187 | .996479 | .996322 | .340020 |
| 1253×374 | .996422 | .997772 | .206132 |

Native-render process wall time for these tiny/medium assets, including
CLI start and raw output: .0028–.0313s (isolated standalone shape driver;
not a comparison to Chromium startup). Source SHA-256 light:
1b22b871f49674db423a9c01688d42568b5524e93af570406e177815ab1e48d3;
dark:
c24395f3dfd6bbc15984a9b72e2aac4ab793d4f12e3ef42194ededd6038a6acd.
The opacity-edge comparison is not exact byte equality. Premultiplied
RGB error is higher on the light-colored dark-theme lettering at low
resolution (worst measured mean 1.372/255 at 157×47). Do not use alpha
IoU alone to claim arbitrary artwork fidelity.

## Why a small importer instead of embedding a whole SVG engine?

The actual logo needs only a few path primitives; the original renderer
adds no dependencies and the importer fails unsupported features clearly.
A later broad SVG/gradient/Lottie pipeline should consider a maintained
dedicated renderer instead of extending an ad hoc SVG parser indefinitely.
[NanoSVG](https://github.com/memononen/nanosvg) is zlib-licensed and very
small but its upstream README notes inactive maintenance and rasterizer
limitations. [resvg](https://github.com/linebender/resvg) is an MIT/Apache
Rust static SVG renderer; [ThorVG](https://github.com/thorvg/thorvg)
offers an MIT C++ vector/Lottie engine with multiple rendering backends.
[librsvg](https://gnome.pages.gitlab.gnome.org/librsvg/Rsvg-2.0/overview.html)
is a static renderer using Cairo and explicit resource-loading controls.
Review the chosen version's dependencies and distribution licenses before
adding one. No code from any of those projects is copied in this native
path subset.

### Actual animated VNBot end-card comparison

The original unbranded 1280×720, 76-frame end-card plate and previously
measured logo animation were reused with the genuine dark wordmark.
Compared a 627×187 native path asset (5,470-byte editable vector JSON)
against the same original SVG rendered to transparent PNG by Chromium
(14,982 bytes). No invented text, raster logos or camera animation were
substituted. Both were composited with the same quality resampling,
animation and H.264 settings. Across all 76 decoded frames, mean absolute
YUV-code difference was .0374/255 over the whole video, with 0.1403% of
samples differing by more than 4. In the actual animated logo region
mean luma-code error was .7396/255; worst individual luma/sample difference
49, concentrated at sharp antialiased edges. No byte-equality claim.
Three warm uses after first invocation: native vector median .402s,
existing PNG median .391s (private cloud CPU, decoder and codec load;
excludes authoring the Chromium PNG). Native vector eliminates the
preraster step and allows path/color changes without screenshots, rather
than promising higher per-edit encode throughput on this small scene.
