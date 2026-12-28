"""Black-box regression suite for editing geometry, contracts, and clean failure.

Usage: python3 tests/robustness.py /absolute/path/to/rav
Needs ffmpeg + ffprobe with libx264. Generates all its media in a temp folder.
"""
import argparse
import json
import os
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def process(*args):
    return subprocess.run([str(a) for a in args], stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, timeout=30)


def command(*args):
    p = process(*args)
    check(p.returncode == 0, f"{args}: exit {p.returncode}: {p.stderr[-600:]}")
    return p.stdout


def ff(*args):
    command("ffmpeg", "-nostdin", "-v", "error", "-y", "-filter_threads", "1", *args)


def probe(path):
    return json.loads(command("ffprobe", "-v", "error", "-show_streams", "-of", "json", path))["streams"]


def dump(path, obj):
    Path(path).write_text(json.dumps(obj), encoding="utf-8")
    return path


def clip(source, start=0, stop=12):
    return {"source": source, "in": start, "out": stop}


def plan(*clips, fps=30):
    return {"schema": "raven.edit/v1", "fps": fps, "audio": "mute", "clips": list(clips)}


def fixture(path, rate="30", filters=None):
    args = ["-f", "lavfi", "-i", f"testsrc2=size=160x96:rate={rate}", "-frames:v", "30"]
    if filters:
        args += ["-vf", filters]
    ff(*args, "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", path)


def make_rotated():
    # FFmpeg 7+ input option; older versions use rotate stream metadata on remux.
    candidate = process("ffmpeg", "-nostdin", "-v", "error", "-y", "-display_rotation:v:0",
                        "90", "-i", "base.mp4", "-c", "copy", "rotated.mp4")
    def is_rotated():
        return any(abs(int(float(x.get("rotation", 0)))) == 90
                   for x in probe("rotated.mp4")[0].get("side_data_list", []))
    if candidate.returncode or not is_rotated():
        ff("-i", "base.mp4", "-c", "copy", "-metadata:s:v:0", "rotate=90", "rotated.mp4")
    check(is_rotated(), "test fixture lacks actual 90-degree display matrix")


def run_suite(binary):
    rav = str(binary)
    fixture("base.mp4")
    fixture("wide.mp4", filters="setsar=2/1")
    check(probe("wide.mp4")[0].get("sample_aspect_ratio") == "2:1", "bad SAR fixture")
    make_rotated()
    fixture("ntsc.mp4", rate="30000/1001")

    def reject(label, *args, output=None):
        # Capture whole working dir before run so arbitrary stale staging names are detected too.
        before = set(os.listdir())
        result = process(rav, *args)
        check(result.returncode > 0, f"{label}: expected actionable refusal, got {result.returncode}")
        check(result.stderr.strip(), f"{label}: missing diagnostic")
        check(set(os.listdir()) == before, f"{label}: created files on failure: {set(os.listdir()) - before}")
        if output:
            check(not Path(output).exists(), f"{label}: left unusable output {output}")
        print("PASS", label, flush=True)

    ntsc = dump("ntsc.json", plan(clip("ntsc.mp4", 7, 19), fps=30000 / 1001))
    command(rav, "validate", ntsc)
    command(rav, "compose", ntsc, "ntsc-out.mp4")
    s = probe("ntsc-out.mp4")[0]
    check(Fraction(s["avg_frame_rate"]) == Fraction(30000, 1001) and int(s["nb_frames"]) == 12,
          "NTSC clip boundary/frame rate not preserved")
    print("PASS 30000/1001: 12-frame half-open cut", flush=True)

    # Accepted plans must not silently drop an entire layer or ignore requested editing behavior.
    typo = plan(clip("base.mp4"))
    typo["layer"] = [{"asset": "logo.ppm"}]
    for name, obj in [("misspelled-layers", typo),
                      ("ignored-speed", plan(dict(clip("base.mp4"), speed=2)))]:
        f = dump(name + ".json", obj)
        reject(name + ": validate", "validate", f)
        reject(name + ": compose", "compose", f, name + ".mp4", output=name + ".mp4")

    f = dump("sar.json", plan(clip("base.mp4"), clip("wide.mp4")))
    reject("conflicting display aspect", "compose", f, "sar.mp4", output="sar.mp4")
    f = dump("orientation.json", plan(clip("rotated.mp4")))
    reject("rotated clip without normalization", "compose", f, "orient-out.mp4", output="orient-out.mp4")
    f = dump("short.json", plan(clip("base.mp4", 0, 35)))
    reject("EDL past duration: no partial file", "compose", f, "short.mp4", output="short.mp4")

    legacy = dump("legacy.json", {"version": 1, "fps": 30, "wipes": [], "rects": [], "cut_candidates": []})
    ff("-i", "base.mp4", "-vf", "select='not(eq(n,14))'", "-fps_mode", "vfr", "-an",
       "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "vfr.mp4")
    pts = [float(f["best_effort_timestamp_time"]) for f in json.loads(command(
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "frame=best_effort_timestamp_time", "-of", "json", "vfr.mp4"))["frames"]]
    check(max(b-a for a, b in zip(pts, pts[1:])) > .06, "actual gap missing in VFR test fixture")
    reject("unsupported VFR: no poisoned retry", "render", "vfr.mp4", legacy,
           "retry.mp4", output="retry.mp4")
    command(rav, "render", "base.mp4", legacy, "retry.mp4")
    check(int(probe("retry.mp4")[0]["nb_frames"]) == 30, "retry did not complete")
    print("PASS retry same output path after failed render", flush=True)

    sentinel = Path("do-not-overwrite.mp4")
    witness = b"an existing user's output"
    sentinel.write_bytes(witness)
    normal = dump("normal.json", plan(clip("base.mp4")))
    reject("preexisting output refused", "compose", normal, sentinel)
    check(sentinel.read_bytes() == witness, "preexisting output changed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rav", type=Path)
    binary = parser.parse_args().rav.resolve(strict=True)
    parent = os.getcwd()
    with tempfile.TemporaryDirectory(prefix="raven-media-qa-") as project:
        try:
            os.chdir(project)
            run_suite(binary)
        finally:
            os.chdir(parent)
