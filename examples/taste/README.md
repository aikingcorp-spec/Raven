# Real footage edit pairs

Run from this folder with Node 24, Bash, curl, sha256sum and FFmpeg/ffprobe with x264, drawtext and the filters in edit.mjs.

1. Run `bash prepare.sh` to verify the six external Pexels clips plus the interview assets and font. See [Pexels terms](https://www.pexels.com/license/) and [NASA sources and reuse notes](../interview/README.md). Source IDs in sources.sha256 correspond to https://www.pexels.com/video/ID/. Keep source footage outside git.
2. Put your own licensed 120 BPM track (8 seconds or more, downbeat at zero) in media/beat.wav. The interview preserves speech. The other pairs use the same track for timing.
3. Run `node edit.mjs media` for all outputs or append a case ID such as `04B`. Existing outputs are replaced. The JSON reports elapsed FFmpeg time for one run, excluding ffprobe validation. Timings are diagnostic only.
4. Run `bash reel.sh media` for a synchronized A/B reel with audio from A. To review individual frames with Raven, build the Rust scanner and run `bash ../../tools/frame-review/review.sh media/04B.mp4 media/review-04B 24` with a fresh output directory.

| Pair | A | B |
| --- | --- | --- |
| 01 | Two-shot business spot | VR cold open and rapid intercuts |
| 02 | Warm vertical espresso detail | Monochrome inserts and speed changes |
| 03 | Interview into orbit | Early cutaway and return to speaker |
| 04 | Dance on longer beats | Quarter-second accents, channel shifts, edge effect |
| 05 | Running and surf | Compressed time and reverse surf |
| 06 | Continuous aerial | Reversed and mirrored waves |
| 07 | Four scenes in sequence | Sixteen alternating half-second shots |

These are editorial sketches. Rate pacing, framing, transitions and legibility separately. Several variables change together, so a vote for B cannot identify the effect that won. The interview is a single speaker, not a multi-camera podcast. Review the portrait original for framing because the scanner scales to landscape.

## Faster review

Run `node edit.mjs media --preview --reuse` to write separate 640×360 (portrait 360×640) files ending in .preview.mp4. The fast scaling and ultrafast x264 preset are for timing and framing checks. Inspect the regular output for texture, text and final color. The reel script still takes the regular outputs.

Use `--reuse` independently with either resolution. Raven hashes each input once per invocation, including the relevant audio and font. It skips a case only when the FFmpeg version, command, source hashes and existing MP4 digest match the last verified render. Keep inputs stable during a run. The JSON timing stays with the original render. Omit the flag to force fresh renders. This is per output, so changing one shot rebuilds that whole case.
