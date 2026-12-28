#!/usr/bin/env python3
"""Known synthetic swatches, exact comparisons to independently decoded FFmpeg frames."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile
import time

W, H, F = 160, 120, 4


def fixture(work, name="colors", matrix="bt709", range_="tv", chroma_only=False, vfr=False):
    src = work / (name+".y4m")
    with src.open("wb") as out:
        out.write(b"YUV4MPEG2 W160 H120 F24:1 Ip A1:1 C420jpeg\n")
        for f in range(F):
            out.write(b"FRAME\n")
            colors = [(80+f*8, 190-f*4, 56+f*10), ((80+f*8) if chroma_only else (180-f*5), 70+f*5, 210-f*8)]
            for chan, div in ((0, 1), (1, 2), (2, 2)):
                width, height = W // div, H // div
                # Mixed frames split exactly at the plane center.
                row = bytes([colors[0][chan]]) * (width//2) + bytes([colors[1][chan]]) * (width//2)
                out.write(row * height)
    encoded = work / (name+".mp4")
    select = ["-vf", "select=not(eq(n\\,1))", "-fps_mode", "vfr"] if vfr else []
    subprocess.run(["ffmpeg","-nostdin","-v","error","-i",str(src),*select,
                    "-c:v","libx264","-threads","1","-crf","16","-pix_fmt","yuv420p",
                    "-colorspace",matrix,"-color_primaries",matrix,
                    "-color_trc",matrix,"-color_range",range_,str(encoded)],check=True)
    return encoded


def independent(decoded, frame, pixels):
    stride = W*H*3//2
    view = decoded[frame*stride:(frame+1)*stride]
    left, top, w, h = pixels
    nx, ny = min(64, w), min(64, h)
    coords = [(left + (2*i+1)*w//(2*nx), top + (2*j+1)*h//(2*ny)) for j in range(ny) for i in range(nx)]
    actual = [(view[y*W+x], view[W*H+(y//2)*(W//2)+x//2],
               view[W*H+W*H//4+(y//2)*(W//2)+x//2]) for x,y in coords]
    seq = [sorted(z) for z in zip(*actual)]
    n = len(actual)-1
    median = [z[n//2] for z in seq]
    p10 = [z[n//10] for z in seq]
    p90 = [z[9*n//10] for z in seq]
    mad = [sorted(abs(v-m) for v in z)[n//2] for z,m in zip(seq,median)]
    frac = sum(all(abs(v-m)<=8 for v,m in zip(z,median)) for z in actual)/len(actual)
    return {"median_yuv":median, "p10_yuv":p10, "p90_yuv":p90, "mad_yuv":mad,
            "samples":len(actual), "near_median_fraction":frac}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("rav")
    args = ap.parse_args()
    rav = str(Path(args.rav).resolve(strict=True))
    with tempfile.TemporaryDirectory(prefix="Raven swatch ") as name:
        work = Path(name)
        src = fixture(work)
        cases = [
            (src, "bt709", "left", 0, (12, 8, 40, 50), False),
            (src, "bt709", "later-frame-odd-roi", 3, (101, 17, 33, 53), False),
            (src, "bt709", "mixed", 2, (0, 0, W, H), True),
            (src, "bt709", "boundary-60-percent", 1, (68, 9, 20, 42), True),
            (src, "bt709", "tiny", 1, (5, 7, 1, 1), False),
        ]
        bt601 = fixture(work,name="ntsc",matrix="smpte170m")
        chroma = fixture(work,name="same-luma-different-chroma",matrix="smpte170m",chroma_only=True)
        cases.extend([(bt601,"smpte170m","bt601-native",0,(94,11,30,57),False),
                      (chroma,"smpte170m","chroma-only-mixed",1,(0,0,W,H),True)])
        results = []
        for path,matrix,label,frame,box,expected_mixed in cases:
            raw = subprocess.check_output(["ffmpeg","-nostdin","-v","error","-i",str(path),
                                           "-f","rawvideo","-pix_fmt","yuv420p","-threads","1","-"])
            assert len(raw)==W*H*3//2*F
            norm = [v/dim for v,dim in zip(box,[W,H,W,H])]
            at = time.perf_counter()
            j = json.loads(subprocess.check_output([rav, "swatch", str(path), str(frame), *map(str,norm)], text=True))
            elapsed = time.perf_counter()-at
            assert j["schema"]=="raven.swatch/v1" and j["frame"]==frame
            assert j["roi_pixels"]==list(box) and abs(j["time_s"]-frame/24)<0.0001
            assert j["mixed_roi"]==expected_mixed, (label,j)
            assert j["colorspace"]==matrix and j["color_range"]=="tv", j
            expected = independent(raw, frame, box)
            for key,value in expected.items():
                assert j[key]==value, (label,key,value,j[key])
            if label in ("mixed","chroma-only-mixed"):
                assert j["samples"]==4096 and j["near_median_fraction"]<.8 and j["warnings"]
            if label=="boundary-60-percent":
                assert .4<=j["near_median_fraction"]<=.65
            if label=="tiny":
                assert any("Fewer than" in s for s in j["warnings"])
            results.append({"case":label,"frame":frame,"median_yuv":j["median_yuv"],
                            "samples":j["samples"],"mixed":j["mixed_roi"],"colorspace":j["colorspace"],
                            "near_median_fraction":j["near_median_fraction"],"elapsed_s":round(elapsed,5)})
        negatives = []
        for label,argv in [
            ("past-eof", [F,0,0,.5,.5]), ("outside", [0,.9,.3,.5,.5]),
            ("nan", [0,"nan",0,.5,.5]), ("tiny-rounded-empty", [0,.001,.001,.000001,.000001]),
            ("negative-frame", [-1,0,0,.5,.5])
        ]:
            cp = subprocess.run([rav,"swatch",str(src),*map(str,argv)],capture_output=True,text=True)
            assert cp.returncode!=0 and not cp.stdout.strip(), (label,cp.stdout,cp.stderr)
            negatives.append({"case":label,"rc":cp.returncode,"error":cp.stderr.strip()})
        vfr = fixture(work,name="variable-fps",vfr=True)
        times = json.loads(subprocess.check_output(["ffprobe","-v","error","-select_streams","v:0",
                "-show_entries","frame=best_effort_timestamp_time","-of","json",str(vfr)]))["frames"]
        stamps = [float(j["best_effort_timestamp_time"]) for j in times]
        assert len(stamps)==3 and abs((stamps[1]-stamps[0])-(stamps[2]-stamps[1]))>.02
        first = json.loads(subprocess.check_output([rav,"swatch",str(vfr),"0",".1",".1",".1",".1"],text=True))
        assert first["frame"]==0 and abs(first["time_s"])<1e-6
        cp = subprocess.run([rav,"swatch",str(vfr),"2",".1",".1",".1",".1"],capture_output=True,text=True)
        assert cp.returncode != 0 and not cp.stdout.strip() and "variable fps" in cp.stderr, cp
        negatives.append({"case":"vfr-after-seed","actual_decoded_pts":stamps,
                          "prefix_frame_zero_allowed":True,"rc":cp.returncode,"error":cp.stderr.strip()})
        full = fixture(work,name="full-range",range_="pc")
        pixel = json.loads(subprocess.check_output(["ffprobe","-v","error","-select_streams","v:0",
            "-show_entries","stream=pix_fmt,color_range","-of","json",str(full)]))["streams"][0]
        cp = subprocess.run([rav,"swatch",str(full),"1",".1",".1",".1",".1"],capture_output=True,text=True)
        if pixel["pix_fmt"]=="yuv420p":
            assert cp.returncode==0 and json.loads(cp.stdout)["color_range"]=="pc",cp
            negatives.append({"case":"full-range-native","decoder":pixel,"rc":0,
                              "scope":"full-range bytes returned by yuv420p decoder"})
        else:
            assert cp.returncode!=0 and not cp.stdout.strip() and "yuv420p" in cp.stderr,cp
            negatives.append({"case":"full-range-pixel-format-outside-scope","decoder":pixel,
                              "rc":cp.returncode,"error":cp.stderr.strip()})
        print(json.dumps({"independent_decode_stats":results,"invalid_inputs":negatives,"passed":True},indent=2))

if __name__=="__main__":
    main()
