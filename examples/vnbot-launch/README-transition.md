# Optional native transition cut (no new source assets)
Copy `transition_story.py` and `check_transitions.py` alongside `examples/vnbot-launch/verify.py`, after running the existing `render_native.py` recipe to populate its out/. Uses only the already-generated six plates and existing measured wordmark. The fill cutout in RAM comes from that same PPM. From the example directory:

```sh
python3 transition_story.py /path/to/current/blood/rav new-blood-cut.mp4
python3 check_transitions.py new-blood-cut.mp4
```

A second optional C/native build can render using the same plan: `rav compose out/transitions/purposeful.json out/transitions/second-cut.mp4`. File names must be fresh; do not overwrite previous outputs. Plan docs and check: 10-frame wiper into clip 2, 12-frame dissolve into clip 6; global measured logo onset moves by sum of removed overlaps, per-frame opacity intentionally eases. Output 554 frames, same rate/geometry as inputs. No additional fetches, no user-supplied customer media, no assets added to the public feature branch. Independent reviewer recomputes spatial split from decoded Y and blends corresponding plate frames in YUV using the authored ease; masked ROI during dissolve is only the separate branded asset. Confirm actual output, not only validate.
