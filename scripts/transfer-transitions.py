#!/usr/bin/env python3
"""Transfer measured transitions to new local clips without inventing unmeasured transitions.
Use --end to explicitly limit an inspected reference prefix. Exposure is always muted; if
new assets have audio the caller must acknowledge --allow-mute. No implicit network, conversion or render.
"""
import argparse
from fractions import Fraction
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1<<20),b''):h.update(b)
    return h.hexdigest()


def small(p):
    if not p.is_file() or p.stat().st_size>2<<20:raise ValueError('local JSON smaller than 2 MiB required')
    b=p.read_bytes()
    return json.loads(b),hashlib.sha256(b).hexdigest()


def integer(x):return type(x) is int and 0<=x<=1_000_000


def sources(p,base):
    j,h=small(p)
    if not isinstance(j,list) or not 1<=len(j)<=512:raise ValueError('supply an ordered JSON array of 1..512 target clips')
    out=[]
    for v in j:
        if not isinstance(v,dict) or set(v)!={'source','in'} or not isinstance(v['source'],str) or not integer(v['in']):
            raise ValueError('target asset entries have exactly a nonnegative in-frame and a project-relative source')
        rel=Path(v['source'])
        if rel.is_absolute() or rel.drive or '..' in rel.parts:raise ValueError('target must be inside the plan project')
        phys=(base/rel).resolve(strict=True)
        if not phys.is_file() or not phys.is_relative_to(base):raise ValueError('target must be a regular file inside the plan project')
        out.append({'source':phys.relative_to(base).as_posix(),'in':v['in']})
    return out,h


def parse_reports(reports,stamp,start,end):
    got=[]; skipped=[]; seen=set(); stamps=[]; used=[]; provenance={}
    rub={'dissolve','wipe-ltr','wipe-rtl','wipe-ttb','wipe-btt'}
    if not 1<=len(reports)<=512:raise ValueError('1..512 bound fit reports required')
    for i,p in enumerate(reports):
        j,h=small(p)
        if h in seen:raise ValueError('duplicate receipt')
        seen.add(h);stamps.append(h)
        kind=j.get('schema')
        if kind not in ('raven.transition-fit/v1','raven.known-plate-transition-fit/v1') or j.get('source_sha256')!=stamp:
            raise ValueError('wrong report kind or reference SHA')
        provenance[h]={'fit_schema':kind}
        if kind=='raven.known-plate-transition-fit/v1':
            for k in ('left_sha256','right_sha256'):
                v=j.get(k)
                if not isinstance(v,str) or len(v)!=64 or any(ch not in '0123456789abcdef' for ch in v):raise ValueError('missing clean-source hash')
                provenance[h][k]=v
        win=j.get('window_inclusive');status=j.get('status')
        if not isinstance(win,list) or len(win)!=2 or not all(integer(x) for x in win) or win[1]<win[0] or status not in ('abstained','fitted'):
            raise ValueError('invalid fit window or status')
        if status=='abstained':
            if max(win[0],start)<=min(win[1],end-1):
                raise ValueError(f'abstained bracket {win} intersects target [{start},{end}); no plan exported')
            skipped.append({'report_sha256':h,'window_inclusive':win,'status':status,'reasons':j.get('reasons',[])});continue
        m=j.get('incoming_clip_transition');t=j.get('best_mixed_source_range')
        if (not isinstance(m,dict) or set(m)!={'type','ease','frames'} or m.get('type') not in rub
                or m.get('ease') not in ('linear','smoothstep') or not integer(m['frames']) or not 1<=m['frames']<=240
                or not isinstance(t,list) or len(t)!=2 or not all(integer(x) for x in t)
                or t[1]-t[0]!=m['frames'] or t[0]<win[0] or t[1]>win[1]+1):
            raise ValueError('invalid fitted span or incoming effect')
        if t[1]<=start or t[0]>=end:
            skipped.append({'report_sha256':h,'window_inclusive':win,'status':status});continue
        if t[0]<start or t[1]>end:raise ValueError('a fitted transition crosses the selection boundary; choose a different range')
        rate=Fraction(j['cadence'])
        if not 0<rate<=240:raise ValueError('invalid fit cadence')
        got.append((t[0],t[1],m,rate,i,h))
    got.sort(key=lambda z:z[0])
    if not got:raise ValueError('no fitted transition inside selected timeline')
    for i,k in enumerate(got):
        if k[3]!=got[0][3] or (i and k[0]<got[i-1][1]):raise ValueError('overlapping effects or conflicting source frame rates')
        used.append({'report_sha256':k[5],'mixed_reference_range':[k[0],k[1]],'incoming':k[2],**provenance[k[5]]})
    return got,used,skipped,stamps


def probe_asset(p,needed,rate,allow_mute):
    # Count frames and obtain their actual timestamps instead of silently trusting
    # an approximate metadata duration. Bound decoding by wall time; cap output by
    # scanning only through the needed number of packets (including B-frame slack).
    # Native compose validates again on actual read, which protects against changes.
    opts=['ffprobe','-v','error','-protocol_whitelist','file','-format_whitelist',
          'mov,matroska,webm,avi,ogg,mpeg,mpegts,nut,yuv4mpegpipe']
    out=subprocess.check_output([*opts,'-show_streams','-of','json',str(p)],timeout=90)
    ss=json.loads(out)['streams'];video=[x for x in ss if x.get('codec_type')=='video' and not x.get('disposition',{}).get('attached_pic')]
    audio=any(x.get('codec_type')=='audio' for x in ss)
    if audio and not allow_mute:raise ValueError(f'{p.name}: media has audio; explicitly permit --allow-mute')
    if len(video)!=1:raise ValueError(f'{p.name}: expected one video stream')
    s=video[0];w=int(s['width']);h=int(s['height'])
    if (s['pix_fmt']!='yuv420p' or min(w,h)<2 or w%2 or h%2 or
            s.get('color_transfer') in ('smpte2084','arib-std-b67') or
            any('displaymatrix' in side for side in s.get('side_data_list',[]))):
        raise ValueError(f'{p.name}: expected compatible even SDR yuv420p, display identity')
    if Fraction(s.get('r_frame_rate','0/1'))!=rate:raise ValueError(f'{p.name}: target and reference rates differ; explicitly retime a copy')
    if s.get('nb_frames','N/A')!='N/A' and int(s['nb_frames'])<needed:raise ValueError(f'{p.name}: not enough frames for requested range')
    # Bound packet metadata and keep only the needed prefix of decoded timestamps.
    # Native compositor validates the actual stream again when rendering.
    verify_clock(p,s['index'],0,needed,Fraction(s['time_base']),rate,opts)
    return (w,h,s.get('sample_aspect_ratio','1:1'),s.get('color_range'),s.get('color_space'),s.get('color_transfer'),
            s.get('color_primaries')),audio


def verify_clock(p,index,start,needed,tb,rate,opts):
    if needed>100000:raise ValueError('verification caps each required input prefix at 100000 frames')
    arr=subprocess.check_output([*opts,'-select_streams',str(index),'-read_intervals',f'%+#{needed+64}',
                                 '-show_entries','frame=best_effort_timestamp','-of','csv=p=0',str(p)],timeout=90)
    ts=[]
    for line in arr.decode().splitlines():
        tok=line.split(',',1)[0].strip()
        if tok:
            try:ts.append(int(tok))
            except ValueError:raise ValueError(f'{p.name}: missing target timestamp')
        if len(ts)>=needed:break
    if len(ts)!=needed or not ts:raise ValueError(f'{p.name}: could not verify {needed} video frames')
    ts=ts[start:];delta=1/rate/tb
    if any((i and ts[i]<=ts[i-1]) or abs(Fraction(pts-ts[0])-i*delta)>1 for i,pts in enumerate(ts)):
        raise ValueError(f'{p.name}: nonuniform/invalid target PTS; normalize a copy first')


def reference_clock(p,start,end,rate):
    opts=['ffprobe','-v','error','-protocol_whitelist','file','-format_whitelist',
          'mov,matroska,webm,avi,ogg,mpeg,mpegts,nut,yuv4mpegpipe']
    ss=json.loads(subprocess.check_output([*opts,'-show_streams','-of','json',str(p)],timeout=90))['streams']
    streams=[x for x in ss if x.get('codec_type')=='video' and not x.get('disposition',{}).get('attached_pic')]
    if len(streams)!=1:raise ValueError('one reference video stream required')
    s=streams[0]
    if Fraction(s.get('r_frame_rate','0/1'))!=rate:raise ValueError('reference rate mismatches fitted receipts')
    if s.get('nb_frames','N/A')!='N/A' and int(s['nb_frames'])<end:raise ValueError('selected reference range extends beyond EOF')
    verify_clock(p,s['index'],start,end,Fraction(s['time_base']),rate,opts)


def main():
    q=argparse.ArgumentParser(description=__doc__);q.add_argument('reference',type=Path)
    q.add_argument('new_targets',type=Path,help='ordered [{source,in}, ...] paths relative to output plan directory')
    q.add_argument('new_plan',type=Path);q.add_argument('--fit',action='append',type=Path,required=True)
    q.add_argument('--start',type=int,default=0);q.add_argument('--end',type=int,required=True,help='exclusive frame on reference clock')
    q.add_argument('--allow-mute',action='store_true');q.add_argument('--rav',default='rav');a=q.parse_args()
    if not integer(a.start) or not integer(a.end) or a.end<=a.start:raise ValueError('invalid selected reference range')
    src=a.reference.resolve(strict=True);base=a.new_plan.parent.resolve(strict=True)
    plan=base/a.new_plan.name;receipt=plan.with_name(plan.name+'.transfer.json')
    if not src.is_file() or not base.is_dir() or any(p.exists() or p.is_symlink() for p in (plan,receipt)):
        raise ValueError('reference must be a local file, and plan/receipt must both be new')
    binary=shutil.which(a.rav)
    if not binary:raise ValueError('installed rav not found')
    stamp=digest(src);got,used,skip,hashes=parse_reports(a.fit,stamp,a.start,a.end)
    compile_from_events(a,src,base,plan,receipt,binary,stamp,got,used,skip,hashes,rate=got[0][3])


def compile_from_events(a,src,base,plan,receipt,binary,stamp,got,used,skip,hashes,*,rate,review=None):
    """Common source-verified encoder-plan path; hard event=(frame,frame,None,rate,...)."""
    reference_clock(src,a.start,a.end,rate)
    targets,tmph=sources(a.new_targets,base)
    if len(targets)!=len(got)+1:raise ValueError('need one target per plateau (fitted effect count + one)')
    left=[a.start]+[x[0] for x in got];right=[x[1] for x in got]+[a.end]
    clips=[];files={}
    for i,v in enumerate(targets):
        clip={**v,'out':v['in']+right[i]-left[i]}
        if i and got[i-1][2] is not None:clip['transition']=got[i-1][2]
        clips.append(clip);files[v['source']]=max(files.get(v['source'],0),clip['out'])
    fingerprints={};geom=None
    for path,needed in files.items():
        fp=base/path;ch=digest(fp);g,audio=probe_asset(fp,needed,rate,a.allow_mute)
        if geom is not None and g!=geom:raise ValueError('native transition plates differ in geometry, SAR or color metadata')
        geom=g
        fingerprints[path]={'sha256':ch,'verified_frames_through':needed,'audio_stream_present':audio}
    planj={'schema':'raven.edit/v1','fps':float(rate),'audio':'mute','clips':clips,'layers':[]}
    bits=(json.dumps(planj,indent=2)+'\n').encode()
    fd,tmp=tempfile.mkstemp(dir=base,suffix='.validate.json')
    try:
        with os.fdopen(fd,'wb') as f:f.write(bits)
        subprocess.run([binary,'validate',tmp],check=True,timeout=60,stdout=subprocess.DEVNULL)
    finally:Path(tmp).unlink(missing_ok=True)
    if digest(src)!=stamp or any(digest(base/p)!=info['sha256'] for p,info in fingerprints.items()):
        raise ValueError('source or target changed during validation')
    proof={'schema':'raven.transition-transfer/v1','reference_sha256':stamp,'selected_reference_range':[a.start,a.end],
           'targets_spec_sha256':tmph,'all_supplied_fit_sha256':hashes,'admitted_effects':used,
           'excluded_outside_selection':skip,'targets':fingerprints,'output_frames':a.end-a.start,
           'native_binary_sha256':digest(Path(binary)),'plan_sha256':hashlib.sha256(bits).hexdigest(),
           'scope':'Supplied measurement brackets only. No automatic discovery, no transfer of original pixels/audio, no assertion about unsupplied events.'}
    if review is not None:proof['unified_visual_review']=review;proof['scope']='Submitted full-scan evidence and explicit reviewer decisions; not proof of all edit events.'
    created=[]
    try:
        with receipt.open('x') as f:created.append(receipt);json.dump(proof,f,indent=2);f.write('\n')
        with plan.open('xb') as f:created.append(plan);f.write(bits)
    except BaseException:
        for f in created:f.unlink(missing_ok=True)
        raise
    print(f'{len(got)} measured effects → {len(clips)} editable clips; {a.end-a.start} frames, audio muted. {receipt.name}')


if __name__=='__main__':
    try:main()
    except (OSError,ValueError,TypeError,KeyError,ZeroDivisionError,subprocess.SubprocessError) as e:
        sys.exit(f'transfer-transitions: {e}')
