#!/usr/bin/env python3
"""Independent source-normalization oracle. No external media, FFmpeg stdlib fixtures only.

Tests native prepare-media on a VFR source, rational output cadence, portrait
display geometry (source SAR then rotation), explicit color assumptions and
safe failure/mute behavior. FFV1 encoding is lossless after transformation,
not a claim the transform recovered original pixels at a different resolution.
"""
import argparse
from bisect import bisect_right
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

BW,BH=96,64
GW,GH=80,120


def run(args, data=None):
    cp=subprocess.run(list(map(str,args)),input=data,capture_output=True,timeout=90)
    if cp.returncode:
        raise AssertionError((args,cp.returncode,cp.stdout[-1800:],cp.stderr[-1800:]))
    return cp.stdout


def probe(path, frames=False):
    opts=["-show_streams"]
    if frames:opts.append("-show_frames")
    data=json.loads(run(["ffprobe","-v","error",*opts,"-of","json",path]))
    v=next(s for s in data["streams"] if s["codec_type"]=="video")
    return v,[f for f in data.get("frames",[]) if f["media_type"]=="video"],data["streams"]


def raw(path,w,h):
    b=run(["ffmpeg","-nostdin","-v","error","-noautorotate","-i",path,"-map","0:v:0",
           "-threads","1","-fps_mode","passthrough","-f","rawvideo","-pix_fmt","yuv420p","-"])
    frame=w*h*3//2
    assert len(b)%frame==0
    return [b[i:i+frame] for i in range(0,len(b),frame)]


def tag709(src,dst,rotation=None,hdr=False,bt601=False):
    fields=(9,16,9) if hdr else (6,6,6) if bt601 else (1,1,1)
    tag=f"h264_metadata=colour_primaries={fields[0]}:transfer_characteristics={fields[1]}:matrix_coefficients={fields[2]}:video_full_range_flag=0"
    rotate=["-display_rotation:v:0",str(rotation)] if rotation is not None else []
    run(["ffmpeg","-nostdin","-v","error",*rotate,"-i",src,"-map","0:v:0","-an","-c:v","copy","-bsf:v",tag,dst])


def encode_original(raw_bytes,w,h,fps,dest,select=None,sar=None):
    filters=[]
    if select:filters.append("select="+select)
    if sar:filters.append("setsar="+sar)
    vf=["-vf",",".join(filters)] if filters else []
    run(["ffmpeg","-nostdin","-v","error","-f","rawvideo","-s",f"{w}x{h}","-pix_fmt","yuv420p",
         "-r",fps,"-i","-",*vf,"-fps_mode","vfr","-c:v","libx264","-threads","1","-crf","0",
         "-pix_fmt","yuv420p","-colorspace","bt709","-color_range","tv",dest],data=raw_bytes)


def create_fixtures(work):
    base=work/"vfr-base.mp4"
    video=b"".join(bytes([40+12*n])*(BW*BH)+bytes([128])*(BW*BH//2) for n in range(10))
    encode_original(video,BW,BH,"10",base,select="+".join(f"eq(n\\,{i})" for i in (0,1,3,6,7,9)))
    vfr=work/"vfr-tagged.mp4";tag709(base,vfr)
    with_audio=work/"vfr-audio.mp4"
    run(["ffmpeg","-nostdin","-v","error","-i",vfr,"-f","lavfi","-i","anullsrc=r=48000:cl=mono","-t","1",
         "-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac",with_audio])
    base_geo=work/"geometry-base.mp4"
    quad=b"".join(bytes([a])*(GW//2)+bytes([b])*(GW//2)
                   for y in range(GH) for a,b in [((40,80) if y<GH//2 else (140,210))])
    one=quad+bytes([128])*(GW*GH//2)
    encode_original(one*4,GW,GH,"10",base_geo,sar="2/1")
    geometry=work/"geometry-rotated.mp4";tag709(base_geo,geometry,rotation=90)
    hdr=work/"unsupported-hdr.mp4";tag709(base,hdr,hdr=True)
    ntsc=work/"unsupported-bt601.mp4";tag709(base,ntsc,bt601=True)
    unknown=work/"untagged.y4m"
    with unknown.open("xb") as f:
        f.write(f"YUV4MPEG2 W{BW} H{BH} F10:1 Ip A1:1 C420jpeg\n".encode())
        for i in range(4):
            f.write(b"FRAME\n"+bytes([40+12*i])*(BW*BH)+bytes([128])*(BW*BH//2))
    return vfr,with_audio,geometry,hdr,ntsc,unknown


def opts(width,height,fps="20/1",fit="contain",assume=False,mute=True):
    return ["--width",width,"--height",height,"--fps",fps,"--fit",fit]+(["--mute"] if mute else [])+(["--assume-bt709"] if assume else [])


def prepare(rav,source,dest,options):
    result=json.loads(run([rav,"prepare-media",source,dest,*options]))
    assert dest.is_file(),"Native normalization did not produce output."
    return result


def check_receipt(receipt, source, width, height, fps, expected):
    assert receipt.get("schema")=="raven.prepare/v1",receipt
    v,frames,_=probe(source,True)
    tb=Fraction(v["time_base"])
    timestamps=[int(f["best_effort_timestamp"]) for f in frames]
    last=frames[-1].get("duration",frames[-1].get("pkt_duration"))
    assert Fraction(*receipt["source"]["clock"])==tb
    assert receipt["source"]["first_pts"]==timestamps[0]
    assert receipt["source"]["end_pts_exclusive"]==timestamps[-1]+int(last)
    out=receipt["output"]
    assert (out["width"],out["height"],out["frames"],out["audio"])==(width,height,len(expected),"mute")
    assert Fraction(*out["fps"])==Fraction(fps)
    observed=[]
    for item in receipt["mapping"]:
        assert item["out_start"]==len(observed) and item["out_end"]>item["out_start"],item
        assert 0<=item["source_frame"]<len(timestamps)
        assert item["source_pts"]==timestamps[item["source_frame"]]
        observed += [item["source_frame"]]*(item["out_end"]-item["out_start"])
    assert observed==expected,(receipt,expected)

def check_format(path,width,height,fps):
    v,frames,streams=probe(path,True)
    assert len(streams)==1 and v["codec_name"]=="ffv1",v
    assert (v["width"],v["height"],v["pix_fmt"])==(width,height,"yuv420p"),v
    assert v.get("color_range")=="tv" and v.get("color_space")=="bt709",v
    assert v.get("color_primaries")=="bt709" and v.get("color_transfer")=="bt709",v
    assert v.get("sample_aspect_ratio") in ("1:1","1/1"),v
    assert v.get("field_order") in ("progressive","unknown",None),v
    assert not any(x.get("rotation",0) for x in v.get("side_data_list",[])),v
    rate=Fraction(fps); tb=Fraction(v["time_base"])
    recorded=[int(f["best_effort_timestamp"])*tb for f in frames]
    assert recorded and recorded[0]==0
    assert all(abs(t-Fraction(i,1)/rate)<=tb for i,t in enumerate(recorded)), (recorded,tb,rate)
    return frames


def source_times(path):
    v,frames,_=probe(path,True)
    tb=Fraction(v["time_base"])
    ts=[int(f["best_effort_timestamp"])*tb for f in frames]
    last=frames[-1].get("duration",frames[-1].get("pkt_duration"))
    assert last is not None and int(last)>0,frames[-1]
    first=ts[0]
    return [x-first for x in ts], ts[-1]-first+int(last)*tb


def temporal_case(rav,work,source,fps,label):
    pts,end=source_times(source)
    assert pts==list(map(Fraction,("0",".1",".3",".6",".7",".9"))) and end==1
    rate=Fraction(fps)
    expected=[]
    for q in range(1000):
        t=Fraction(q,1)/rate
        if t>=end:break
        expected.append(bisect_right(pts,t)-1)
    dest=work/(label+".mkv")
    receipt=prepare(rav,source,dest,opts(BW,BH,fps))
    frames=check_format(dest,BW,BH,fps)
    check_receipt(receipt,source,BW,BH,fps,expected)
    output=raw(dest,BW,BH);inframes=raw(source,BW,BH)
    assert len(inframes)==len(pts), "Independent decoded source bank must retain actual VFR ordinals; do not duplicate."
    assert len(output)==len(frames)==len(expected)
    for n,index in enumerate(expected):
        assert output[n]==inframes[index],(n,index,"Output differs from exact independently decoded source frame.")
    return {"case":label,"output_frames":len(output),"rate":fps,"expected_source_frame_indices":expected,
            "source_pts":[str(v) for v in pts],"last_display_end":str(end),"all_decoded_frames_exact":True,
            "receipt":receipt}


def geo_case(rav,work,source,fit):
    v,_,_=probe(source)
    assert v.get("sample_aspect_ratio")=="2:1"
    assert any(abs(x.get("rotation",0)-90)<1 for x in v.get("side_data_list",[])),v
    dest=work/(fit+".mkv");W,H=192,128
    receipt=prepare(rav,source,dest,opts(W,H,"10/1",fit))
    frames=check_format(dest,W,H,"10/1")
    video=raw(dest,W,H)
    assert len(video)==len(frames)==4
    check_receipt(receipt,source,W,H,"10/1",list(range(4)))
    tr=receipt["transform"]
    assert tr["rotation_ccw"]%360==90 and Fraction(*tr["source_sar"])==2 and tr["fit"]==fit
    expected_full_box=[48,0,96,128] if fit=="contain" else [0,-64,192,256]
    assert tr["content_rect_px"]==expected_full_box,(fit,tr)
    # Input quadrant luma: [[40,80],[140,210]]. After 90° CCW,
    # raw display coordinates have [[80,210],[40,140]].
    # SAR2:1 coded width stretch first: display 160×120, rotate to 120×160.
    # Contain into 192×128 yields centered 96×128 (left=48, right=144).
    box=[48,0,96,128] if fit=="contain" else [0,0,W,H]
    x,y,w,h=box
    points=[(x+w//4,y+h//4,80),(x+3*w//4,y+h//4,210),
            (x+w//4,y+3*h//4,40),(x+3*w//4,y+3*h//4,140)]
    if fit=="contain":points.extend([(8,20,16),(183,100,16)])
    observed=[frame[yy*W+xx] for frame in video for xx,yy,value in points]
    expected=[value for _ in video for xx,yy,value in points]
    assert max(abs(a-b) for a,b in zip(observed,expected))<=2,(fit,observed,expected)
    return {"case":fit,"output_frames":len(video),"expected_contain_box":box,"luma_samples":observed[:len(points)],
            "receipt":receipt}


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("rav")
    args=ap.parse_args()
    rav=str(Path(args.rav).resolve(strict=True))
    with tempfile.TemporaryDirectory(prefix="Raven media prepare ") as d:
        work=Path(d)
        vfr,audio,geometry,hdr,ntsc,unknown=create_fixtures(work)
        files=(vfr,audio,geometry,hdr,ntsc,unknown)
        stamps={p:hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
        results=[temporal_case(rav,work,vfr,"20/1","vfr_to_cfr20"),
                 temporal_case(rav,work,audio,"30000/1001","vfr_to_ntsc_muted_audio"),
                 geo_case(rav,work,geometry,"contain"),geo_case(rav,work,geometry,"cover")]
        untagged=work/"assumed-bt709.mkv"
        assumed=prepare(rav,unknown,untagged,opts(BW,BH,"10/1",assume=True))
        assert len(check_format(untagged,BW,BH,"10/1"))==4
        assert raw(untagged,BW,BH)==raw(unknown,BW,BH)
        check_receipt(assumed,unknown,BW,BH,"10/1",list(range(4)))
        results.append({"case":"explicit_color_assumption","output_frames":4,"receipt":assumed})
        names=[
            ("omit_mute",audio,opts(BW,BH,mute=False)),
            ("odd_width",vfr,opts(BW-1,BH)),
            ("zero_fps",vfr,opts(BW,BH,"0/1")),
            ("bad_fit",vfr,opts(BW,BH,fit="stretch")),
            ("unknown_color_without_assumption",unknown,opts(BW,BH,"10/1")),
            ("hdr_even_with_assumption",hdr,opts(BW,BH,assume=True)),
            ("tagged_other_matrix_even_with_assumption",ntsc,opts(BW,BH,assume=True)),
        ]
        failures=[]
        for name,source,options in names:
            out=work/(name+".mkv")
            cp=subprocess.run(list(map(str,[rav,"prepare-media",source,out,*options])),capture_output=True,text=True,timeout=30)
            assert cp.returncode!=0 and not out.exists(),(name,cp.stdout,cp.stderr)
            failures.append({"case":name,"rc":cp.returncode,"error":cp.stderr.strip()})
        prior=work/"vfr_to_cfr20.mkv";h=hashlib.sha256(prior.read_bytes()).hexdigest()
        cp=subprocess.run(list(map(str,[rav,"prepare-media",vfr,prior,*opts(BW,BH)])),capture_output=True,text=True)
        assert cp.returncode!=0 and hashlib.sha256(prior.read_bytes()).hexdigest()==h
        failures.append({"case":"existing_output","rc":cp.returncode,"error":cp.stderr.strip()})
        assert all(hashlib.sha256(p.read_bytes()).hexdigest()==stamp for p,stamp in stamps.items())
        print(json.dumps({"passed":True,"tests":results,"refusals":failures},indent=2))

if __name__=="__main__":
    main()
