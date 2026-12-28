#!/usr/bin/env python3
"""Measure one bracketed transition (stable end plates) for a Raven incoming clip.

Needs Python 3, ffmpeg and ffprobe. Does not discover windows, process audio,
approximate exotic effects with a forced fit, or send media anywhere.
"""
import argparse
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
import sys

W, H, LEVELS = 48, 28, 192
TYPES = ("dissolve", "wipe-ltr", "wipe-rtl", "wipe-ttb", "wipe-btt")
CHANNELS = W * H * 3
MAX_FRAMES = 112


def digest(path):
    with path.open("rb") as inp:
        h = hashlib.sha256()
        for block in iter(lambda: inp.read(1 << 20), b""):
            h.update(block)
        return h.hexdigest()


def run(args, timeout=90):
    p = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                       stderr=subprocess.PIPE, timeout=timeout, check=False)
    if p.returncode:
        tail = p.stderr.decode(errors="replace").splitlines()[-3:]
        raise ValueError("media command failed: " + "; ".join(tail)[:450])
    return p.stdout, p.stderr.decode(errors="replace")


def media(path, lo, hi):
    # Select absolute *decoded display-order* frames, never guess a timestamp
    # from byte offsets, average FPS, or keyframe position.
    opts = ["-protocol_whitelist", "file,pipe", "-format_whitelist",
            "mov,matroska,webm,avi,ogg,mpeg,mpegts,nut,yuv4mpegpipe"]
    args = ["ffprobe", "-v", "error", *opts, "-show_streams",
            "-of", "json", str(path)]
    ss = [x for x in json.loads(run(args)[0])["streams"]
          if x.get("codec_type") == "video" and not x.get("disposition", {}).get("attached_pic")]
    if len(ss) != 1:
        raise ValueError("provide exactly one non-attached video stream")
    s = ss[0]
    if (s.get("color_transfer") in ("smpte2084", "arib-std-b67") or
            any("displaymatrix" in x for x in s.get("side_data_list", [])) or
            s.get("tags", {}).get("rotate", "0") not in ("0", "0.0")):
        raise ValueError("tone-map HDR and bake display rotation on an explicit copy first")
    w, h = int(s["width"]), int(s["height"])
    if min(w,h) < 8 or max(w,h) > 8192 or w*h > 34000000:
        raise ValueError("invalid or unsupported coded geometry")
    bounds = f"select=between(n\\,{lo}\\,{hi}),showinfo=checksum=0,scale={W}:{H}:flags=area,format=yuv444p"
    args = ["ffmpeg", "-v", "info", "-nostdin", "-noautorotate", "-threads", "1",
            "-filter_threads", "1", *opts, "-i", str(path), "-map", f"0:{s['index']}",
            "-an", "-sn", "-dn", "-vf", bounds, "-frames:v", str(hi-lo+1),
            "-fps_mode", "passthrough", "-f", "rawvideo", "-threads", "1", "pipe:1"]
    buf, log = run(args)
    pts = [int(p) for p in re.findall(r"Parsed_showinfo[^\n]*?\bn:\s*\d+\s+pts:\s*(-?\d+)", log)]
    tb = re.search(r"config in time_base:\s*(\d+/\d+)", log)
    n = hi-lo+1
    if len(buf) != n*CHANNELS or len(pts) != n or not tb:
        raise ValueError("window is past EOF, or decoder did not return complete frame/timestamp pairs")
    if any(b <= a for a,b in zip(pts, pts[1:])):
        raise ValueError("missing or non-increasing frame PTS")
    # Nominal FPS expresses the requested editable cadence, but decoded PTS must
    # actually follow it within one container time-base quantum.
    fps = Fraction(s.get("r_frame_rate", "0/1")); q = Fraction(tb[1])
    if not (0 < fps <= 240):
        raise ValueError("invalid or unsupported frame rate")
    step = 1/fps/q
    if any(abs(Fraction(t-pts[0])-i*step) > 1 for i,t in enumerate(pts)):
        raise ValueError("input window is variable rate; normalize a copy to CFR before fitting a Raven transition")
    return ([buf[i:i+CHANNELS] for i in range(0,len(buf),CHANNELS)], pts, q, fps, [w,h])


def median3(a,b,c):
    return bytes(x+y+z-min(x,y,z)-max(x,y,z) for x,y,z in zip(a,b,c))


def prefix(a):
    p=[0.0]
    for v in a:p.append(p[-1]+v)
    return p


def tables(frames, a, b):
    # With static endplates A, B and D=B-A, error at blend u is
    # |X-A|² + u²|D|² - 2u<X-A,D>. For a wipe, sum that expression
    # across spatial bins, including a fractionally covered boundary bin.
    d=[y-x for x,y in zip(a,b)]; q=sum(v*v for v in d)
    if q == 0:return None,0
    ix=[i%W for i in range(CHANNELS)]; iy=[(i//W)%H for i in range(CHANNELS)]
    qx=[0]*W; qy=[0]*H
    for x,y,v in zip(ix,iy,d): qx[x]+=v*v; qy[y]+=v*v
    result=[[] for _ in TYPES]
    for fr in frames:
        tx=[0]*W; ty=[0]*H; c=0; t=0
        for x,y,at,delta,v in zip(ix,iy,a,d,fr):
            diff=v-at; prod=diff*delta
            c+=diff*diff; t+=prod; tx[x]+=prod;ty[y]+=prod
        result[0].append([max(0.,(c-2*(j/LEVELS)*t+(j/LEVELS)**2*q)/q) for j in range(LEVELS+1)])
        for dest,qs,ts in [(1,qx,tx),(2,qx[::-1],tx[::-1]),(3,qy,ty),(4,qy[::-1],ty[::-1])]:
            z=prefix([s-2*t0 for s,t0 in zip(qs,ts)]); n=len(qs)
            row=[]
            for j in range(LEVELS+1):
                m,rem=divmod(j*n,LEVELS); frac=rem/LEVELS
                e=c+z[m]+(frac*frac*qs[m]-2*frac*ts[m] if rem else 0)
                row.append(max(0.,e/q))
            result[dest].append(row)
    return result,math.sqrt(q/CHANNELS)


def fit(frames):
    a=median3(*frames[:3]); b=median3(*frames[-3:]); n=len(frames)
    tbl,contrast=tables(frames,a,b)
    base={"endplate_contrast_rms_8bit":round(contrast,5)}
    if contrast < 5 or tbl is None:
        return {**base,"status":"abstained","reasons":["insufficient_distinct_endplates"],
                "ranked_models":[],"incoming_clip_transition":None}
    rows=tbl[0]
    shoulder=max([v[0]**.5 for v in rows[:3]]+[v[-1]**.5 for v in rows[-3:]])
    base["shoulder_peak_relative_rmse"]=round(shoulder,5)
    # Reusable pure A/B error prefix sums; mixed interval is small and bounded.
    pre=prefix([x[0] for x in rows]); post=prefix([x[-1] for x in rows])
    durange=range(1,n-5)
    choices={(length,ease):[round(LEVELS*(u if ease=="linear" else u*u*(3-2*u)))
                             for u in ((k+1)/(length+1) for k in range(length))]
             for length in durange for ease in ("linear","smoothstep")}
    models=[]
    for family,values in zip(TYPES,tbl):
        for ease in ("linear","smoothstep"):
            first=None; second=None
            for length in durange:
                shape=choices[length,ease]
                for st in range(3,n-length-2):
                    end=st+length; cost=pre[st]+post[-1]-post[end]
                    # SSE is nonnegative; skip interval if pure shoulders alone
                    # already cost more than second-best complete fit.
                    if second and cost>second[0]+1e-12:continue
                    cost+=sum(values[st+k][j] for k,j in enumerate(shape))
                    cand=(cost,st,length)
                    if first is None or cand<first:second=first;first=cand
                    elif second is None or cand<second:second=cand
            models.append((first[0],family,ease,first[1],first[2],second))
    models.sort()
    cost,family,ease,st,length,second=models[0]; end=st+length
    shape=choices[length,ease]; rr=tbl[TYPES.index(family)]
    residuals=[math.sqrt(rr[i][0 if i<st else LEVELS if i>=end else shape[i-st]]) for i in range(n)]
    active_rms=math.sqrt(sum(v*v for v in residuals[st:end])/length)
    def r(x):return round(float(x),6)
    # Compare on the same window and report raw dimensionless residuals, not a
    # synthetic ML confidence. Small margins genuinely cannot identify effect.
    runner=models[1][0]; alternative_family=next(m[0] for m in models if m[1]!=family)
    hard=min(pre[s]+post[-1]-post[s] for s in range(3,n-2))
    def distinct(other,factor,eps):
        return other-cost>max(eps,factor*(cost+.0001))
    reasons=[]
    if shoulder>.095:reasons.append("moving_or_unstable_endplates")
    if length<3:reasons.append("too_few_mixed_frames_to_identify_ease")
    if not distinct(hard,.18,.0008):reasons.append("hard_cut_explains_window_too")
    if not distinct(alternative_family,.22,.001):reasons.append("ambiguous_transition_family")
    if not distinct(runner,.12,.0003):reasons.append("ambiguous_easing_or_family")
    if second and not distinct(second[0],.08,.0002):reasons.append("ambiguous_transition_timing")
    if active_rms>.16 or max(residuals)>.34:reasons.append("unsupported_or_moving_content_residual")
    ranked=[{"type":m[1],"ease":m[2],"start_in_window":m[3],"frames":m[4],
             "window_relative_rmse":r(math.sqrt(m[0]/n))}
            for m in models]
    return {**base,"status":"abstained" if reasons else "fitted","reasons":reasons,
            "ranked_models":ranked,
            "best_first_mixed_in_window":st,"best_last_mixed_exclusive_in_window":end,
            "active_relative_rmse":r(active_rms),"max_frame_relative_rmse":r(max(residuals)),
            "hard_cut_window_relative_rmse":r(math.sqrt(max(0,hard)/n)),
            "alternative_timing_same_model":({"start_in_window":second[1],"frames":second[2],
                 "window_relative_rmse":r(math.sqrt(second[0]/n))} if second else None),
            "frame_relative_rmse":[r(x) for x in residuals],
            "incoming_clip_transition":None if reasons else {"type":family,"frames":length,"ease":ease}}


def analyze(path,lo,hi):
    if lo<0 or hi>1000000 or not (9<=hi-lo+1<=MAX_FRAMES):
        raise ValueError(f"provide an inclusive window of 9..{MAX_FRAMES} frames (index 0..1000000)")
    source=path.resolve(strict=True)
    if not source.is_file():raise ValueError("input must be a regular file")
    h=digest(source)
    ff,pts,tbase,fps,geometry=media(source,lo,hi)
    out=fit(ff)
    if h!=digest(source):raise ValueError("source changed during measurement; report not written")
    base={"schema":"raven.transition-fit/v1","source_sha256":h,"window_inclusive":[lo,hi],
          "source_geometry":geometry,"cadence":str(fps),"time_base":str(tbase),
          "pts":pts,"samples_yuv444":[W,H],"method":"two-static-endplate-gamma-yuv/v1",**out}
    if "best_first_mixed_in_window" in base:
        st,en=base["best_first_mixed_in_window"],base["best_last_mixed_exclusive_in_window"]
        base["best_mixed_source_range"]=[lo+st,lo+en];base["best_mixed_pts_range"]=[pts[st],pts[en]]
    return base


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("video",type=Path)
    p.add_argument("--from",dest="lo",type=int,required=True)
    p.add_argument("--to",dest="hi",type=int,required=True,help="inclusive last frame")
    p.add_argument("--out",type=Path,required=True)
    opts=p.parse_args()
    try:
        if opts.out.exists():raise ValueError("output exists; choose a new file")
        result=analyze(opts.video,opts.lo,opts.hi)
        with opts.out.open("x",encoding="utf-8") as handle:json.dump(result,handle,indent=2);handle.write("\n")
        print(json.dumps({k:result[k] for k in ("status","reasons","incoming_clip_transition")}))
    except (OSError,ValueError,KeyError,IndexError,subprocess.TimeoutExpired) as e:
        sys.exit(f"fit-transition: {e}")

if __name__=="__main__":main()
