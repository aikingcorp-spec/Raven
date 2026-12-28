"""Original generated moving-plate inverse, alignment refusals and actual new-target render.
Dependencies: Python stdlib, ffmpeg, ffprobe, installed rav.
"""
from pathlib import Path
import argparse,importlib.util,json,subprocess,sys,tempfile
P=Path(__file__).resolve().parents[1];t=P/'tests/fit_transition.py'
spec=importlib.util.spec_from_file_location('fit_oracle',t);o=importlib.util.module_from_spec(spec);spec.loader.exec_module(o)
W,H,A=o.W,o.H,o.A


def moving(seed,n):
    frames=[]
    for t in range(n):
        base=o.plate(seed)
        chunks=[]
        for sub,off in ((1,0),(2,A),(2,5*A//4)):
            w,h=W//sub,H//sub;lane=base[off:off+w*h];dx=(3*t+seed*2)//sub;dy=(t+seed)//sub
            px=bytearray()
            for y in range(h):
                for x in range(w):
                    v=lane[((y+dy)%h)*w+(x+dx)%w]
                    if sub==1:v=max(16,min(235,v+round(12*((t%11)/10.-.5))))
                    px.append(v)
            chunks.append(bytes(px))
        frames.append(b''.join(chunks))
    return frames


def main():
    q=argparse.ArgumentParser(description=__doc__);q.add_argument('rav',type=Path);a=q.parse_args()
    rv=a.rav.resolve(strict=True);tool=P/'scripts/fit-known-transition.py'
    with tempfile.TemporaryDirectory(prefix='rav-known-plates-') as td:
        w=Path(td);A0=moving(1,82);B0=moving(4,80);wrong=moving(6,90);TA=moving(3,83);TB=moving(8,80)
        for fps,tag,kind,ease,start,mixed,la,rb,n in [(24,'rtl','wipe-rtl','smoothstep',15,11,11,14,46),
                    ('30000/1001','fade','dissolve','linear',13,17,8,21,48)]:
            d=w/tag;d.mkdir();la_p=d/'left.mp4';rb_p=d/'right.mp4';ref=d/'ref.mp4'
            def make_ref(left,right,offset_a,offset_b,knd,mode,where,count,last,retimed=False):
                out=[]
                for i in range(last):
                    a=left[offset_a+(round(i*.68) if retimed else i)] if i<where+count else None
                    b=right[offset_b+(round((i-where)*1.23) if retimed else i-where)] if i>=where else None
                    out.append(a if i<where else b if i>=where+count else o.mix(a,b,knd,mode,i-where,count))
                return out
            for name,frames in [('left.mp4',A0),('right.mp4',B0),('wrong.mp4',wrong),('new-left.mp4',TA),('new-right.mp4',TB)]:
                o.enc(d/name,frames,fps)
            o.enc(ref,make_ref(A0,B0,la,rb,kind,ease,start,mixed,n),fps)
            def fit(reference,left,right,id):
                report=d/(id+'.json');o.run([sys.executable,tool,reference,'--left',left,'--right',right,'--from',1,'--to',n-2,'--out',report])
                return json.loads(report.read_text()),report
            j,fp=fit(ref,la_p,rb_p,'fit');assert j['status']=='fitted',j
            assert j['source_alignment']=={'left_source_frame_at_reference_frame_zero':la,'right_source_frame_at_reference_frame_zero':rb-start}
            assert j['best_mixed_source_range']==[start,start+mixed] and j['incoming_clip_transition']=={'type':kind,'ease':ease,'frames':mixed}
            targets=d/'targets.json';targets.write_text(json.dumps([{'source':'new-left.mp4','in':la+1},{'source':'new-right.mp4','in':rb}]))
            o.run([sys.executable,P/'scripts/transfer-transitions.py',ref,targets,d/'edit.json','--start',1,'--end',n-1,'--fit',fp,'--rav',rv])
            o.run([rv,'compose',d/'edit.json',d/'out.mp4'])
            oracle=make_ref(TA,TB,la,rb,kind,ease,start,mixed,n)[1:-1]
            out=o.dec(d/'out.mp4');assert len(out)==len(oracle)
            peak=max(sum(abs(x-y) for x,y in zip(v,u))/len(v) for v,u in zip(out,oracle))
            assert peak<3.,peak
            print('PASS',tag,'exact alignment, family, start and duration; native new-target',len(out),'frames, peak per-frame MAE',round(peak,5),flush=True)
            for label,x,y in [('wrong',d/'wrong.mp4',rb_p),('reverse',rb_p,la_p)]:
                j,_=fit(ref,x,y,label);assert j['status']=='abstained' and j['incoming_clip_transition'] is None,(label,j)
            rpath=d/'retimed.mp4';o.enc(rpath,make_ref(A0,B0,la,rb,kind,ease,start,mixed,n,True),fps)
            j,_=fit(rpath,la_p,rb_p,'retimed-report');assert j['status']=='abstained',j
            print('PASS',tag,'wrong, reversed and same-output-rate retimed sources rejected',flush=True)
            if tag=='rtl':
                manifest=d/'source-candidates.json'
                manifest.write_text(json.dumps(['wrong.mp4','new-right.mp4','left.mp4','new-left.mp4','right.mp4']))
                rank_tool=P/'scripts/rank-known-sources.py'
                def rank(name,*extra):
                    r=d/(name+'.json')
                    o.run([sys.executable,rank_tool,ref,'--manifest',manifest,'--from',1,'--to',n-2,'--out',r,*extra])
                    return json.loads(r.read_text())
                r=rank('ranked');assert r['selected_pair']['left']=='left.mp4' and r['selected_pair']['right']=='right.mp4'
                o.run([sys.executable,tool,ref,'--ranked-sources',d/'ranked.json','--manifest',manifest,'--out',d/'automatic.json'])
                automatic=json.loads((d/'automatic.json').read_text())
                assert automatic['status']=='fitted' and automatic['best_mixed_source_range']==[start,start+mixed]
                for cap in (64,0):
                    fitout=d/f'combined-fit-{cap}.json';rankout=d/f'combined-rank-{cap}.json'
                    txt=o.run([sys.executable,rank_tool,ref,'--manifest',manifest,'--from',1,'--to',n-2,'--out',rankout,
                            '--fit-out',fitout,'--max-reuse-mib',cap])
                    dbg=json.loads(txt.decode().splitlines()[-1])
                    assert dbg['retained_source_assets']==(2 if cap else 0) and dbg['persistent_thumbnail_files']==0
                    assert fitout.read_bytes()==(d/'automatic.json').read_bytes()
                    assert rankout.read_bytes()==(d/'ranked.json').read_bytes()
                print('PASS rank+fit same-process reuses two source arrays; explicit zero-cap fallback identical proofs',flush=True)
                distractor=d/'wrong.mp4';old=distractor.read_bytes();distractor.write_bytes(old+b'changed-distractor')
                stale=[sys.executable,tool,ref,'--ranked-sources',d/'ranked.json','--manifest',manifest,'--out',d/'stale.json']
                assert subprocess.run(list(map(str,stale)),capture_output=True).returncode
                assert not (d/'stale.json').exists();distractor.write_bytes(old)
                r=rank('budget','--max-source-frames',20,'--max-total-frames',200)
                assert r['status']=='abstained' and 'at_least_one_potential_source_not_examined' in r['reasons']
                # Different file bytes but identical decoded picture content are
                # an uncertain *take* identity, not two votes for one time offset.
                alias=d/'same-picture-other-file.mp4'
                o.run(['ffmpeg','-v','error','-nostdin','-i',la_p,'-c','copy','-metadata','comment=alternative same picture',alias])
                assert o.sha(alias)!=o.sha(la_p)
                manifest.write_text(json.dumps(['wrong.mp4','left.mp4','right.mp4',alias.name]))
                r=rank('ranked-ambiguous');assert r['status']=='abstained' and r['left']['reason']=='several_supplied_content_sources_nearly_equal'
                nofit=d/'unresolved-fit.json'
                o.run([sys.executable,rank_tool,ref,'--manifest',manifest,'--from',1,'--to',n-2,'--out',d/'unresolved-rank.json',
                       '--fit-out',nofit])
                assert not nofit.exists()
                manifest.write_text(json.dumps(['../foreign.mp4','right.mp4']))
                cmd=[sys.executable,rank_tool,ref,'--manifest',manifest,'--from',1,'--to',n-2,'--out',d/'no.json']
                assert subprocess.run(list(map(str,cmd)),capture_output=True).returncode and not (d/'no.json').exists()
                print('PASS explicit five-candidate source selection; capped and near-identical alternate take abstain; path escape refused',flush=True)
        # Constant sources cannot yield exact source alignment in the known-plate
        # path, even if the independent endpoint-only estimator could fit the effect.
        d=w/'ambiguous';d.mkdir();l=d/'a.mp4';r=d/'b.mp4';ref=d/'ref.mp4'
        a,b=o.plate(1),o.plate(4)
        o.enc(l,[a]*70,24);o.enc(r,[b]*70,24);o.enc(ref,o.film(a,b,'dissolve','linear',10,11,12),24)
        o.run([sys.executable,tool,ref,'--left',l,'--right',r,'--from',0,'--to',32,'--out',d/'ambiguous.json'])
        j=json.loads((d/'ambiguous.json').read_text());assert j['status']=='abstained' and j['incoming_clip_transition'] is None
        print('PASS repeated-frame source alignment abstains instead of inventing trim',flush=True)
if __name__=='__main__':main()
