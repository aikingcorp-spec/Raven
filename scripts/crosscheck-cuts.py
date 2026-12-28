#!/usr/bin/env python3
"""Optional, offline dual-observer review: run two installed detectors on one CFR reference.
Never installs tools or uses the hosted HyperFrames Reverse service. No third-party Python deps.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for part in iter(lambda: f.read(1 << 20), b""):
            h.update(part)
    return h.hexdigest()

def checked_frames(raw, n):
    ints = [e.get("frame") for e in raw]
    if (any(type(k) is not int or k <= 0 or k >= n for k in ints)
            or ints != sorted(set(ints))):
        raise ValueError("invalid, duplicate or unordered cut boundary")
    return ints

def compare(rev, hf, tolerance):
    if (rev.get("schema") != "rav.inspect.v1" or hf.get("ok") is not True
            or type(rev.get("frames")) is not int or rev["frames"] < 1):
        raise ValueError("unexpected detector reports")
    n = rev["frames"]
    if rev.get("clock", {}).get("non_uniform_intervals") is not False:
        raise ValueError("unequal or unknown PTS intervals: compare decoded times manually, not nominal frame indices")
    fps = rev["fps"]["num"] / rev["fps"]["den"]
    if not math.isfinite(fps) or not (0 < fps <= 240) or abs(hf["fps"] - fps) > .001 * fps:
        raise ValueError("different detector frame rates")
    if (abs(hf["start"]) > .001 or abs(hf["end"] - rev["duration_s"]) > 1.2/fps
            or abs(rev["duration_s"]-n/fps)>1.2/fps):
        raise ValueError("detectors did not inspect the same whole-video duration")
    r, h = [set(checked_frames(raw, n)) for raw in (rev["cuts"], hf["cuts"])]
    paired = [(k,k) for k in sorted(r & h)]
    r,h = r-h,h-r
    # Match exact frames before looking for nearest unmatched frames. At one-frame
    # tolerance these two windows cannot be confused with a distant boundary.
    if tolerance == 1:
        for k in sorted(r):
            near = [x for x in (k-1,k+1) if x in h]
            if near:
                j = near[0]; paired.append((k,j));r.remove(k);h.remove(j)
    native = rev.get("review_candidates", [])
    if (type(native) is not list or len(native)>24 or any(type(x.get("frame")) is not int or not 0<x["frame"]<n for x in native)):
        raise ValueError("invalid native ambiguity windows")
    def review(k, observer):
        return {"observer":observer, "first_frame":k, "window_inclusive":[max(0,k-2),min(n-1,k+2)]}
    return {
        "schema":"rav.cut-crosscheck.v1", "frames":n, "fps":rev["fps"], "match_tolerance_frames":tolerance,
        "agreement":[{"raven":a,"hyperframes":b} for a,b in sorted(paired)],
        "native_transient_endpoints":sorted({j for w in rev.get("non_cuts",[]) if w.get("kind")=="transient_return" for j in (w.get("frame"),w.get("return_frame")) if type(j) is int and 0<j<n}),
        "native_ambiguities":[{"frame":x["frame"], "kind":x.get("kind"), "window_inclusive":[max(0,x["frame"]-2),min(n-1,x["frame"]+2)]} for x in native],
        "review":sorted([review(k,"raven_only") for k in r]+[review(k,"hyperframes_only") for k in h],
                        key=lambda v:v["first_frame"]),
        "limits":"Agreement is not truth. Both detectors can miss the same change; never auto-split every disagreement. Exposure, same-palette layouts, flash tails and dissolves need before/after viewing."
    }

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("source",type=Path);ap.add_argument("report",type=Path)
    ap.add_argument("--rav",default="rav")
    ap.add_argument("--hyperframes",default="hyperframes",
                    help="Installed local public HyperFrames CLI. Baseline tested against 0.10.80.")
    ap.add_argument("--tolerance",choices=[0,1],type=int,default=0)
    ap.add_argument("--timeout",type=int,default=180,help="Maximum seconds for each local process")
    args=ap.parse_args(); src=args.source.resolve(strict=True)
    if not src.is_file() or not 1<=args.timeout<=3600:raise ValueError("invalid input file or timeout")
    if args.report.exists() or args.report.is_symlink():raise ValueError("report path already exists")
    rv=shutil.which(args.rav);hv=shutil.which(args.hyperframes)
    if not(rv and hv):raise ValueError("both rav and hyperframes must already be installed; no package will be fetched")
    ffprobe=shutil.which("ffprobe")
    if not ffprobe:raise ValueError("ffprobe is required for stream identity")
    streams=json.loads(subprocess.check_output([ffprobe,"-v","error","-protocol_whitelist","file","-select_streams","v",
         "-show_entries","stream=index","-of","json",str(src)],timeout=args.timeout))["streams"]
    if len(streams)!=1:raise ValueError("exactly one video stream required for unambiguous comparison")
    with tempfile.TemporaryDirectory() as tmp:
        rvj=Path(tmp)/"r.json"; hfj=Path(tmp)/"h.json"
        before=src.stat(); digest=sha(src)
        e={**os.environ,"CI":"1","HYPERFRAMES_NO_UPDATE_CHECK":"1","DO_NOT_TRACK":"1"}
        subprocess.run([rv,"inspect",str(src),str(rvj)],env=e,check=True,timeout=args.timeout,stdout=subprocess.DEVNULL)
        with hfj.open("xb") as f:
            subprocess.run([hv,"measure","cuts",str(src),"--json"],env=e,check=True,timeout=args.timeout,stdout=f)
        after=src.stat()
        if (before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns)!=(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns) or digest!=sha(src):
            raise ValueError("reference changed during cross-check")
        if max(rvj.stat().st_size,hfj.stat().st_size)>32*1024**2:raise ValueError("report exceeds 32 MiB review cap")
        rr=json.loads(rvj.read_text());hr=json.loads(hfj.read_text());result=compare(rr,hr,args.tolerance)
        if "video_stream_index" in rr and rr["video_stream_index"]!=streams[0]["index"]:raise ValueError("Raven returned a different stream")
        if Path(hr.get("video","")).resolve()!=src:raise ValueError("HyperFrames returned a different source path")
        result.update(source_sha256=digest,raven_report_sha256=sha(rvj),hyperframes_report_sha256=sha(hfj),
                      hyperframes_version=hr.get("_meta",{}).get("version","unreported"))
    with args.report.open("x",encoding="utf-8") as out:json.dump(result,out,indent=2);out.write("\n")

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,KeyError,TypeError,ZeroDivisionError,subprocess.SubprocessError) as exc:
        print(f"crosscheck: {exc}",file=sys.stderr);sys.exit(1)
