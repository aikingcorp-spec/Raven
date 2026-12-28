#!/usr/bin/env python3
"""Scan an entire local CFR video for bracketed gradual picture changes; no timestamp hints needed.

A bounded video-only prefilter nominates candidate intervals. It is not a general action
or camera detector. Every proposed transition is independently compared against decoded
samples by fit-transition.py; ambiguous effects are review evidence, not editable parameters.
"""
import argparse
from fractions import Fraction
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys
import tempfile

FITTER=Path(__file__).resolve().with_name('fit-transition.py')
s=importlib.util.spec_from_file_location('raven_stable_transition_fit',FITTER)
fitmod=importlib.util.module_from_spec(s);s.loader.exec_module(fitmod)
LEVELS=(.35,.7,1.4,2.8,5.6)
SAMPLE=fitmod.CHANNELS
MAX_VIDEO=12000


def decode(src,limit):
    allowed=['-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,ogg,mpeg,mpegts,nut,yuv4mpegpipe']
    data=json.loads(fitmod.run(['ffprobe','-v','error',*allowed,'-show_streams','-of','json',str(src)])[0])
    vv=[x for x in data['streams'] if x.get('codec_type')=='video' and not x.get('disposition',{}).get('attached_pic')]
    if len(vv)!=1:raise ValueError('require one local picture stream')
    v=vv[0]; w,h=int(v['width']),int(v['height']); rate=Fraction(v.get('r_frame_rate','0/1'))
    if v.get('color_transfer') in ('smpte2084','arib-std-b67') or any('displaymatrix' in x for x in v.get('side_data_list',[])):
        raise ValueError('use an explicitly normalized SDR copy with display rotation baked')
    if min(w,h)<8 or max(w,h)>8192 or w*h>34_000_000 or not 0<rate<=240:raise ValueError('unsupported source dimensions/rate')
    if v.get('nb_frames','N/A')!='N/A' and int(v['nb_frames'])>limit:
        raise ValueError(f'source exceeds {limit} frames; explicitly split the source or raise --max-frames')
    filt=f"showinfo=checksum=0,scale={fitmod.W}:{fitmod.H}:flags=area,format=yuv444p"
    cmd=['ffmpeg','-v','info','-nostdin','-noautorotate','-threads','1','-filter_threads','1',*allowed,'-i',str(src),
         '-map',f"0:{v['index']}",'-an','-sn','-dn','-vf',filt,'-frames:v',str(limit+1),'-fps_mode','passthrough',
         '-f','rawvideo','-threads','1','pipe:1']
    raw,log=fitmod.run(cmd,timeout=240)
    if len(raw)%SAMPLE:raise ValueError('short decoded frame; no scan evidence emitted')
    n=len(raw)//SAMPLE
    if n>limit:raise ValueError('source frame cap exceeded: no partial-scan claim')
    if n<9:raise ValueError('clip too short for three-frame stable shoulders')
    pp=[int(x) for x in re.findall(r'Parsed_showinfo[^\n]*?\bn:\s*\d+\s+pts:\s*(-?\d+)',log)]
    tb=re.search(r'config in time_base:\s*(\d+/\d+)',log)
    if len(pp)!=n or not tb:raise ValueError('frame/timestamp mismatch')
    q=Fraction(tb[1]);step=1/rate/q
    if any((i and pp[i]<=pp[i-1]) or abs(Fraction(t-pp[0])-i*step)>1 for i,t in enumerate(pp)):
        raise ValueError('whole-clip scan requires strictly increasing CFR timestamps')
    return [raw[i:i+SAMPLE] for i in range(0,len(raw),SAMPLE)],pp,q,rate,[w,h]


def rms(a,b):
    # The sample lattice is identical for all frames; Y and both chroma planes
    # participate even in a pure hue change. Decimate spatially, never in time.
    return math.sqrt(sum((x-y)**2 for x,y in zip(a,b))/len(a))


def islands(edges,gate):
    result=[];s=0
    for i,e in enumerate(edges[1:],1):
        if e>gate:
            if i-s>=4:result.append((s,i))
            s=i
    if len(edges)-s>=4:result.append((s,len(edges)))
    return result


def grouped_candidates(small,edges):
    # Multiple noise floors cover slow/soft transitions and compressed plate
    # settles. Coalesce only overlapping estimated active intervals; nearby
    # edits separated by a stable plateau must not become a single transition.
    raw=[]
    for gate in LEVELS:
        plateaus=islands(edges,gate)
        for left,right in zip(plateaus,plateaus[1:]):
            st=left[1];en=right[0];cnt=en-st
            if cnt<2 or cnt>fitmod.MAX_FRAMES-6:continue
            pad=min(10,(fitmod.MAX_FRAMES-cnt)//2)
            lo=max(left[0],st-pad);hi=min(right[1]-1,en+pad-1)
            if hi-lo+1<9 or st-lo<3 or hi-en+1<3:continue
            contrast=rms(small[lo+1],small[hi-1])
            if contrast<4:continue
            jitter=max(statistics.median(edges[lo+1:st]),statistics.median(edges[en+1:hi+1]))
            # Endpoints must actually differ, relative to shoulder jitter; excursions
            # that return to the same picture are not evidence of a replacement.
            if contrast<max(4,2.4*jitter):continue
            raw.append({'st':st,'en':en,'lo':lo,'hi':hi,'gate':gate,'contrast':contrast,'noise':jitter})
    clusters=[]
    for c in sorted(raw,key=lambda v:v['en']-v['st']):
        best=None
        for ix,cl in enumerate(clusters):
            # Compare to median group, not ever-expanding union.
            a=statistics.median(x['st'] for x in cl);b=statistics.median(x['en'] for x in cl)
            overlap=max(0,min(b,c['en'])-max(a,c['st']));un=max(b,c['en'])-min(a,c['st'])
            sim=overlap/un if un else 0
            if sim>=.4 and (best is None or sim>best[0]):best=(sim,ix)
        if best:clusters[best[1]].append(c)
        else:clusters.append([c])
    result=[]
    for cl in clusters:
        # Pick the smallest stable cutoff/strongest long shoulder observed,
        # preserving low-amplitude ease tails where measurable. Never consult truth.
        c=min(cl,key=lambda z:(z['gate'],-min(z['st']-z['lo'],z['hi']-z['en']+1)))
        result.append({'core':[c['st'],c['en']],'window':[c['lo'],c['hi']],
                       'support_noise_gates':[round(x,3) for x in sorted(set(v['gate'] for v in cl))],
                       'endpoints_rms_8bit':round(c['contrast'],4),'shoulder_step_rms_8bit':round(c['noise'],4)})
    return sorted(result,key=lambda x:x['core'])


def record(x,pp,tb,rate,geom,stamp,c):
    lo,hi=c['window'];r=fitmod.fit(x[lo:hi+1])
    out={'schema':'raven.transition-fit/v1','source_sha256':stamp,'window_inclusive':[lo,hi],
         'source_geometry':geom,'cadence':str(rate),'time_base':str(tb),'pts':pp[lo:hi+1],
         'samples_yuv444':[fitmod.W,fitmod.H],'method':'two-static-endplate-gamma-yuv/v1',**r}
    if 'best_first_mixed_in_window' in r:
        st=lo+r['best_first_mixed_in_window'];en=lo+r['best_last_mixed_exclusive_in_window']
        out.update(best_mixed_source_range=[st,en],best_mixed_pts_range=[pp[st],pp[en]])
    return out


def ppm_strip(path,frames,ids):
    # Actual decoded thumbnail pixels, not a diagram; install-free PPM.
    # BT.601 limited-range display approximation, for coarse review of motion
    # and geometry only; use rav frame / original playback for critical color.
    w,h=fitmod.W,fitmod.H;z=3;ww=w*z*len(ids);hh=h*z
    raw=bytearray(ww*hh*3);a=w*h
    for k,i in enumerate(ids):
        f=frames[i]
        for y in range(h):
            for x in range(w):
                u=y*w+x;Y=f[u]-16;cb=f[u+a]-128;cr=f[u+2*a]-128
                rgb=bytes(max(0,min(255,round(v))) for v in (1.1644*Y+1.596*cr,1.1644*Y-.392*cb-.813*cr,1.1644*Y+2.017*cb))
                for yy in range(y*z,(y+1)*z):
                    q=(yy*ww+(k*w+x)*z)*3;raw[q:q+3*z]=rgb*z
    path.write_bytes(f'P6\n{ww} {hh}\n255\n'.encode()+raw)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('reference',type=Path);p.add_argument('new_directory',type=Path)
    p.add_argument('--max-frames',type=int,default=4096);p.add_argument('--max-windows',type=int,default=32)
    p.add_argument('--skip-ppm',action='store_true',help='Save only measurements; callers that produce their own source-derived visual proofs need not store PPM thumbnails.')
    a=p.parse_args()
    if not 9<=a.max_frames<=MAX_VIDEO or not 1<=a.max_windows<=128:raise ValueError('max-frames 9..12000; max-windows 1..128')
    src=a.reference.resolve(strict=True);dest=a.new_directory.resolve()
    if not src.is_file() or a.new_directory.is_symlink() or dest.exists() or not dest.parent.is_dir():
        raise ValueError('provide a local regular video and a new output directory')
    stamp=fitmod.digest(src);x,pp,tb,rate,geom=decode(src,a.max_frames)
    small=[frame[::4] for frame in x]
    edges=[0.]+[rms(l,r) for l,r in zip(small,small[1:])]
    candidates=grouped_candidates(small,edges)
    if len(candidates)>a.max_windows:raise ValueError(f'{len(candidates)} proposed intervals exceeds --max-windows; split or explicitly raise bounded review budget')
    temp=Path(tempfile.mkdtemp(prefix='.rv-transition-scan-',dir=dest.parent))
    try:
        results=[]
        for i,c in enumerate(candidates,1):
            r=record(x,pp,tb,rate,geom,stamp,c);name=f'candidate-{i:03d}.json'
            (temp/name).write_text(json.dumps(r,indent=2)+'\n')
            lo,hi=c['window'];ids=sorted(set(round(lo+(hi-lo)*f/6) for f in range(7)))
            strip=None if a.skip_ppm else f'candidate-{i:03d}.ppm'
            if strip:ppm_strip(temp/strip,x,ids)
            results.append({**c,'fit_report':name,'status':r['status'],'reasons':r['reasons'],
                            'incoming_clip_transition':r['incoming_clip_transition'],
                            'best_mixed_source_range':r.get('best_mixed_source_range'),
                            'review_strip':strip,'review_frames':ids})
        # Sometimes a loose noise gate splits one real wipe into several short
        # bursts. If a complete, fitted low-residual model already explains the
        # entire nested core, retain it as evidence but not as an independent veto.
        # Two *fitted* overlapping hypotheses are never silently discarded.
        fitted=[z for z in results if z['status']=='fitted']
        redundant=[];primary=[]
        for z in results:
            inside=[v for v in fitted if v is not z and v['best_mixed_source_range'][0]<=z['core'][0]
                    and z['core'][1]<=v['best_mixed_source_range'][1]]
            if z['status']!='fitted' and inside:
                redundant.append({**z,'already_explained_by':[v['fit_report'] for v in inside]})
            else:primary.append(z)
        results=primary
        if fitmod.digest(src)!=stamp:raise ValueError('source changed during scan; output not published')
        report={'schema':'raven.transition-scan/v1','source_sha256':stamp,'frames_read':len(x),'cadence':str(rate),
                'coverage':[0,len(x)],'source_geometry':geom,
                'clock_proof':{'strictly_increasing_pts':True,'time_base':str(tb),'expected_cadence':str(rate),
                    'max_deviation_from_nominal_ticks':float(max(abs(Fraction(t-pp[0])-i/rate/tb) for i,t in enumerate(pp))),
                    'allowed_container_rounding_ticks':1},
                'fit_helper_sha256':fitmod.digest(FITTER),'noise_gates_rms_8bit':LEVELS,
                'candidate_count':len(results),'candidates':results,'nested_proposals_explained_by_fitted_model':redundant,
                'limits':'Whole-clip scan actually decoded every frame, but nominates only multi-frame changes between two relatively stable, visually distinct plateaus. Continuous camera motion, dissolves embedded in motion, very low contrast, consecutive effects without holds, same endpoints, intervals longer than 106, or tiny local UI changes may not be nominated. Examine original playback; zero candidates does not mean zero edits. PPM strips approximate color and do not replace native-resolution playback. No audio processing.'}
        (temp/'index.json').write_text(json.dumps(report,indent=2)+'\n')
        if dest.exists():raise ValueError('destination appeared during measurement; no overwrite')
        # Nonempty destination cannot be atomically replaced by rename.
        os.rename(temp,dest)
    finally:
        if temp.exists():shutil.rmtree(temp)
    print(json.dumps({'decoded':len(x),'candidates':len(results),'fitted':sum(c['status']=='fitted' for c in results),
                      'review':sum(c['status']!='fitted' for c in results)}))
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,ZeroDivisionError,subprocess.SubprocessError) as e:
        sys.exit(f'propose-transitions: {e}')
