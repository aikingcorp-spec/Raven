#!/usr/bin/env python3
"""Rank only an explicit local media manifest for the two clean ends of a transition.
No directory crawl, external lookup, upload, protected audio, automatic rendering or guessing.
"""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys

P=Path(__file__).resolve().with_name('fit-known-transition.py')
spec=importlib.util.spec_from_file_location('rav_known',P)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def choose(rows,role):
    choices=[]
    for v in rows:
        a=v.get(role)
        if a and a.get('rms_8bit') is not None:
            choices.append((float(a['rms_8bit']),v['sha256'],v['source'],a))
    choices.sort(key=lambda q:(q[0],q[1]))
    if not choices:return {'status':'abstained','reason':'no_compatible_matches','ranks':[]}
    ranks=[{'source':p,'sha256':sha,'anchor':a} for _,sha,p,a in choices]
    best,sha,src,a=choices[0]
    if a['state']!='unique_candidate':
        return {'status':'abstained','reason':'best_source_has_ambiguous_or_weak_time_alignment','ranks':ranks}
    if len(choices)>1 and choices[1][0]**2-best**2<=max(.015,.10*best**2):
        return {'status':'abstained','reason':'several_supplied_content_sources_nearly_equal','ranks':ranks}
    return {'status':'candidate_selected','source':src,'source_sha256':sha,'ranks':ranks}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('reference',type=Path)
    p.add_argument('--manifest',type=Path,required=True,help='JSON array of 2–16 explicit paths relative to the manifest parent')
    p.add_argument('--from',dest='lo',type=int,required=True);p.add_argument('--to',dest='hi',type=int,required=True)
    p.add_argument('--out',type=Path,required=True);p.add_argument('--max-source-frames',type=int,default=4096)
    p.add_argument('--max-total-frames',type=int,default=32768)
    p.add_argument('--fit-out',type=Path,help='Also fit the uniquely selected pair in this process, retaining only bounded memory thumbnails; no disk cache.')
    p.add_argument('--max-reuse-mib',type=int,default=64,help='Thumbnail reuse allowance (0..128 MiB). 0 forces fresh decode for the selected pair.')
    a=p.parse_args()
    if (not 0<=a.lo<a.hi<=1_000_000 or not 12<=a.hi-a.lo+1<=112 or not 12<=a.max_source_frames<=12000
        or not a.max_source_frames<=a.max_total_frames<=96000 or a.out.exists() or a.out.is_symlink()):
        raise ValueError('invalid bracket/frame budget or existing report')
    if not 0<=a.max_reuse_mib<=128:raise ValueError('reuse cap must be 0..128 MiB')
    if a.fit_out is not None and (a.fit_out.exists() or a.fit_out.is_symlink() or a.fit_out.resolve()==a.out.resolve()):raise ValueError('fit output must be a distinct new file')
    ref=a.reference.resolve(strict=True);mp=a.manifest.resolve(strict=True);base=mp.parent
    if not ref.is_file() or not mp.is_file() or mp.stat().st_size>65536:raise ValueError('invalid local reference/manifest')
    manifest=json.loads(mp.read_bytes());mf=m.fitmod.digest(mp)
    if not isinstance(manifest,list) or not 2<=len(manifest)<=16:raise ValueError('explicit manifest must contain 2..16 media paths')
    files=[]
    for item in manifest:
        if not isinstance(item,str) or not item or '\x00' in item:raise ValueError('invalid manifest filename')
        rel=Path(item)
        if rel.is_absolute() or rel.drive or '..' in rel.parts:raise ValueError('manifest source outside project')
        f=(base/rel).resolve(strict=True)
        if not f.is_file() or not f.is_relative_to(base) or f==ref:raise ValueError('manifest must contain only separate media under its directory')
        files.append((f,f.relative_to(base).as_posix()))
    refstamp=m.fitmod.digest(ref);geom=m.projection(ref)
    q,pts,tb,rate,g=m.fitmod.media(ref,a.lo,a.hi);used=0;charged=0;results=[];seen={};fingerprints={}
    best_roles={};memory_sources={};reuse_cap=a.max_reuse_mib*1024**2
    for f,label in files:
        h=m.fitmod.digest(f);fingerprints[f]=h
        if h in seen:
            results[seen[h]].setdefault('identical_byte_aliases',[]).append(label);continue
        seen[h]=len(results);row={'source':label,'sha256':h}
        if h==refstamp:raise ValueError('manifest includes exact flattened reference bytes')
        attempt=0
        try:
            projection=m.projection(f)
            if projection!=geom:raise ValueError('different coded geometry, display transform or color metadata')
            allowance=min(a.max_source_frames,a.max_total_frames-charged-1)
            if allowance<12:raise RuntimeError('total frame budget exhausted; split manifest, no selection asserted')
            attempt=allowance+1
            frames,pts0,tb0,fps0,g0=m.scan.decode(f,allowance)
            attempt=len(frames);used+=attempt
            if fps0!=rate or g0!=g:raise ValueError('different cadence/geometry; explicit normalization required')
        except (OSError,ValueError,subprocess.SubprocessError) as e:
            charged+=attempt
            # A skipped compatible source (e.g. corrupt/too long) must prevent
            # final claimed selection; a clearly incompatible display is separately safe.
            msg=str(e)
            row['status']='incompatible' if msg.startswith('different ') else 'unexamined'
            row['reason']=msg;results.append(row);continue
        charged+=attempt;row.update(status='ranked',frames_decoded=len(frames))
        _,row['left_anchor']=m.search_anchor(frames,q[:3]);_,row['right_anchor']=m.search_anchor(frames,q[-3:])
        results.append(row)
        # Retain at most the current best left and right original thumbnails
        # for this exact reference bracket. No other candidate pixels persist.
        if a.fit_out is not None and reuse_cap:
            for role in ('left_anchor','right_anchor'):
                val=row[role].get('rms_8bit')
                if val is not None and ((role not in best_roles) or (val,h)<best_roles[role]):
                    best_roles[role]=(val,h)
            winners={k[1] for k in best_roles.values()}
            memory_sources={h0:v for h0,v in memory_sources.items() if h0 in winners}
            charge=len(frames)*(len(frames[0])+96)
            if h in winners and sum(v['charge'] for v in memory_sources.values())+charge<=reuse_cap:
                memory_sources[h]={'projection':projection,'media':(frames,pts0,tb0,fps0,g0),'charge':charge}
        del frames,pts0
    if any(m.fitmod.digest(f)!=h for f,h in fingerprints.items()) or m.fitmod.digest(mp)!=mf or m.fitmod.digest(ref)!=refstamp:
        raise ValueError('input changed while ranking')
    left=choose(results,'left_anchor');right=choose(results,'right_anchor')
    reasons=[]
    if any(x['status']=='unexamined' for x in results):reasons.append('at_least_one_potential_source_not_examined')
    if left['status']!='candidate_selected' or right['status']!='candidate_selected':reasons.append('missing_unique_source_match')
    if left.get('source_sha256') is not None and left.get('source_sha256')==right.get('source_sha256'):reasons.append('same_source_best_for_both_ends; separate two-source fitter does_not_support_this_case')
    report={'schema':'raven.known-source-ranking/v1','reference_sha256':refstamp,'manifest_sha256':mf,'window_inclusive':[a.lo,a.hi],
            'cadence':str(rate),'source_geometry':g,'successfully_decoded_source_frames':used,'conservative_frame_budget_charge':charged,'max_total_frames':a.max_total_frames,
            'status':'abstained' if reasons else 'pair_candidate_selected','reasons':reasons,'candidate_reports':results,
            'left':left,'right':right,'selected_pair':None if reasons else {'left':left['source'],'right':right['source'],
                'left_sha256':left['source_sha256'],'right_sha256':right['source_sha256']},
            'limits':'Only user-listed local source clips, exact same geometry/rate/color, first/last three pure frames. Source ranking alone does not prove a valid transition; run fit-known-transition and check residual first. Unexamined sources and near-identical alternatives inhibit automatic selection.'}
    with a.out.open('x') as f:json.dump(report,f,indent=2);f.write('\n')
    print(json.dumps({'status':report['status'],'reasons':reasons,'selected_pair':report['selected_pair'],'successfully_decoded_frames':used,'budget_charge':charged}))
    if a.fit_out is not None:
        if report['selected_pair'] is None:
            print(json.dumps({'fit_status':'not_run','reason':'no uniquely selected source pair'}));return
        chosen={report['selected_pair'][k+'_sha256'] for k in ('left','right')}
        retained={h:v for h,v in memory_sources.items() if h in chosen}
        # Reference bracket is small (112 frames maximum) and already verified.
        cache={'reference':{'sha256':refstamp,'window':[a.lo,a.hi],'projection':geom,'media':(q,pts,tb,rate,g)},
               'sources':retained}
        m.fit_parsed(argparse.Namespace(reference=ref,left=None,right=None,ranked_sources=a.out,manifest=mp,
                    lo=None,hi=None,out=a.fit_out,max_source_frames=a.max_source_frames),memory=cache)
        print(json.dumps({'reuse':'same_process_only','retained_source_assets':len(retained),
                          'retained_source_thumbnail_bytes_bound':sum(v['charge'] for v in retained.values()),
                          'persistent_thumbnail_files':0}))
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,RuntimeError,ZeroDivisionError,subprocess.SubprocessError) as e:sys.exit(f'rank-known-sources: {e}')
