"""Black-box regression for track -> edit -> validate -> compose/stamp. No source media or network."""
import json, math, os, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path

def run(*args, ok=True, raw=False):
    proc = sp.run(list(map(str,args)), capture_output=True)
    if (proc.returncode == 0) != ok:
        raise AssertionError(f"{args} -> {proc.returncode}: {proc.stderr[-2000:]!r}")
    return proc.stdout if raw else proc.stdout.decode()
def ff(*args, raw=False):
    return run("ffmpeg","-nostdin","-hide_banner","-loglevel","error",*args,raw=raw)
def dump(path,j): path.write_text(json.dumps(j))
def make(folder,w=384,h=216,frames=80):
    assert w%2==h%2==0 and frames>=80
    color=(150,70,218)
    ref=folder/"reference.mp4"
    cmd=["ffmpeg","-nostdin","-loglevel","error","-f","rawvideo","-pix_fmt","yuv420p","-s",f"{w}x{h}","-r","24","-i","pipe:0","-an","-c:v","libx264","-threads","2","-preset","ultrafast","-crf","12",str(ref)]
    proc=sp.Popen(cmd,stdin=sp.PIPE)
    truth={}
    def rect(planes,b,col):
        x,y,rw,rh=b
        for k in range(3):
            s=2 if k else 1; ww=w//s; left=x//s; val=bytes([col[k]])*(rw//s)
            for row in range(y//s,(y+rh)//s):
                start=row*ww+left;planes[k][start:start+len(val)]=val
    try:
        for i in range(frames):
            bg=(38,118,140) if i<43 else (174,146,102)
            planes=[bytearray([v])*(w*h//(4 if k else 1)) for k,v in enumerate(bg)]
            # An unrelated moving grey graphic stays present even in missing-marker frames.
            rect(planes,(w//8//2*2, h//10//2*2, w//7//2*2,h//12//2*2),(102,128,128))
            if 6<=i<35 or 42<=i<69:
                x=round((.08+.52*(i%36)/36)*w/2)*2;y=round((.34+.10*math.sin(i/8))*h/2)*2
                rw=round((.20+.035*math.cos(i/7))*w/2)*2;rh=round(.215*h/2)*2
                rect(planes,(x,y,rw,rh),color);truth[i]=(x/w,y/h,rw/w,rh/h)
            if 73<=i<78: # two equally plausible islands; must abstain.
                for frac in (.12,.66): rect(planes,(int(frac*w/2)*2,int(.78*h/2)*2,int(.14*w/2)*2,int(.1*h/2)*2),color)
            proc.stdin.write(b"".join(planes))
        proc.stdin.close()
        assert proc.wait()==0
    finally:
        if proc.poll() is None: proc.kill();proc.wait()
    ff("-f","lavfi","-i",f"color=c=0x233042:s={w}x{h}:r=24","-frames:v",frames,"-c:v","libx264","-threads","2","-pix_fmt","yuv420p",folder/"plate.mp4")
    (folder/"asset.ppm").write_bytes(b"P6\n# synthetic two-tone asset\n8 4\n255\n"+(bytes([240,96,30])*4+bytes([40,238,190])*4)*4)
    return truth

def iou(a,b):
    x,y,w,h=a;X,Y,W,H=b;z=max(0,min(x+w,X+W)-max(x,X))*max(0,min(y+h,Y+H)-max(y,Y));return z/(w*h+W*H-z)
def score(j,truth):
    ks={k["frame"]:k["box"] for seg in j["segments"] for k in seg["keys"]}
    return {"recall":len(ks.keys()&truth.keys())/len(truth),"false_frames":len(ks.keys()-truth.keys()),
            "mean_iou":statistics.mean(iou(ks.get(i,(0,0,0,0)),b) for i,b in truth.items())}
def count(path):
    return int(run("ffprobe","-v","error","-select_streams","v:0","-show_entries","stream=nb_frames","-of","csv=p=0",path).strip())
def frame(path,n,w,h):
    x=ff("-i",path,"-vf",f"select=eq(n\\,{n})","-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1",raw=True)
    assert len(x)==w*h*3
    return x
def rgb(buf,x,y,w):
    i=3*(y*w+x);return tuple(buf[i:i+3])
def near(a,b,t): return all(abs(x-y)<=t for x,y in zip(a,b))
def test(bin,folder):
    assert json.loads(run(bin,"schema"))==json.loads((Path(__file__).resolve().parents[1]/"schemas/edit-v1.json").read_text())
    truth=make(folder);ref=folder/"reference.mp4";track=folder/"track.json";out=folder/"out.mp4";plate=folder/"plate.mp4";asset=folder/"asset.ppm"
    run(bin,"track",ref,track,150,70,218);j=json.loads(track.read_text());summary=score(j,truth)
    assert summary["recall"]==1 and summary["false_frames"]==0 and summary["mean_iou"]>.92,(summary,j["summary"])
    assert j["summary"]["ambiguous"]>=4,j["summary"]
    run(bin,"validate",track)
    run(bin,"stamp",plate,track,asset,out);assert count(out)==80
    w,h=384,216
    n=17;x,y,rw,rh=truth[n];pixel=rgb(frame(out,n,w,h),int((x+rw*.25)*w),int((y+rh*.5)*h),w)
    assert near(pixel,(240,96,30),16),pixel
    missing=rgb(frame(out,39,w,h),144,95,w)
    assert near(missing,rgb(frame(plate,39,w,h),144,95,w),6)
    # Reorder non-contiguous ranges of two clips; opacity & interpolation on the global timeline.
    q=folder/"edit.json"
    seg=[{"keys":[{"frame":0,"box":[.1,.2,.25,.25],"opacity":0,"ease":"smoothstep"},{"frame":7,"box":[.5,.2,.25,.25],"opacity":1}]}]
    plan={"schema":"raven.edit/v1","fps":24,"audio":"mute","clips":[{"source":"reference.mp4","in":45,"out":50},{"source":"plate.mp4","in":3,"out":6}],
          "layers":[{"asset":"asset.ppm","segments":seg}]}
    dump(q,plan);run(bin,"validate",q);edit=folder/"edit.mp4";run(bin,"compose",q,edit);assert count(edit)==8
    assert near(rgb(frame(edit,0,w,h),5,5,w),rgb(frame(ref,45,w,h),5,5,w),7)
    assert near(rgb(frame(edit,7,w,h),5,5,w),rgb(frame(plate,5,w,h),5,5,w),7)
    assert near(rgb(frame(edit,7,w,h),int(.56*w),int(.31*h),w),(240,96,30),16)
    # The asset extends outside the canvas. Only the right (mint) half is visible; no squeeze.
    edge=dict(plan,clips=[{"source":"plate.mp4","in":0,"out":4}])
    edge["layers"]=[{"asset":"asset.ppm","segments":[{"keys":[{"frame":0,"box":[-.20,.25,.40,.40],"ease":"hold"},{"frame":1,"box":[-.20,.25,.40,.40]}]}]}]
    rgba=folder/"mask.pam"; rgba.write_bytes(b"P7\nWIDTH 4\nHEIGHT 2\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n"+(bytes([255,0,0,0])+bytes([175,230,55,255])+bytes([255,24,60,128])+bytes([0,0,0,0]))*2)
    edge["layers"].append({"asset":"mask.pam","segments":[{"keys":[{"frame":2,"box":[.25,.25,.50,.50]}]}]})
    dump(q,edge);outedge=folder/"edge.mp4";run(bin,"compose",q,outedge)
    px=frame(outedge,0,w,h);assert near(rgb(px,6,h//2,w),(40,238,190),12)
    pm=frame(outedge,2,w,h);base=rgb(frame(plate,2,w,h),w//2,h//2,w)
    assert near(rgb(pm,int(.30*w),h//2,w),base,8)
    assert near(rgb(pm,int(.44*w),h//2,w),(175,230,55),13)
    half=tuple(round((a+b)/2) for a,b in zip(base,(255,24,60)))
    assert near(rgb(pm,int(.54*w),h//2,w),half,13),(rgb(pm,int(.54*w),h//2,w),half)
    # Refuse wrong duration, repeat output, frame index overflow, malformed/interpolated order, unknown colors and path escapes.
    run(bin,"stamp",plate,track,asset,out,ok=False)
    s=json.loads(track.read_text());s["frames"]+=1;bad=folder/"bad.json";dump(bad,s)
    dest=folder/"bad.mp4";run(bin,"stamp",plate,bad,asset,dest,ok=False);assert not dest.exists() and not Path(str(dest)+".raven-part").exists()
    s["segments"][0]["keys"][1]["frame"]=s["segments"][0]["keys"][0]["frame"];dump(bad,s);run(bin,"validate",bad,ok=False)
    plan["clips"][0]["source"]="../missing.mp4";dump(q,plan);run(bin,"validate",q,ok=False)
    run(bin,"track",ref,folder/"invalid.json",-1,128,128,ok=False)
    print("track / stamp / compose PASS",summary,flush=True)
if __name__=="__main__":
    with tempfile.TemporaryDirectory() as folder: test(Path(sys.argv[1]).resolve(),Path(folder))
