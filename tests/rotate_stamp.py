#!/usr/bin/env python3
"""Native planar rotation acceptance, independent raw YUV oracle + codec tests.

python3 tests/rotate_stamp.py ./build/rav
Optional dependency-free C++ test-driver source can be emitted:
python3 tests/rotate_stamp.py --write-driver /tmp/raven-rotate-driver.cpp
Compile with the same C++20, nlohmann/FFmpeg includes and libs as Raven,
plus -I/path/to/Raven/src. Then pass --raw-driver /tmp/raven-rotate-driver
to this test suite. No downloads or protected media.
"""
import argparse
import hashlib
import json
import math
import pathlib
import random
import subprocess
import tempfile
import time
from fractions import Fraction

DRIVER=r'''
#include "rotate_stamp.hpp"
#include <iostream>
int main(int argc,char** argv) {
 try {
  if(argc!=3)return 2;
  auto path=std::filesystem::absolute(argv[1]);std::ifstream in(path);
  auto j=nlohmann::json::parse(in);auto root=path.parent_path();
  const int w=j.at("width"),h=j.at("height");
  AVFrame* raw=av_frame_alloc();
  std::unique_ptr<AVFrame,void(*)(AVFrame*)> frame(raw,[](AVFrame*f){av_frame_free(&f);});
  if(!raw)throw std::runtime_error("frame allocation");
  raw->format=AV_PIX_FMT_YUV420P;raw->width=w;raw->height=h;check(av_frame_get_buffer(raw,32));
  std::ifstream base(root/j.at("base").get<std::string>(),std::ios::binary);
  auto input_plane=[&](int p,int W,int H){
    for(int y=0;y<H;y++){base.read(reinterpret_cast<char*>(raw->data[p]+y*raw->linesize[p]),W);if(!base)throw std::runtime_error("base truncated");}
  };
  input_plane(0,w,h);input_plane(1,w/2,h/2);input_plane(2,w/2,h/2);
  ravtrack::Image image{j.at("asset_width"),j.at("asset_height"),{},true};
  image.pixels.resize(size_t(image.w)*image.h);
  std::ifstream asset(root/j.at("asset").get<std::string>(),std::ios::binary);
  asset.read(reinterpret_cast<char*>(image.pixels.data()),std::streamsize(image.pixels.size()*4));
  if(!asset)throw std::runtime_error("asset truncated");
  auto start=std::chrono::steady_clock::now();
  ravrotate::apply(raw,image,j.at("box").get<ravtrack::Bounds>(),j.at("opacity").get<double>(),
     j.at("angle").get<double>(),j.at("anchor").get<std::array<double,2>>(),j.at("quality").get<bool>());
  auto elapsed=std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count();
  if(std::filesystem::exists(argv[2]))throw std::runtime_error("output exists");
  std::ofstream out(argv[2],std::ios::binary);
  auto write_plane=[&](int p,int W,int H){for(int y=0;y<H;y++)out.write(reinterpret_cast<const char*>(raw->data[p]+y*raw->linesize[p]),W);};
  write_plane(0,w,h);write_plane(1,w/2,h/2);write_plane(2,w/2,h/2);
  if(!out)return 3;std::cout<<elapsed<<"\n";return 0;
 }catch(const std::exception&e){std::cerr<<e.what()<<"\n";return 1;}
}
'''


def quant(x):
    return math.floor(x+.5)


def roundpix(x):
    return math.floor(x+.5) if x>=0 else math.ceil(x-.5)


def box_px(b,w,h):
    x,y=roundpix(b[0]*w),roundpix(b[1]*h)
    return x,y,roundpix((b[0]+b[2])*w)-x,roundpix((b[1]+b[3])*h)-y


def image_yuv(w,h):
    # Fully transparent colored texels, gradients, opaque high chroma ink.
    return [((37+x*11+y*7)%188+16,(51+x*15+y*9)%204+20,(201+x*13-y*17)%204+20,
             [0,32,96,173,255][(x+2*y)%5]) for y in range(h) for x in range(w)]


def base_yuv(w,h):
    Y=bytes(46+(x*3+y*2)%158 for y in range(h) for x in range(w))
    U=bytes(78+(x*4+y*5)%99 for y in range(h//2) for x in range(w//2))
    V=bytes(71+(x*3+y*2)%114 for y in range(h//2) for x in range(w//2))
    return Y+U+V


def area_reduce(pixels,w,h,W,H):
    # Exact rational area footprints; independent of native separable taps.
    out=[]
    for y in range(H):
        y0,y1=Fraction(y*h,H),Fraction((y+1)*h,H)
        for x in range(W):
            x0,x1=Fraction(x*w,W),Fraction((x+1)*w,W)
            aa=Fraction(0);tot=[Fraction(0) for _ in range(3)]
            for j in range(math.floor(y0),math.ceil(y1)):
                for i in range(math.floor(x0),math.ceil(x1)):
                    overlap=(min(y1,j+1)-max(y0,j))*(min(x1,i+1)-max(x0,i))
                    p=pixels[j*w+i];a=overlap*p[3];aa+=a
                    for k in range(3):tot[k]+=a*p[k]
            out.append(tuple(quant(v/aa) if aa else 0 for v in tot)+(quant(aa/((x1-x0)*(y1-y0))),))
    return out


def oracle(W,H,base,W0,H0,art,box,opacity,angle,anchor,quality):
    """Conservative independently generated continuous sample oracle."""
    ox,oy,bw,bh=box_px(box,W,H)
    if bw<=0 or bh<=0 or opacity==0:return base
    A=angle%360
    ang=math.radians(A)
    if A in (0,90,180,270):
        c=(1,0,-1,0)[int(A/90)];s=(0,1,0,-1)[int(A/90)]
    else:c,s=math.cos(ang),math.sin(ang)
    px,py=ox+bw*anchor[0],oy+bh*anchor[1]
    def local(X,Y):
        q=complex(X-px,Y-py)*complex(c,-s)
        return q.real+bw*anchor[0],q.imag+bh*anchor[1]
    corners=[complex(X-px,Y-py)*complex(c,s)+complex(px,py) for X,Y in [(ox,oy),(ox+bw,oy),(ox,oy+bh),(ox+bw,oy+bh)]]
    aligned=A in (0,90,180,270) and all(abs(t-round(t))<1e-9 for v in corners for t in (v.real,v.imag))
    sw,sh=W0,H0
    if quality and A!=0:
        sw,sh=min(W0,2*bw),min(H0,2*bh)
        if (sw,sh)!=(W0,H0):art=area_reduce(art,W0,H0,sw,sh)
    grid=4 if quality and not(aligned and (sw,sh)==(bw,bh)) else 1
    # Test fixtures are small enough to always select the 4x quality grid.
    def sample(X,Y):
        x,y=local(X,Y)
        if not(0<=x<bw and 0<=y<bh):return (0.,0.,0.,0.)
        x=x*sw/bw;y=y*sh/bh
        if not quality:
            p=art[min(sh-1,int(y))*sw+min(sw-1,int(x))]
            a=p[3]/255.;return a,a*p[0],a*p[1],a*p[2]
        x=min(sw-1,max(0,x-.5));y=min(sh-1,max(0,y-.5))
        i,j=math.floor(x),math.floor(y);dx,dy=x-i,y-j
        samples=[(i,j,(1-dx)*(1-dy)),(min(i+1,sw-1),j,dx*(1-dy)),
                 (i,min(j+1,sh-1),(1-dx)*dy),(min(i+1,sw-1),min(j+1,sh-1),dx*dy)]
        a=Y=U=V=0.
        for x,y,weight in samples:
            p=art[y*sw+x];effect=p[3]*weight/255
            a+=effect;Y+=effect*p[0];U+=effect*p[1];V+=effect*p[2]
        return a,Y,U,V
    dst=bytearray(base);C=W*H;P=C//4
    def blend(d,a,v):return min(255,max(0,quant(d*(1-opacity*a)+opacity*v)))
    for Y in range(H//2):
        for X in range(W//2):
            aa=uu=vv=0.
            for j in range(2):
                for i in range(2):
                    x=2*X+i;y=2*Y+j
                    p=[sample(x+(sx+.5)/grid,y+(sy+.5)/grid)
                       for sx in range(grid) for sy in range(grid)]
                    a,l,u,v=(sum(q[k] for q in p)/(grid*grid) for k in range(4))
                    at=y*W+x
                    dst[at]=blend(dst[at],a,l)
                    aa+=a/4;uu+=u/4;vv+=v/4
            ix=Y*(W//2)+X
            dst[C+ix]=blend(dst[C+ix],aa,uu)
            dst[C+P+ix]=blend(dst[C+P+ix],aa,vv)
    return bytes(dst)


def raw_suite(d,driver):
    results=[];W,H=64,48;aw,ah=13,9
    base=base_yuv(W,H);(d/'base.yuv').write_bytes(base)
    original=image_yuv(aw,ah);(d/'asset.yuva').write_bytes(bytes(x for p in original for x in p))
    b=lambda x,y,w,h:[x/W,y/H,w/W,h/H]
    cases=[
      ('quarter-90',b(20,14,13,9),90,[.5,.5],1,False),
      ('quality-90',b(20,14,13,9),90,[.5,.5],1,True),
      ('quarter-negative',b(1,7,13,9),-90,[0,0],.63,False),
      ('half-offscreen',b(54,38,13,9),180,[1,1],.77,True),
      ('oblique-pivot',b(16,9,23,13),37.25,[.2,.8],.73,False),
      ('aa-oblique-pivot',b(16,9,23,13),37.25,[.2,.8],.73,True),
      ('aa-left-clipped',b(-7,7,17,12),-27,[.85,.2],.93,True),
      ('aa-top-clipped',b(25,-5,16,11),126.75,[0,1],.67,True),
      ('aa-outside',b(-30,-28,8,12),16,[.5,.5],1.,True),
      ('invisible',b(10,10,15,8),17,[.5,.5],0.,True),
      ('minified',b(14,9,3,2),-33,[.2,.8],.89,True),
    ]
    for name,box,angle,anchor,op,quality in cases:
        j={'width':W,'height':H,'asset_width':aw,'asset_height':ah,'base':'base.yuv','asset':'asset.yuva',
           'box':box,'angle':angle,'anchor':anchor,'opacity':op,'quality':quality}
        inp=d/(name+'.json');out=d/(name+'.yuv');inp.write_text(json.dumps(j))
        runtime=float(subprocess.check_output([driver,inp,out],text=True))
        actual=out.read_bytes();truth=oracle(W,H,base,aw,ah,original,box,op,angle,anchor,quality)
        diffs=[abs(a-b) for a,b in zip(actual,truth)];m=max(diffs);nonzero=sum(v!=0 for v in diffs)
        # Only 1 code value allowed for floating/quantization tie differences.
        assert len(actual)==len(truth)==W*H*3//2 and m<=1,(name,m,nonzero)
        results.append({'case':'raw-'+name,'max_code_difference':m,'changed_vs_oracle_samples':nonzero,
                        'exact_bytes':nonzero==0,'kernel_seconds':runtime})
    # Native legacy zero/360/negative multiple turn equality. Unrotated box
    # non-unity ensures the quality path uses existing separable cache.
    for quality in (False,True):
        arts=[]
        for angle in (0,360,-720):
            j={'width':W,'height':H,'asset_width':aw,'asset_height':ah,'base':'base.yuv','asset':'asset.yuva',
               'box':b(-2,11,21,7),'angle':angle,'anchor':[1,0],'opacity':.81,'quality':quality}
            f=d/f'zero-{int(quality)}-{angle}.json';out=d/f'zero-{int(quality)}-{angle}.yuv';f.write_text(json.dumps(j))
            subprocess.run([driver,f,out],check=True,stdout=subprocess.DEVNULL);arts.append(out.read_bytes())
        assert arts[0]==arts[1]==arts[2]
    results.append({'case':'raw-zero-multiple-turn','nearest_and_quality_exact':True})
    return results


def pam(path,w,h,pixels):
    path.write_bytes(f'P7\nWIDTH {w}\nHEIGHT {h}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'.encode()+bytes(x for p in pixels for x in p))


def rgba_to_yuva(p):
    r,g,b,a=p
    y=.299*r+.587*g+.114*b
    cb=(b-y)/(2*(1-.114));cr=(r-y)/(2*(1-.299))
    out=(quant(16+y*219/255),quant(128+cb*224/255),quant(128+cr*224/255),a)
    return tuple(max(0,min(255,v)) for v in out)


def cli_suite(d,rav):
    W,H=96,64;aw,ah=15,9;frames=24
    rgba=[((x*17+y*5)%255,(87+x*9-y*8)%255,(190+x*3+y*11)%255,
           0 if (x+y)%8==0 else [96,173,255,255][(x+2*y)%4]) for y in range(ah) for x in range(aw)]
    pam(d/'art.pam',aw,ah,rgba)
    quarter=[rgba[(ah-1-x)*aw+y] for y in range(aw) for x in range(ah)]
    pam(d/'turned.pam',ah,aw,quarter)
    raw=d/'plate.yuv';raw.write_bytes(base_yuv(W,H)*frames)
    plate=d/'plate.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','rawvideo','-pixel_format','yuv420p',
                    '-video_size',f'{W}x{H}','-framerate','24','-i',raw,'-pix_fmt','yuv420p',
                    '-threads','1','-c:v','libx264','-qp','0',plate],check=True)
    def b(x,y,w,h):return [x/W,y/H,w/W,h/H]
    def keys(box,angle=None,anchor=None,opacity=.88):
        a={'frame':0,'box':box,'opacity':opacity};z=dict(a,frame=frames-1)
        if angle is not None:a['angle']=z['angle']=angle
        if anchor is not None:a['anchor']=z['anchor']=anchor
        return [a,z]
    def project(ks):
        return {'schema':'raven.track/v1','frames':frames,'fps':24,'source_size':[W,H],'segments':[{'keys':ks}]}
    def run(name,ks,file='art.pam',sampling='nearest',compose=False):
        plan=d/(name+'.json');out=d/(name+'.mp4')
        if compose:
            plan.write_text(json.dumps({'schema':'raven.edit/v1','fps':24,'audio':'mute',
                'clips':[{'source':'plate.mp4','in':0,'out':frames}],
                'layers':[{'asset':file,'sampling':sampling,'segments':[{'keys':ks}]}]}))
            args=[rav,'compose',plan,out]
        else:
            plan.write_text(json.dumps(project(ks)))
            args=[rav,'stamp',plate,plan,d/file,out]
            if sampling=='quality':args+=['--quality']
        subprocess.run([rav,'validate',plan],check=True,stdout=subprocess.DEVNULL)
        start=time.perf_counter()
        subprocess.run(args,check=True,stdout=subprocess.DEVNULL)
        elapsed=time.perf_counter()-start
        data=subprocess.check_output(['ffmpeg','-v','error','-threads','1','-i',out,'-pix_fmt','yuv420p','-f','rawvideo','pipe:1'])
        assert len(data)==frames*W*H*3//2
        return data,elapsed
    results=[]
    # Intrinsic texture, odd destination/chroma boundaries, clockwise turn.
    # Unrotated (x=21,y=19,w=15,h=9) rotates about (28.5,23.5) to
    # x=24,y=16,w=9,h=15. Rotated PAM is independent array indexing.
    for sampling in ('nearest','quality'):
        A,ta=run('quarter-'+sampling,keys(b(21,19,aw,ah),90,[.5,.5]),sampling=sampling)
        B,tb=run('quarter-reference-'+sampling,keys(b(24,16,ah,aw)),file='turned.pam',sampling=sampling)
        assert A==B,'quarter turn must match independently rotated texture exactly'
        C,_=run('zero-legacy-'+sampling,keys(b(11,13,23,19)),sampling=sampling)
        for angle in (0,360,-720):
            D,_=run(f'zero-{angle}-{sampling}',keys(b(11,13,23,19),angle,[1,0]),sampling=sampling)
            assert C==D,'multiple whole turns must preserve previous axis-aligned output'
        results.append({'case':'cli-'+sampling+'-quarter-zero','decoded_exact':True,'frames':frames,
                        'decoded_sha256':hashlib.sha256(A).hexdigest(),'rotation_s':ta,'reference_s':tb})
    # Fractional angle interpolation across 360 with explicit continuous
    # degrees; all integer-frame expected states explicitly authored.
    fixed=b(19,16,30,17)
    a={'frame':0,'box':fixed,'opacity':.71,'angle':338,'anchor':[.27,.72],'ease':'linear'}
    z=dict(a,frame=frames-1,angle=384)
    sparse,_=run('sparse-cross360',[a,z],sampling='quality',compose=True)
    dense,_=run('dense-cross360',[dict(a,frame=f,angle=338+(384-338)*f/(frames-1)) for f in range(frames)],sampling='quality',compose=True)
    assert sparse==dense,'continuous angle interpolation across360 does not match explicit frames'
    # The same easing applies to pivot, opacity, box and continuous angle.
    K0={'frame':0,'box':b(5,9,28,13),'opacity':.15,'angle':-48,
        'anchor':[.1,.2],'ease':'smoothstep'}
    K1={'frame':12,'box':b(41,30,25,17),'opacity':.91,'angle':121,
        'anchor':[.8,.9],'ease':'hold'}
    K2={'frame':frames-1,'box':b(23,14,19,27),'opacity':.53,'angle':200,
        'anchor':[0,1],'ease':'linear'}
    sparse,_=run('ease-pivot',[K0,K1,K2],sampling='quality',compose=True)
    controls=[]
    for f in range(frames):
        if f in (0,12,frames-1):q=dict({0:K0,12:K1,frames-1:K2}[f],ease='linear')
        elif f>12:q=dict(K1,frame=f,ease='linear')
        else:
            t=f/12;t=t*t*(3-2*t)
            blend=lambda a,b:a+(b-a)*t
            q={'frame':f,'ease':'linear','box':[blend(a,b) for a,b in zip(K0['box'],K1['box'])],
               'opacity':blend(K0['opacity'],K1['opacity']),'angle':blend(K0['angle'],K1['angle']),
               'anchor':[blend(a,b) for a,b in zip(K0['anchor'],K1['anchor'])]}
        controls.append(q)
    dense,_=run('dense-ease-pivot',controls,sampling='quality',compose=True)
    assert sparse==dense,'smoothstep/hold pivot rotation does not match explicit integer-frame poses'
    simple_src=d/'rotate-keep.track.json';simple_out=d/'rotated-compact.track.json'
    simple_src.write_text(json.dumps(project([K0,K1,K2])))
    subprocess.run([rav,'simplify',simple_src,simple_out,'100','1'],check=True,stdout=subprocess.DEVNULL)
    assert json.load(simple_out.open())['segments']==json.load(simple_src.open())['segments'],'simplify must preserve rotating segment verbatim'
    restore=d/'reject-rotated-source-restore.json'
    restore.write_text(json.dumps({'schema':'raven.edit/v1','fps':24,'audio':'mute','clips':[{'source':'plate.mp4','in':0,'out':frames}],
          'layers':[{'restore':'plate','matte':'art.pam','segments':[{'keys':[K0,K1,K2]}]}]}))
    assert subprocess.run([rav,'validate',restore],capture_output=True).returncode!=0
    results.append({'case':'cli-easing-moving-pivot','dense_sparse_exact':True,'simplify_preserves_rotation':True,'rotated_restore_refused':True})
    # Independent reference math on a truly clipped, noncentral, arbitrary
    # angle. Encoder loss contributes to disagreement with raw expectation.
    box=b(-7,11,26,14);angle=47.5;anchor=[.15,.85];op=.83
    got,elapsed=run('arbitrary-quality',keys(box,angle,anchor,op),sampling='quality',compose=True)
    native_ref=oracle(W,H,base_yuv(W,H),aw,ah,[rgba_to_yuva(p) for p in rgba],box,op,angle,anchor,True)
    delta=[abs(a-b) for a,b in zip(got[:len(native_ref)],native_ref)]
    roi=[]
    original_base=base_yuv(W,H)
    for i in range(W*H):
        if native_ref[i]!=original_base[i]:roi.append(delta[i])
    assert roi and sum(roi)/len(roi)<5 and sum(delta)/len(delta)<3,(sum(roi)/len(roi),sum(delta)/len(delta))
    results.append({'case':'cli-continuous-angle','sparse_dense_exact':True,'frames':frames})
    results.append({'case':'cli-clipped-arbitrary-quality','first_decoded_frame_vs_raw_oracle_mean':sum(delta)/len(delta),
                    'roi_luma_mean':sum(roi)/len(roi),'worst_code_difference':max(delta),'render_s':elapsed})
    def reject(name,ks):
        src=d/(name+'.json');src.write_text(json.dumps(project(ks)))
        r=subprocess.run([rav,'validate',src],capture_output=True)
        assert r.returncode!=0,name
    reject('bad-angle',keys(fixed,36001,[.5,.5]))
    reject('bad-anchor',keys(fixed,4,[1.1,.5]))
    reject('bad-anchor-length',keys(fixed,4,[.5]))
    return results


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('rav',nargs='?');ap.add_argument('--raw-driver',type=pathlib.Path)
    ap.add_argument('--write-driver',type=pathlib.Path)
    ap.add_argument('--raw-only',action='store_true');ap.add_argument('--keep',type=pathlib.Path)
    a=ap.parse_args()
    if a.write_driver:
        with a.write_driver.open('x') as f:f.write(DRIVER)
        return
    tmp=tempfile.TemporaryDirectory()
    if a.keep:a.keep.mkdir(parents=True,exist_ok=True);d=pathlib.Path(tempfile.mkdtemp(prefix='rotate-',dir=a.keep))
    else:d=pathlib.Path(tmp.name)
    result=[]
    if a.raw_driver:
        sub=d/'raw';sub.mkdir();result+=raw_suite(sub,str(a.raw_driver.resolve()))
    if not a.raw_only:
        if not a.rav:ap.error('provide rav CLI or --raw-only --raw-driver')
        sub=d/'cli';sub.mkdir();result+=cli_suite(sub,str(pathlib.Path(a.rav).resolve()))
    assert result
    print(json.dumps({'cases':result,'output':str(d) if a.keep else 'temporary'},indent=2))


if __name__=='__main__':
    main()
