# Explicit planar rotation for native editing

Existing raven.track/v1 keys now optionally carry angle and anchor.
This is an authored layer transformation. It does not extract an angle,
perspective warp, depth, visibility mask or 3D pose from footage.

~~~json
{
  "schema":"raven.track/v1",
  "fps":24,"frames":49,"source_size":[1280,720],
  "segments":[{"keys":[
    {"frame":0,"box":[0.26,0.25,0.38,0.20],"opacity":0.3,
     "angle":-15,"anchor":[0.2,0.8],"ease":"smoothstep"},
    {"frame":23,"box":[0.34,0.30,0.34,0.18],"opacity":1,
     "angle":15,"anchor":[0.5,0.5],"ease":"smoothstep"},
    {"frame":48,"box":[0.38,0.33,0.32,0.17],"opacity":1,
     "angle":0,"anchor":[0.5,0.5]}
  ]}]
}
~~~

Use the usual raster/PNG/native vector asset and existing track-based
stamp or inline edit-plan layers.

~~~sh
rav stamp plate.mp4 motion.track.json artwork.vector.json result.mp4 --quality
rav validate edit.json
rav compose edit.json result.mp4
~~~

## Geometry and time contract

- box remains normalized **unrotated** XYWH in existing canvas-edge units.
  As in the prior sampler, origin and far edge round independently to
  actual pixel edges before scaling. The rotation is in pixel space, not
  normalized coordinates (so non-square canvases do not stretch angles).
- angle in degrees, positive clockwise on screen: a local point directly
  to the right of the pivot moves down at +90°. Values are finite within
  [-36000,36000], continuous, not shortest-arc angles. For clockwise
  motion across zero author 350 then 370, not 350 then 10.
- anchor is [ax,ay] within [0,1] of the unrotated box, with [0,0] top-left,
  [0.5,0.5] centre (default), [1,1] bottom-right. Pixel pivot =
  origin + anchor multiplied by rounded width and height.
- Existing linear, smoothstep and hold semantics apply to angle, anchor,
  opacity and box together. Missing angle defaults 0; missing anchor
  defaults centre at that authored key. Gaps are still absent.
- Angles congruent to exactly zero modulo 360 take the existing unturned
  nearest/quality path. Old plans are unchanged. Quarter turns are
  evaluated with exact cardinal values, not approximate sine-cosine.
- Rotated extent clips against the real output canvas; the artwork is not
  rescaled to fit the clipped part. A partial off-canvas turn retains the
  original geometry. Ordered layers still compose; these transformations
  do not know which object should obscure another. Source-restore matte
  is explicitly axis-aligned and rejects rotated keys.
- The current keyframe simplifier bounds position/opacity, not angular
  error or path motion. It preserves any segment containing angle or
  anchor verbatim; it does not silently flatten authored rotation.

## Sampling and resource limits

Nearest chooses the containing source texel under each output pixel
centre. It is an intentional crisp/pixel-art mode; angled edges may alias.
Quality uses premultiplied YUVA bilinear interpolation sampled on a
deterministic symmetric subpixel grid inside the transformed rectangle.
Pure aligned cardinal turns at one-to-one pixel scale use a single exact
sample. Otherwise the grid is 4×4 for up to 4,194,304 visible bounding
pixels or 2×2 up to 16,777,216. When the source is reduced more than 2:1
on either local dimension, the existing exact separable premultiplied
area filter reduces that dimension to at most twice the target before
rotation. Both filters are bounded; neither is an analytic area integral
of arbitrary source artwork. Extreme texture minification can lose detail
as expected from the chosen quality budget.

The sampler avoids expensive exact-equal work: an entirely transparent
potential source region contributes nothing. For symmetric sample points
whose source coordinates all lie in the same bilinear interpolation cell,
the average of that cell's bilinear function equals the centre value
because orthogonal inverse rotation makes the two source-axis offsets
uncorrelated; clamping/geometry boundaries disable this shortcut. This
does not approximate the original grid or change its required coverage.

Chroma is not independently overwritten per luma pixel. The native
4:2:0 blend aggregates premultiplied U/V and effective alpha from all
four positions of each 2×2 luma cell, including implicit transparent
positions clipped by the canvas or shape. Alpha multiplies the weighted
source channel before accumulation, avoiding colored fully transparent
texels bleeding into the output. Global opacity applies once.

Requires even-sized yuv420p frames, individual dimensions ≤32768, source
artwork ≤16 megapixels, rotated visible rectangular bound ≤16 megapixels.
Quality uses at most 64 Mi subpixel point evaluations per layer/frame,
plus bounded area pre-reduction when necessary. No large destination-wide
temporary RGBA render; source prefilter can allocate a reduced artwork.
Large angles and oversize geometry are rejected if outside the explicit
numeric/visible bounds.

## Independent verification

~~~sh
python3 tests/rotate_stamp.py ./build/rav
# Optional exact raw-kernel oracle (Python stdlib + native fixture driver).
python3 tests/rotate_stamp.py --write-driver /tmp/raven-rotate-driver.cpp
# Compile the emitted C++20 driver with -I/path/to/Raven/src and the same
# FFmpeg/nlohmann development headers/libs as Raven.
python3 tests/rotate_stamp.py ./build/rav --raw-driver /tmp/raven-rotate-driver
~~~

The emitted driver does not create a video reference: it directly exercises
the actual rotation function on supplied synthetic YUVA artwork and YUV420
planes. The oracle separately computes inverse coordinates, source texel/
bilinear weights, rational area reduction and chroma-cell compositing.
Eleven original test cases matched **every raw byte** (right angle,
negative angle, arbitrary angle, non-central pivot, transparent-colored
texels, partial alpha, clipped left/top, fully offscreen, opacity zero and
strong minification). Nearest and quality modulo-zero/multiple-turn
outputs were also byte-identical. Standard actual-CLI tests independently
rotate the source pixel array and compare decoded H.264 results, check
continuous angle and pivot interpolation and its keyframe preservation,
and trial an arbitrary quality transform against raw expected pixels.

### Kernel performance (not encode/frame-rate claim)

On the local shared Linux CPU at canvas 1280×720, angle 27.25°, pivot
[0.35,0.8], 0.91 opacity, original synthetic translucent artwork, 1
interleaved warm-up pair then 6 alternating/random-order frozen
baseline/optimized pairs per case:

| Source → unrotated destination | Baseline median | Optimized median | Raw parity |
|---|---:|---:|---|
| 240×120 → 480×240 | 82.1 ms | 71.9 ms | all bytes |
| 627×187 → 400×119 | 44.8 ms | 31.1 ms | all bytes |
| 600×260 → 1100×476 | 355.5 ms | 217.9 ms | all bytes |
| 1200×500 → 100×42 | 6.33 ms | 5.81 ms | all bytes |

Timing is from actual native kernel invocation, excluding process/fixture
I/O and H.264 encoding. All paired hashes matched, and all eleven
small raw tests still matched the independent mathematical oracle.
The workload is CPU-bound; a large rotating layer can be far slower
than real-time. No universal GPU/After Effects performance claim.

### Actual authored VNBot rotation, independent static browser reference

A separate agent authored 58 frames at 672×360/24fps from public VNBot
product UI, using original authorized wordmark artwork (transparent
600×179 PNG from the pinned public SVG), moving translation, scale,
damped turns and a deliberately noncentral pivot [0.16,0.77]. It withheld
the independently Chromium-rendered target until native outputs were
frozen. The native engine received only the local plate, artwork and
explicit authored track; this is not pose estimation.

| Method | Mean RGB code error inside reference alpha footprint | Soft edge error | Footprint IoU |
|---|---:|---:|---:|
| Native quality, intended pivot and angle | 6.51/255 | 12.50/255 | .9701 |
| Native nearest | 13.45/255 | 37.22/255 | not claimed |
| Wrong centre pivot | 68.85/255 | 79.99/255 | .524 |
| No rotation | 63.55/255 | not claimed | .538 |

Quality hard-interior error 4.53/255 and footprint-centroid distance
0.165 px. All 58 frames rendered and were independently scored. Not
pixel-exact RGB/alpha (different filters, video color space and
encoding). Single-run native quality wall time .972s including actual
decode/encode, nearest .735s; this is not a cross-engine or general
real-time speed benchmark. Native output judged visually across five
distinct frame positions. This validates the authored layout mechanism
on one real product shot, not generic recognition, masking or arbitrary
perspective.

CLI synthetic arbitrary clipped quality comparison, actual decoded H.264
vs raw independent source math: first-frame whole YUV-code MAE .858/255,
affected-luma region MAE 1.433, worst sample 11. Quarter-turn comparison
to independently rotated texture had byte-identical decoded 24-frame
YUV SHA-256
58d695db9ff1500b33a00e96e5f22118b8a44abdacb76c36af902040b0c853b4
for both sampling modes. Angle-wrap, moving-pivot smoothstep/hold sparse
and explicit-dense timelines were decoded byte-identically as well.
