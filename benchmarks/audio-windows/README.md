# Does a sparse source-audio edit decode the same AAC prefix repeatedly?

[Measured 42 whole renders](results-blood-linux.json), not random packet seeking and not a synthetic arithmetic loop. The same unmodified native Linux executable/object linked to its true Blood kernel is metered two ways, with or without the opt-in diagnostic `--linear-audio`; it toggles only source PCM window reuse, not the video index or AAC codec. Each workload also matched the pre-cache native binary's complete original MP4, all presented decoded PCM and every YUV frame.

Two stereo AAC media files are 120 s / 48 kHz. Two additional 100 s media use 30000/1001 fps, 44.1 kHz stereo and different video-vs-audio start offsets. All sounds are original seeded nonmusical pulses. The wrapper counts successful FFmpeg AAC decoder frames and their actual sample counts. Peak resident memory is the **render process** Linux VmHWM, not Python's memory. The 32 MiB limit is for held decoded PCM, **not total RSS**.

| Workload | Actually decoded AAC blocks: linear → cached | PCM held | End-to-end median, seconds: linear → cached |
|---|---:|---:|---:|
| Early control | 108 → 108 | 0 | 0.24 → 0.24 |
| Single far-tail cut | 5,491 → 5,491 | 0 | 0.44 → 0.37 |
| Eight cuts in one file, repeated late windows | 43,108 → 5,519 | 614,400 B | 1.38 → 1.19 |
| Two inputs and overlapping clips | 43,130 → 10,829 | 896,000 B | 1.65 → 0.81 |
| One source requires 41.93 MiB | 7,689 → 7,689 | 0 | 8.42 → 7.79 |
| Two individually sub-budget sources, shared total exceeds budget | 11,406 → 9,679 | 17,536,000 B | 7.24 → 6.78 |
| Fractional cadence, two offset sources | 31,312 → 7,946 | 1,000,592 B | 2.45 → 2.40 |

The intercut case improved end-to-end in this run, but ~4× less AAC decoding on fractional input barely changed total time; rendering still decoded 11,047 video frames in the linear control. No speed guarantee applies to one-off exports or other audio. The two-source budget example **increased process RSS** from roughly 52 to 69 MiB. The single far-tail case correctly does not skip codec history; fetching arbitrary AAC frames independently can change PCM.

## Reproduce

Linux / FFmpeg / ffprobe / Python 3.9+, CMake Unix Makefiles with native C++ objects and a GNU-linker supporting `--wrap`. For Blood use a build with `libravkernel.so` beside `rav`; the probe freezes a copy for its sibling link. No hosted media, external keys or network needed.

~~~sh
B=benchmarks/audio-windows
python3 "$B/corpus.py" /work/sparse
python3 "$B/fractional.py" /work/sparse
python3 "$B/probe.py" build /work/meter
python3 "$B/measure.py" /work/sparse /work/trials \
  --bin cached /work/meter/rav-audio-counter --bin linear /work/meter/rav-audio-counter \
  --linear-audio linear --rounds 3
python3 "$B/summarize.py" /work/trials /work/audio-window-results.json --production /path/to/rav
~~~

The optional `--legacy-results` accepts results from separate pre-cache single-route baselines and rejects any disagreement. All input SHA-256 values, metered executable SHA, true production CLI/object/kernel SHA, individual wall/CPU/RSS, exact sample duration, per-case complete file/PCM/raster hashes and actual counts are recorded. Some timings overlap other tests on the shared host. For a narrower rerun use e.g. `--cases fractional-offset shared-budget`; report that scope rather than all seven. For independent edit correctness against an audio waveform oracle, see [source_audio.py](../../tests/source_audio.py).
