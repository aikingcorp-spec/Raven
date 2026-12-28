# Recover an editable flat UI callout from a frame

Use this when you have a small, solid-color **rounded button or badge**, not the original component source. If the actual component is available and licensed, prefer that: one frame cannot tell you its CSS, layout rules, responsive behavior, opacity, or selected font.

```sh
rav frame reference.mp4 17 roi.png --crop-px 320 160 220 80
# Put an authorized, matching font at fonts/brand.ttf relative to the output JSON.
rav fit-callout reference.mp4 17 320 160 220 80 button.vector.json --text 'Gửi' --font fonts/brand.ttf --align center --max-width 160
rav vector button.vector.json original.pam
rav relabel button.vector.json changed.vector.json --from 'Gửi' --to 'Duyệt'
```

Coordinates are integer **coded** source pixels, not normalized display pixels. Give the panel at least two pixels of its relatively uniform contrasting backdrop on every side. The optional text and font are supplied by the caller, not recognized or licensed by Raven. Without text arguments, a plain empty panel can be recovered; visible unexplained marks cause an abstention. A shape-only build can fit plain panels but cannot fit glyphs. No Python, OCR, font search, downloads or model API are used by this native command.

On success you get an editable `raven.vector/v1` document with the crop's width/height, transparent surround, the panel's position, dimensions, corner radius and solid fill, plus the known label's estimated size, color and baseline. The JSON report on stdout gives the **matching source PTS**, crop, box normalized to the source video, measured glyph soft intersection-over-union, and full recomposition RGB error. The sampled backdrop is evidence only, not burned into the asset. Edit the document, then give it to a normal `compose` layer or `stamp`. On an agreeing canvas, the reported `layer_box_normalized` is where the entire fitted transparent asset belongs.

If evidence does not fit this family, exit code **3**, stdout `status: abstained`, no output file. Invalid inputs, unsafe paths, or impossible decoding are errors rather than fits. Success means “close reconstruction under the tested assumptions”, not exact recovery of the original bytes or a claim that the supplied text is authentic. Subpixel type, chroma subsampling, video compression and approximate YUV-to-RGB conversion can leave small color and edge errors. Glyph similarity is not confidence in the identity of the text: similar-looking words and wrong fonts can sometimes fit. Inspect the crop at normal size before shipping.

The renderer checks whether **one backdrop, one opaque flat panel and at most one uniform line of text** explain the observed colors. It rejects unsupported or low-confidence shapes, shadows, significant gradients, borders, stacked text, gradients/transparency over unknown content, rotated and HDR input rather than guessing. Imperceptible gradients/opacity indistinguishable from a solid color can still fit a solid approximation. Supported ROI is 16–768 × 14–384 px. Limitations include small components near compression noise and very low contrast. By default, replacement text is left-anchored at the original shaped pen position. Specify `--align center` or `right` to hold the measured original center/right edge of the text advance when changing the label; this is an explicit editing choice, **not** inferred CSS. The optional `--max-width PX` refuses too-long text rather than shrinking it or overflowing unnoticed. It bounds advance, not glyph overhang.

**Regression:** `python3 tests/callout.py /path/to/rav --font /local/path/to/authorized.ttf` runs true H.264 round-trips, wrong/missing text, unsupported gradients and safe-output checks. The shaped-font test uses a local font and never embeds it in the distribution. See the independent real browser comparison in the benchmark evidence, not just the round trip.


**Copy-only means copy-only.** `rav relabel` matches exactly one text node, writes beside the original, changes only its `text` field, and actually renders/checks the new run with its authorized font before publishing. It refuses duplicate or missing labels, missing fonts, an exceeded explicit `max_width`, or an existing output. The receipt reports the changed JSON pointer, old and new shaped advances, baseline, anchor and width guard. A missing width limit is reported as null; the tool does **not** claim unconstrained long text fits. If appropriate, supply a deliberate limit while fitting the original. Do not move the baseline because a different word has a different visible-ink center: Vietnamese diacritics can change the ink bounds without a layout shift. Use an explicit geometry edit only when asked.
