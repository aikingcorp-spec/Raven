#!/usr/bin/env python3
"""Linux sparse-edit benchmark: native Release builds + independent decoded-frame meter.

Build baseline (de70201) and candidate with CMake -G "Unix Makefiles"
-DCMAKE_BUILD_TYPE=Release and the same compiler/FFmpeg. Then run:
  python3 benchmarks/seek.py /path/to/base/build /path/to/new/build --output seek.json
This is not an all-purpose renderer benchmark. Both programs edit the same synthetic,
silent input to the same 24 frames. The results include all raw cases and artifact hashes.
"""
import argparse
import hashlib
import json
import os
import platform
import re
import shlex
import statistics
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

METER = r"""// QA-only counter linked against each unmodified Raven main object.
#include <cstdio>
extern "C" { struct AVCodecContext; struct AVFrame;
int __real_avcodec_receive_frame(AVCodecContext*,AVFrame*); }
static unsigned long long meter=0;
extern "C" int __wrap_avcodec_receive_frame(AVCodecContext*c, AVFrame*f) {
  int rc=__real_avcodec_receive_frame(c,f); if(rc==0) ++meter; return rc;
}
struct Final { ~Final() { std::fprintf(stderr,"QA_decoded_video_frames=%llu\n",meter); } } final;
"""


def cmd(cwd, *args):
    r = sp.run([str(x) for x in args], cwd=cwd, stdout=sp.PIPE, stderr=sp.PIPE)
    if r.returncode:
        raise RuntimeError(f"{args[0]} exit={r.returncode}: {r.stderr.decode(errors='replace')[-700:]}")
    return r.stdout.decode().strip()


def digest(path):
    with path.open("rb") as f:
        h = hashlib.sha256()
        for block in iter(lambda: f.read(1024*1024), b""):
            h.update(block)
    return h.hexdigest()


def build_meter(project, label, build):
    # Instrument the ROOT binary's observed decoder boundary only. Do not rebuild any
    # Raven sources: the same main.cpp.o is relinked, using its compiler and libraries.
    config = build / "CMakeFiles/rav.dir"
    link = shlex.split((config / "link.txt").read_text())
    inputs = [v for v in link if v.endswith("main.cpp.o")]
    if len(inputs) != 1:
        raise ValueError("use a CMake Unix Makefiles native-only build of Raven")
    obj = (build / inputs[0]).resolve()
    if any("ravkernel" in x for x in link):
        raise ValueError("use the native build (RAV_BLOOD=OFF) for this baseline")
    dest = project / ("rav-" + label)
    meter_cpp = project / "frame_meter.cpp"
    meter_cpp.write_text(METER, encoding="utf-8")
    meter = project / (label + "-meter.o")
    cmd(project, link[0], "-O2", "-c", meter_cpp, "-o", meter)
    link[link.index("-o")+1] = str(dest)
    link[link.index(inputs[0])+1:link.index(inputs[0])+1] = [str(meter), "-Wl,--wrap=avcodec_receive_frame"]
    # Do NOT rewrite the original link's dependency file in its build tree.
    link = [v for v in link if not v.startswith("-Wl,--dependency-file=")]
    cmd(build, *link)
    cxx_flags = (config / "flags.make").read_text()
    flags = next(x.split("=",1)[1] for x in cxx_flags.splitlines() if x.startswith("CXX_FLAGS ="))
    safe_flags = [x for x in shlex.split(flags) if x.startswith(("-O","-std=","-DNDEBUG"))]
    return dest, {"binary_sha256":digest(build / "rav"), "main_object_sha256":digest(obj),
                  "metered_sha256":digest(dest), "compile_flags":safe_flags,
                  "compiler":cmd(project, link[0],"--version").splitlines()[0]}


def fixture(project):
    def ff(*args): cmd(project, "ffmpeg", "-v","error","-nostdin","-y",*args)
    ff("-filter_threads","1","-f","lavfi","-i","testsrc2=size=1280x720:rate=24:duration=4",
       "-an","-c:v","libx264","-threads","2","-preset","veryfast","-crf","18","-g","48",
       "-bf","3","-x264-params","b-adapt=0:scenecut=0","base.mp4")
    ff("-stream_loop","14","-i","base.mp4","-map","0:v","-c","copy","input.mp4")
    media = json.loads(cmd(project,"ffprobe","-v","error","-show_entries",
                           "stream=nb_frames,width,height,has_b_frames,avg_frame_rate","-of","json","input.mp4"))["streams"][0]
    if int(media["nb_frames"]) != 1440 or int(media["has_b_frames"]) < 1:
        raise RuntimeError(f"bad benchmark input: {media}")
    # Source is a 96-frame loop. All three schedules address the same displayed images.
    head = [6,16,30,48,72,87]
    positions = {"head":head, "tail":[n+1344 for n in head],
                 "scatter":[n+k for n,k in zip(head,[1344,768,1056,384,1152,576])]}
    for name, starts in positions.items():
        obj = {"schema":"raven.edit/v1","fps":24,"audio":"mute",
               "clips":[{"source":"input.mp4","in":n,"out":n+4} for n in starts]}
        (project/(name+".json")).write_text(json.dumps(obj), encoding="utf-8")
    return dict(input_sha256=digest(project/"input.mp4"), video=media, clip_starts=positions,
                clip_length=4, output_frames=24)


def timed(project, exe, case, name):
    output = project/(name+".mp4")
    log = project/(name+".log")
    t = time.monotonic()
    with log.open("wb") as f:
        p = sp.Popen([str(exe),"compose",case+".json",output.name], cwd=project,stdout=f,stderr=sp.STDOUT)
        _, status, u = os.wait4(p.pid,0)
        p.returncode = os.waitstatus_to_exitcode(status)
    wall = time.monotonic() - t
    lines = log.read_text()
    if p.returncode: raise RuntimeError(lines[-900:])
    meter = re.search(r"^QA_decoded_video_frames=(\d+)$",lines,flags=re.M)
    if not meter: raise RuntimeError("independent frame meter absent")
    obj = next((json.loads(x) for x in lines.splitlines() if x.startswith("{")),None)
    count = int(meter[1])
    if obj and obj.get("seek_fallbacks") == 0 and count != obj.get("decoded_frames"):
        raise RuntimeError(f"internal count and external observation differ: {obj} vs {count}")
    fcount = int(cmd(project,"ffprobe","-v","error","-select_streams","v:0",
                     "-show_entries","stream=nb_frames","-of","csv=p=0",output))
    if fcount != 24: raise RuntimeError(f"{fcount} frames != expected 24")
    pixels = cmd(project,"ffmpeg","-v","error","-threads","2","-i",output,
                 "-map","0:v","-f","hash","-hash","sha256","-").split("=")[-1]
    return dict(case=case, wall_s=round(wall,5), user_s=round(u.ru_utime,5),sys_s=round(u.ru_stime,5),
                rss_mib=round(u.ru_maxrss/1024,3),observed_decoded_frames=count,output_frames=fcount,
                mp4_sha256=digest(output), pixel_sha256=pixels, internal_stats=obj)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("baseline",type=Path);ap.add_argument("candidate",type=Path)
    ap.add_argument("--baseline-revision",default=None);ap.add_argument("--candidate-revision",default=None)
    ap.add_argument("--repetitions",type=int,default=5)
    ap.add_argument("--output",type=Path,required=True)
    a=ap.parse_args()
    if sys.platform != "linux": ap.error("Linux-only resource accounting and GNU link meter")
    if not 1 <= a.repetitions <= 20: ap.error("use 1..20 repetitions")
    output = a.output.resolve()
    if output.exists(): ap.error("output exists; choose a fresh result filename")
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="raven-seek-bench-") as tmp:
        project=Path(tmp); bins={}; provenance={}
        cases=["head","tail","scatter"]
        for tag, build, rev in [("before",a.baseline,a.baseline_revision),("after",a.candidate,a.candidate_revision)]:
            exe, meta = build_meter(project, tag, build.resolve())
            meta["source_revision"]=rev
            bins[tag]=exe;provenance[tag]=meta
        if any(provenance["before"][k]!=provenance["after"][k] for k in ["compiler","compile_flags"]):
            raise ValueError("mismatched compiler/optimization settings")
        spec = fixture(project)
        data={"benchmark":"native-seek/1", "fixture":spec, "builds":provenance,
              "system":{"architecture":platform.machine(),"os":platform.system(),
                        "cpu_model":next((l.split(":",1)[1].strip() for l in Path("/proc/cpuinfo").read_text().splitlines() if l.startswith("model name")), None),
                        "ffmpeg":cmd(project,"ffmpeg","-version").splitlines()[0]},
              "method":{"repetitions":a.repetitions,"order":"paired, start binary alternates by rep and case; case order rotates",
                        "warmup":"one unscored head-only run per binary; warm filesystem cache",
                        "frame_meter":"one count per successful avcodec_receive_frame at Raven's boundary; same native main object relinked",
                        "rss":"Linux wait4 process peak MiB; times exclude verification/gen; no encoder tuning"},
              "runs":[],"summary":{}}
        for tag in bins: timed(project,bins[tag],"head","warmup-"+tag)
        for i in range(a.repetitions):
            rotated = cases[i%3:]+cases[:i%3]
            for q, case in enumerate(rotated):
                order=["before","after"] if (i+q)%2==0 else ["after","before"]
                for tag in order:
                    row=timed(project,bins[tag],case,f"{i}-{tag}-{case}")
                    row.update(binary=tag,rep=i+1)
                    data["runs"].append(row)
                    print(f"{i+1}/{a.repetitions} {tag}:{case} {row['observed_decoded_frames']} decoded, {row['wall_s']:.3f}s",flush=True)
        pix=set(r["pixel_sha256"] for r in data["runs"])
        if len(pix)!=1:raise AssertionError(f"decoded outputs differ across methods/schedules: {pix}")
        data["unique_output_pixel_sha256"]=pix.pop()
        data["all_container_bytes_identical"]=len(set(r["mp4_sha256"] for r in data["runs"])) == 1
        for case in cases:
            summary={}
            for tag in bins:
                rows=[r for r in data["runs"] if r["case"]==case and r["binary"]==tag]
                summary[tag]={key:round(statistics.median(r[key] for r in rows),5) for key in
                              ["wall_s","user_s","sys_s","rss_mib","observed_decoded_frames"]}
            summary["wall_speedup"]=round(summary["before"]["wall_s"]/summary["after"]["wall_s"],3)
            data["summary"][case]=summary
        output.write_text(json.dumps(data,indent=2)+"\n",encoding="utf-8")
        print(json.dumps(data["summary"],indent=2))


if __name__ == "__main__":
    main()
