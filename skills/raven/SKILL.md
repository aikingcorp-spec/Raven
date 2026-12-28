---
name: raven
description: Use the local Raven CLI to measure cuts and simple motion in reference video, edit an authorized replacement scene, and verify the resulting MP4.
---

# Directed edit, not a copy of the reference

Use the explicit executable supplied by the caller (e.g. `RAVEN_BIN`) or `rav` on PATH. Run `rav --version` and `rav --help` in the **same environment where you will render**. If the expected commands are absent, report the actual binary/version; do not silently call a cloud video API. No CLI/tool access means you can design a plan but cannot render or verify one.

1. **Inspect the reference.** `rav inspect ref.mp4 inspect.json contacts` gives frame-indexed candidate cuts, shots, rejected flashes and contact-sheet indices. Inspect `contacts/contact.ppm` and compare ambiguous boundaries with the footage. Keep inputs intact; each output needs a fresh path.
2. **Measure only what is observable.** For a distinctive flat-color patch, run `rav track ref.mp4 motion.json Y U V TOLERANCE` using **decoded 8-bit YUV**, not RGB/hex. Review `summary` and `segments`: success with zero measured frames is not a successful track. Similar patches, occlusion and gradients cause gaps; don't invent keyframes to conceal them.
3. **Choose the right edit.**
   - One measured overlay on a single matching target: `rav validate motion.json`, then `rav stamp target.mp4 motion.json brand.ppm stamped.mp4`. The target's first AAC track, if present, can be preserved.
   - Reorder shots or change visible layers: read `rav schema`, author a `raven.edit/v1` plan and use `rav validate edit.json` followed by `rav compose edit.json final.mp4`. This is a **silent** render. Put the plan, target clips, optional track files and assets in the same project tree. Paths in the plan are relative to **the plan**, not your shell's working directory.
   - For the legacy horizontal wipe timeline use `rav analyze` → `rav transfer` → `rav render`; it is not an edit plan or a motion track.
4. **Check the output**, not only the command exit status. Run `rav inspect final.mp4 final-inspect.json final-contacts`. Verify decoded frame count/dimensions/rate, first and last overlay appearances and cut times. View the new component at intermediate frames. Deliver the editable plan/track, output and evidence, noting any unsupported effects. Flattened footage does not yield hidden pixels, original fonts/layers, assets or music.

**A minimal edit:** a 10 fps target, first 8 frames and an authorized P6 RGB bitmap replacing the measured patch. The track must cover an 8-frame timeline at 10 fps (it may have observation gaps).

```json
{"schema":"raven.edit/v1","fps":10,"audio":"mute","clips":[{"source":"target.mp4","in":0,"out":8}],"layers":[{"asset":"brand.ppm","track":"motion.json"}]}
```

Clip `in` is inclusive, `out` exclusive. Inline layer keys use **output** frame numbers; key segments are inclusive, strictly ordered and disjoint. A gap hides the layer. `box` is normalized left/top/width/height; `opacity` is 0–1. Later layers cover earlier ones. Current builds accept P6 PPM (RGB) or P7 PAM (straight RGB_ALPHA); off-canvas positions clip without squeezing the artwork. When ref and target timelines differ, retime the keys; never pass original source frame numbers through after a cut.

Use compatible, constant-rate, even-sized 8-bit YUV420P source clips with matching size/rate/color metadata. Keep authorized inputs local and use fresh outputs; do not reconstruct missing portions of a protected soundtrack. If unsure which commands this edition supports, consult its help/schema; do not infer features from a newer guide.
