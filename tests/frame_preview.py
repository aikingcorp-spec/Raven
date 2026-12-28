#!/usr/bin/env python3
"""Exact-frame PNG/PPM evidence against independent FFmpeg decoded pixels/PTS."""
import argparse
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile


def write_fixture(path, w, h, frames, colorful=False):
    # Four visually unmistakable corners; per-frame luma identifies ordinal.
    with path.open("wb") as f:
        f.write(f"YUV4MPEG2 W{w} H{h} F24:1 Ip A1:1 C420jpeg\n".encode())
        for n in range(frames):
            f.write(b"FRAME\n")
            for y in range(h):
                a,b = (40+n*12,90+n*8) if y<h//2 else (130+n*7,190+n*6)
                f.write(bytes([a])*(w//2)+bytes([b])*(w-w//2))
            if not colorful:
                f.write(bytes([128])*(w*h//2))
            else:
                for top,bottom in [((82,162),(185,102)),((187,76),(109,199))]:
                    for y in range(h//2):
                        a,b=top if y<h//4 else bottom
                        f.write(bytes([a])*(w//4)+bytes([b])*(w//4))


def cmd(argv):
    return subprocess.check_output(argv)


def preview(rav, work, src, frame, name, crop=None, all_pixels=False):
    ppm = work/(name+".ppm")
    flags=["--crop-px",*map(str,crop)] if crop is not None else []
    data = json.loads(cmd([rav,"frame",str(src),str(frame),str(ppm),*flags]))
    b = ppm.read_bytes()
    head = re.match(br"^P6\n(\d+) (\d+)\n255\n",b)
    assert head
    w,h = map(int,head.groups())
    pixels = b[head.end():]
    assert len(pixels)==w*h*3
    assert data["schema"]=="raven.frame/v1" and data["frame"]==frame
    assert data["preview_size"]==[w,h] and max(w,h)<=960
    assert data["geometry"]["content_rect"]==[0,0,w,h]
    png = work/(name+".png")
    cp=subprocess.run([rav,"frame",str(src),str(frame),str(png),*flags],capture_output=True)
    png_checked=True
    if cp.returncode:
        # A minimal FFmpeg build can omit the PNG encoder. PPM still works;
        # make this scope explicit rather than inventing PNG output.
        assert b"lacks the PNG encoder" in cp.stderr and not png.exists(),cp.stderr
        png_checked=False
    else:
        meta=json.loads(cp.stdout)
        assert meta["preview_size"]==[w,h] and meta["pts"]==data["pts"]
        png_bytes=cmd(["ffmpeg","-nostdin","-v","error","-i",str(png),"-f","rawvideo",
                       "-pix_fmt","rgb24","-threads","1","-"])
        assert png_bytes==pixels, (name,"PNG differs from PPM")
    ffinfo=json.loads(cmd(["ffprobe","-v","error","-select_streams","v:0",
                 "-show_entries","stream=width,height,time_base:frame=best_effort_timestamp",
                 "-of","json",str(src)]))
    stream=ffinfo["streams"][0]; sw,sh=stream["width"],stream["height"]
    pts=[int(x["best_effort_timestamp"]) for x in ffinfo["frames"]]
    tb=Fraction(stream["time_base"])
    assert data["source_size"]==[sw,sh] and data["pts"]==pts[frame]
    roi=crop or (0,0,sw,sh);cx,cy,cw,ch=roi
    assert data["source_crop_px"]==list(roi)
    assert max(abs(a-b/d) for a,b,d in zip(data["source_crop_normalized"],roi,(sw,sh,sw,sh)))<1e-9
    if max(cw,ch)<=960:assert (w,h)==(cw,ch)
    assert data["first_pts"]==pts[0] and Fraction(*data["time_base"])==tb
    assert abs(data["time_s"]-float((pts[frame]-pts[0])*tb))<1e-8
    # Independent FFmpeg seeks presentation ordinal, not timestamp estimate.
    # Disable autorotation to compare coded pixels, exactly as preview promises.
    rgb=cmd(["ffmpeg","-nostdin","-v","error","-noautorotate","-i",str(src),"-vf",f"select=eq(n\\,{frame})",
             "-frames:v","1","-f","rawvideo","-pix_fmt","rgb24","-threads","1","-"])
    assert len(rgb)==sw*sh*3
    errors=[]
    points=((x,y) for y in range(h) for x in range(w)) if all_pixels else [
        (0,0),(w-1,0),(0,h-1),(w-1,h-1),(w//4,h//4),(3*w//4,3*h//4)]
    for x,y in points:
        sx=cx+(2*x+1)*cw//(2*w); sy=cy+(2*y+1)*ch//(2*h)
        a=pixels[(y*w+x)*3:(y*w+x)*3+3]
        b=rgb[(sy*sw+sx)*3:(sy*sw+sx)*3+3]
        # HDR RGB is deliberately not tone-mapped; neutral limited SDR corner
        # comparisons allow small rounding differences between conversions.
        errors.extend(abs(i-j) for i,j in zip(a,b))
    assert max(errors)<=4,(name,max(errors))
    return {"case":name,"frame":frame,"time_s":data["time_s"],"source_size":[sw,sh],
            "preview_size":[w,h],"source_crop_px":list(roi),"rgb_samples_checked":len(errors),
            "corner_max_rgb_error":max(errors),"png_identical_rgb":png_checked,
            "geometry":data["geometry"],"warnings":data["warnings"]}


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("rav")
    args=ap.parse_args()
    rav=str(Path(args.rav).resolve(strict=True))
    with tempfile.TemporaryDirectory(prefix="Raven preview test ") as name:
        work=Path(name)
        source=work/"sequence.y4m"; write_fixture(source,128,80,5)
        portrait=work/"portrait.y4m"; write_fixture(portrait,514,1030,1)
        landscape=work/"landscape.y4m"; write_fixture(landscape,1282,718,1)
        colorful=work/"colorful.y4m";write_fixture(colorful,128,80,1,True)
        # Fine alternating-luma detail must be preserved at native scale in
        # a small ROI of a source too large for the default overview.
        textured=work/"fine-texture.y4m";tw,th=1282,718
        with textured.open("wb") as f:
            f.write(f"YUV4MPEG2 W{tw} H{th} F24:1 Ip A1:1 C420jpeg\nFRAME\n".encode())
            for y in range(th):f.write(bytes(42+((7*x+13*y)%143) for x in range(tw)))
            f.write(bytes([128])*(tw*th//2))
        sequence=work/"sequence.mp4"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-i",str(source),"-c:v","libx264","-threads","1",
                        "-bf","3","-crf","12","-pix_fmt","yuv420p",str(sequence)],check=True)
        vfr=work/"variable.mp4"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-i",str(source),"-vf","select=not(eq(n\\,1))",
                        "-fps_mode","vfr","-c:v","libx264","-threads","1","-crf","12","-pix_fmt","yuv420p",str(vfr)],check=True)
        anam=work/"non-square.mp4"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-i",str(source),"-vf","setsar=4/3",
                        "-c:v","libx264","-threads","1","-pix_fmt","yuv420p",str(anam)],check=True)
        rotated=work/"rotated.mp4"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-display_rotation:v:0","90","-i",str(sequence),"-c","copy",str(rotated)],check=True)
        hdr=work/"hdr-metadata.mp4"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-i",str(sequence),"-c","copy","-bsf:v",
                        "h264_metadata=colour_primaries=9:transfer_characteristics=16:matrix_coefficients=9",str(hdr)],check=True)
        before=hashlib.sha256(sequence.read_bytes()).hexdigest()
        rows=[preview(rav,work,src,frame,label) for src,frame,label in
              [(sequence,3,"presentation-order"),(portrait,0,"portrait-downscale"),
              (landscape,0,"landscape-downscale"),(vfr,2,"variable-presentation-time"),
              (anam,1,"non-square-samples"),(rotated,2,"rotated-metadata"),(hdr,2,"hdr-metadata"),
               (colorful,0,"colored-quadrants")]]
        rows.extend([
            preview(rav,work,portrait,0,"portrait-odd-crop",(133,641,31,19),True),
            preview(rav,work,landscape,0,"large-roi-downscale",(17,3,1240,711)),
            preview(rav,work,colorful,0,"color-odd-crop",(11,7,25,17),True),
            preview(rav,work,textured,0,"high-frequency-native-crop",(889,317,51,37),True)])
        assert abs(rows[3]["time_s"]-3/24)<1e-6 # frame index 2 in [0,2,3,4] timeline
        assert rows[4]["geometry"]["sample_aspect"]==[4,3] and rows[4]["warnings"]
        assert rows[5]["geometry"]["display_transform_identity"] is False and rows[5]["warnings"]
        assert any("HDR" in w for w in rows[6]["warnings"])
        assert hashlib.sha256(sequence.read_bytes()).hexdigest()==before
        existing=work/"presentation-order.ppm"
        stamp=hashlib.sha256(existing.read_bytes()).hexdigest()
        negatives=[]
        existing_png=work/"presentation-order.png"
        png_digest=hashlib.sha256(existing_png.read_bytes()).hexdigest() if existing_png.exists() else None
        tests=[("out-of-range",8,work/"absent.png"),
                              ("negative-frame",-1,work/"negative.ppm"),
                              ("bad-extension",0,work/"bad.jpg"),
                              ("output-exists",0,existing)]
        if png_digest:tests.append(("png-exists",0,existing_png))
        tests=[(*t,[]) for t in tests]+[
            ("crop-outside",0,work/"crop-outside.png",["--crop-px","127","0","2","2"]),
            ("crop-zero-width",0,work/"crop-zero.ppm",["--crop-px","0","0","0","2"]),
            ("crop-negative-origin",0,work/"crop-negative.ppm",["--crop-px","-1","0","5","5"]),
        ]
        for lab,frame,out,flags in tests:
            cp=subprocess.run([rav,"frame",str(sequence),str(frame),str(out),*flags],capture_output=True,text=True)
            assert cp.returncode!=0 and not cp.stdout.strip(),(lab,cp.stdout,cp.stderr)
            if out not in (existing,existing_png):assert not out.exists()
            negatives.append({"case":lab,"rc":cp.returncode,"error":cp.stderr.strip()})
        assert hashlib.sha256(existing.read_bytes()).hexdigest()==stamp
        if png_digest:assert hashlib.sha256(existing_png.read_bytes()).hexdigest()==png_digest
        too_wide=work/"outside-coded-limit.y4m";write_fixture(too_wide,8194,2,1)
        path=work/"oversized-preview.png"
        cp=subprocess.run([rav,"frame",str(too_wide),"0",str(path)],capture_output=True,text=True,timeout=10)
        assert cp.returncode!=0 and not path.exists() and "geometry" in cp.stderr,cp
        negatives.append({"case":"coded-width-cap","rc":cp.returncode,"error":cp.stderr.strip()})
        assert not list(work.glob(".rav-part-*")), "staging residue"
        print(json.dumps({"passed":True,"actual_decode_cases":rows,"negative_cases":negatives},indent=2))

if __name__=="__main__":
    main()
