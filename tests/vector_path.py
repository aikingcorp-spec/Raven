#!/usr/bin/env python3
"""Native path/winding coverage and strict SVG-import tests.

python3 tests/vector_path.py ./build/rav
python3 tests/vector_path.py ./build/rav --chromium /path/to/chrome \
    --logo /authorized/wordmark-light.svg --logo /authorized/wordmark-dark.svg
Optional browser comparison needs Playwright and Pillow; all synthetic tests
otherwise use only the Python standard library. No downloads or login.
"""
import argparse
import base64
import hashlib
import json
import math
import pathlib
import random
import subprocess
import sys
import tempfile
import time
from fractions import Fraction


SVG='http://www.w3.org/2000/svg'


def parse_pam(path):
    head,data=path.read_bytes().split(b'ENDHDR\n',1)
    props=dict(x.split(maxsplit=1) for x in head.splitlines()[1:])
    w,h=int(props[b'WIDTH']),int(props[b'HEIGHT'])
    assert props[b'DEPTH']==b'4' and len(data)==4*w*h
    return w,h,data


def quad(q):
    return (2*q.numerator+q.denominator)//(2*q.denominator)


def source_over(dst,fill,n):
    if n==0 or fill[3]==0:return dst
    aa=Fraction(fill[3],255)*Fraction(quad(Fraction(255*n,16)),255)
    dd=Fraction(dst[3],255)*(1-aa)
    a=aa+dd
    if quad(a*255)==0:return (0,0,0,0)
    return tuple(quad((fill[k]*aa+dst[k]*dd)/a) for k in range(3))+(quad(a*255),)


def polygon_inside(contours,x,y,evenodd):
    # Independent winding via signed cross product rather than x intersections.
    winding=0
    for poly in contours:
        for a,b in zip(poly,poly[1:]+poly[:1]):
            cross=(b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0])
            if a[1]<=y<b[1] and cross>0:winding+=1
            if b[1]<=y<a[1] and cross<0:winding-=1
    return winding%2!=0 if evenodd else winding!=0


def oracle(w,h,records):
    out=bytearray()
    for y in range(h):
        for x in range(w):
            p=(0,0,0,0)
            for predicate,fill in records:
                hits=sum(predicate(x+(2*i+1)/8,y+(2*j+1)/8) for i in range(4) for j in range(4))
                p=source_over(p,fill,hits)
            out.extend(p)
    return bytes(out)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('rav');ap.add_argument('--direct',action='store_true')
    ap.add_argument('--keep',type=pathlib.Path);ap.add_argument('--logo',type=pathlib.Path,action='append',default=[])
    ap.add_argument('--chromium',type=pathlib.Path)
    args=ap.parse_args();tmp=tempfile.TemporaryDirectory()
    if args.keep:
        args.keep.mkdir(parents=True,exist_ok=True);d=pathlib.Path(tempfile.mkdtemp(prefix='path-',dir=args.keep))
    else:d=pathlib.Path(tmp.name)
    rav=[str(pathlib.Path(args.rav).resolve())]+([] if args.direct else ['vector'])
    imp=[sys.executable,str(pathlib.Path(__file__).resolve().parents[1]/'scripts'/'import-svg.py')]
    results=[]
    def spec(w,h,shapes):
        return {'schema':'raven.vector/v1','width':w,'height':h,'shapes':shapes}
    def path(d,c,rule='nonzero',**rest):
        return dict(type='path',d=d,fill=c,fill_rule=rule,**rest)
    def render(name,j):
        q=d/(name+'.vector.json');out=d/(name+'.pam');q.write_text(json.dumps(j))
        ts=time.perf_counter();subprocess.run([*rav,str(q),str(out)],check=True,stdout=subprocess.DEVNULL)
        sec=time.perf_counter()-ts
        w,h,r=parse_pam(out);assert (w,h)==(j['width'],j['height'])
        return r,sec
    def reject(name,j,reason):
        f=d/(name+'.vector.json');out=d/(name+'.pam');f.write_text(json.dumps(j))
        r=subprocess.run([*rav,str(f),str(out)],capture_output=True,text=True)
        assert r.returncode and not out.exists() and reason.lower() in (r.stdout+r.stderr).lower(),(name,r.stderr)
    def exact(name,j,expected):
        got,sec=render(name,j)
        if got!=expected:
            ix=[i for i,(a,b) in enumerate(zip(got,expected)) if a!=b]
            raise AssertionError((name,len(ix),[(i,got[i],expected[i]) for i in ix[:12]]))
        results.append({'case':name,'pixels':j['width']*j['height'],'exact_rgba':True,
                        'sha256':hashlib.sha256(got).hexdigest(),'seconds':round(sec,5)})

    # Exact rectangle equivalence exercises implicit l after m, h/v, close.
    rgba=[49,187,120,193]
    shape=spec(32,21,[dict(type='rect',x=2.23,y=1.53,width=23.03,height=16.08,fill=rgba)])
    prior,_=render('rect-reference',shape)
    exact('relative-rect',spec(32,21,[path('m2.23 1.53h23.03v16.08H2.23z',rgba)]),prior)
    exact('implicit-close-rect',spec(32,21,[path('M2.23,1.53 25.26,1.53 25.26,17.61 2.23,17.61',rgba)]),prior)

    outside=[(-2.2,1.07),(25.7,1.07),(25.7,19.52),(-2.2,19.52)]
    hole=[(5.04,4.27),(19.68,4.27),(19.68,15.54),(5.04,15.54)]
    as_d=lambda poly:'M'+' L'.join(f'{x} {y}' for x,y in poly)+'Z'
    for mode,polys in [('evenodd',[outside,hole]),('nonzero',[outside,hole]),('nonzero-hole',[outside,list(reversed(hole))])]:
        rule='evenodd' if mode=='evenodd' else 'nonzero'
        j=spec(28,22,[path(''.join(map(as_d,polys)),rgba,rule)])
        truth=oracle(28,22,[(lambda x,y:polygon_inside(polys,x,y,rule=='evenodd'),rgba)])
        exact(mode,j,truth)

    # Explicit native affine with negative translated/mirrored geometry and
    # a second overlaid native circle. Independent exact sample + alpha.
    rng=random.Random(99114)
    for case in range(9):
        contour=[(rng.uniform(-1,18),rng.uniform(-1,18)) for _ in range(case+3)]
        matrix=[-.87,.13,.21,1.07,21.13,-.39] if case%2 else [.91,-.11,-.09,1.03,2.21,1.73]
        a,b,c,q,e,f=matrix
        flat=[(a*x+c*y+e,b*x+q*y+f) for x,y in contour]
        rule='evenodd' if case%2 else 'nonzero'
        color2=[210,51,19,147]
        j=spec(30,23,[path(as_d(contour),rgba,rule,transform=matrix),dict(type='circle',cx=17.17,cy=12.23,radius=4.23,fill=color2)])
        truth=oracle(30,23,[(lambda x,y:polygon_inside([flat],x,y,rule=='evenodd'),rgba),
                               (lambda x,y:(x-17.17)**2+(y-12.23)**2<=4.23**2,color2)])
        exact(f'affine-random-{case:02}',j,truth)

    # Equivalent absolute and relative curves, including scientific syntax.
    a='M1.21 10.24Q5.47 2.18 10.21 10.24C13.21 13.24 17.21 13.24 20.21 10.24L20.21 15.24 1.21 15.24Z'
    b='m1.21,10.24q4.26 -8.06 9 0c3 3 7 3 10 0v5h-19z'
    j=spec(24,20,[path(a,rgba)])
    got,_=render('curve-ref',j)
    other,_=render('curve-relative',spec(24,20,[path(b,rgba)]))
    assert got==other
    results.append({'case':'absolute-relative-QC','exact_rgba':True})
    # Fail closed on bad syntax, unsupported commands and runaway geometry.
    for name,dstr,reason in [('arc','M1 1 A5 6 0 0 1 3 4','unsupported'),
        ('smooth-cubic','M1 1 S4 5 6 7','unsupported'),('missing-start','L1 1','moveto'),
        ('trailing-arg','M1 1L3','number'),('bad-comma','M,1 2','comma'),
        ('nan','M1e999 1','nonfinite'),('too-many','M0 0 '+('L1 2 '*8193),'8192'),
        ('start-empty','M 1','number')]:
        reject('native-'+name,spec(30,20,[path(dstr,rgba,source_id='bad-primitive')]),reason)
    reject('native-bad-transform',spec(20,20,[path(a,rgba,transform=[1,2,3])]),'affine')
    reject('native-transform-limit',spec(20,20,[path(a,rgba,transform=[65536,0,0,1,0,0])]),'coordinate')
    reject('native-rule',spec(20,20,[path(a,rgba,rule='invalid')]),'fill_rule')

    def wrap(inner):return f'<svg xmlns="{SVG}" viewBox="0 0 100 80">{inner}</svg>'
    # Nontrivial original synthetic inputs; separate source/data rather than
    # an expected SVG generated from the imported vector.
    synthetic=[
      ('curves-holes',wrap('<g fill="#24d172" transform="translate(6,3) scale(0.83,0.91)"><path id="body" fill-rule="evenodd" d="M4 7Q52 -12 89 8 C106 24 80 57 50 67 Q12 77 1 37Z M42 18C60 17 73 34 62 46 Q40 60 29 37Z"/><path id="simultaneous" fill="#173329" fill-opacity=".54" d="m12 31 h28 q8 -6 14 4 v15 l-29 9 z"/></g>')),
      ('nested-affine',wrap('<g fill="#8f427b" transform="matrix(.98,.08,-.09,1.03,5,1)"><path fill-rule="nonzero" d="M0 10 L92 15 V71 H7Z"/><g transform="translate(4 2) scale(-0.55,0.67)" fill="#ffe2a6"><path d="M-15 20 Q-70 2 -110 30 C-142 50 -76 77 -33 55 Z" opacity=".72"/></g></g>'))
    ]
    for case,xml in synthetic:
        src=d/(case+'.svg');src.write_text(xml);conv=d/(case+'_import.vector.json')
        r=subprocess.run([*imp,str(src),str(conv),'--width','201','--height','157'],capture_output=True,text=True)
        assert r.returncode==0,r.stderr
        payload=json.loads(conv.read_text());pic,_=render(case+'-raster',payload)
        assert sum(pic[3::4])>3000
        before=conv.read_bytes()
        again=subprocess.run([*imp,str(src),str(conv),'--width','201','--height','157'],capture_output=True)
        assert again.returncode and conv.read_bytes()==before
    bads=[
      ('doctype','<!DOCTYPE svg [<!ENTITY test SYSTEM "file:///do-not-read">]>'+wrap('<path d="M1 1L3 3Z"/>'),'DTD'),
      ('script',wrap('<script>throw 1</script><path d="M1 1L3 3Z"/>'),'script'),
      ('external',wrap('<image href="file:///do-not-read"/>'),'image'),
      ('foreign',wrap('<foreignObject/>'),'foreignObject'),
      ('use',wrap('<use href="#local"/>'),'use'),
      ('gradient',wrap('<defs><linearGradient id="g"/></defs><path d="M0 0Z"/>'),'defs'),
      ('gradient-fill',wrap('<path d="M0 0Z" fill="url(#g)"/>'),'fills'),
      ('style',wrap('<path style="fill: red" d="M0 0Z"/>'),'style'),
      ('stroke',wrap('<path stroke="#fff" d="M0 0Z"/>'),'stroke'),
      ('unsupported-axis',wrap('<path transform="rotate(5)" d="M0 0Z"/>'),'rotate'),
      ('group-opacity',wrap('<g opacity=".5"><path d="M0 0Z"/></g>'),'opacity'),
      ('text',wrap('<text x="0" y="1">Oops</text>'),'text'),
      ('arc',wrap('<path id="unsupported" d="M0 0A1 1 0 0 1 2 2"/>'),'unsupported'),
      ('bad-number',wrap('<path d="M1e99 0Z"/>'),'bounds'),
      ('bad-arguments',wrap('<path d="M1 0L2Z"/>'),'arguments'),
      ('missing-viewbox',f'<svg xmlns="{SVG}"><path d="M1 1L2 2Z"/></svg>','viewBox')]
    for name,xml,why in bads:
        src=d/(f'reject-{name}.svg');src.write_text(xml);out=d/(f'reject-{name}.vector.json')
        r=subprocess.run([*imp,str(src),str(out),'--width','100','--height','80'],capture_output=True,text=True)
        assert r.returncode and not out.exists() and why.lower() in r.stderr.lower(),(name,r.stderr)

    if args.chromium:
        from playwright.sync_api import sync_playwright
        from PIL import Image
        import io
        fixtures=[(d/(name+'.svg'),[(101,80),(201,157),(403,313)]) for name,_ in synthetic]
        for src in args.logo:
            assert src.is_file()
            fixtures.append((src,[(157,47),(313,94),(627,187),(1253,374)]))
        with sync_playwright() as playwright:
            browser=playwright.chromium.launch(executable_path=str(args.chromium),headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
            context=browser.new_context(device_scale_factor=1,viewport={'width':1253,'height':374})
            # Isolate comparison to local supplied, prevalidated SVG data.
            context.route('**/*',lambda route:route.abort())
            page=context.new_page()
            for src,sizes in fixtures:
                for w,h in sizes:
                    name=f'chromium-{src.stem}-{w}'
                    conv=d/(name+'.vector.json')
                    subprocess.run([*imp,str(src),str(conv),'--width',str(w),'--height',str(h)],check=True,stdout=subprocess.DEVNULL)
                    native,sec=render(name+'-native',json.loads(conv.read_text()))
                    b64=base64.b64encode(src.read_bytes()).decode('ascii')
                    page.set_viewport_size({'width':w,'height':h})
                    page.set_content(f'<html><head><style>html,body{{margin:0;padding:0;background:transparent;width:{w}px;height:{h}px}}img{{display:block}}</style></head><body><img src="data:image/svg+xml;base64,{b64}" width="{w}" height="{h}"></body></html>')
                    page.locator('img').evaluate('(e)=>e.decode()')
                    png=page.screenshot(omit_background=True)
                    ref=Image.open(io.BytesIO(png)).convert('RGBA').tobytes()
                    assert len(ref)==len(native)==w*h*4
                    A=native[3::4];B=ref[3::4]
                    sa={i for i,a in enumerate(A) if a>=128};sb={i for i,a in enumerate(B) if a>=128}
                    iou=len(sa&sb)/max(1,len(sa|sb))
                    soft=sum(min(a,b) for a,b in zip(A,B))/max(1,sum(max(a,b) for a,b in zip(A,B)))
                    alpha_mae=sum(abs(a-b) for a,b in zip(A,B))/(w*h)
                    premul_mae=sum(abs(native[i+k]*native[i+3]-ref[i+k]*ref[i+3]) for i in range(0,len(ref),4) for k in range(3))/(w*h*3*255)
                    assert iou>.945 and soft>.93 and alpha_mae<2.5 and premul_mae<2.5,(src,w,h,iou,soft,alpha_mae,premul_mae)
                    (d/(name+'.browser.png')).write_bytes(png)
                    Image.frombytes('RGBA',(w,h),native).save(d/(name+'.native.png'))
                    results.append({'case':name,'source_sha256':hashlib.sha256(src.read_bytes()).hexdigest(),'w':w,'h':h,'alpha_iou128':round(iou,6),
                        'soft_alpha_iou':round(soft,6),'mean_alpha_code_error':round(alpha_mae,6),
                        'mean_premul_rgb_code_error':round(premul_mae,6),'render_s':round(sec,5)})
            browser.close()
    else:
        assert not args.logo,'--logo requires --chromium'
    print(json.dumps({'cases':results,'fixtures':str(d) if args.keep else 'temporary'},indent=2))


if __name__=='__main__':
    main()
