"""Compare final decoded pixels vs an independently prefiltered PPM, not just container success.
python3 tests/resample.py /absolute/path/to/rav [--report result.json]
Native 8-bit working-space filters: area overlap when shrinking; pixel-center bilinear otherwise.
"""
import argparse, hashlib, json, math, statistics, subprocess, tempfile
from pathlib import Path


def run(*args):
    r=subprocess.run(list(map(str,args)),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90)
    if r.returncode: raise RuntimeError(r.stderr.decode(errors='replace')[-800:])
    return r.stdout

def save_ppm(f,w,h,pixels):
    f.write_bytes(f'P6\n{w} {h}\n255\n'.encode()+bytes(z for p in pixels for z in p[:3]))

def axis(n,d,i):
    # Float overlap integral independent of the engine's rational tap weights.
    a,b=i*n/d,(i+1)*n/d
    if n>d:
        return [(j,max(0,min(j+1,b)-max(j,a))/(b-a)) for j in range(math.floor(a),math.ceil(b)) if j<n]
    center=max(0,min(n-1,(a+b)/2-.5)); j=math.floor(center)
    if j==n-1 or center==j: return [(j,1)]
    return [(j,j+1-center),(j+1,center-j)]

def filter_ref(source,sw,sh,dw,dh):
    xs=[axis(sw,dw,x) for x in range(dw)]
    ys=[axis(sh,dh,y) for y in range(dh)]
    out=[]
    for yy in ys:
        for xx in xs:
            out.append(tuple(min(255,max(0,int(.5+sum(source[sy*sw+sx][c]*wx*wy for sy,wy in yy for sx,wx in xx)))) for c in range(3)))
    return out

def stamp(d,rv,raster,sw,sh,cw,ch,dw,dh,rx,ry,flags):
    video=d/'plate.y4m'
    video.write_bytes(f'YUV4MPEG2 W{cw} H{ch} F24:1 Ip A1:1 C420jpeg\n'.encode()+b'FRAME\n'+bytes([43])*(cw*ch)+bytes([128])*(cw*ch//2))
    track=d/'track.json'
    track.write_text(json.dumps({'schema':'raven.track/v1','fps':24,'frames':1,'segments':[{'keys':[{'frame':0,'box':[rx/cw,ry/ch,dw/cw,dh/ch]}]}]}))
    out=d/(raster.stem+'-'+str(bool(flags))+'.mp4')
    run(rv,'stamp',video,track,raster,out,*flags)
    raw=run('ffmpeg','-v','error','-i',out,'-map','0:v','-threads','1','-f','rawvideo','-pix_fmt','yuv420p','-')
    assert len(raw)==cw*ch*3//2
    return raw

def case(root,rv,label,dims):
    sw,sh,cw,ch,dw,dh,rx,ry=dims;d=root/label;d.mkdir()
    pixels=[]
    for y in range(sh):
        for x in range(sw):
            # Fine high-contrast logo edges + less regular mixed colors.
            v=220 if (x*3+y*5+(x//7))%4<2 else 28
            pixels.append((v,(v+31*(y//4))%256,(255-v+19*(x//5))%256))
    src,ref=d/'source.ppm',d/'expected.ppm';save_ppm(src,sw,sh,pixels)
    res=filter_ref(pixels,sw,sh,dw,dh);save_ppm(ref,dw,dh,res)
    def call(path,flags):return stamp(d,rv,path,sw,sh,cw,ch,dw,dh,rx,ry,flags)
    expected=call(ref,[]); nearest=call(src,[]); quality=call(src,['--quality'])
    def mae(a,b):return sum(abs(x-y) for x,y in zip(a,b))/len(a)
    n,q=mae(nearest,expected),mae(quality,expected)
    assert q < 2.8 and q < n*.28,(label,n,q)
    return {'case':label,'xywh':[rx,ry,dw,dh],'source_wh':[sw,sh],'canvas_wh':[cw,ch],
            'nearest_vs_prefiltered_mae_yuv':round(n,4),'quality_vs_prefiltered_mae_yuv':round(q,4),
            'decoded_quality_sha256':hashlib.sha256(quality).hexdigest()}

def alpha(root,rv):
    d=root/'alpha-clean';d.mkdir(); sw,sh=12,8
    def write(path,invisible):
        pp=bytearray()
        for y in range(sh):
            for x in range(sw):
                a=255 if (x*2+y)%3 else 0
                pp.extend((47,188,130,a) if a else (*invisible,0))
        path.write_bytes(f'P7\nWIDTH {sw}\nHEIGHT {sh}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'.encode()+pp)
    files=[d/'hotpink.pam',d/'black.pam']
    write(files[0],(255,0,255));write(files[1],(0,0,0))
    renders=[stamp(d,rv,f,sw,sh,80,48,39,17,-4,7,['--quality']) for f in files]
    assert renders[0]==renders[1], 'transparent hidden colors bled into visible edge'
    return {'case':'transparent-hidden-RGB-invariant','decoded_quality_sha256':hashlib.sha256(renders[0]).hexdigest()}

def main():
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('rav',type=Path);a.add_argument('--report',type=Path);o=a.parse_args();rv=o.rav.resolve()
    with tempfile.TemporaryDirectory() as tmp:
        r=Path(tmp)
        result=[case(r,rv,'minified-type-clipped',(193,99,144,80,57,31,-5,9)),
                case(r,rv,'enlarged-logo',(7,4,112,80,95,45,5,13)),
                case(r,rv,'mixed-axes',(91,6,120,82,59,71,13,7)),
                case(r,rv,'large-banded-partial',(7,4,580,500,560,484,1,3)),alpha(r,rv)]
    print(json.dumps(result,indent=2))
    if o.report:o.report.write_text(json.dumps(result,indent=2)+'\n')
if __name__=='__main__': main()
