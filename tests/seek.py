"""Decoded frame identity oracle for native video editing (stdlib + ffmpeg/ffprobe).

Each frame carries its own robust barcode encoding source ID and display index.
The oracle does not depend on timestamps, detection algorithms or Raven's logs.
Usage: python3 tests/seek.py path/to/rav [--evidence-dir fresh-folder]
"""
import argparse
import hashlib
import json
import os
import subprocess as sp
import tempfile
from fractions import Fraction
from pathlib import Path

W, H, BITS, RATE = 136, 48, 15, Fraction(30000, 1001)


def check(condition, error):
    if not condition:
        raise AssertionError(error)


def run(*args, data=None, ok=True):
    r = sp.run([str(s) for s in args], input=data, stdout=sp.PIPE, stderr=sp.PIPE, timeout=60)
    if ok:
        check(r.returncode == 0, f"{args}: exit {r.returncode}: {r.stderr.decode(errors='replace')[-900:]}")
    return r


def bar(value, n):
    cells = [18] + [224 if value & (1 << b) else 30 for b in range(BITS)] + [234]
    # Barcodes are in the top half, animated texture in bottom half to exercise prediction frames.
    row = b"".join(bytes([v]) * 8 for v in cells)
    scenery = bytes([42 + ((x + n * 3) % 157) for x in range(W)])
    return row * (H // 2) + scenery * (H // 2)


def source(name, count, index, timebase, start):
    input_bytes = b"".join(bar((index << 13) + n, n) for n in range(count))
    run("ffmpeg", "-v", "error", "-nostdin", "-y", "-filter_threads", "1", "-f", "rawvideo",
        "-video_size", f"{W}x{H}", "-pix_fmt", "gray", "-framerate", str(RATE), "-i", "-",
        "-an", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-crf", "12",
        "-g", "73", "-keyint_min", "73", "-bf", "3", "-x264-params", "b-adapt=0:scenecut=0",
        "-video_track_timescale", timebase, "-output_ts_offset", start, name, data=input_bytes)
    stream = json.loads(run("ffprobe", "-v", "error", "-show_streams", "-of", "json", name).stdout)["streams"][0]
    check(stream["has_b_frames"] > 0, f"{name} has no reorder depth")
    check(Fraction(stream["avg_frame_rate"]) == RATE, f"{name} is not 30000/1001 fps")
    check(Fraction(stream["time_base"]) == Fraction(1, timebase), f"{name} timebase is not 1/{timebase}")
    if start:
        check(abs(float(stream["start_time"]) - start) < .003, f"{name} did not retain timestamp offset")
    types = run("ffprobe", "-v", "error", "-show_entries", "frame=pict_type", "-of", "csv=p=0", name).stdout
    check(b'B' in types, f"{name} has no actual B-pictures")


def labels(name):
    data = run("ffmpeg", "-v", "error", "-nostdin", "-threads", "1", "-i", name,
               "-map", "0:v:0", "-fps_mode", "passthrough", "-filter_threads", "1", "-f", "rawvideo",
               "-pix_fmt", "gray", "-").stdout
    area = W * H
    check(len(data) % area == 0, "incomplete decoded output frame")
    return [sum(1 << b for b in range(BITS) if data[start + W * 8 + (b + 1) * 8 + 4] >= 128)
            for start in range(0, len(data), area)]


def edit(name, elements):
    obj = {"schema": "raven.edit/v1", "fps": float(RATE), "audio": "mute",
           "clips": [{"source": file, "in": lo, "out": hi} for file, lo, hi in elements]}
    Path(name).write_text(json.dumps(obj), encoding="utf-8")


def pts(path):
    frames = json.loads(run("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                            "frame=best_effort_timestamp_time", "-of", "json", path).stdout)["frames"]
    return [float(a["best_effort_timestamp_time"]) for a in frames]


def anomaly(name, filt):
    # Real multiplexed fixtures. MP4 is otherwise eligible for the index path;
    # Matroska preserves exact same-PTS pictures; MP4 may separate them by one tick.
    codec = (["libx264", "-g", "73", "-bf", "0", "-enc_time_base", "1:90000",
              "-video_track_timescale", "90000"] if name.endswith(".mp4") else ["ffv1"])
    run("ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "1", "-i", "a.mp4",
        "-vf", filt, "-fps_mode", "passthrough", "-an", "-c:v", *codec, "-threads", "1", name)


def case(binary, require_index=False):
    src = {"a.mp4": (357, 0, 90000, 0), "b.mp4": (283, 1, 30000, 1.234)}
    for name, (count, index, tb, start) in src.items():
        source(name, count, index, tb, start)
        decoded = labels(name)
        check(decoded == [(index << 13) + n for n in range(count)], f"bad generated frame IDs: {name}")
    # Both endpoints, GOP predecessor, range on/key/after GOP, same ranges repeated,
    # backwards playback via EDL, switched source, variable container timebases.
    edl = [("a.mp4", 354, 357), ("a.mp4", 0, 1), ("a.mp4", 69, 82),
           ("b.mp4", 275, 283), ("b.mp4", 72, 78), ("a.mp4", 146, 148),
           ("a.mp4", 148, 149), ("a.mp4", 147, 153), ("a.mp4", 354, 357),
           ("b.mp4", 0, 1), ("b.mp4", 282, 283)]
    edit("edit.json", edl)
    result = run(binary, "compose", "edit.json", "out.mp4")
    expected = [(src[file][1] << 13) + n for file, a, b in edl for n in range(a, b)]
    actual = labels("out.mp4")
    check(actual == expected, f"wrong cut positions: expected {expected}, received {actual}")
    p = pts("out.mp4")
    check(abs(p[0]) < .0001 and all(abs(t - i / float(RATE)) < .0001 for i, t in enumerate(p)),
          "output PTS is not contiguous NTSC beginning at 0")
    print(f"PASS {len(actual)} independently decoded source IDs, {len(edl)} EDL ranges; NTSC, "
          "keyframe boundaries, B-frame delay, mixed time bases, nonzero source PTS, repeated and reverse-position cuts")

    index_witness = {}
    if require_index:
        observed = json.loads(result.stdout)
        linear = run(binary, "compose", "edit.json", "linear.mp4", "--linear")
        ctrl = json.loads(linear.stdout)
        check(observed["indexed_runs"] > 0 and observed["seek_fallbacks"] == 0,
              f"seek engine did not actually use a verified seek: {observed}")
        check(ctrl["indexed_runs"] == 0 and observed["decoded_frames"] < ctrl["decoded_frames"],
              f"seek did not reduce actual decoded frames versus reference mode: {observed} / {ctrl}")
        def raw_hash(name):
            return run("ffmpeg", "-v", "error", "-i", name, "-map", "0:v:0", "-f", "hash",
                       "-hash", "sha256", "-").stdout.decode().strip()
        d1, d2 = raw_hash("out.mp4"), raw_hash("linear.mp4")
        check(d1 == d2, f"fast and linear decoded video differ: {d1} vs {d2}")
        index_witness = {"indexed":observed, "linear":ctrl, "decoded_frame_sha256": d1}
        print(f"PASS verified indexed runs={observed['indexed_runs']}, decoded "
              f"{observed['decoded_frames']} vs {ctrl['decoded_frames']} frames; full output pixels identical")

    # The visible overlay uses output time, not source time; most source indices
    # above are hundreds of frames ahead. Every input is gray, so a saturated red
    # patch is an independent observation of the authored layer, not a label.
    Path("marker.ppm").write_bytes(b"P6\n4 4\n255\n" + bytes([255, 0, 0]) * 16)
    decorated = json.loads(Path("edit.json").read_text())
    def box(x): return [x, .65, .15, .20]
    def key(i, x): return {"frame": i, "box": box(x), "ease": "hold"}
    decorated["layers"] = [{"asset": "marker.ppm", "segments": [
        {"keys": [key(3, .08), key(10, .62), key(11, .62)]},
        {"keys": [key(26, .33), key(40, .33)]}]}]
    Path("decorated.json").write_text(json.dumps(decorated), encoding="utf-8")
    run(binary, "compose", "decorated.json", "decorated.mp4")
    rgb = run("ffmpeg", "-v", "error", "-threads", "1", "-i", "decorated.mp4", "-map", "0:v:0",
              "-fps_mode", "passthrough", "-filter_threads", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-").stdout
    area = W * H
    check(len(rgb) == len(expected) * area * 3, "wrong decorated frame count")
    for i in range(len(expected)):
        frame = rgb[i*area*3:(i+1)*area*3]
        red = [n for n in range(area) if frame[n*3] > 150 and frame[n*3] - frame[n*3+1] > 100
               and frame[n*3] - frame[n*3+2] > 100]
        x = .08 if 3<=i<10 else .62 if 10<=i<=11 else .33 if 26<=i<=40 else None
        if x is None:
            check(not red, f"red layer in hidden gap at output frame {i}")
        else:
            check(len(red) > 50, f"red layer missing at output frame {i}")
            cx=sum(n % W + .5 for n in red)/len(red); cy=sum(n // W + .5 for n in red)/len(red)
            check(abs(cx-W*(x+.075)) < 3 and abs(cy-H*.75) < 3,
                  f"wrong layer location at global frame {i}: {cx}, {cy}")
    check(labels("decorated.mp4") == expected, "overlay changed source-frame selection")
    print(f"PASS global-time layer independently decoded on all {len(expected)} reordered output frames, hold/gap/endpoints")

    bad = {}
    for tag, ext, filt in [("gap-mkv", ".mkv", "select='not(eq(n,80))'"),
                           ("duplicate-mkv", ".mkv", "setpts='if(eq(N,80),PREV_OUTPTS,PTS)'"),
                           ("gap-mp4", ".mp4", "select='not(eq(n,80))'"),
                           ("near-duplicate-mp4", ".mp4", "setpts='if(eq(N,80),PREV_OUTPTS,PTS)'")]:
        file = tag + ext
        anomaly(file, filt)
        times = pts(file)
        intervals = [b-a for a, b in zip(times, times[1:])]
        check(max(intervals) > .06 if tag.startswith("gap") else min(intervals) < .003,
              f"fixture has no actual {tag} in presentation timing")
        diagnostics = []
        for lo, hi in [(69, 95), (220, 227)]:
            f, out = f"{tag}-{lo}.json", f"{tag}-{lo}.mp4"
            edit(f, [(file, lo, hi)])
            r = run(binary, "compose", f, out, ok=False)
            diagnostics.append(dict(start=lo, stop=hi, exit=r.returncode,
                                    diagnostic=r.stderr.decode(errors="replace").strip()))
            if not r.returncode:
                # A renderer with VFR support is fine, but must not silently choose
                # different source-frame IDs because it indexed by the nominal fps.
                ids = labels(out)
                wanted = labels(file)[lo:hi]
                check(len(ids) == hi - lo and ids == wanted,
                      f"{tag}: rendered wrong source frames after a timing discontinuity: {ids} vs {wanted}")
            else:
                check(r.returncode > 0 and r.stderr.strip() and not Path(out).exists(),
                      f"{tag}: unclean/unexplained refusal {r.returncode}")
        bad[tag] = dict(min_step=min(intervals), max_step=max(intervals), checks=diagnostics)
        print(f"PASS {tag}: early and late intervals either preserve true frame IDs or refuse explicitly")
    report = {"binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
              "edl": edl, "expected_frame_ids": expected, "decoded_frame_ids": actual,
              "seek_differential": index_witness, "timing_anomalies": bad, "compose_stdout": result.stdout.decode().strip(),
              "compose_stderr": result.stderr.decode().strip()}
    Path("seek-evidence.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("rav", type=Path)
    ap.add_argument("--evidence-dir", type=Path, help="Keep generated inputs/outputs and a machine-readable witness in a fresh folder")
    ap.add_argument("--require-index", action="store_true", help="Verify the fast path really runs, saves decoding and agrees with --linear")
    args = ap.parse_args()
    binary = args.rav.resolve(strict=True)
    original = os.getcwd()
    if args.evidence_dir:
        args.evidence_dir.mkdir(parents=True, exist_ok=True)
        check(not any(args.evidence_dir.iterdir()), "evidence directory must be empty")
        os.chdir(args.evidence_dir)
        try: case(binary, args.require_index)
        finally: os.chdir(original)
    else:
        with tempfile.TemporaryDirectory(prefix="raven-seek-qa-") as project:
            os.chdir(project)
            try: case(binary, args.require_index)
            finally: os.chdir(original)
