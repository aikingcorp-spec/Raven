#!/usr/bin/env python3
"""Check strict rubric/uncertainty binding, no overwrite, explicit audio loss and a real reordered native render."""
import argparse,hashlib,json,subprocess,sys,tempfile
from pathlib import Path
root=Path(__file__).resolve().parents[1];tools=root/'scripts'
def sh(*args,ok=True):
    p=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    assert(p.returncode==0)==ok,(args,p.stderr.decode('utf-8','replace')[-900:]);return p
def save(p,j):p.write_text(json.dumps(j,indent=2)+'\n')
def main():
    a=argparse.ArgumentParser();a.add_argument('rav',type=Path);rav=str(a.parse_args().rav.resolve())
    with tempfile.TemporaryDirectory() as td:
        wd=Path(td);src=wd/'ref.mp4';fn=wd/'review';dec=wd/'decisions.json';plan=wd/'cut.json';out=wd/'render.mp4'
        sh('ffmpeg','-v','error','-nostdin','-filter_threads','1','-f','lavfi','-i','nullsrc=s=160x90:r=24',
           '-vf',"geq=lum='if(lt(N,12),45,if(lt(N,24),130,210))':cb=128:cr=128",'-frames:v','36','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',str(src))
        srcsha=hashlib.sha256(src.read_bytes()).hexdigest()
        sh(sys.executable,str(tools/'cut-contact-windows.py'),str(src),str(fn),'--frames','6,12,24')
        idx=fn/'index.json';r=json.loads((fn/'decisions-template.json').read_text())
        r['rows'][0].update(verdict='no_cut',observation='same gray through center')
        r['rows'][1].update(verdict='hard_cut',observation='dark changes to gray')
        r['rows'][2].update(verdict='uncertain',observation='center needs review')
        def convert(dst,reference=src,decpath=dec,index=idx,extra=(),ok=True):
            return sh(sys.executable,str(tools/'review-to-plan.py'),str(reference),str(index),str(decpath),str(dst),'--rav',rav,*extra,ok=ok)
        save(dec,r);assert b'unresolved' in convert(plan,ok=False).stderr and not plan.exists()
        r['rows'][2].update(verdict='hard_cut',observation='gray changes to bright');save(dec,r)
        convert(plan,extra=('--order','3,1'));edl=json.loads(plan.read_text());assert [(v['in'],v['out']) for v in edl['clips']]==[(24,36),(0,12)]
        receipt=json.loads((wd/'cut.json.review.json').read_text());assert receipt['accepted_cut_frames']==[12,24] and receipt['source_sha256']==srcsha
        assert receipt['plan_sha256']==hashlib.sha256(plan.read_bytes()).hexdigest()
        assert b'already exists' in convert(plan,ok=False).stderr
        shard_paths=[]
        for i,frame in enumerate((12,24)):
            pack=wd/f'shard-{i}'
            sh(sys.executable,str(tools/'cut-contact-windows.py'),str(src),str(pack),'--frames',str(frame))
            record=json.loads((pack/'decisions-template.json').read_text());record['rows'][0].update(verdict='hard_cut',observation=f'looked at frame {frame}')
            sdec=pack/'saved.json';save(sdec,record);shard_paths.append((pack/'index.json',sdec))
        missing=convert(wd/'incomplete.json',index=shard_paths[0][0],decpath=shard_paths[0][1],ok=False)
        assert b'unreviewed automatic cuts' in missing.stderr
        args2=('--also-review',str(shard_paths[1][0]),str(shard_paths[1][1]))
        convert(wd/'multi.json',index=shard_paths[0][0],decpath=shard_paths[0][1],extra=args2)
        assert len(json.loads((wd/'multi.json.review.json').read_text())['review_packs'])==2
        dup=convert(wd/'dup.json',index=shard_paths[0][0],decpath=shard_paths[0][1],extra=('--also-review',str(shard_paths[0][0]),str(shard_paths[0][1])),ok=False)
        assert b'duplicate center' in dup.stderr
        sh(rav,'compose',str(plan),str(out));bits=sh('ffmpeg','-v','error','-i',str(out),'-an','-vf','scale=16:9,format=gray','-f','rawvideo','-threads','1','pipe:1').stdout
        assert len(bits)==24*16*9 and min(bits[:12*16*9])>190 and max(bits[12*16*9:])<60
        bad=dict(r,index_sha256='0'*64);b=wd/'wrong.json';save(b,bad)
        assert b'bind the exact visual index' in convert(wd/'x.json',decpath=b,ok=False).stderr
        assert hashlib.sha256(src.read_bytes()).hexdigest()==srcsha
        # A synthetic sine used solely as a local test tone (not music).
        snd=wd/'has-audio.mp4'
        sh('ffmpeg','-v','error','-i',str(src),'-f','lavfi','-i','sine=frequency=421:sample_rate=48000','-c:v','copy','-c:a','aac','-t','1.5',str(snd))
        sidx=wd/'snd-review';sh(sys.executable,str(tools/'cut-contact-windows.py'),str(snd),str(sidx),'--frames','6,12,24')
        sndd=json.loads((sidx/'decisions-template.json').read_text());sndd['rows']=r['rows'];sdec=wd/'snd.json';save(sdec,sndd);splan=wd/'snd-plan.json'
        assert b'--allow-mute' in convert(splan,reference=snd,decpath=sdec,index=sidx/'index.json',ok=False).stderr
        convert(splan,reference=snd,decpath=sdec,index=sidx/'index.json',extra=('--allow-mute',))
        assert json.loads(splan.read_text())['audio']=='mute'
        print('review → EDL: ambiguous/mismatched verdicts refused; chronology re-ordered to exact bright/dark frame runs; explicit audio-loss opt-in; no overwrite or source mutation: pass')
if __name__=='__main__':main()
