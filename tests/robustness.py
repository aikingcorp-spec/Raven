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

    # Presentation metadata is part of the media contract. Fail closed rather
    # than silently recoding interlaced/timed orientation/changed color as fixed.
    def frame_values(path, key):
        items = json.loads(command("ffprobe","-v","error","-select_streams","v:0","-show_frames",
                                   "-show_entries","frame="+key,"-of","json",path))["frames"]
        return [fr.get(key) for fr in items]
    def concat_ts(left, right, output):
        parts=[]
        for source in [left, right]:
            out=Path(source).stem+"-concat.ts"
            ff("-i",source,"-an","-c","copy","-bsf:v","h264_mp4toannexb","-f","mpegts",out)
            parts.append(out)
        Path("parts.txt").write_text("".join("file '"+n+"'\n" for n in parts))
        ff("-f","concat","-safe","1","-i","parts.txt","-c","copy","-f","mpegts",output)

    ff("-f","lavfi","-i","testsrc2=size=160x96:rate=60:duration=1","-vf","tinterlace=interleave_top",
       "-c:v","libx264","-flags","+ildct+ilme","-x264-params","tff=1:scenecut=0","-threads","1","-an","tff.mp4")
    check(probe("tff.mp4")[0].get("field_order") in ("tt","tb"),"test missing real interlace signal")
    # FFmpeg 9 removed deprecated per-frame interlaced_frame; field_order on
    # the bitstream above verifies fixture, plus compare actual tinterlace mode.
    for original, output in [("tff.mp4","interlace"), ("mid-field.ts","field-switch")]:
        if original.endswith(".ts"): concat_ts("base.mp4","tff.mp4",original)
        count=30 if original=="tff.mp4" else 60
        f=dump(output+".json",plan(clip(original,0,count)))
        reject(output+": don't mark woven fields progressive","compose",f,output+".mp4",output=output+".mp4")

    ff("-i","base.mp4","-an","-c","copy","-bsf:v",
       "h264_metadata=display_orientation=insert:rotate=90","sei-only.mp4")
    info=json.loads(command("ffprobe","-v","error","-show_frames","-show_streams","-select_streams","v:0",
                            "-show_entries","stream_side_data=rotation:frame_side_data=rotation","-of","json","sei-only.mp4"))
    check(any(abs(float(v.get("rotation",0)))==90 for fr in info["frames"] for v in fr.get("side_data_list",[])),
          "missing frame-scoped rotation fixture")
    check(not any(v.get("rotation") for st in info["streams"] for v in st.get("side_data_list",[])),
          "frame-scoped rotation fixture has container transform")
    concat_ts("base.mp4","sei-only.mp4","mid-orientation.ts")
    f=dump("timed-orientation.json",plan(clip("mid-orientation.ts",0,60)))
    reject("changed in-band orientation","compose",f,"timed-orient-out.mp4",output="timed-orient-out.mp4")

    # Write real H.264 VUI signalling via the bitstream filter. Merely passing
    # -chroma_sample_location to x264 in some FFmpeg builds leaves it as 'left'.
    for label,matrix,loc in [("left709",1,0),("center709",1,1),("left601",6,0)]:
        ff("-i","base.mp4","-c","copy","-bsf:v",f"h264_metadata=matrix_coefficients={matrix}:chroma_sample_loc_type={loc}",
           "-an",label+".mp4")
    check(set(frame_values("center709.mp4","chroma_location"))=={"center"},"missing centered H.264 chroma")
    f=dump("center.json",plan(clip("center709.mp4")))
    before=set(os.listdir()); ans=process(rav,"compose",f,"center-out.mp4")
    if ans.returncode:
        check(ans.returncode>0 and ans.stderr.strip() and set(os.listdir())==before,"unclean unsupported-siting refusal")
    else:
        check(set(frame_values("center-out.mp4","chroma_location"))=={"center"},"centered chroma silently became a different siting")
    print("PASS single-source chroma preserved or refused",flush=True)
    f=dump("mixed-siting.json",plan(clip("left709.mp4"),clip("center709.mp4")))
    reject("mixed chroma siting","compose",f,"mixed-siting-out.mp4",output="mixed-siting-out.mp4")
    concat_ts("left709.mp4","left601.mp4","matrix-switch.ts")
    check(set(frame_values("matrix-switch.ts","color_space"))=={"bt709","smpte170m"},"missing actual per-frame matrix change")
    f=dump("mid-color.json",plan(clip("matrix-switch.ts",0,60)))
    reject("midstream matrix switch","compose",f,"matrix-switch-out.mp4",output="matrix-switch-out.mp4")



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
