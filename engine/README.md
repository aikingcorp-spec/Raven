# Raven engine

One small binary that edits real footage from a JSON job. It plans the work, runs FFmpeg, draws titles and logos itself, and checks the result. No browser, Node.js, ffprobe or system fonts are needed.

```sh
raven doctor
raven render job.json out.mp4
raven analyze out.mp4 > analysis.json
raven review out.mp4 sheets
```

The job format and an editing workflow are in the [plugin skill](../plugin/skills/raven-video/SKILL.md). `raven --help` lists the flags and exit codes.

## Analyze a finished video

`raven analyze VIDEO` writes JSON to stdout. Frame numbers start at zero and follow decoded frames, even for variable-rate footage. `fps` is the nominal rate reported by FFmpeg.

- `wipes` lists solid-color wipes with the inclusive full-coverage interval, YUV color and per-frame coverage from the left or right edge.
- `cut_candidates` lists isolated large changes outside wipes.
- `graphic_change_candidates` lists smaller changes between still frames. These can flag title changes but do not identify text or layers.

The result is a set of review points. Rendering requires a separate job.

## How it saves time

- A job is cut into segments at shots, transitions and every five seconds. A segment is one FFmpeg process with one encoder thread, and one runs per CPU.
- The key of a segment covers the FFmpeg version, the exact filters and encoder settings, and the content hash of each input. Moving a file or inserting a shot elsewhere keeps the key.
- Finished segments are joined without another encode. Changing one caption encodes only the segments under it, and the file is identical to a clean render.
- Looks run as one lookup table on YUV planes instead of converting to RGB and back.
- Titles and SVGs are rasterized once with resvg. FFmpeg moves and fades only that small picture.

## Limits it respects

- CPU and memory limits of the container are read from the system. `--jobs` and `--memory` override them. Memory is planned per segment, so big sources run one at a time instead of failing together. It is an estimate and not a hard cap.
- The cache keeps at most 2 GB by default (`--cache-max`) and drops the least recently used files after each render. Every file in it is checked before reuse and can be deleted at any time. Renders share a lock, so cleaning never removes a file in use.
- The output appears in one step when it is complete. TERM and INT stop the encoders, remove temporary files and exit with 128 + signal.
- Jobs name local files only. FFmpeg is restricted to the file protocol, and SVGs cannot load other files. Media decoding is still FFmpeg code running on user files, so run it inside the caller's sandbox.

## Build and test

```sh
cargo build --release
bash test.sh target/release/raven
node fuzz.mjs target/release/raven MEDIA_DIR 50
```

CI also builds a static Linux bundle for amd64 and arm64 with a reduced FFmpeg from [ffmpeg.sh](ffmpeg.sh). That FFmpeg contains x264 and is GPL licensed. AV1 sources are not supported by the reduced build. The built-in font is Be Vietnam Pro under the [Open Font License](assets/OFL.txt).
