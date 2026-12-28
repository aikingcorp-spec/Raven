---
name: raven
description: Inspect a finished local video for cuts and recoverable motion, then use the Raven native CLI to reproduce or edit the observed timing with replacement assets. Use for authorized reference-video editing and deterministic render checks, not for inventing unseen layers or proprietary music.
---

# Raven

Use the compiled Raven executable from this checkout (commonly `build/rav`) or an explicit `RAVEN_BIN`. If it is unavailable, read the repository's build instructions and choose the supported build for the local OS. Linux is the primary verified target; do not assume a Windows/macOS binary exists before checking the release or CI.

## Work from evidence

1. Probe the reference and target for dimensions, frame rate, duration and codec. The native engine expects constant-rate, even-size, 8-bit YUV420P input; normalize a **copy** if necessary and keep its original file.
2. Run Raven's analysis/inspection commands. Use its frame-indexed JSON and sampled images to establish shot boundaries. Review the worst or ambiguous moments visually. Keep hard cuts separate from flashes, transitions and camera motion.
3. Decide which effects can be transferred by editable parameters (position, scale, masks, opacity, ease), which need a supplied asset, and which are unobservable. Never claim flattened reference footage gives you original text, fonts, layers, occluded backgrounds or source project files.
4. Author an edit plan using the available command/schema listed by this build, or transfer measured wipe data. Import only local, authorized replacement assets. Use a new output path; avoid overwriting the source.
5. Validate or dry-run the plan where supported. Render, probe the resulting video, then sample frames at cuts and animated key moments. Re-run inspection on the result and compare timings to the plan. If visual output is wrong, correct the plan and render again.

## Native 0.2 commands

```sh
rav --version
rav inspect reference.mp4 inspect.json contacts
rav schema > edit-schema.json
rav track reference.mp4 motion.json 150 70 218 14 # use a measured Y,U,V swatch, not this example blindly
rav validate edit.json
rav compose edit.json final.mp4
rav inspect final.mp4 final-inspect.json final-contacts
```

Consult `docs/EDITING.md` for concrete cut lists, inclusive layer keys, opacity, and editable easing. Treat ambiguous frames as unknown, not inferred movement. Use `rav stamp` for a single asset placed on an existing clip; `compose` intentionally excludes audio.

## Stable v1 commands

```sh
build/rav analyze reference.mp4 measured.json
build/rav transfer measured.json adjusted.json 0 120
build/rav render target.mp4 adjusted.json result.mp4
build/rav analyze result.mp4 result-measured.json
```

These commands transfer wipe coverage, direction and color, and draw supported animated rectangles. They do not recreate arbitrary layers or audio. Check the README for the current version's additional commands and schemas before using them.

Use a reference with its own authorized sound or a silent render. Do not identify or copy a protected soundtrack to make a new project. If the requested edit needs music, ask the caller for authorized source music or create original music using available approved tools.

## Deliver

Return the editable JSON plan, output MP4 and a short verification record (input/output resolution, fps, duration, cut/frame error or other scoped measurements, and unresolved differences). If an effect cannot be reproduced by this engine, say which one and why; do not silently fall back to copying the reference as the final output.
