#!/usr/bin/env python3
"""Black-box ordered plate restore: current frame after transition, matte alpha, later artwork, gaps, chroma.
Stdlib + ffmpeg; no assets/network/ML required. Usage: python3 tests/restore_layers.py /path/to/rav
"""
import json, math, statistics, subprocess as sp, sys, tempfile
from pathlib import Path
W,H=144,84
def run(*args, data=None):
    q=sp.run(list(map(str,args)), input=data, capture_output=True)
    if q.returncode:raise AssertionError(f"{args}: {q.stderr[-1600:]!r}")
    return q.stdout
def ppm(path,rgb):
    path.write_bytes(b"P6\n2 2\n255\n"+bytes(rgb)*4)
def plate(path,colors):
    raw=b"".join(bytes([n])*size for col in colors for n,size in zip(col,(W*H,W*H//4,W*H//4)))
    run("ffmpeg","-nostdin","-v","error","-f","rawvideo","-s",f"{W}x{H}","-r",24,"-pix_fmt","yuv420p","-color_range","tv","-colorspace","bt709","-color_trc","bt709","-color_primaries","bt709","-i","pipe:0","-an","-c:v","ffv1","-threads",1,"-color_range","tv","-colorspace","bt709","-color_trc","bt709","-color_primaries","bt709",path,data=raw)
def planes(path):
    raw=run("ffmpeg","-nostdin","-v","error","-threads",1,"-i",path,"-pix_fmt","yuv420p","-f","rawvideo","-threads",1,"pipe:1")
    frame=W*H*3//2;assert len(raw)==frame*16
    return [(row[:W*H],row[W*H:W*H*5//4],row[W*H*5//4:]) for start in range(0,len(raw),frame) for row in [raw[start:start+frame]]]
def norm(x,y,w,h): return [x/W,y/H,w/W,h/H]
def write(p,obj):p.write_text(json.dumps(obj))
def matval(x):
    if x<8: return 0
    if x<18: return 255
    if x<28: return 128
    if x<36: return 255 if x%2==0 else 0
    return 0
def target_origin(n):return 19+n//4*2,20+(n//5)*2 # deliberately odd x for subsampled chroma
def test(exe,root):
    A=[(73+3*n,118+n,148-n) for n in range(11)];B=[(163+n*3,138-n,116+n*2) for n in range(8)]
    plate(root/"a.mkv",A);plate(root/"b.mkv",B);ppm(root/"replace.ppm",(48,49,48));ppm(root/"top.ppm",(246,192,62))
    # 'wrong' matte RGB is meant to reveal a restore that consumes brightness or paints the asset.
    raw=bytes(it for y in range(24) for x in range(40) for it in (229,4,187,matval(x)))
    (root/"alpha.pam").write_bytes(b"P7\nWIDTH 40\nHEIGHT 24\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n"+raw)
    clips=[{"source":"a.mkv","in":0,"out":11},{"source":"b.mkv","in":0,"out":8,"transition":{"type":"dissolve","frames":3,"ease":"linear"}}]
    full={"asset":"replace.ppm","segments":[{"keys":[{"frame":0,"box":[0,0,1,1]},{"frame":15,"box":[0,0,1,1]}]}]}
    def key(n):
        x,y=target_origin(n);return {"frame":n,"box":norm(x,y,40,24),"opacity":.5 if n==3 else 1}
    segs=[{"keys":[key(n) for n in range(7)]},{"keys":[key(n) for n in range(8,16)]}]
    restore={"restore":"plate","matte":"alpha.pam","segments":segs}
    top={"asset":"top.ppm","segments":[{"keys":[{"frame":9,"box":norm(30,26,12,12)},{"frame":10,"box":norm(30,26,12,12)}]}]}
    def render(name,layers):
        p=root/(name+".json");write(p,{"schema":"raven.edit/v1","fps":24,"audio":"mute","clips":clips,"layers":layers})
        dest=root/(name+".mp4");run(exe,"validate",p);run(exe,"compose",p,dest);return planes(dest)
    base=render("original",[]);lower=render("lower",[full]);later=render("later",[full,top]);out=render("restore",[full,restore,top])
    # Independent plate oracle checks the temporal source, not merely consistency with current engine.
    for n in range(16):
        if n<8: col=A[n]
        elif n<11:
            p=(n-7)/4;col=[(1-p)*a+p*b for a,b in zip(A[n],B[n-8])]
        else: col=B[n-8]
        for c in range(3):
            stride=W//(2 if c else 1);idx=(6*stride+4);assert abs(base[n][c][idx]-col[c])<=3,(n,c,base[n][c][idx],col[c])
    groups={k:[] for k in ["opaque","clear","half","alternating_chroma","opacity_key","hidden_gap","transition_opaque","late_wins"]}
    for n in range(16):
        x,y=target_origin(n); op=.5 if n==3 else 1
        for c in range(3):
            div=2 if c else 1; stride=W//div
            for sx in range(x+2,x+38,div):
                for sy in (y+5,y+10,y+17):
                    xx=sx//div*div; yy=sy//div*div; ix=yy//div*stride+xx//div
                    if n in [9,10] and 32<=xx<=39 and 28<=yy<=35:
                        groups["late_wins"].append(abs(out[n][c][ix]-later[n][c][ix]));continue
                    if n in [9,10] and (27<=xx<=45 and 23<=yy<=41):continue # codec deblocking near top layer
                    a=sum(matval(xx+off-x) for off in range(div))/div/255 if n!=7 else 0
                    l=lower[n][c][ix]; b=base[n][c][ix]; e=(1-a*op)*l+a*op*b
                    if n==7:g="hidden_gap"
                    elif n==3:g="opacity_key"
                    elif 28<=xx-x<=34 and c:g="alternating_chroma"
                    elif a==1 and n in [8,9,10]:g="transition_opaque"
                    elif a==1:g="opaque"
                    elif a==0:g="clear"
                    else:g="half"
                    groups[g].append(abs(out[n][c][ix]-e))
    # Compressed H.264: compare pooled means rather than require lossless boundary bytes.
    means={k:round(statistics.mean(v),3) for k,v in groups.items()}
    assert all(v<5.0 for v in means.values()),means
    # Bad op/mixed syntax may be rejected by validate or actual compose; neither may create user output.
    for name,bad in [("mystery",{**restore,"restore":"bad"}),("both",{**restore,"asset":"replace.ppm"}),("wrong-matte",{**restore,"matte":"replace.ppm"})]:
        p=root/("invalid-"+name+".json");write(p,{"schema":"raven.edit/v1","fps":24,"audio":"mute","clips":clips,"layers":[full,bad]});dest=root/("invalid-"+name+".mp4")
        q=sp.run([str(exe),"compose",str(p),str(dest)],capture_output=True);assert q.returncode and not dest.exists(),(name,q.stderr)
    print("restore_layers: 16f changing source, 3f transition, opaque/transparent/fractional RGBA, 4:2:0, later graphic, output gaps;",means)
if __name__=="__main__":
    if len(sys.argv)!=2:raise SystemExit("usage: restore_layers.py RAV")
    with tempfile.TemporaryDirectory(prefix="raven-restore-test-") as p:test(Path(sys.argv[1]).resolve(),Path(p))
