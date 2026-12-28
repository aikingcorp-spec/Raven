"""Independently author silent gamma-encoded transitions, estimate them, transfer to different footage.

Uses Python stdlib + FFmpeg. No remote footage. Optional --camera-b accepts the specified
Xiph-derived reference from tests/inspect_camera_corpus.py, never downloads anything.
"""
import argparse
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess as sp
import sys
import tempfile
import time

SCRIPT=Path(__file__).resolve().parents[1]/"scripts/fit-transition.py"
W,H=144,80
A=W*H
FRAME_BYTES=A*3//2


def run(args,**kw):
    result=sp.run([str(x) for x in args],capture_output=True,timeout=75,**kw)
    if result.returncode:raise RuntimeError(f"{args}: {result.stderr.decode(errors='replace')[-900:]}")
    return result.stdout


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def plate(seed):
    planes=[]
    for c in range(3):
        sub=1 if c==0 else 2
        vals=[]
        for y in range(0,H,sub):
            for x in range(0,W,sub):
                if c==0:
                    val=(43 if seed%2 else 145)+((x//(11+seed)*7+y//(13+seed)*9+seed*13)%56)
                else:
                    base=194 if (seed+c)%2 else 62
                    val=base+(x//(7+2*c+seed)+4*(y//(9+c))+seed)%20
                vals.append(val)
        planes.append(bytes(vals))
    return b"".join(planes)


def mix(a,b,kind,ease,k,n):
    f=Fraction(k+1,n+1)
    if ease=="smoothstep":f=f*f*(3-2*f)
    if kind=="dissolve":
        num,den=f.numerator,f.denominator
        return bytes(((den-num)*x+num*y+den//2)//den for x,y in zip(a,b))
    hor=kind in ("wipe-ltr","wipe-rtl"); rev=kind in ("wipe-rtl","wipe-btt")
    span=W if hor else H;covered=int(span*f+Fraction(1,2))
    out=bytearray(a); off=0
    for sub in (1,2,2):
        w,h=W//sub,H//sub
        for y in range(h):
            for x in range(w):
                v=(x if hor else y)*sub
                cnt=sum((k2>=span-covered) if rev else (k2<covered) for k2 in range(v,v+sub))
                pos=off+y*w+x
                if cnt==sub:out[pos]=b[pos]
                elif cnt:out[pos]=(a[pos]*(sub-cnt)+b[pos]*cnt+sub//2)//sub
        off+=w*h
    return bytes(out)


def film(a,b,kind,ease,st,n,after):
    return [a]*st+[mix(a,b,kind,ease,k,n) for k in range(n)]+[b]*after


def enc(path,frames,fps):
    run(["ffmpeg","-v","error","-nostdin","-f","rawvideo","-pix_fmt","yuv420p","-video_size",f"{W}x{H}",
         "-framerate",fps,"-i","pipe:0","-an","-c:v","libx264","-threads","1","-qp","0","-bf","3","-g","19",
         "-video_track_timescale","120000" if "/" in str(fps) else 48000,path],input=b"".join(frames))


def dec(path):
    v=run(["ffmpeg","-v","error","-nostdin","-threads","1","-i",path,"-map","0:v:0","-filter_threads","1",
           "-pix_fmt","yuv420p","-fps_mode","passthrough","-threads","1","-f","rawvideo","pipe:1"])
    assert len(v)%FRAME_BYTES==0
    return [v[i:i+FRAME_BYTES] for i in range(0,len(v),FRAME_BYTES)]


def fit(path,lo,hi,out):
    start=time.perf_counter();run([sys.executable,SCRIPT,path,"--from",lo,"--to",hi,"--out",out])
    return json.loads(out.read_text()),round(time.perf_counter()-start,4)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("rav",type=Path)
    p.add_argument("--evidence",type=Path);p.add_argument("--camera-b",type=Path);p.add_argument("--keep",type=Path)
    opt=p.parse_args();rav=opt.rav.resolve(strict=True)
    tmp=None
    if opt.keep:w=opt.keep.resolve();w.mkdir(exist_ok=False)
    else:tmp=tempfile.TemporaryDirectory();w=Path(tmp.name)
    a,b,c,d=[plate(i) for i in (1,4,5,8)]
    evidence={"schema":"raven.transition-transfer-eval/v1","binary_sha256":sha(rav),"script_sha256":sha(SCRIPT),
              "cases":[],"oracle":"original synthetic 8-bit YUV420 plates, independent rational progress, four directional coverage tests; lossless reference encoding; different target plates, actual native encoding, all frames compared"}
    suites=[("dissolve","linear",9,11,24),("dissolve","smoothstep",7,16,25),
            ("wipe-ltr","linear",13,6,30),("wipe-ltr","smoothstep",8,13,24),
            ("wipe-rtl","linear",8,12,25),("wipe-rtl","smoothstep",9,16,30),
            ("wipe-ttb","linear",11,16,24),("wipe-ttb","smoothstep",7,12,25),
            ("wipe-btt","linear",10,8,30),("wipe-btt","smoothstep",8,14,"30000/1001")]
    for ix,(kind,ease,st,n,fps) in enumerate(suites):
        tag=f"{ix}-{kind}-{ease}";ref=w/(tag+".mp4")
        enc(ref,film(a,b,kind,ease,st,n,9),fps)
        obs,wall=fit(ref,1,st+n+7,w/(tag+".report.json"))
        row={"id":tag,"reference_sha256":sha(ref),"fps":fps,"expected":[st,n,kind,ease],"status":obs["status"],
             "reasons":obs["reasons"],"observed_range":obs.get("best_mixed_source_range"),"observed_effect":obs.get("incoming_clip_transition"),
             "best_window_relative_rmse":obs["ranked_models"][0]["window_relative_rmse"],"fit_wall_seconds":wall}
        evidence["cases"].append(row)
        print(tag,"wanted",st,n,"observed",row.get("observed_range"),obs["ranked_models"][0],obs["reasons"],flush=True)
        assert obs["incoming_clip_transition"]=={"type":kind,"ease":ease,"frames":n},f"incorrect effect: {row}"
        assert obs["best_mixed_source_range"]==[st,st+n],f"incorrect edit timing: {row}"
        fps_tag=str(fps).replace("/","-")
        ca=w/f"new-a-{fps_tag}.mp4";cb=w/f"new-b-{fps_tag}.mp4"
        if not ca.exists():enc(ca,[c]*60,fps);enc(cb,[d]*60,fps)
        spec={"schema":"raven.edit/v1","fps":float(Fraction(fps)),"audio":"mute","layers":[],
              "clips":[{"source":ca.name,"in":3,"out":3+st+n},
                       {"source":cb.name,"in":7,"out":7+n+9,"transition":obs["incoming_clip_transition"]}]}
        plan=w/(tag+".json");plan.write_text(json.dumps(spec));out=w/(tag+".transfer.mp4")
        run([rav,"compose",plan,out]);actual=dec(out);expect=film(c,d,kind,ease,st,n,9)
        errors=[];badmax=0
        assert len(actual)==len(expect)
        for af,bf in zip(actual,expect):
            errors.append(sum(abs(x-y) for x,y in zip(af,bf))/len(af))
            badmax=max(badmax,max(abs(x-y) for x,y in zip(af,bf)))
        row["transfer"]={"encoded_frames":len(actual),"mp4_sha256":sha(out),"mean_absolute_error_8bit":round(sum(errors)/len(errors),4),
                         "worst_frame_mean_absolute_error":round(max(errors),4),"peak_single_sample_error":badmax,
                         "frame_mae":[round(x,3) for x in errors],
                         "target_clip_sha256":[sha(ca),sha(cb)]}
        assert max(errors)<3.0,row
    for tag,frames in [
        ("hard-cut",[a]*12+[b]*12),
        ("unchanged",[a]*24),
        ("one-mixed-frame",film(a,b,"dissolve","linear",9,1,9)),
        ("animated-shoulders",[plate(4),plate(3),a,a,a]+film(a,b,"dissolve","linear",3,7,5)+[plate(1),plate(2),b]),
        ("unsupported-order",[a]*7+[b,a,b,a,b,a]+[b]*9),
        ("unsupported-push",[a]*8+[
            b"".join(bytes(row[(x+(3*k))%len(row)] for x in range(len(row)))
                      for area,width in [(a[:A],W),(a[A:5*A//4],W//2),(a[5*A//4:],W//2)]
                      for row in [area[j:j+width] for j in range(0,len(area),width)])
            for k in range(1,9)]+[b]*8)]:
        ref=w/(tag+".mp4");enc(ref,frames,24)
        obs,wall=fit(ref,0,len(frames)-1,w/(tag+".report.json"))
        print(tag,obs["status"],obs["reasons"],flush=True)
        evidence["cases"].append({"id":tag,"expected":"abstain","status":obs["status"],"reasons":obs["reasons"],
                                  "reference_sha256":sha(ref),"fit_wall_seconds":wall})
        assert obs["status"]=="abstained" and obs["incoming_clip_transition"] is None,tag
    if opt.camera_b:
        cam=opt.camera_b.resolve();assert sha(cam)=="b34f177e70160c3aaa07ee10282c011cb179d2a7a560274750ba65516f11fed1"
        obs,wall=fit(cam,73,97,w/"camera-B.fit.json")
        evidence["camera_b"]={k:obs[k] for k in ["source_sha256","window_inclusive","cadence","status","reasons",
                                                   "ranked_models","incoming_clip_transition","best_mixed_source_range","active_relative_rmse",
                                                   "shoulder_peak_relative_rmse"]}
        evidence["camera_b"].update({"runtime_seconds":wall,"truth":"moving camera plates, 10-frame linear dissolve [80,90); only editor ground truth establishes it"})
    if opt.evidence:
        with opt.evidence.open("x") as f:json.dump(evidence,f,indent=2);f.write("\n")
    if tmp:tmp.cleanup()

if __name__=="__main__":main()
