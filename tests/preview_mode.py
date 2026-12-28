"""Verify native export mode changes compression, not the edit/clock/audio.
No external footage, files, encoder defaults chosen from the user's machine or network.
"""
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile

def run(*args, ok=True):
    p=subprocess.run([str(x) for x in args],capture_output=True)
    if (p.returncode==0)!=ok: raise RuntimeError(f"{args}: {p.returncode}, {p.stderr[-1200:]!r}")
    return p.stdout
def ff(*args):
    return run("ffmpeg","-nostdin","-v","error",*args)
def samples(p):
    return ff("-i",p,"-map","0:a:0","-f","s16le","-c:a","pcm_s16le","-")
def pixels(p):
    return ff("-i",p,"-map","0:v:0","-pix_fmt","yuv420p","-f","rawvideo","-")
def main():
    rv=pathlib.Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory() as d:
        root=pathlib.Path(d)
        src=root/"synthetic.mp4"
        ff("-f","lavfi","-i","testsrc2=s=256x144:r=24","-f","lavfi","-i","aevalsrc=if(lt(mod(n\\,4900)\\,35)\\,0.27\\,0):s=48000","-t","2",
           "-c:v","libx264","-crf","9","-threads","2","-pix_fmt","yuv420p","-c:a","aac",src)
        plan=root/"plan.json"
        plan.write_text(json.dumps({"schema":"raven.edit/v1","fps":24,"audio":"source","clips":[{"source":src.name,"in":22,"out":39},{"source":src.name,"in":2,"out":17,"transition":{"type":"dissolve","frames":3}}]}))
        outs={};reports={}
        for label,flags in [("default",[]),("standard",["--encode","standard"]),("preview",["--encode","preview"])]:
            out=root/(label+".mp4");r=json.loads(run(rv,"compose",plan,out,*flags))
            expected=label=="preview"
            assert {k:r["video_encode"][k] for k in ("mode","x264_preset","crf")}=={"mode":"preview" if expected else "standard","x264_preset":"ultrafast" if expected else "veryfast","crf":32 if expected else 18},r
            info=json.loads(run("ffprobe","-v","error","-show_streams","-of","json",out))["streams"]
            v=next(t for t in info if t["codec_type"]=="video");assert(int(v["nb_frames"]),v["avg_frame_rate"],v["width"],v["height"])==(29,"24/1",256,144)
            outs[label]=out;reports[label]=r
        assert outs["default"].read_bytes()==outs["standard"].read_bytes()
        assert samples(outs["default"])==samples(outs["preview"])
        a=pixels(outs["standard"]);b=pixels(outs["preview"]);assert len(a)==len(b)>0 and a!=b
        stride=256*144*3//2
        scores=[]
        for k in range(29):
            aa=a[k*stride:k*stride+256*144];bb=b[k*stride:k*stride+256*144]
            scores.append(sum(abs(x-y) for x,y in zip(aa,bb))/len(aa))
        assert max(scores)<10, scores
        for n,args in enumerate([["--encode"],["--encode","final"],["--encode","preview","--encode","standard"]]):
            dest=root/(f"bad-{n}.mp4");run(rv,"compose",plan,dest,*args,ok=False);assert not dest.exists()
        print(f"PASS standard byte-equivalent to default; opt-in preview genuinely different, same 29 decoded picture slots + AAC waveform; worst frame luma delta {max(scores):.3f}/255. Invalid profiles leave no file.")
if __name__=="__main__":main()
