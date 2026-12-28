#!/usr/bin/env python3
"""Test real B-frame presentation order, long held VFR frames, display matrix/SAR and malformed duplicate PTS.
Requires FFmpeg 7+ (ffv1/libx264), ffprobe and the built rav binary.
"""
import argparse, json, subprocess, tempfile
from pathlib import Path

def call(args, expect=0):
    rr=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    assert (rr.returncode==0)==(expect==0),(args,rr.returncode,rr.stderr.decode(errors="replace")[-1200:])
    return rr

def probe(path):
    return json.loads(call(["ffprobe","-v","error","-select_streams","v","-show_frames","-show_entries",
            "frame=best_effort_timestamp_time,pict_type","-of","json",str(path)]).stdout)["frames"]

def main():
    ap=argparse.ArgumentParser();ap.add_argument("rav",type=Path);args=ap.parse_args();rav=str(args.rav.resolve())
    with tempfile.TemporaryDirectory() as wd:
        d=Path(wd)
        common=["ffmpeg","-v","error","-nostdin","-filter_threads","1","-f","lavfi","-i","testsrc2=s=256x144:r=24","-frames:v","48"]
        raw=d/"b.mp4";rot=d/"rot.mp4";rep=d/"rot.json"
        call([*common,"-vf","setsar=4/3","-c:v","libx264","-x264-params","bframes=3:b-adapt=0","-threads","1","-pix_fmt","yuv420p",str(raw)])
        call(["ffmpeg","-v","error","-display_rotation:v:0","90","-i",str(raw),"-c","copy",str(rot)])
        frames=probe(rot); assert sum(f["pict_type"]=="B" for f in frames)>=12
        call([rav,"inspect",str(rot),str(rep),str(d/"contacts")]);r=json.loads(rep.read_text())
        g=r["geometry"];assert g=={"basis":"coded_pixels","contact_transform_applied":False,"display_transform_identity":False,"sample_aspect_num":4,"sample_aspect_den":3},g
        assert r["frames"]==48 and abs(r["duration_s"]-2)<1e-6
        assert all(abs(q["time_s"]-float(frames[q["frame"]]["best_effort_timestamp_time"]))<1e-6 for q in r["contacts"]+r["cuts"])
        assert any("rotation" in t for t in r["warnings"]),r["warnings"]
        print("B-frame reordering/true PTS, 90-degree display matrix, 4:3 SAR and coded contact warning: pass")
        hold=d/"hold.mkv";hr=d/"hold.json"
        call(["ffmpeg","-v","error","-nostdin","-f","lavfi","-i","color=c=cyan:s=160x90:r=24","-frames:v","36","-vf",
              "settb=1/24,setpts='if(lt(N,8),N,N+150)'","-fps_mode","vfr","-c:v","ffv1","-threads","1",str(hold)])
        call([rav,"inspect",str(hold),str(hr)]);r=json.loads(hr.read_text())
        assert r["clock"]["non_uniform_intervals"] and not r["cuts"]
        t=probe(hold);mid=r["duration_s"]/2;idx=max(i for i,f in enumerate(t) if float(f["best_effort_timestamp_time"])<=mid)
        assert idx==7 and r["shots"][0]["representative_frame"]==idx,(mid,idx,r["contacts"])
        print("VFR representative actually onscreen at temporal midpoint (frame 7, not midpoint index 18): pass")
        bad=d/"bad.mkv";err=d/"bad.json"
        call([*common,"-vf","settb=1/24,setpts='if(eq(N,11),10,N)'","-fps_mode","passthrough","-c:v","ffv1","-threads","1",str(bad)])
        src=probe(bad);assert src[10]["best_effort_timestamp_time"]==src[11]["best_effort_timestamp_time"]
        rr=call([rav,"inspect",str(bad),str(err)],expect=1)
        assert b"nonmonotonic" in rr.stderr or b"repeated" in rr.stderr,rr.stderr
        print("Valid Matroska with genuine duplicate PTS: refused, not converted to a fake CFR index")

if __name__=="__main__":main()
