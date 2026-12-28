#!/usr/bin/env python3
"""Offline test of tripwire checks and actual rendered before/after pixels in PNG proof pages."""
import importlib.util,json,struct,subprocess,sys,tempfile,zlib
from pathlib import Path
tool=Path(__file__).resolve().parents[1]/'scripts/cut-contact-windows.py'
def run(*a,ok=True):
    r=subprocess.run(a,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    assert (r.returncode==0)==ok,(a,r.stderr.decode(errors='replace')[-600:]);return r

def main():
    with tempfile.TemporaryDirectory() as d:
        t=Path(d);src=t/'original.mp4';out=t/'review'
        run('ffmpeg','-v','error','-nostdin','-filter_threads','1','-f','lavfi','-i','nullsrc=s=128x72:r=24','-vf',
            "geq=lum='if(lt(N,19),32,210)':cb=128:cr=128",'-frames:v','40','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',str(src))
        run(sys.executable,str(tool),str(src),str(out),'--frames','19,35')
        info=json.loads((out/'index.json').read_text());assert info['rows'][0]['sampled_frames']==[11,17,18,19,21,27]
        assert info['rows'][1]['sampled_frames'][-1] is None
        data=(out/'page-01.png').read_bytes();assert data.startswith(b'\x89PNG\r\n\x1a\n')
        x=8;raw=bytearray()
        while x<len(data):
            n=struct.unpack('>I',data[x:x+4])[0];kind=data[x+4:x+8];payload=data[x+8:x+8+n];x+=12+n
            if kind==b'IHDR':w,h=struct.unpack('>II',payload[:8])
            if kind==b'IDAT':raw.extend(payload)
        pix=zlib.decompress(raw);assert (w,h)==(1920,360) and len(pix)==(w*3+1)*h
        def red(col):return pix[(w*3+1)*90+1+(col*320+160)*3]
        assert red(2)<50 and red(3)>180,(red(2),red(3))
        run(sys.executable,str(tool),str(src),str(out),'--frames','19',ok=False)
        r=t/'wrong.json';r.write_text(json.dumps({'schema':'rav.cut-crosscheck.v1','source_sha256':'bad','review':[]}))
        run(sys.executable,str(tool),str(src),str(t/'fail'),'--report',str(r),ok=False);assert not (t/'fail').exists()
        run(sys.executable,str(tool),str(src),str(t/'past'),'--frames','70',ok=False);assert not (t/'past').exists()
        print('visual windows: actual decoded dark/bright center pixels, honest after-EOF null, no overwrite, SHA binding, out-of-range refusal: pass')
if __name__=='__main__':main()
