"""Test source-bound transfer refusal, exact EDL and media validation using original fixtures only."""
from pathlib import Path
import argparse,importlib.util,json,subprocess,sys,tempfile
S=Path(__file__).resolve().parents[1]/'scripts'
p=importlib.util.spec_from_file_location('oracle',Path(__file__).with_name('fit_transition.py'))
o=importlib.util.module_from_spec(p);p.loader.exec_module(o)


def main():
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('rav',type=Path)
    rv=a.parse_args().rav.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix='raven-transfer-plan-') as td:
        w=Path(td);a,b,c,d=(o.plate(i) for i in (1,4,5,8));ref=w/'source.mp4'
        o.enc(ref,o.film(a,b,'wipe-rtl','linear',9,8,13),25);ok=w/'ok.json'
        report,_=o.fit(ref,0,26,ok)
        assert report['status']=='fitted'
        for name,img,fps,total in [('a',c,25,30),('b',d,25,28),('wrongfps',d,24,28),('short',c,25,3)]:
            o.enc(w/(name+'.mp4'),[img]*total,fps)
        targ=w/'targets.json'
        def targets(xs):
            targ.write_text(json.dumps([{'source':path,'in':idx} for path,idx in xs]))
        targets([('a.mp4',1),('b.mp4',3)])
        def args(out='plan.json',rp=ok,extra=(),end=24):
            return [sys.executable,str(S/'transfer-transitions.py'),str(ref),str(targ),str(w/out),
                '--start','2','--end',str(end),'--fit',str(rp),'--rav',str(rv),*map(str,extra)]
        def reject(label,argv):
            s=subprocess.run(argv,capture_output=True,timeout=45)
            assert s.returncode and s.stderr,label
            assert not (w/(label+'.json')).exists() and not (w/(label+'.json.transfer.json')).exists(),label
        o.run(args());plan=json.loads((w/'plan.json').read_text())
        assert plan['clips']==[{'source':'a.mp4','in':1,'out':16},
                             {'source':'b.mp4','in':3,'out':18,'transition':{'type':'wipe-rtl','frames':8,'ease':'linear'}}]
        o.run([rv,'compose',w/'plan.json',w/'edit.mp4']);assert len(o.dec(w/'edit.mp4'))==22
        before=(w/'plan.json').read_bytes();assert subprocess.run(args(),capture_output=True).returncode
        assert (w/'plan.json').read_bytes()==before
        # Genuine negative receipt from an unchanged part of this exact source.
        blank=w/'flat.json';obs,_=o.fit(ref,19,29,blank);assert obs['status']=='abstained'
        reject('unresolved',args('unresolved.json',extra=['--fit',blank]))
        reject('duplicate',args('duplicate.json',extra=['--fit',ok]))
        reject('truncated',args('truncated.json',end=13))
        reject('eof',args('eof.json',end=45))
        foreign=w/'foreign-receipt.json';j=dict(report);j['source_sha256']='0'*64;foreign.write_text(json.dumps(j))
        reject('foreign',args('foreign.json',rp=foreign))
        targets([('a.mp4',0),('short.mp4',0)])
        reject('short',args('short.json'))
        targets([('a.mp4',0),('wrongfps.mp4',0)])
        reject('fps',args('fps.json'))
        targets([('../outside.mp4',0),('b.mp4',0)])
        reject('escape',args('escape.json'))
        # Audio is not implicitly copied or dropped.
        o.run(['ffmpeg','-v','error','-nostdin','-i',w/'b.mp4','-f','lavfi','-i','anullsrc=sample_rate=48000',
          '-shortest','-c:v','copy','-c:a','aac',w/'audio.mp4'])
        targets([('a.mp4',0),('audio.mp4',0)])
        reject('audio',args('audio.json'))
        o.run(args('mute.json',extra=['--allow-mute']))
        assert json.loads((w/'mute.json.transfer.json').read_text())['targets']['audio.mp4']['audio_stream_present']
        print('PASS exact 22-frame crop; candidate abstention, partial edit, reference EOF, source binding, duplicate report, local target, short/fps mismatch, overwrite, explicit mute/no audio transfer')
if __name__=='__main__':main()
