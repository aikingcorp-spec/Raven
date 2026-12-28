#!/usr/bin/env python3
"""Turn explicit, source-bound picture-editor decisions into a Raven EDL and separate evidence receipt.
Nothing is edited in place. Plan must be under an existing project directory containing the reference.
"""
import argparse,hashlib,json,math,os,shutil,subprocess,sys,tempfile
from pathlib import Path

def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for part in iter(lambda:f.read(1<<20),b''):h.update(part)
    return h.hexdigest()

def small_json(p):
    if p.stat().st_size>4*1024**2:raise ValueError('decision/index file exceeds 4 MiB')
    return json.loads(p.read_text('utf-8'))
def verdicts(idx,decisions):
    rows=idx.get('rows',[])
    if not isinstance(rows,list) or not 1<=len(rows)<=24:raise ValueError('invalid visual-review index')
    keys={row['row_id']:row['center_frame'] for row in rows}
    if len(keys)!=len(rows) or len(set(keys.values()))!=len(rows):raise ValueError('duplicate row or frame in index')
    if any(not isinstance(k,str) or type(n) is not int or n<=0 for k,n in keys.items()):raise ValueError('invalid visual row identity')
    if not isinstance(decisions,list) or len(decisions)!=len(keys):raise ValueError('each index row needs one verdict')
    found={};unresolved=[]
    for dec in decisions:
        k=dec['row_id'];f=dec['center_frame'];v=dec['verdict']
        if k not in keys or k in found or type(f) is not int or keys[k]!=f:raise ValueError('foreign, duplicate or mismatched row/frame')
        if v not in ('hard_cut','no_cut','uncertain'):raise ValueError('unknown verdict: use hard_cut, no_cut or uncertain')
        note=dec.get('observation','')
        if not isinstance(note,str) or not note.strip() or len(note)>2000:raise ValueError('one short, concrete visual observation is required per row')
        found[k]={'row_id':k,'center_frame':f,'verdict':v,'observation':note}
        if v=='uncertain':unresolved.append(f)
    if unresolved:raise ValueError(f'unresolved centers {unresolved}: review the clip; no plan published')
    return [found[x['row_id']] for x in rows]
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('source',type=Path);ap.add_argument('index',type=Path);ap.add_argument('decisions',type=Path)
    ap.add_argument('new_plan',type=Path);ap.add_argument('--rav',default='rav')
    ap.add_argument('--also-review',nargs=2,type=Path,action='append',default=[],metavar=('INDEX','DECISIONS'),
                    help='Additional source-bound review shard (up to 24 windows per sheet pack). Duplicate frames are refused.')
    ap.add_argument('--order',help='Optional 1-based approved shot IDs, e.g. 3,1,2. Default = all scenes in source order.')
    ap.add_argument('--allow-mute',action='store_true',help='Explicitly permit silence when input contains an audio stream. No source audio is reused.')
    ap.add_argument('--timeout',type=int,default=180);a=ap.parse_args()
    if not 1<=a.timeout<=3600:raise ValueError('invalid timeout')
    src=a.source.resolve(strict=True);idx_path=a.index.resolve(strict=True);dec_path=a.decisions.resolve(strict=True)
    plan=a.new_plan.parent.resolve(strict=True)/a.new_plan.name;receipt=plan.with_name(plan.name+'.review.json')
    if not src.is_file() or not plan.parent.is_dir() or not src.is_relative_to(plan.parent):raise ValueError('plan directory must contain the original source; choose a sibling plan, not an external file or parent escape')
    if any(x.exists() or x.is_symlink() for x in (plan,receipt)):raise ValueError('plan or review receipt already exists; choose a new filename')
    rv=shutil.which(a.rav);fp=shutil.which('ffprobe')
    if not(rv and fp):raise ValueError('installed rav and ffprobe required; no packages fetched')
    stamp=digest(src);decisions=[];seen=set();packs=[]
    if len(a.also_review)>31:raise ValueError('maximum 32 review packs per export')
    for index,dec_file in [(idx_path,dec_path),*a.also_review]:
        idx=small_json(index); index_sum=digest(index)
        if idx.get('schema')!='rav.visual-review.v1' or idx.get('source_sha256')!=stamp:raise ValueError('index was not generated from exactly this source')
        raw=small_json(dec_file)
        if not isinstance(raw,dict) or raw.get('schema')!='rav.editor-decisions.v1' or raw.get('index_sha256')!=index_sum:raise ValueError('decision file must bind the exact visual index SHA256')
        results=verdicts(idx,raw['rows'])
        for row in results:
            if row['center_frame'] in seen:raise ValueError('duplicate center across review packs: resolve once rather than overriding a verdict')
            seen.add(row['center_frame']);row['review_pack']=len(packs)+1
        decisions.extend(results);packs.append({'index_sha256':index_sum,'decisions_sha256':digest(dec_file),'rows':len(results)})
    ss=json.loads(subprocess.check_output([fp,'-v','error','-protocol_whitelist','file','-show_entries','stream=codec_type',
       '-of','json',str(src)],timeout=a.timeout))['streams']
    if sum(s['codec_type']=='video' for s in ss)!=1:raise ValueError('exactly one video stream required')
    audio=any(s['codec_type']=='audio' for s in ss)
    if audio and not a.allow_mute:raise ValueError('input has audio; compose is silent. Pass --allow-mute only if intended')
    with tempfile.TemporaryDirectory() as td:
        r=Path(td)/'fresh-inspect.json'
        subprocess.run([rv,'inspect',str(src),str(r)],check=True,timeout=a.timeout,stdout=subprocess.DEVNULL)
        rr=json.loads(r.read_text());baseline_hash=digest(r)
    if (rr.get('schema')!='rav.inspect.v1' or rr.get('clock',{}).get('non_uniform_intervals') is not False
            or rr.get('geometry',{}).get('display_transform_identity') is not True
            or rr.get('pixel_format')!='yuv420p' or rr['width']%2 or rr['height']%2):
        raise ValueError('EDL export requires fixed even yuv420p, uniform timestamps and identity display; normalize a copy and re-review first')
    n=rr['frames'];rate=rr['fps']['num']/rr['fps']['den']
    if type(n) is not int or n<1 or n>1000000 or not math.isfinite(rate) or not 0<rate<=240:raise ValueError('unusable reference geometry/clock')
    if any(d['center_frame']>=n for d in decisions):raise ValueError('review frame beyond source end')
    known=[c['frame'] for c in rr['cuts']];checked={d['center_frame'] for d in decisions}
    missing=sorted(set(known)-checked)
    if missing:raise ValueError(f'unreviewed automatic cuts {missing}: rerun contact windows with --include-hard or add these explicit centers')
    chosen=sorted(d['center_frame'] for d in decisions if d['verdict']=='hard_cut')
    edges=[0,*chosen,n];segments=[(a,b) for a,b in zip(edges,edges[1:])]
    order=[int(x) for x in a.order.split(',')] if a.order is not None else list(range(1,len(segments)+1))
    if not 1<=len(order)<=512 or any(i<1 or i>len(segments) for i in order):raise ValueError('shot order references nonexistent segments')
    if sum(segments[i-1][1]-segments[i-1][0] for i in order)>1000000:raise ValueError('plan duration exceeds 1M frames')
    rel=src.relative_to(plan.parent).as_posix()
    edl={'schema':'raven.edit/v1','fps':rate,'audio':'mute','clips':[{'source':rel,'in':segments[i-1][0],'out':segments[i-1][1]} for i in order],'layers':[]}
    bits=(json.dumps(edl,indent=2)+'\n').encode('utf-8')
    fd,tmpname=tempfile.mkstemp(prefix='.rv-validate-',suffix='.json',dir=plan.parent);tmp=Path(tmpname)
    try:
        with os.fdopen(fd,'wb') as f:f.write(bits)
        subprocess.run([rv,'validate',str(tmp)],check=True,timeout=a.timeout,stdout=subprocess.DEVNULL)
    finally:tmp.unlink(missing_ok=True)
    if digest(src)!=stamp:raise ValueError('source changed during validation')
    ev={'schema':'rav.review-receipt.v1','source_sha256':stamp,'index_sha256':digest(idx_path),'decisions_sha256':digest(dec_path),
        'native_inspect_report_sha256':baseline_hash,'native_binary_sha256':digest(Path(rv)),'original_native_hard_candidates':known,'review_packs':packs,
        'accepted_cut_frames':chosen,'selected_shots_one_based':order,'source_frames':n,'audio_stream_present':audio,'output_audio':'mute',
        'decisions':decisions,'plan_sha256':hashlib.sha256(bits).hexdigest(),'scope':'Only the reviewed windows were adjudicated. Source files and original detector evidence were not modified.'}
    created=[]
    try:
        with receipt.open('x',encoding='utf-8') as f:created.append(receipt);json.dump(ev,f,indent=2);f.write('\n')
        with plan.open('xb') as f:created.append(plan);f.write(bits)
    except BaseException:
        for p in created:p.unlink(missing_ok=True)
        raise
    print(f'{plan.name}: {len(edl["clips"])} validated runs, {sum(c["out"]-c["in"] for c in edl["clips"])} output frames, muted; original evidence: {receipt.name}')
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,ZeroDivisionError,subprocess.SubprocessError) as exc:
        print(f'review-to-plan: {exc}',file=sys.stderr);sys.exit(1)
