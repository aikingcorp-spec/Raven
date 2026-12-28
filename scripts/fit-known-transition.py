#!/usr/bin/env python3
"""Measure an edit using the original moving outgoing/incoming source clips.

Unlike endpoint-only fitting, each hypothesis compares actual temporally aligned
source pixels with the flattened reference. Inputs must be authorized local
picture files at one geometry/cadence/color space; no model/audio/network.
"""
import argparse
from fractions import Fraction
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys


def load(name):
    p=Path(__file__).resolve().with_name(name+'.py')
    spec=importlib.util.spec_from_file_location('rav_'+name.replace('-','_'),p)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod


scan=load('propose-transitions')
fitmod=scan.fitmod
FW=fitmod.W; FH=fitmod.H; NPIX=fitmod.CHANNELS
ALLOWED=['-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,ogg,mpeg,mpegts,nut,yuv4mpegpipe']
HUGE=1e12


def projection(src):
    raw=json.loads(fitmod.run(['ffprobe','-v','error',*ALLOWED,'-show_streams','-of','json',str(src)])[0])['streams']
    vv=[x for x in raw if x.get('codec_type')=='video' and not x.get('disposition',{}).get('attached_pic')]
    if len(vv)!=1:raise ValueError('one video stream required per asset')
    s=vv[0]
    if (s.get('tags',{}).get('rotate','0') not in ('0','0.0') or
        any('displaymatrix' in x for x in s.get('side_data_list',[]))):
        raise ValueError('explicitly bake display rotation first')
    sar=s.get('sample_aspect_ratio') or '1:1'
    if sar in ('N/A','0:1','0:0'):sar='1:1' # same as native Media::sample_aspect()
    return [s.get('width'),s.get('height'),sar,*[s.get(k) for k in ('color_range','color_space','color_transfer','color_primaries')]]


def mse(a,b):return sum((x-y)*(x-y) for x,y in zip(a,b))/len(a)


def search_anchor(frames,query):
    """Exact best and runner-up over all legal integer offsets on the sample lattice.

    Squared-error sums over nested subsets are nonnegative lower bounds on the
    full pixel sum, so rejecting an offset by either cannot hide a closer match.
    Identical decoded anchor sequences are evaluated once but retain distinct
    frame offsets. This is not a nearest-neighbor guess or model-dependent search.
    """
    if len(frames)<len(query):raise ValueError('known source shorter than anchor window')
    n=len(query);den=n*len(query[0])
    def error_sum(a,b):
        return sum((x-y)*(x-y) for x,y in zip(a,b))
    low=[f[::32] for f in frames];mid=[f[::8] for f in frames]
    lq=[f[::32] for f in query];mq=[f[::8] for f in query]
    groups={}
    for i in range(len(frames)-n+1):
        key=tuple(frames[i:i+n])
        if key in groups:
            if len(groups[key])<2:groups[key].append(i)
        else:groups[key]=[i]
    def lower(arr,q,i):
        return sum(error_sum(q[j],arr[i+j]) for j in range(n))
    candidates=sorted((lower(low,lq,loc[0]),loc) for loc in groups.values())
    best=[]
    medium_count=full_count=0
    for bound,positions in candidates:
        if len(best)>=2 and bound>best[1][0]:break
        i=positions[0];mid_bound=lower(mid,mq,i);medium_count+=1
        if len(best)>=2 and mid_bound>best[1][0]:continue
        cost=lower(frames,query,i);full_count+=1
        best=sorted(best+[(cost,k) for k in positions])[:2]
        if len(best)>=2 and best[1][0]==0:break
    e,at=best[0];e/=den
    other=best[1][0]/den if len(best)>1 else None
    amb=other is not None and other-e<=max(.015,.10*e)
    details={'state':'ambiguous_near_equal_source_offsets' if amb else 'unique_candidate',
             'anchor_source_first_frame':at,'rms_8bit':round(math.sqrt(e),6),
             'alternate_rms_8bit':round(math.sqrt(other),6) if other is not None else None,
             'runner_source_first_frame':best[1][1] if len(best)>1 else None,'examined_offsets':len(frames)-n+1,
             'distinct_anchor_sequences':len(groups),'medium_evaluations':medium_count,'full_evaluations':full_count,
             'alignment_search':'exact best/runner-up over all offsets, nested squared-error lower bounds'}
    if e>12.25:details['state']='weak_source_match';return None,details
    return (None if amb else at),details


def fit_dynamic(ref,af,bf,oa,ob):
    n=len(ref)
    costs=[];left=[];right=[];contrasts=[]
    for i,v in enumerate(ref):
        a=af[oa+i] if 0<=oa+i<len(af) else None;b=bf[ob+i] if 0<=ob+i<len(bf) else None
        l=mse(v,a) if a else HUGE;r=mse(v,b) if b else HUGE
        left.append(l);right.append(r)
        if a is None or b is None:
            costs.append(None);contrasts.append(0.);continue
        t,c=fitmod.tables([v],a,b)
        contrasts.append(c*c)
        costs.append([[x*c*c for x in box[0]] for box in t] if t else [[l]*(fitmod.LEVELS+1) for _ in fitmod.TYPES])
    pre=fitmod.prefix(left);suffix=fitmod.prefix(right[::-1])[::-1]
    valid_prefix=[all(0<=oa+j<len(af) for j in range(i)) for i in range(n+1)]
    valid_suffix=[all(0<=ob+j<len(bf) for j in range(i,n)) for i in range(n+1)]
    cut_cost=min((pre[i]+suffix[i] for i in range(3,n-2) if valid_prefix[i] and valid_suffix[i]),default=HUGE)
    models=[]
    for kind,family in enumerate(fitmod.TYPES):
        for ease in ('linear','smoothstep'):
            best=None;runner=None
            for duration in range(1,n-5):
                ticks=[]
                for k in range(duration):
                    u=(k+1)/(duration+1)
                    if ease=='smoothstep':u=u*u*(3-2*u)
                    ticks.append(round(u*fitmod.LEVELS))
                for st in range(3,n-duration-2):
                    en=st+duration
                    if not valid_prefix[st] or not valid_suffix[en] or any(x is None for x in costs[st:en]):continue
                    e=pre[st]+suffix[en]
                    if runner is not None and e>runner[0]+1e-9:continue
                    e+=sum(costs[st+k][kind][j] for k,j in enumerate(ticks))
                    value=(e,st,duration)
                    if best is None or value<best:runner=best;best=value
                    elif runner is None or value<runner:runner=value
            if best is not None:models.append((best[0],family,ease,best[1],best[2],runner))
    if not models:return {'status':'abstained','reasons':['no_common_aligned_overlap']}
    models.sort();cost,family,ease,st,count,runner=models[0];end=st+count;tag=fitmod.TYPES.index(family)
    rr=[]
    for i in range(n):
        if i<st:err=left[i]
        elif i>=end:err=right[i]
        else:
            u=(i-st+1)/(count+1)
            if ease=='smoothstep':u=u*u*(3-2*u)
            err=costs[i][tag][round(u*fitmod.LEVELS)]
        rr.append(math.sqrt(max(0,err)))
    active=math.sqrt(sum(v*v for v in rr[st:end])/count);contrast=math.sqrt(sum(contrasts[st:end])/count)
    total=math.sqrt(cost/n);shoulder=max(rr[:st]+rr[end:])
    def distinct(other,factor=.12):
        return other-cost>max(.035*n,factor*(cost+.001))
    reasons=[]
    if count<3:reasons.append('too_few_mixed_frames')
    if contrast<5:reasons.append('near_identical_moving_sources')
    if shoulder>3.5:reasons.append('source_alignment_or_clean_plate_residual')
    if active>3.5 or active/max(contrast,.001)>.14:reasons.append('nonmatching_composite_or_motion_alignment')
    if not distinct(cut_cost):reasons.append('hard_cut_explains_window_too')
    if len(models)>1 and not distinct(models[1][0]):reasons.append('ambiguous_family_or_curve')
    if runner and not distinct(runner[0],.08):reasons.append('ambiguous_transition_timing')
    choices=[{'type':f,'ease':t,'relative_mixed_range':[a,a+b],'window_rmse_8bit':round(math.sqrt(c/n),6)}
               for c,f,t,a,b,_ in models]
    value={'type':family,'ease':ease,'frames':count}
    return {'status':'abstained' if reasons else 'fitted','reasons':reasons,'best_mixed_relative_range':[st,end],
            'incoming_clip_transition':None if reasons else value,'ranked_models':choices,
            'frame_rmse_8bit':[round(e,6) for e in rr],'best_window_rmse_8bit':round(total,6),
            'active_rmse_8bit':round(active,6),'active_plate_contrast_rms_8bit':round(contrast,6),
            'max_pure_shoulder_rmse_8bit':round(shoulder,6),'hard_cut_window_rmse_8bit':round(math.sqrt(cut_cost/n),6)}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('reference',type=Path)
    p.add_argument('--left',type=Path);p.add_argument('--right',type=Path)
    p.add_argument('--ranked-sources',type=Path,help='Use previously measured unique source pair (hash-bound, no path guessing)')
    p.add_argument('--manifest',type=Path,help='Original explicit source manifest, required with --ranked-sources')
    p.add_argument('--from',dest='lo',type=int);p.add_argument('--to',dest='hi',type=int)
    p.add_argument('--out',required=True,type=Path);p.add_argument('--max-source-frames',type=int,default=4096)
    fit_parsed(p.parse_args())


def fit_parsed(a, memory=None):
    rank_proof=None
    if a.ranked_sources is not None:
        if a.manifest is None or a.left is not None or a.right is not None:
            raise ValueError('ranked mode needs original manifest only, not separate source files')
        mp=a.manifest.resolve(strict=True);rp=a.ranked_sources.resolve(strict=True)
        if not mp.is_file() or not rp.is_file() or mp.stat().st_size>65536 or rp.stat().st_size>2<<20:
            raise ValueError('bounded original source ranking/manifest required')
        mj=json.loads(mp.read_bytes());rj=json.loads(rp.read_bytes());mh=fitmod.digest(mp);rh=fitmod.digest(rp)
        if (rj.get('schema')!='raven.known-source-ranking/v1' or rj.get('status')!='pair_candidate_selected'
                or rj.get('manifest_sha256')!=mh or rj.get('reference_sha256')!=fitmod.digest(a.reference.resolve(strict=True))):
            raise ValueError('ranking is unresolved, stale, or for a different reference/manifest')
        band=rj['window_inclusive'];pair=rj['selected_pair'];base=mp.parent
        if a.lo is not None and a.lo!=band[0] or a.hi is not None and a.hi!=band[1]:
            raise ValueError('ranked source proof applies only to its measured clean-anchor bracket')
        a.lo,a.hi=band
        allowed={}
        if not isinstance(mj,list) or not 2<=len(mj)<=16:raise ValueError('invalid explicit manifest')
        for v in mj:
            rel=Path(v)
            if rel.is_absolute() or rel.drive or '..' in rel.parts:raise ValueError('manifest source escape')
            path=(base/rel).resolve(strict=True)
            if not path.is_file() or not path.is_relative_to(base):raise ValueError('manifest source escape')
            allowed[path.relative_to(base).as_posix()]=path
        bound={}
        for item in rj.get('candidate_reports',[]):
            for label in [item['source'],*item.get('identical_byte_aliases',[])]:
                if label in bound and bound[label]!=item['sha256']:raise ValueError('conflicting ranked source identity')
                bound[label]=item['sha256']
        if set(bound)!=set(allowed) or any(fitmod.digest(allowed[k])!=h for k,h in bound.items()):
            raise ValueError('a source candidate changed since ranking; rerank explicit manifest')
        roots=[]
        for key in ('left','right'):
            path=allowed.get(pair[key])
            if path is None or fitmod.digest(path)!=pair[key+'_sha256']:raise ValueError('selected ranked source changed or is outside original manifest')
            roots.append(path)
        a.left,a.right=roots
        rank_proof={'manifest_sha256':mh,'ranking_receipt_sha256':rh}
    elif a.manifest is not None or a.left is None or a.right is None or a.lo is None or a.hi is None:
        raise ValueError('supply left, right, from and to, or ranked-sources with its original manifest')
    if a.out.exists() or a.out.is_symlink() or not (0<=a.lo<a.hi<=1_000_000 and 12<=a.hi-a.lo+1<=112 and 12<=a.max_source_frames<=12000):
        raise ValueError('provide inclusive local reference bracket 12..112 frames, new report file, bounded sources')
    src,left,right=[x.resolve(strict=True) for x in (a.reference,a.left,a.right)]
    if not all(x.is_file() for x in (src,left,right)):raise ValueError('regular local media files required')
    sh=[fitmod.digest(x) for x in (src,left,right)]
    if len(set(sh))!=3:raise ValueError('reference and two sources must be distinct exact assets')
    cache={}
    reference_cache=None
    if rank_proof and memory is not None:
        rc=memory['reference']
        if rc['sha256']==sh[0] and rc['window']==[a.lo,a.hi]:
            reference_cache=rc;cache=memory['sources']
    shapes=[reference_cache['projection'] if reference_cache else projection(src)]
    for path,h in ((left,sh[1]),(right,sh[2])):
        shapes.append(cache[h]['projection'] if h in cache else projection(path))
    if shapes[1:]!=[shapes[0],shapes[0]]:raise ValueError('source geometry/color metadata differs; normalize explicit copies to same presentation')
    x,pts,q,fps,g=reference_cache['media'] if reference_cache else fitmod.media(src,a.lo,a.hi)
    def decoded(path,h):
        entry=cache.get(h)
        if entry is not None:
            if len(entry['media'][0])>a.max_source_frames:raise ValueError('retained source exceeds current max frame policy')
            return entry['media']
        return scan.decode(path,a.max_source_frames)
    xl,pl,ql,fl,gl=decoded(left,sh[1]);xr,pr,qr,fr,gr=decoded(right,sh[2])
    if gl!=g or gr!=g or fl!=fps or fr!=fps:raise ValueError('source rates/geometry conflict with the reference')
    k=3
    # Alignment assumes first/last three frames belong solely to their stated
    # source, with contiguous one-to-one display ordinal progression at same rate.
    al,ld=search_anchor(xl,x[:k]);br,rd=search_anchor(xr,x[-k:])
    base={'schema':'raven.known-plate-transition-fit/v1','source_sha256':sh[0],'left_sha256':sh[1],'right_sha256':sh[2],
          'window_inclusive':[a.lo,a.hi],'source_geometry':g,'cadence':str(fps),'time_base':str(q),'pts':pts,
          'anchor_frames_each':k,'left_anchor':ld,'right_anchor':rd,'incoming_clip_transition':None,
          'method':'aligned_actual_two_source_planes_gamma_yuv/v1',
          'limits':'Exact original local source clips and matching geometry/color/rate required. First and last three target frames must be unblended. Integer frame alignment only, no crop/retime/interpolation, no optical reconstruction of hidden original pixels, no audio.'}
    if rank_proof:base['original_source_ranking']=rank_proof
    if al is None or br is None:
        base.update(status='abstained',reasons=['ambiguous_or_weak_known_source_alignment'])
    else:
        ob=br-(len(x)-k);oa=al;v=fit_dynamic(x,xl,xr,oa,ob);base.update(v)
        base['source_alignment']={'left_source_frame_at_reference_frame_zero':oa-a.lo,'right_source_frame_at_reference_frame_zero':ob-a.lo}
        if 'best_mixed_relative_range' in base:
            lo,hi=base['best_mixed_relative_range'];base['best_mixed_source_range']=[a.lo+lo,a.lo+hi]
            base['best_mixed_pts_range']=[pts[lo],pts[hi]]
            # Render selection spans exactly this measured bracket. Outgoing and
            # incoming source clips each include their valid mixed-frame portions.
            if v['status']=='fitted':
                base['recommended_clip_ranges']={'left':[oa,oa+hi],'right':[ob+lo,ob+len(x)]}
                base['source_transition_ranges']={'left':[oa+lo,oa+hi],'right':[ob+lo,ob+hi]}
    if sh!=[fitmod.digest(x) for x in (src,left,right)]:raise ValueError('media changed while measuring')
    if rank_proof and (fitmod.digest(mp)!=rank_proof['manifest_sha256'] or fitmod.digest(rp)!=rank_proof['ranking_receipt_sha256']
            or any(fitmod.digest(allowed[k])!=h for k,h in bound.items())):
        raise ValueError('ranking receipt, manifest or candidate source changed while measuring')
    with a.out.open('x') as f:json.dump(base,f,indent=2);f.write('\n')
    print(json.dumps({k:base.get(k) for k in ('status','reasons','incoming_clip_transition','best_mixed_source_range','recommended_clip_ranges')}))
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,ZeroDivisionError,subprocess.SubprocessError) as e:sys.exit(f'fit-known-transition: {e}')
