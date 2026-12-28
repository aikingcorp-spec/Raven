"""Independent decoded YUV oracle for native timeline overlaps; no third-party fixtures.

python3 tests/transition_cases.py /path/to/rav [--evidence-dir NEW_DIRECTORY]
Real 8-bit YUV420 clips carry distinguishable per-frame luma; compare against
the decoded input planes, not against a second implementation of Raven's codec.
"""
import argparse
from fractions import Fraction
import hashlib
import json
import os
from pathlib import Path
from statistics import median
import subprocess as sp
import tempfile

W, H, NFRAMES = 66, 38, 180  # half-width and half-height both cut a chroma cell
RATE = 24


def need(ok, message):
    if not ok: raise AssertionError(message)


def run(*args, data=None, ok=True):
    p = sp.run(list(map(str,args)),input=data,capture_output=True,timeout=90)
    if ok: need(p.returncode == 0,f"{args}: {p.stderr.decode(errors='replace')[-650:]}")
    return p


def ff(*args,data=None):
    run("ffmpeg","-v","error","-nostdin","-y","-filter_threads","1",*args,data=data)


def values(channel, frame):
    if channel=="a": return (28 + 41*frame%96, 70, 170)
    if channel=="b": return (155 + 37*frame%65, 188, 72)
    return (100 + 29*frame%60, 125, 216)


def make(channel, ts, offset):
    buffers=[]
    for i in range(NFRAMES):
        y,u,v=values(channel,i); a=W*H
        buffers.append(bytes([y])*a+bytes([u])*(a//4)+bytes([v])*(a//4))
    ff("-f","rawvideo","-pix_fmt","yuv420p","-s",f"{W}x{H}","-framerate",RATE,"-i","-","-an",
       "-c:v","libx264","-threads","1","-qp","0","-g","41","-bf","3","-x264-params","scenecut=0",
       "-vf","setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
       "-video_track_timescale",ts,"-output_ts_offset",offset,channel+".mp4",data=b"".join(buffers))


def decode(path):
    data=run("ffmpeg","-v","error","-nostdin","-threads","1","-filter_threads","1","-i",path,
             "-map","0:v:0","-fps_mode","passthrough","-pix_fmt","yuv420p","-f","rawvideo","-").stdout
    area=W*H; framebytes=area*3//2
    need(len(data)%framebytes==0,"invalid output frame geometry")
    return [(data[o:o+area],data[o+area:o+5*area//4],data[o+5*area//4:o+framebytes])
            for o in range(0,len(data),framebytes)]


def cut(src,lo,hi,kind=None,n=None,ease=None):
    c={"source":src+".mp4","in":lo,"out":hi}
    if kind is not None:
        c["transition"]={"type":kind,"frames":n}
        if ease is not None:c["transition"]["ease"]=ease
    return c


def project(clips,layers=None):
    return dict(schema="raven.edit/v1",fps=RATE,audio="mute",clips=clips,layers=layers or [])


def dump(p,j):
    Path(p).write_text(json.dumps(j),encoding="utf-8")


def suite(rav):
    for channel,t,o in [("a",24000,0),("b",90000,1.125),("c",48000,0)]:
        make(channel,t,o)
    src={s:[tuple(median(p) for p in fr) for fr in decode(s+".mp4")] for s in "abc"}
    for s in src:
        need(all(max(abs(x-y) for x,y in zip(fr,values(s,i))) <= 1 for i,fr in enumerate(src[s])),
             "input colors are not the authorized mathematical fixture")
    witness={"binary_sha256":hashlib.sha256(rav.read_bytes()).hexdigest(),"cases":{}}
    def render(tag, spec):
        dump(tag+".json",spec)
        p=run(rav,"compose",tag+".json",tag+".mp4")
        dec=decode(tag+".mp4")
        witness["cases"][tag]={"frames":len(dec),"mp4_sha256":hashlib.sha256(Path(tag+".mp4").read_bytes()).hexdigest(),
                               "stdout":p.stdout.decode().strip()}
        return dec
    def flat(fr,ideal,tag):
        for pi,(plane,level) in enumerate(zip(fr,ideal)):
            need(abs(median(plane)-level)<=3.1,f"{tag} plane {pi}: got {median(plane)} expected {level}")
    # Half-open ranges A[143,156) + B[123,137) let both cursors read distinct
    # nonzero offsets and the same source can appear in both views independently.
    def test(tag,kind,n,ease="linear",rhs="b"):
        clips=[cut("a",143,156),cut(rhs,123,137,kind,n,ease)]
        actual=render(tag,project(clips))
        need(len(actual)==27-n,f"{tag}: incorrect overlap duration")
        for i in range(13-n):flat(actual[i],src["a"][143+i],f"{tag} before {i}")
        for j in range(n,14):flat(actual[13-n+j],src[rhs][123+j],f"{tag} after {j}")
        partial_count=0
        for k in range(n):
            pos=13-n+k;left=src["a"][143+13-n+k];right=src[rhs][123+k]
            f=Fraction(k+1,n+1);f=(3*f*f-2*f*f*f) if ease=="smoothstep" else f
            if kind=="dissolve":
                flat(actual[pos],[float(a*(1-f)+b*f) for a,b in zip(left,right)],f"{tag} dissolve k={k}")
                continue
            horizontal=kind in ("wipe-ltr","wipe-rtl");forward=kind in ("wipe-ltr","wipe-ttb")
            span=W if horizontal else H
            # Expected incoming luma *count* (independent grid-sample geometry), not a blend kernel.
            covered=int(span*f+Fraction(1,2))
            for pi,plane in enumerate(actual[pos]):
                cell=1 if pi==0 else 2;w=W//cell;h=H//cell
                errors=[]
                for a in range(span//cell):
                    portion=sum((u<covered if forward else u>=span-covered) for u in range(a*cell,(a+1)*cell))/cell
                    level=left[pi]*(1-portion)+right[pi]*portion
                    samples=([plane[y*w+a] for y in range(1,h-1)] if horizontal
                             else [plane[a*w+x] for x in range(1,w-1)])
                    err=abs(median(samples)-level); errors.append(err)
                    if 0<portion<1:
                        partial_count+=1
                        need(err<=7,f"{tag} frame {k} chroma split {pi}/{a}: got {median(samples)} expected {level}")
                need(median(errors)<=3.1 and max(errors)<=8,
                     f"{tag} frame {k} plane {pi}: median error {median(errors)}, max {max(errors)}")
        print(f"PASS {tag}: {len(actual)} decoded frames; {partial_count} partial chroma strips",flush=True)
        if kind.startswith("wipe"):need(partial_count>0,f"{tag}: chroma boundary witness not exercised")
    for ease in ["linear","smoothstep"]:test("dissolve-"+ease,"dissolve",5,ease)
    test("overlap-one-source","dissolve",5,rhs="a")
    for direction in ["ltr","rtl","ttb","btt"]:
        for ease,n in [("linear",1),("smoothstep",5)]:
            test(f"wipe-{direction}-{ease}","wipe-"+direction,n,ease)
    # B may be entirely overlapped without any three-way blend. Edge inclusivity is intentional.
    chain=[cut("a",3,10),cut("b",5,11,"dissolve",3),cut("c",2,9,"dissolve",3)]
    output=render("chain",project(chain));need(len(output)==14,"touching overlaps length")
    for k in range(3):
        q=(k+1)/4
        flat(output[4+k],[a*(1-q)+b*q for a,b in zip(src["a"][7+k],src["b"][5+k])],"chain first")
        flat(output[7+k],[a*(1-q)+b*q for a,b in zip(src["b"][8+k],src["c"][2+k])],"chain second")
    flat(output[10],src["c"][5],"chain exit")
    print("PASS two adjacent transitions touch, no triple overlap",flush=True)
    # Mark globally during the middle of a dissolve: must be opaque on the FINAL frame,
    # not applied to each partial source, and must disappear immediately after key span.
    Path("white.ppm").write_bytes(b"P6\n4 4\n255\n"+bytes([255,255,255])*16)
    layer={"asset":"white.ppm","segments":[{"keys":[{"frame":9,"box":[.25,.25,.5,.5]},
                                                      {"frame":10,"box":[.25,.25,.5,.5]}]}]}
    output=render("global-layer",project([cut("a",143,156),cut("b",123,137,"dissolve",5)],[layer]))
    for i,fr in enumerate(output):
        y=fr[0][(H//2)*W+W//2]
        need((y>=231) if i in (9,10) else (y<226),f"global layer frame {i} center Y={y}")
    print("PASS global layer opacity/time during dissolve",flush=True)
    def reject(tag,j,validate_too):
        dump(tag+".json",j)
        for args in ([["validate",tag+".json"]] if validate_too else [])+[["compose",tag+".json",tag+".mp4"]]:
            before=set(os.listdir()); r=run(rav,*args,ok=False)
            need(r.returncode>0 and r.stderr.strip() and set(os.listdir())==before,
                 f"{tag}: should fail cleanly: {r.returncode} / {r.stdout} / {r.stderr}")
        print("PASS refused "+tag,flush=True)
    reject("triple",project([cut("a",0,9),cut("b",0,5,"dissolve",3),cut("c",0,9,"dissolve",3)]),True)
    reject("first",project([cut("a",0,9,"dissolve",3)]),True)
    reject("unknown-transition",project([cut("a",0,9),cut("b",0,9,"dizolve",3)]),True)
    reject("unknown-ease",project([cut("a",0,9),cut("b",0,9,"dissolve",3,"spring")]),True)
    # Syntax cannot prove source length. A missing frame after old output frames
    # were already encoded must fail without publishing or retaining a partial MP4.
    reject("left-eof-mid-overlap",project([cut("a",170,182),cut("b",6,15,"dissolve",5)]),False)
    reject("right-eof-mid-overlap",project([cut("a",1,15),cut("b",178,188,"dissolve",5)]),False)
    # Every single frame is overlapped: no straight plate up front or at the end.
    only=render("entire-clip-overlap",project([cut("a",179,180),cut("b",170,171,"dissolve",1)]))
    need(len(only)==1,"equal-length/all-overlap edit should produce 1 frame")
    flat(only[0],[(x+y)*.5 for x,y in zip(src["a"][179],src["b"][170])],"last-frame only overlap")
    for n in (0,241,12):reject("invalid-span-"+str(n),project([cut("a",0,10),cut("b",0,11,"dissolve",n)]),True)
    # Each alternative is a valid video; only the layer pairing is incompatible.
    ff("-i","b.mp4","-vf","scale=68:40","-c:v","libx264","-threads","1","-an","dims.mp4")
    ff("-i","b.mp4","-c","copy","-bsf:v","h264_metadata=sample_aspect_ratio=2/1","-aspect","66:19","sar.mp4")
    ff("-i","b.mp4","-c","copy","-bsf:v","h264_metadata=matrix_coefficients=6","-colorspace","smpte170m","matrix.mp4")
    rr=run("ffmpeg","-v","error","-nostdin","-y","-display_rotation","90","-i","b.mp4","-c","copy","rotate.mp4",ok=False)
    if rr.returncode:ff("-i","b.mp4","-c","copy","-metadata:s:v:0","rotate=90","rotate.mp4")
    for tag in ["dims","sar","matrix","rotate"]:
        reject("mixed-"+tag,project([cut("a",0,10),cut(tag,0,10,"wipe-ltr",3)]),False)
    dump("evidence.json",witness)


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("rav",type=Path);ap.add_argument("--evidence-dir",type=Path)
    args=ap.parse_args();binary=args.rav.resolve(strict=True);orig=os.getcwd()
    if args.evidence_dir:
        args.evidence_dir.mkdir(parents=True,exist_ok=True)
        need(not any(args.evidence_dir.iterdir()),"use an empty evidence folder")
        os.chdir(args.evidence_dir)
        try:suite(binary)
        finally:os.chdir(orig)
    else:
        with tempfile.TemporaryDirectory(prefix="raven-transition-qa-") as tmp:
            os.chdir(tmp)
            try:suite(binary)
            finally:os.chdir(orig)
