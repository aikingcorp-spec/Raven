#!/usr/bin/env python3
"""Independent exact sample oracle + optional real shaped caption tests.

Run: python3 tests/vector_asset.py ./build/rav [--font /project/source/font.ttf]
For a standalone rasterizer taking SPEC OUT.pam, use --direct.
No font downloads; supply a legally usable font with Vietnamese glyph coverage.
"""
import argparse
import hashlib
import json
import math
import pathlib
import random
import shutil
import subprocess
import tempfile
import time
import unicodedata
from fractions import Fraction


def pam(path):
    data=path.read_bytes()
    header,pixels=data.split(b'ENDHDR\n',1)
    assert header.startswith(b'P7\n')
    props=dict(line.split(maxsplit=1) for line in header.splitlines()[1:])
    w,h=int(props[b'WIDTH']),int(props[b'HEIGHT'])
    assert props[b'DEPTH']==b'4' and props[b'MAXVAL']==b'255'
    assert len(pixels)==w*h*4
    return w,h,pixels


def quant(x):
    return (x.numerator*2+x.denominator)//(2*x.denominator)


def sample_fill(shape, px, py):
    if shape['type']=='circle':
        dx,dy=px-shape['cx'],py-shape['cy']
        return dx*dx+dy*dy<=shape['radius']**2
    x,y,w,h=[shape[k] for k in ('x','y','width','height')]
    if px<x or px>=x+w or py<y or py>=y+h:return False
    r=min(shape.get('radius',0),w/2,h/2)
    if not r:return True
    # Independent geometry expression: nearest point of the inscribed core.
    dx=max(abs(px-(x+w/2))-(w/2-r),0)
    dy=max(abs(py-(y+h/2))-(h/2-r),0)
    return dx*dx+dy*dy<=r*r


def compose(bottom, source, hits):
    if hits==0 or not source[3]:return bottom
    alpha=Fraction(source[3],255)*Fraction(quant(Fraction(hits*255,16)),255)
    beta=Fraction(bottom[3],255)*(1-alpha)
    denom=alpha+beta
    if not denom or not quant(denom*255):return (0,0,0,0)
    out=tuple(quant((s*alpha+d*beta)/denom) for s,d in zip(source[:3],bottom[:3]))
    return out+(quant(denom*255),)


def reference(spec):
    w,h=spec['width'],spec['height'];bg=tuple(spec.get('background',(0,0,0,0)))
    if not bg[3]:bg=(0,0,0,0)
    out=bytearray()
    for y in range(h):
        for x in range(w):
            px=bg
            for shape in spec['shapes']:
                hits=sum(sample_fill(shape,x+(2*i+1)/8,y+(2*j+1)/8) for i in range(4) for j in range(4))
                px=compose(px,shape['fill'],hits)
            out.extend(px)
    return bytes(out)


def spec(w,h,shapes,bg=None):
    j={'schema':'raven.vector/v1','width':w,'height':h,'shapes':shapes}
    if bg is not None:j['background']=bg
    return j


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('rav')
    ap.add_argument('--direct',action='store_true')
    ap.add_argument('--font',type=pathlib.Path)
    ap.add_argument('--pillow-reference',action='store_true',help='optional independent RAQM/FreeType text layout comparison')
    ap.add_argument('--keep',type=pathlib.Path)
    ap.add_argument('--skip-compose',action='store_true',help='skip actual CLI vector/PAM timeline parity test')
    args=ap.parse_args()
    tmp=tempfile.TemporaryDirectory()
    if args.keep:
        args.keep.mkdir(parents=True,exist_ok=True);d=pathlib.Path(tempfile.mkdtemp(prefix='vector-',dir=args.keep))
    else:d=pathlib.Path(tmp.name)
    command=[str(pathlib.Path(args.rav).resolve())]+([] if args.direct else ['vector'])
    scores=[]

    def render(name,j):
        p=d/(name+'.json');out=d/(name+'.pam')
        p.write_text(json.dumps(j,ensure_ascii=False),encoding='utf8')
        t=time.perf_counter()
        r=subprocess.run([*command,str(p),str(out)],capture_output=True,text=True)
        if r.returncode:raise AssertionError((name,r.stdout,r.stderr))
        info=pam(out)
        assert info[:2]==(j['width'],j['height'])
        return info[2],time.perf_counter()-t

    def reject(name,j,msg=None):
        p=d/(name+'.json');out=d/(name+'.pam')
        p.write_text(json.dumps(j,ensure_ascii=False),encoding='utf8')
        r=subprocess.run([*command,str(p),str(out)],capture_output=True,text=True)
        assert r.returncode!=0 and not out.exists(),(name,r.stdout,r.stderr)
        if msg:assert msg.lower() in (r.stderr+r.stdout).lower(),(name,r.stderr+r.stdout)

    rect=lambda x,y,w,h,c:dict(type='rect',x=x,y=y,width=w,height=h,fill=c)
    rr=lambda x,y,w,h,r,c:dict(type='roundrect',x=x,y=y,width=w,height=h,radius=r,fill=c)
    circle=lambda x,y,r,c:dict(type='circle',cx=x,cy=y,radius=r,fill=c)

    fixtures=[
        ('transparent-empty',spec(7,13,[],[250,1,30,0])),
        ('integer-rect',spec(23,17,[rect(1,2,17,11,[103,206,23,255])])),
        ('fractional-clipped',spec(23,17,[rect(-1.75,3.125,20.0,15.375,[250,20,12,188]),circle(19.25,1.5,7.125,[30,220,144,158])],[70,20,90,117])),
        ('roundrect-stacks',spec(37,31,[rr(-1.625,1.125,31.0,27.125,17.75,[53,190,12,122]),
              rr(10.125,7.625,32.5,26.5,7.75,[101,62,250,112]),
              circle(22.5,20.125,9.25,[2,7,9,5]),
              rect(22.125,-99,2.375,200,[252,11,49,255])])),
        ('invisible-and-edge',spec(11,9,[rect(-900,3,110,100,[255,0,255,255]),rect(11,0,3,3,[0,255,0,255]),
              circle(0,0,.125,[22,33,44,255]),rr(4.5,5.25,2.125,3.125,0,[200,31,91,1]),
              rect(0,0,11,9,[255,10,20,0])],[0,0,0,0]))
    ]
    rng=random.Random(13307)
    for case in range(12):
        layer=[]
        for i in range(1+case%5):
            a=[rng.randrange(256) for _ in range(4)]
            x,y=rng.randrange(-32,124)/8,rng.randrange(-20,148)/8
            w,h=rng.randrange(1,152)/8,rng.randrange(1,152)/8
            if i%3==0:layer.append(rect(x,y,w,h,a))
            elif i%3==1:layer.append(rr(x,y,w,h,rng.randrange(0,138)/8,a))
            else:layer.append(circle(x,y,rng.randrange(1,85)/8,a))
        fixtures.append((f'random-{case:02}',spec(rng.randrange(11,26),rng.randrange(11,26),layer,[rng.randrange(256) for _ in range(4)])))

    for name,j in fixtures:
        got,sec=render(name,j);truth=reference(j)
        if got!=truth:
            bad=[i for i,(a,b) in enumerate(zip(got,truth)) if a!=b]
            raise AssertionError((name,len(bad),bad[:12],[(got[i],truth[i]) for i in bad[:12]]))
        scores.append({'fixture':name,'pixels':j['width']*j['height'],'exact_rgba':True,'seconds':round(sec,5),'digest':hashlib.sha256(got).hexdigest()})
    reject('oversize',spec(8192,8192,[]),'pixel')
    reject('huge-dim',spec(8193,7,[]),'range')
    reject('zero-height',spec(6,0,[]),'range')
    reject('bad-field',spec(10,10,[dict(rect(3,4,5,6,[7,8,9,10]),unexpected=4)]),'unsupported field')
    reject('bad-color',spec(9,10,[circle(1,1,4,[-1,25,28,255])]),'range')
    reject('float-color',spec(9,10,[circle(1,1,4,[1.1,25,28,255])]),'integer')
    reject('zero-radius',spec(9,10,[circle(2,2,0,[1,2,3,4])]),'coordinate')
    reject('absurd-coord',spec(9,10,[rect(1e12,2,7,3,[55,66,77,88])]),'coordinate')
    reject('unknown-type',spec(9,9,[dict(type='script',fill=[0,0,0,0])]),'unsupported vector shape')
    reject('many-shapes',spec(1,1,[rect(0,0,1,1,[0,0,0,0])]*4097),'4096')
    bad=d/'bad.json';bad.write_bytes(b'{"schema":"raven.vector/v1","width":12,"height":12,"shapes":[{"x":NaN}]}')
    out=d/'bad.pam';r=subprocess.run([*command,str(bad),str(out)],capture_output=True)
    assert r.returncode!=0 and not out.exists()
    # Refusing to overwrite should preserve a valid existing asset.
    first=d/(fixtures[0][0]+'.pam');before=first.read_bytes()
    rep=subprocess.run([*command,str(d/(fixtures[0][0]+'.json')),str(first)],capture_output=True)
    assert rep.returncode and first.read_bytes()==before
    if args.font:
        font=d/'test-font.ttf';shutil.copyfile(args.font,font)
        def label(s, x=10.25,y=65.5,size=42, fill=[18,33,27,255],font='test-font.ttf',direction='auto'):
            return dict(type='text',x=x,y=y,size=size,font=font,text=s,fill=fill,direction=direction)
        text='Người Việt – Một câu hỏi'
        j=spec(640,100,[label(text)])
        out,_=render('text-vietnamese',j)
        decomposed,_=render('text-nfd',spec(640,100,[label(unicodedata.normalize('NFD',text))]))
        repeated,_=render('text-repeat',j)
        assert out==repeated, 'render is not deterministic'
        # Canonically equivalent text should be identical for fonts/shapers
        # with ordinary Latin/Vietnamese coverage.
        assert out==decomposed, 'combining letters did not shape equivalently'
        points=[(i%640,i//640) for i,a in enumerate(out[3::4]) if a>0]
        n=len(points);assert n>500
        bbox=[min(x for x,y in points),min(y for x,y in points),max(x for x,y in points)+1,max(y for x,y in points)+1]
        # Ascenders/accents above y=30, descender extends below baseline.
        assert bbox[1]<38 and bbox[3]>65 and bbox[2]-bbox[0]>200,bbox
        shifted,_=render('text-shift',spec(640,100,[label(text,x=17.25)]))
        for y in range(100):
            p=out[y*2560:(y+1)*2560];q=shifted[y*2560:(y+1)*2560]
            assert q[28:]==p[:-28],'integer baseline placement changed coverage'
        kerned,_=render('text-kerning',spec(320,100,[label('AV ffi',size=58)]))
        # A separated pair widened by 3 spaces is visibly wider than a shaped pair.
        separate,_=render('text-kerning-spacing',spec(320,100,[label('A   V ffi',size=58)]))
        span=lambda b: max((i%320 for i,a in enumerate(b[3::4]) if a),default=0)
        assert span(separate)>span(kerned)+30
        outside,_=render('text-offcanvas',spec(160,90,[label(text,x=-100,y=25.5)]))
        assert any(outside[3::4])
        invisible,_=render('text-transparent',spec(200,90,[label('ABC',fill=[200,255,50,0])]))
        assert not any(invisible)
        reject('font-external',spec(100,100,[label('ABC',font=str(args.font.resolve()))]),'project-relative')
        reject('font-missing',spec(100,100,[label('ABC',font='notthere.otf')]),'missing')
        link=d/'outside-font.ttf'
        try:
            link.symlink_to(args.font.resolve())
        except (OSError,NotImplementedError): pass
        else:reject('font-symlink',spec(100,100,[label('ABC',font=link.name)]),'remain within')
        reject('text-newline',spec(100,100,[label('ABC\nDEF')]),'one utf-8 line')
        reject('text-invalid-glyph',spec(100,100,[label(chr(0x10ffff))]),'lacks a glyph')
        reject('text-direction',spec(100,100,[label('ABC',direction='ttb')]),'direction')
        # Physical align defines the advance anchor, not logical bidi start.
        # Both short and longer labels move under the anchor rather than
        # keeping the left pen and drifting a button label to the right.
        centers=[]
        for title,phrase,direction in [('send','Gửi','ltr'),('approve','Duyệt','ltr'),
             ('long-label','Duyệt báo giá tự động','ltr'),('arabic','السلام عليكم','rtl')]:
            base=label(phrase,x=320.25,y=66,size=32,direction=direction)
            omitted,_=render('align-implicit-'+title,spec(680,100,[base]))
            explicit,_=render('align-left-'+title,spec(680,100,[dict(base,align='left')]))
            assert omitted==explicit,'omitted and explicit left must match exactly'
            center,_=render('align-center-'+title,spec(680,100,[dict(base,align='center')]))
            right,_=render('align-right-'+title,spec(680,100,[dict(base,align='right')]))
            wide,_=render('align-width-'+title,spec(680,100,[dict(base,align='center',max_width=1000)]))
            assert center==wide,'max_width is a validation gate, not scaling'
            bounds=lambda b:(min(i%680 for i,x in enumerate(b[3::4]) if x>=128),
                             max(i%680 for i,x in enumerate(b[3::4]) if x>=128)+1)
            x0,x1=bounds(center);u0,u1=bounds(right)
            drift=abs((x0+x1)/2-base['x'])
            assert drift<=4. and abs(u1-base['x'])<=7.,(title,drift,[(x0,x1),(u0,u1)])
            centers.append({'label':title,'center_ink_bbox':[x0,x1],'center_ink_error_px':drift,'physical_right_edge':u1})
        reject('align-invalid',spec(160,90,[dict(label('Gửi'),align='leading')]),'align')
        reject('align-max-zero',spec(160,90,[dict(label('Gửi'),max_width=0)]),'max_width')
        reject('align-max-negative',spec(160,90,[dict(label('Gửi'),max_width=-1)]),'max_width')
        reject('align-max-narrow',spec(160,90,[dict(label('Duyệt báo giá tự động'),align='center',max_width=35)]),'exceeds max_width')
        scores.append({'fixture':'physical-align-width-bound','labels':centers,
                       'implicit_equals_explicit_left':True,'wider_max_width_unchanged':True})
        reject('text-mixed-script',spec(100,100,[label('ABC سلام')]),'single script run')
        reject('text-bidi-control',spec(100,100,[label('ABC'+chr(0x202e))]),'single script run')
        reject('text-bidi-mark',spec(100,100,[label('سلام'+chr(0x200f),direction='rtl')]),'single script run')
        reject('text-mixed-numeral',spec(100,100,[label('سلام 123',direction='rtl')]),'numeric captions')
        reject('text-mixed-arabic-numeral',spec(100,100,[label('سلام ١٢٣')]),'numeric captions')
        if args.pillow_reference:
            from PIL import Image,ImageDraw,ImageFont,features
            assert features.check_feature('raqm'),'reference comparison requires Pillow RAQM'
            ref_font=ImageFont.truetype(str(font),42,layout_engine=ImageFont.Layout.RAQM)
            for title,phrase,direction in [('latin','AV fi – VNBot','ltr'),('Vietnamese',text,'ltr'),
                                            ('arabic','السلام عليكم','rtl')]:
                w,h=640,100;x,y=10,66
                raster,elapsed=render('reference-'+title,spec(w,h,[label(phrase,x=x,y=y,direction=direction)]))
                img=Image.new('L',(w,h));draw=ImageDraw.Draw(img)
                draw.text((x,y),phrase,font=ref_font,anchor='ls',direction=direction,fill=255)
                a=raster[3::4];b=img.tobytes()
                A=[i for i,x in enumerate(a) if x>=128];B=[i for i,x in enumerate(b) if x>=128]
                sa,sb=set(A),set(B)
                iou=len(sa&sb)/len(sa|sb)
                soft=sum(min(x,y) for x,y in zip(a,b))/sum(max(x,y) for x,y in zip(a,b))
                maskbox=lambda z:[min(i%w for i in z),min(i//w for i in z),max(i%w for i in z)+1,max(i//w for i in z)+1]
                aa,bb=maskbox(A),maskbox(B);ed=max(abs(x-y) for x,y in zip(aa,bb))
                assert iou>.60 and ed<=4,(title,iou,aa,bb)
                scores.append({'fixture':'reference-'+title,'mask_iou_ge_128':round(iou,5),
                    'soft_alpha_iou':round(soft,5),'native_bbox':aa,'pillow_raqm_bbox':bb,'max_bbox_edge_px':ed})
            for title,phrase,direction in [('button','Duyệt báo giá tự động','ltr'),
                                              ('arabic','السلام عليكم','rtl')]:
                for alignment,anchor in [('center','ms'),('right','rs')]:
                    w,h=700,110;x,y=(650 if alignment=='right' else 350),72
                    base=label(phrase,x=x,y=y,direction=direction)
                    rendered,_=render('reference-aligned-'+title+'-'+alignment,spec(w,h,[dict(base,align=alignment)]))
                    img=Image.new('L',(w,h));draw=ImageDraw.Draw(img)
                    draw.text((x,y),phrase,font=ref_font,anchor=anchor,direction=direction,fill=255)
                    a,b=rendered[3::4],img.tobytes()
                    A={i for i,v in enumerate(a) if v>=128};B={i for i,v in enumerate(b) if v>=128}
                    iou=len(A&B)/len(A|B)
                    ab,bbox_ref=maskbox(A),maskbox(B);ed=max(abs(u-v) for u,v in zip(ab,bbox_ref))
                    assert iou>.60 and ed<=4,(title,alignment,iou,ab,bbox_ref)
                    scores.append({'fixture':'reference-aligned-'+title+'-'+alignment,'mask_iou_ge_128':round(iou,5),
                                   'native_bbox':ab,'pillow_raqm_bbox':bbox_ref,'max_bbox_edge_px':ed})
        scores.append({'fixture':'text-Vietnamese','font_sha256':hashlib.sha256(font.read_bytes()).hexdigest(),
                       'ink_pixels':n,'ink_bbox':bbox,'canonically_equal_nfd_nfc':True,
                       'integer_translation_exact':True,'deterministic':True})
    else:
        sample=spec(20,20,[dict(type='text',x=2,y=12,size=10,font='missing.ttf',text='A',fill=[2,3,4,255])])
        # Both a shape-only build and a text-enabled build without this
        # explicit font must reject, with no output file.
        reject('text-needs-build-or-font',sample)
    if not args.direct and not args.skip_compose:
        # Exact same generated artwork via two different edit paths. The
        # oracle decodes actual H.264 frames rather than comparing plan JSON.
        rav=command[0]
        plate=d/'motion-plate.mp4'
        subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24',
            '-frames:v','36','-threads','1','-pix_fmt','yuv420p','-c:v','libx264',str(plate)],check=True)
        art=d/'rounded.vector.json'
        overlay=spec(242,98,[
          rr(1.5,1.5,239,95,16,[244,251,247,243]),circle(18,19,7,[36,209,114,255]),
          rr(12,47,153,7,3,[20,104,59,180]),rr(12,63,115,5,2.5,[28,28,28,100])])
        if args.font:
            overlay['shapes'].append(label('VNBot',x=33.5,y=28.5,size=20))
        art.write_text(json.dumps(overlay,ensure_ascii=False),encoding='utf8')
        prior=d/'rounded.pam'
        t=time.perf_counter();subprocess.run([rav,'vector',str(art),str(prior)],check=True,stdout=subprocess.DEVNULL)
        preraster=time.perf_counter()-t
        times={};hashes={}
        for name,asset in [('direct',art),('pam',prior)]:
            plan={"schema":"raven.edit/v1","fps":24,"audio":"mute","clips":[{"source":plate.name,"in":0,"out":36}],
              "layers":[{"asset":asset.name,"sampling":"quality","segments":[{"keys":[{"frame":3,"box":[-.03,.08,.56,.35],"opacity":.25,"ease":"smoothstep"},
                  {"frame":16,"box":[.28,.30,.64,.38],"opacity":1},
                  {"frame":32,"box":[.66,.72,.43,.31],"opacity":.8}]}]}]}
            edl=d/(name+'.edit.json');edl.write_text(json.dumps(plan))
            movie=d/(name+'.mp4')
            t=time.perf_counter();subprocess.run([rav,'compose',str(edl),str(movie)],check=True,stdout=subprocess.DEVNULL)
            times[name]=round(time.perf_counter()-t,4)
            stream=subprocess.check_output(['ffmpeg','-v','error','-threads','1','-i',str(movie),'-f','rawvideo','-pix_fmt','yuv420p','pipe:1'])
            assert len(stream)==36*320*180*3//2
            hashes[name]=hashlib.sha256(stream).hexdigest()
        assert hashes['direct']==hashes['pam'],hashes
        scores.append({'fixture':'direct-vector-vs-PAM-timeline','frames':36,'decoded_pixel_identical':True,'decoded_yuv_sha256':hashes['direct'],
          'encoded_native_seconds':times['direct'],'encoded_pam_seconds':times['pam'],'preraster_seconds':round(preraster,4),
          'json_asset_bytes':art.stat().st_size,'pam_asset_bytes':prior.stat().st_size})
    print(json.dumps({'cases':scores,'output_directory':str(d) if args.keep else 'temporary'},indent=2))


if __name__=='__main__':
    main()
