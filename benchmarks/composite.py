"""Compare whole render wall time with identical in-bounds opaque assets and verify decoded frames.
Usage: python3 benchmarks/composite.py BASELINE_RAV CANDIDATE_RAV [result.json]
Supply two compatible (e.g., git worktree) binaries, built with the same encoder and build flags.
"""
import argparse, hashlib, json, platform, statistics, subprocess, tempfile, time
from pathlib import Path

def run(*args):
    return subprocess.run([str(x) for x in args], check=True, capture_output=True).stdout
def framehash(path):
    return run("ffmpeg","-nostdin","-v","error","-i",path,"-map","0:v:0","-f","hash","-hash","sha256","-").decode().strip()
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline",type=Path);parser.add_argument("candidate",type=Path);parser.add_argument("output",nargs="?",type=Path)
    args=parser.parse_args();bins=[args.baseline.resolve(),args.candidate.resolve()]
    with tempfile.TemporaryDirectory() as temp:
        d=Path(temp);base=d/"base.mp4";image=d/"asset.ppm";plan=d/"edit.json"
        run("ffmpeg","-nostdin","-v","error","-f","lavfi","-i","testsrc2=s=960x540:r=30","-frames:v","90","-threads","2","-c:v","libx264","-crf","20","-pix_fmt","yuv420p",base)
        pix=bytearray(256*128*3)
        for y in range(128):
            for x in range(256):
                k=3*(y*256+x);pix[k:k+3]=bytes(((x*2+y)%256,(x//16%2)*112+60,(x+y//2)%256))
        image.write_bytes(b"P6\n256 128\n255\n"+pix)
        def layer(a,b):
            return {"asset":"asset.ppm","segments":[{"keys":[{"frame":0,"box":a,"ease":"smoothstep"},{"frame":89,"box":b}]}]}
        plan.write_text(json.dumps({"schema":"raven.edit/v1","audio":"mute","fps":30,"clips":[{"source":"base.mp4","in":0,"out":90}],"layers":[
             layer([.02,.04,.86,.90],[.08,.07,.90,.90]),layer([.04,.41,.40,.42],[.48,.07,.48,.52])]}))
        measure=[[],[]];hashes=[set(),set()];encoded=[set(),set()]
        for r in range(6):
            for idx in ([0,1] if r%2==0 else [1,0]):
                dest=d/f"render-{r}-{idx}.mp4"
                start=time.perf_counter();run(bins[idx],"compose",plan,dest);dt=time.perf_counter()-start
                if r: measure[idx].append(round(dt,6))
                hashes[idx].add(framehash(dest));encoded[idx].add(hashlib.sha256(dest.read_bytes()).hexdigest());dest.unlink()
        assert len(hashes[0]|hashes[1])==1,(hashes[0],hashes[1])
        summary={"method":"same edited 90 frames, 2 opaque PPM layers, 960x540 at 30fps, H.264; one warmup plus 5 alternating fresh processes each; times exclude frame hash",
          "platform":platform.platform(),"ffmpeg":run("ffmpeg","-version").decode().splitlines()[0],
          "source_sha256":hashlib.sha256(base.read_bytes()).hexdigest(),"plan_sha256":hashlib.sha256(plan.read_bytes()).hexdigest(),
          "decoded_pixel_hash":next(iter(hashes[0])),"encoded_file_identical":len(encoded[0]|encoded[1])==1,
          "baseline":{"exe_sha256":hashlib.sha256(bins[0].read_bytes()).hexdigest(),"times_s":measure[0],"median_s":statistics.median(measure[0])},
          "candidate":{"exe_sha256":hashlib.sha256(bins[1].read_bytes()).hexdigest(),"times_s":measure[1],"median_s":statistics.median(measure[1])}}
        print(json.dumps(summary,indent=2))
        if args.output:args.output.write_text(json.dumps(summary,indent=2)+"\n")
if __name__=="__main__":main()
