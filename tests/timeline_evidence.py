"""Exercise whole-clip mixed cut/transition evidence, compact packs and safe decision export.

Python stdlib, installed ffmpeg/ffprobe and Raven. Does not fetch media or call an LLM.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

BASE=Path(__file__).resolve().parents[1]
def helper(p,n):
    s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
o=helper(BASE/'tests/fit_transition.py','local_oracle');timeline=helper(BASE/'scripts/timeline-evidence.py','local_timeline')
TOOL=BASE/'scripts/timeline-evidence.py';PACK=BASE/'scripts/timeline-pack.py'

def main():
    q=argparse.ArgumentParser(description=__doc__);q.add_argument('rav',type=Path);rv=q.parse_args().rav.resolve(strict=True)
    # Preserve exact neighboring pairs even when many candidate events overlap one motion group.
    many=[{'id':'T1','kind':'unknown_motion','range':[15,79],'window':[10,83]}]
    for i,k in enumerate(range(18,72,4)):many.append({'id':f'C{i}','kind':'weak_cut_candidate','range':[k,k],'window':[k-4,k+4]})
    g=timeline.arrange(many,95);assert len(g)==1 and g[0]['additional_pictures']
    ids={f for b in [g[0],*g[0]['additional_pictures']] for f in b['sampled_frames']}
    assert all(any(f==k for f in ids) for a in many[1:] for k in [a['range'][0],a['range'][0]-1])
    with tempfile.TemporaryDirectory(prefix='raven-unified-plan-') as d:
        p=Path(d);a,b,c,z=[o.plate(i) for i in (1,4,5,8)]
        src=p/'ref.mp4'
        # Hard edit at frame 14; 10-frame linear left->right wipe starts at 34.
        clips=[a]*14+[b]*20+[o.mix(b,c,'wipe-ltr','linear',k,10) for k in range(10)]+[c]*23
        # Hard-changing source pixels from two already-separated plate domains are
        # distinct; final 23-frame plateau provides robust estimator shoulders.
        o.enc(src,clips,24);out=p/'review'
        o.run([sys.executable,TOOL,'scan',src,out,'--rav',rv]);idx=out/'index.json'
        I=json.loads(idx.read_text());assert I['frames']==len(clips)
        chain={tuple(a['range']):a for g in I['groups'] for a in g['evidence'] if a['kind'] in ('hard_cut_candidate','fitted_transition')}
        assert (14,14) in chain and (34,44) in chain,chain
        decision=json.loads((out/'decisions-template.json').read_text())
        for row,g in zip(decision['groups'],I['groups']):
            keep=[x['id'] for x in g['evidence'] if tuple(x['range']) in [(14,14),(34,44)]]
            row.update(decision='keep' if keep else 'no_edit',keep=keep,observation='Fixture: two real edited plate changes.' if keep else 'Other changes do not represent an edit here.')
        dec=p/'reviewed.json';dec.write_text(json.dumps(decision))
        o.run([sys.executable,TOOL,'resolve',src,idx,dec,p/'resolved.json'])
        R=json.loads((p/'resolved.json').read_text());assert [x['range'] for x in R['events']]==[[14,14],[34,44]]
        for i,pix in enumerate([z,a,b]):o.enc(p/f'target-{i}.mp4',[pix]*80,24)
        targets=p/'targets.json';targets.write_text(json.dumps([{'source':f'target-{i}.mp4','in':0} for i in range(3)]))
        def cmd(out,dd=dec,substart=0,subend=len(clips),index=idx):
            return [sys.executable,TOOL,'plan',src,index,dd,targets,p/out,'--start',substart,'--end',subend,'--rav',rv]
        plan=p/'plan.json';o.run(cmd(plan.name));o.run([rv,'compose',plan,p/'result.mp4']);actual=o.dec(p/'result.mp4')
        expected=[z]*14+[a]*20+[o.mix(a,b,'wipe-ltr','linear',k,10) for k in range(10)]+[b]*23
        assert len(actual)==len(clips)
        errs=[sum(abs(x-y) for x,y in zip(a,b))/len(a) for a,b in zip(actual,expected)];assert max(errs)<3.
        zipp=p/'pack.zip';o.run([sys.executable,PACK,idx,zipp])
        with zipfile.ZipFile(zipp) as zf:
            assert zf.read('index.json')==idx.read_bytes(); assert 'manifest.json' in zf.namelist()
            assert not any(x.endswith(('.mp4','.ppm')) or x.startswith('gradual/') for x in zf.namelist())
            assert set(zf.namelist())=={'index.json','REVIEW.txt','decisions-template.json','manifest.json'}|{x['picture'] for g in I['groups'] for x in [g,*g.get('additional_pictures',[])]}
        # A finite review budget cannot coerce omitted groups into a decision.
        zero=p/'zero.zip';o.run([sys.executable,PACK,idx,zero,'--max-groups',0])
        with zipfile.ZipFile(zero) as zf:
            assert zf.read('index.json')==idx.read_bytes()
            meta=json.loads(zf.read('manifest.json'));assert meta['pictured_groups']==[] and len(meta['deferred_groups'])==len(I['groups'])
            assert not any(x.endswith('.png') for x in zf.namelist())
            early=json.loads(zf.read('decisions-template.json'));assert all(x['decision']=='uncertain' for x in early['groups'])
            ep=p/'deferred-decisions.json';ep.write_text(json.dumps(early))
        assert subprocess.run(list(map(str,cmd('unreviewed.json',dd=ep))),capture_output=True).returncode
        assert not (p/'unreviewed.json').exists()
        # A changed PNG cannot masquerade as part of the frozen proof.
        pi=out/I['groups'][0]['picture'];old=pi.read_bytes();pi.write_bytes(old+b'x')
        assert subprocess.run([sys.executable,PACK,str(idx),str(p/'should-not.zip')],capture_output=True).returncode
        assert not (p/'should-not.zip').exists();pi.write_bytes(old)
        # Supported cuts and unresolved pointers can coexist in one review group.
        mixed={'schema':'raven.timeline-evidence/v1','source_sha256':timeline.digest(src),
               'frames':len(clips),'cadence':'24','groups':[{'group':'G001','candidate_range':[14,44],
                  'review_window_inclusive':[10,50],'evidence':[
                    {'id':'C001','kind':'hard_cut_candidate','range':[14,14],'window':[10,18]},
                    {'id':'T001','kind':'unknown_motion','range':[34,44],'window':[30,49]}]}]}
        mid=p/'mixed-index.json';mid.write_text(json.dumps(mixed))
        md={'schema':'raven.timeline-decisions/v1','index_sha256':timeline.digest(mid),'groups':[{
            'group':'G001','decision':'mixed','keep':['C001'],'block':['T001'],'observation':'Keep abrupt edit; identity of second effect unresolved.'}]}
        mf=p/'mixed-decisions.json';mf.write_text(json.dumps(md))
        res=timeline.adjudicate(src,mid,mf);assert res['events'][0]['range']==[14,14] and res['blocked'][0]['range']==[30,50]
        assert subprocess.run(list(map(str,cmd('blocked.json',dd=mf,index=mid))),capture_output=True).returncode
        assert not (p/'blocked.json').exists()
        # Accepted primitive is not allowed to swallow an unknown motion ID.
        md['groups'][0].update(keep=['T001'],block=['C001']);mf.write_text(json.dumps(md))
        assert subprocess.run([sys.executable,TOOL,'resolve',src,mid,mf,p/'invalid-resolution.json'],capture_output=True).returncode
        assert not (p/'invalid-resolution.json').exists()
        # Real 24fps FFV1 in 1ms Matroska ticks has quantized 41/42-step PTS.
        # Native reports non-uniform physical intervals, but independently checked
        # per-frame CFR fit is valid. Genuine inserted timing gap must fail.
        quant=p/'quantized.mkv';o.run(['ffmpeg','-v','error','-nostdin','-i',src,'-map','0:v:0','-an','-pix_fmt','yuv420p','-c:v','ffv1',quant])
        qd=p/'quant-scan';o.run([sys.executable,TOOL,'scan',quant,qd,'--rav',rv])
        Q=json.loads((qd/'index.json').read_text());assert Q['native_clock_non_uniform_intervals'] is True
        assert Q['nominal_cadence_verified_from_all_decoded_ffmpeg_pts']['max_deviation_from_nominal_ticks']<=1
        gap=p/'vfr.mkv';o.run(['ffmpeg','-v','error','-nostdin','-i',src,'-map','0:v:0','-an',
          '-vf',"setpts=PTS+2*gte(N\\,20)/TB",'-fps_mode','passthrough','-pix_fmt','yuv420p','-c:v','ffv1',gap])
        badscan=p/'bad-scan';z=subprocess.run([sys.executable,str(TOOL),'scan',str(gap),str(badscan),'--rav',str(rv)],capture_output=True)
        assert z.returncode and not badscan.exists(),z.stdout
        # New v2 schema expands each unresolved window by eight frames; a v1
        # explicit receipt retains its original policy rather than silently changing.
        guard=json.loads(mid.read_text());guard.update(schema='raven.timeline-evidence/v2',unresolved_boundary_guard_frames=8)
        mid.write_text(json.dumps(guard))
        md.update(index_sha256=timeline.digest(mid));md['groups'][0].update(keep=['C001'],block=['T001'])
        mf.write_text(json.dumps(md));rr=timeline.adjudicate(src,mid,mf)
        assert rr['blocked'][0]['candidate_bracket_range']==[30,50] and rr['blocked'][0]['range']==[22,58]
        print('PASS quantized CFR accepted / genuine timing gap refused; versioned unresolved bracket guard')
        print('PASS all-frame scan→frozen evidence→mixed native edit; source-bound pack/no hidden source; exact neighbor pairs; unresolved motion guard; peak whole-frame mean error',round(max(errs),5))
if __name__=='__main__':main()
