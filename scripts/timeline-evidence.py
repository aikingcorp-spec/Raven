#!/usr/bin/env python3
"""Join real native cuts, full-clip gradual transition fits and source-derived visual evidence.

scan REF NEW_DIR --rav PATH
resolve REF INDEX DECISIONS NEW_RESOLUTION.json
plan REF INDEX DECISIONS TARGETS NEW_PLAN --end N --rav PATH
"""
import argparse
from fractions import Fraction
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def helper(name):
    path=Path(__file__).resolve().with_name(name+'.py')
    spec=importlib.util.spec_from_file_location('raven_'+name.replace('-','_'),path)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    return mod


export=helper('transfer-transitions');picture=helper('timeline-proof-images')
digest=export.digest
def dump(p,j):p.write_text(json.dumps(j,indent=2)+'\n',encoding='utf-8')


def atomize(nat,sc):
    atoms=[]
    for i,c in enumerate(sc['candidates'],1):
        f=c['status']=='fitted';lo,hi=c['best_mixed_source_range'] if f else c['core']
        atoms.append({'id':f'T{i:03d}', 'kind':'fitted_transition' if f else 'unknown_motion',
             'range':[lo,hi],'window':c['window'],'incoming_clip_transition':c['incoming_clip_transition'],
             'fit_report':'gradual/'+c['fit_report'],'reasons':c['reasons']})
    points={}
    def add(f,kind,evidence):
        if 0<f<nat['frames']:points.setdefault(f,[]).append({'kind':kind,**evidence})
    for c in nat['cuts']:add(c['frame'],'native_hard',{'signal':c.get('signal')})
    for c in nat.get('review_candidates',[]):add(c['frame'],'native_weak',{'signal':c.get('kind')})
    for c in nat.get('non_cuts',[]):
        if 'return_frame' in c:
            add(c['frame'],'transient_enter',{'paired':c['return_frame']});add(c['return_frame'],'transient_exit',{'paired':c['frame']})
    for k,(f,proof) in enumerate(sorted(points.items()),1):
        hard=any(e['kind']=='native_hard' for e in proof)
        atoms.append({'id':f'C{k:03d}','kind':'hard_cut_candidate' if hard else 'weak_cut_candidate',
                      'range':[f,f],'window':[max(0,f-4),min(nat['frames']-1,f+4)],'signals':proof})
    return atoms


def arrange(atoms,n):
    spans=[];points=[]
    for a in atoms:
        if a['range'][0]==a['range'][1]:points.append(a)
        else:spans.append({'atoms':[a],'lo':a['range'][0],'hi':a['range'][1],'fit':a['kind']=='fitted_transition'})
    # Uncertain neighboring bursts may be the out-and-back halves of one move.
    # Group the evidence, not the truth: multiple proposed edits retain distinct IDs.
    grouped=[]
    for a in sorted(spans,key=lambda z:(z['lo'],z['hi'])):
        if grouped:
            p=grouped[-1]
            gap=a['lo']-p['hi']
            if ((not p['fit'] and not a['fit'] and gap<=6 and max(p['hi'],a['hi'])-p['lo']<=90)
                    or (gap<0 and max(p['hi'],a['hi'])-p['lo']<=112)):
                p['atoms']+=a['atoms'];p['hi']=max(p['hi'],a['hi']);p['fit']|=a['fit'];continue
        grouped.append(a)
    for a in points:
        f=a['range'][0]
        choices=[g for g in grouped if g['lo']-1<=f<=g['hi']+1]
        if choices:
            group=min(choices,key=lambda x:abs((x['lo']+x['hi'])/2-f));group['atoms'].append(a);continue
        # Neighboring hard candidates may come from a two-frame insert. Keep both.
        cand=[g for g in grouped if not g['fit'] and all(z['range'][0]==z['range'][1] for z in g['atoms'])
              and 0<=f-g['hi']<=4]
        if cand:cand[-1]['atoms'].append(a);cand[-1]['hi']=max(cand[-1]['hi'],f);continue
        grouped.append({'atoms':[a],'lo':f,'hi':f,'fit':False})
    result=[]
    for i,g in enumerate(sorted(grouped,key=lambda x:x['lo']),1):
        lo,hi=g['lo'],g['hi'];aa=g['atoms'];rng=[min(a['window'][0] for a in aa),max(a['window'][1] for a in aa)]
        pnts=[a['range'][0] for a in aa if a['range'][0]==a['range'][1]]
        # Center and predecessor for discrete edits, real temporal samples through
        # potential effects. On long/busy groups also expose the unabridged interval.
        anchors=[max(0,lo-4),min(n-1,hi+4),lo,min(n-1,hi)]
        critical=sorted(set(f for pt in pnts for f in [max(0,pt-1),pt]))
        temporal=sorted(set(min(n-1,max(0,round(lo+(hi-lo)*t))) for t in (0,.17,.33,.5,.67,.83,1)))
        extra=[]
        if len(critical)>8:
            # A broad candidate can hide several hard-looking boundaries. Never
            # discard a predecessor/successor merely to fit a single montage.
            # A second sheet receives explicit pairs and retains global indices.
            base=f'group-{i:03d}-cuts'
            for k in range(0,len(critical),12):
                extra.append({'picture':f'{base}-{k//12+1:02d}.png','sampled_frames':critical[k:k+12]})
            ids=sorted(set(anchors+temporal))
        else:
            ids=sorted(set(critical+anchors))
            while len(ids)<12:
                remaining=[f for f in temporal if f not in ids]
                if not remaining:break
                f=max(remaining,key=lambda q:(min(abs(q-u) for u in ids),-q));ids.append(f);ids.sort()
        result.append({'group':f'G{i:03d}','candidate_range':[lo,hi],'review_window_inclusive':rng,
                       'evidence':aa,'picture':f'group-{i:03d}.png','sampled_frames':ids,'additional_pictures':extra})
    return result


def scan(a):
    src=a.reference.resolve(strict=True);dest=a.new_directory.resolve()
    if not src.is_file() or a.new_directory.is_symlink() or dest.exists() or not dest.parent.is_dir():raise ValueError('new directory required')
    rv=shutil.which(a.rav)
    if not rv:raise ValueError('installed rav not found')
    stamp=digest(src);tmp=Path(tempfile.mkdtemp(prefix='.rv-timeline-',dir=dest.parent))
    try:
        subprocess.run([sys.executable,str(Path(__file__).with_name('propose-transitions.py')),str(src),str(tmp/'gradual'),
            '--max-frames',str(a.max_frames),'--max-windows',str(a.max_windows),'--skip-ppm'],check=True,timeout=700,stdout=subprocess.DEVNULL)
        subprocess.run([rv,'inspect',str(src),str(tmp/'native.json')],check=True,timeout=240,stdout=subprocess.DEVNULL)
        native=json.loads((tmp/'native.json').read_text());gs=tmp/'gradual/index.json';sc=json.loads(gs.read_text())
        if (sc.get('source_sha256')!=stamp or native.get('schema')!='rav.inspect.v1' or native['frames']!=sc['frames_read']
            or [native['width'],native['height']]!=sc['source_geometry']
            or sc.get('clock_proof',{}).get('strictly_increasing_pts') is not True
            or not 0<=sc.get('clock_proof',{}).get('max_deviation_from_nominal_ticks',float('inf'))<=1
            or Fraction(native['fps']['num'],native['fps']['den'])!=Fraction(sc['cadence'])):
            raise ValueError('source/native/gradual clip geometry or frame clocks disagree')
        groups=arrange(atomize(native,sc),native['frames'])
        if len(groups)>128:raise ValueError('visual-review budget exceeded; explicitly split input')
        proofs=[x for g in groups for x in [g,*g['additional_pictures']]]
        sheets=picture.make(src,tmp,[(x['picture'],x['sampled_frames']) for x in proofs],sc['source_geometry'],
                            native['video_stream_index'],a.proof_edge)
        for x in proofs:x['picture_sha256']=digest(tmp/x['picture'])
        if digest(src)!=stamp:raise ValueError('source changed')
        index={'schema':'raven.timeline-evidence/v2','unresolved_boundary_guard_frames':a.guard_frames,'source_sha256':stamp,'frames':native['frames'],
               'cadence':sc['cadence'],'native_clock_non_uniform_intervals':native.get('clock',{}).get('non_uniform_intervals'),
               'nominal_cadence_verified_from_all_decoded_ffmpeg_pts':sc['clock_proof'],
               'native_report_sha256':digest(tmp/'native.json'),'gradual_report_sha256':digest(gs),
               'native_binary_sha256':digest(Path(rv)),'source_geometry':sc['source_geometry'],
               'group_count':len(groups),'picture_count':len(proofs),'picture_cell_geometry':sheets,'groups':groups,
               'limits':'All frames decoded. Native suggestions and gradual fits have different failure modes and can disagree. Hard-looking frames inside a dissolve remain in the same review group. Groups are not ground truth and do not prove every edit was nominated. An unresolved bracket uses extra guard frames by default but still does not bound the true effect. Review original picture, especially at uncertain boundaries. Alpha/audio/semantic layer identity not inferred.'}
        dump(tmp/'index.json',index);idxhash=digest(tmp/'index.json')
        dump(tmp/'decisions-template.json',{'schema':'raven.timeline-decisions/v1','index_sha256':idxhash,'groups':[
             {'group':g['group'],'decision':'unreviewed','keep':[],'block':[],'observation':''} for g in groups]})
        (tmp/'REVIEW.txt').write_text('Open each group-NNN.png; read cells left-to-right then top-to-bottom at index.sampled_frames. '
           'Read additional_pictures where present: exact before/after pairs for every hard-looking point, preserved. Consult original playback for ambiguous movement. Fill a COPY of decisions-template.json. For decision keep, list any well-supported event IDs. '
           'T with incoming effect is selectable; C is a possible hard cut, not automatically an edit. Unknown T has no transferable effect. '
           'Use no_edit for motion within a shot, unsupported for an observed nonrepresentable editorial transition and uncertain if unclear. '
           'Groups sometimes contain multiple real events. Use mixed with both keep and block lists of evidence IDs if some are valid edits and others remain unresolved. Retaining/blocking chosen IDs explicitly rejects all other competing candidates. Honest unsupported/uncertain blocks render over that group (mixed blocks only listed evidence brackets).\n')
        if dest.exists():raise ValueError('destination appeared')
        os.rename(tmp,dest)
    finally:
        if tmp.exists():shutil.rmtree(tmp)
    print(json.dumps({'decoded':native['frames'],'native_hard':len(native['cuts']),'gradual_candidates':sc['candidate_count'],
                      'review_groups':len(groups),'fitted_graduals':sum(c['status']=='fitted' for c in sc['candidates'])}))


def adjudicate(src,index_path,dec_path):
    index,ih=export.small(index_path);dec,dh=export.small(dec_path);h=digest(src)
    if index.get('schema') not in ('raven.timeline-evidence/v1','raven.timeline-evidence/v2') or index['source_sha256']!=h:raise ValueError('index source SHA mismatch')
    guard=index.get('unresolved_boundary_guard_frames') if index['schema'].endswith('/v2') else 0
    if type(guard) is not int or not 0<=guard<=96:raise ValueError('invalid guard policy in review index')
    if dec.get('schema')!='raven.timeline-decisions/v1' or dec['index_sha256']!=ih:raise ValueError('decisions do not bind this evidence index')
    byid={g['group']:g for g in index['groups']};rows=dec.get('groups');n=index['frames']
    if len(byid)!=len(index['groups']) or not isinstance(rows,list) or len(rows)!=len(byid):raise ValueError('every review group needs one decision')
    used=[];block=[];audit=[];seen=set()
    for r in rows:
        gid=r['group'];d=r['decision'];keep=r.get('keep');note=r['observation']
        if gid not in byid or gid in seen:raise ValueError('foreign/duplicate review group')
        seen.add(gid);g=byid[gid];atoms={x['id']:x for x in g['evidence']}
        unresolved=r.get('block',[])
        if len(atoms)!=len(g['evidence']):raise ValueError('duplicate evidence ID in group')
        if d not in ('keep','no_edit','unsupported','uncertain','mixed') or not isinstance(note,str) or not note.strip() or len(note)>1200:
            raise ValueError('every group needs a concrete observation and final disposition')
        if (not isinstance(keep,list) or len(keep)!=len(set(keep)) or any(x not in atoms for x in keep)
                or (d in ('keep','mixed'))!=bool(keep)
                or not isinstance(unresolved,list) or len(unresolved)!=len(set(unresolved)) or any(x not in atoms for x in unresolved)
                or (d=='mixed')!=bool(unresolved) or set(keep)&set(unresolved)):
            raise ValueError('invalid accepted/unresolved IDs; mixed requires disjoint nonempty keep/block lists')
        if d in ('unsupported','uncertain'):
            lo,hi=g['review_window_inclusive'];block.append({'group':gid,'range':[lo,hi+1],'decision':d,'observation':note})
        elif d=='mixed':
            for k in unresolved:
                lo,hi=atoms[k]['window'];block.append({'group':gid,'evidence_id':k,'range':[lo,hi+1],
                                                        'decision':'unresolved_atom_in_mixed_group','observation':note})
        for k in keep:
            a=atoms[k];t=a['kind'];lo,hi=a['range']
            if t not in ('fitted_transition','hard_cut_candidate','weak_cut_candidate'):raise ValueError('unknown motion has no editable primitive')
            effect=a.get('incoming_clip_transition') if t=='fitted_transition' else None
            if not (export.integer(lo) and export.integer(hi) and 0<=lo<=hi<=n):raise ValueError('invalid claimed event range')
            if effect is not None:
                if (effect.get('type') not in ('dissolve','wipe-ltr','wipe-rtl','wipe-ttb','wipe-btt') or
                    effect.get('ease') not in ('linear','smoothstep') or type(effect.get('frames')) is not int or
                    not 1<=hi-lo<=240 or effect['frames']!=hi-lo):raise ValueError('unverified incoming effect')
            elif lo!=hi:raise ValueError('invalid hard-cut geometry')
            used.append({'id':k,'group':gid,'kind':'transition' if effect else 'hard_cut',
                         'range':[lo,hi],'incoming_clip_transition':effect})
        audit.append({'group':gid,'decision':d,'kept':keep,'blocked_ids':unresolved,
                      'rejected_not_selected':[k for k in atoms if k not in keep and k not in unresolved] if d in ('keep','no_edit','mixed') else [],
                      'observation':note})
    used.sort(key=lambda e:(e['range'][0],e['range'][1]))
    for a,b in zip(used,used[1:]):
        # A hard cut exactly on either mixed boundary is not a second independent
        # change without additional supported composition semantics.
        if b['range'][0]<=a['range'][1]:raise ValueError('accepted events overlap or touch; choose a coherent reading')
    for item in block:
        item['candidate_bracket_range']=item['range']
        lo,hi=item['range'];item['range']=[max(0,lo-guard),min(n,hi+guard)]
    return {'schema':'raven.adjudicated-timeline/v2' if index['schema'].endswith('/v2') else 'raven.adjudicated-timeline/v1',
            'source_sha256':h,'index_sha256':ih,'decisions_sha256':dh,'unresolved_boundary_guard_frames':guard,
            'frames':n,'cadence':index['cadence'],'events':used,'blocked':block,'audit':audit,
            'limits':'Potentially missed events and true transition extent outside proposed groups/guards remain unknown. Examine output and original playback before making a partial release.'}


def main():
    p=argparse.ArgumentParser(description=__doc__);subs=p.add_subparsers(dest='command',required=True)
    sc=subs.add_parser('scan');sc.add_argument('reference',type=Path);sc.add_argument('new_directory',type=Path)
    sc.add_argument('--rav',default='rav');sc.add_argument('--max-frames',type=int,default=4096)
    sc.add_argument('--max-windows',type=int,default=32);sc.add_argument('--proof-edge',type=int,default=192)
    sc.add_argument('--guard-frames',type=int,default=8,help='Conservative extra frames blocked around each unresolved bracket (0..96)')
    for cmd in ('resolve','plan'):
        q=subs.add_parser(cmd);q.add_argument('reference',type=Path);q.add_argument('index',type=Path);q.add_argument('decisions',type=Path)
        if cmd=='resolve':q.add_argument('new_resolution',type=Path)
        else:
            q.add_argument('new_targets',type=Path);q.add_argument('new_plan',type=Path);q.add_argument('--start',type=int,default=0)
            q.add_argument('--end',type=int,required=True);q.add_argument('--extra-guard-frames',type=int,default=0,help='Further expand unresolved guard; cannot shrink frozen policy.');q.add_argument('--allow-mute',action='store_true');q.add_argument('--rav',default='rav')
    a=p.parse_args()
    if a.command=='scan':
        if not 0<=a.guard_frames<=96:raise ValueError('guard must be 0..96 frames')
        scan(a);return
    src=a.reference.resolve(strict=True);resolution=adjudicate(src,a.index,a.decisions)
    if a.command=='resolve':
        with a.new_resolution.open('x') as f:json.dump(resolution,f,indent=2);f.write('\n')
        print(json.dumps({'accepted':len(resolution['events']),'blocked':len(resolution['blocked'])}));return
    if not export.integer(a.start) or not export.integer(a.end) or not a.start<a.end<=resolution['frames']:raise ValueError('invalid selected timeline')
    if not 0<=a.extra_guard_frames<=240:raise ValueError('extra guard must be 0..240 frames')
    for u in resolution['blocked']:
        lo,hi=u['range'];u['range']=[max(0,lo-a.extra_guard_frames),min(resolution['frames'],hi+a.extra_guard_frames)]
        if max(a.start,u['range'][0])<min(a.end,u['range'][1]):raise ValueError('selected timeline intersects blocked group: '+u['group'])
    resolution['additional_export_guard_frames']=a.extra_guard_frames
    used=[];skip=[];got=[];rate=Fraction(resolution['cadence'])
    for e in resolution['events']:
        st,en=e['range'];effect=e['incoming_clip_transition']
        if (not effect and (st<=a.start or st>=a.end)) or (effect and (en<=a.start or st>=a.end)):skip.append(e);continue
        if st<a.start or en>a.end:raise ValueError('selected timeline truncates an accepted transition')
        used.append(e);got.append((st,en,effect,rate))
    b=shutil.which(a.rav);base=a.new_plan.parent.resolve(strict=True);plan=base/a.new_plan.name;proof=plan.with_name(plan.name+'.transfer.json')
    if not b or any(x.exists() or x.is_symlink() for x in [plan,proof]):raise ValueError('installed rav and fresh output required')
    export.compile_from_events(a,src,base,plan,proof,b,resolution['source_sha256'],got,used,skip,[],rate=rate,review=resolution)
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,ZeroDivisionError,subprocess.SubprocessError) as e:sys.exit(f'timeline-evidence: {e}')
