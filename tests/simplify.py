#!/usr/bin/env python3
"""Original, deterministic simplify oracle. Python stdlib and ffmpeg with libx264.
python3 tests/simplify.py ./build/rav [--keep DIR]
"""
import argparse, bisect, hashlib, json, math, pathlib, random, subprocess, sys, tempfile, time

def sample(seg,n):
    keys=seg['keys'];idx=bisect.bisect_left(keys,n,key=lambda k:k['frame']);b=keys[idx]
    if b['frame']==n:return tuple(b['box'])+(b.get('opacity',1.),)
    a=keys[idx-1];t=(n-a['frame'])/(b['frame']-a['frame'])
    if a.get('ease')=='hold': t=0
    if a.get('ease')=='smoothstep':t=t*t*(3-2*t)
    return tuple(x+(y-x)*t for x,y in zip(a['box']+[a.get('opacity',1)],b['box']+[b.get('opacity',1)]))

def edges(q,w,h):
    x,y,bw,bh,opacity=q
    return x*w,y*h,(x+bw)*w,(y+bh)*h,opacity

def compare(orig,simple,tol,op):
    w,h=orig['source_size'];a=orig['segments'];b=simple['segments'];assert len(a)==len(b)
    worst=worsto=0.;visible=0
    for a,b in zip(a,b):
        span=[a['keys'][0]['frame'],a['keys'][-1]['frame']]
        assert span==[b['keys'][0]['frame'],b['keys'][-1]['frame']]
        for f in range(span[0],span[-1]+1):
            left=edges(sample(a,f),w,h);right=edges(sample(b,f),w,h);visible+=1
            worst=max(worst,max(abs(x-y) for x,y in zip(left[:4],right[:4])))
            worsto=max(worsto,abs(left[-1]-right[-1]))
    assert worst<=tol+1e-10 and worsto<=op+1e-12,(worst,worsto,tol,op)
    report=simple['simplification']
    assert abs(report['max_edge_error_px']-worst)<1.e-8 and abs(report['max_opacity_error']-worsto)<1.e-11
    assert report['visible_frames_verified']==visible and report['output_keys']<=report['input_keys']
    return worst,worsto

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('rav');ap.add_argument('--keep',type=pathlib.Path)
    ap.add_argument('--skip-render',action='store_true'); args=ap.parse_args()
    rav=str(pathlib.Path(args.rav).resolve());scratch=tempfile.TemporaryDirectory()
    d=pathlib.Path(scratch.name)
    if args.keep:
        args.keep.mkdir(parents=True,exist_ok=True);d=pathlib.Path(tempfile.mkdtemp(prefix='simplify-',dir=args.keep))
        print(f'fixtures: {d}',file=sys.stderr)
    def write(path,obj):path.write_text(json.dumps(obj,separators=(',',':'))+'\n')
    def raw(case,segments,width=960,height=540):
        return {'schema':'raven.track/v1','fps':24,'source_size':[width,height],
                'frames':max([x['keys'][-1]['frame'] for x in segments]+[0])+1,'segments':segments,
                'summary':{'oracle':case,'note':'source summary must remain labelled'}}
    reports=[]
    def run(name,doc,px,op):
        src=d/(name+'.json');out=d/(name+'-compact.json');write(src,doc)
        if out.exists():out.unlink()
        t=time.perf_counter()
        subprocess.run([rav,'simplify',str(src),str(out),str(px),str(op)],check=True,stdout=subprocess.DEVNULL)
        sec=time.perf_counter()-t
        j=json.loads(out.read_text());e,o=compare(doc,j,px,op)
        subprocess.run([rav,'validate',str(out)],check=True,stdout=subprocess.DEVNULL)
        assert j['simplification']['source_summary']==doc['summary']
        reports.append({'case':name,'input_keys':j['simplification']['input_keys'],'output_keys':j['simplification']['output_keys'],
                     'compact_source_bytes':len(json.dumps(doc,separators=(',',':'))),
                     'compact_result_bytes':len(json.dumps(j,separators=(',',':'))),
                     'max_edge_error_px':round(e,8),'max_alpha_error':round(o,8),'seconds':round(sec,4)})
        return j
    same=[{'frame':f,'box':[.25,.25,.25,.25],'confidence':.98} for f in range(32)]
    for k in same[1::7]:k['opacity']=1.0
    constant=raw('gapped constant',[{'keys':same[:14]},{'keys':same[17:]}],128,96)
    simple=run('gapped-stable',constant,.1,.001)
    assert [len(s['keys']) for s in simple['segments']]==[2,2]
    fly=[]
    for f in range(300):
        fly.append({'frame':f,'box':[.1+.0009*f+.004*math.sin(f/12),.4+.12*math.sin(f/80),
                                  .31+.06*math.sin(f/40),.21+.01*math.cos(f/15)],
                    'opacity':.4+.38*math.sin(f/34),'confidence':.9})
    dense=raw('curved tween',[{'keys':fly}],960,540)
    j=run('curves',dense,.75,.006);assert sum(len(s['keys']) for s in j['segments'])<90
    noisy=random.Random(8181)
    mixed=[{'keys':[
        {'frame':f,'box':[noisy.uniform(-.5,.5),noisy.uniform(-.2,.8),noisy.uniform(.1,1.2),noisy.uniform(.1,.86)],
         'opacity':(0 if i==0 else noisy.random()),'ease':('hold','smoothstep','linear')[i%3]}
        for i,f in enumerate((0,24,51,75,77,80,113))]},
        {'keys':[{'frame':145,'box':[.35,.5,.3,.2],'opacity':0.}]}]
    mixed=raw('hold+smoothstep+clipping',mixed,1080,1920)
    run('mixed',mixed,.20,.001);run('identity',mixed,0,0)
    # An easing curve that is already concise must not be expanded just to
    # demonstrate compaction. A million-frame single gap is invisible.
    long=raw('far apart point segments',[{'keys':[{'frame':0,'box':[0,0,1,1]}]},
         {'keys':[{'frame':999999,'box':[0,0,1,1]}]}])
    run('empty-gap-cost',long,1,.1)
    # If many originals are smoothstep/hold, a generated interpolation point
    # may be selected. Never attribute source confidence to inserted measurements.
    sparse=[{'frame':i,'box':[.1+i*.001,.2,.4,.3]} for i in range(0,90,2)]
    sparse[12]['ease']='hold';sparse[12]['opacity']=0.;sparse[13]['opacity']=1.
    inserted=run('holds-with-dense-neighbours',raw('provenance',[{'keys':sparse}]),.1,.001)
    original_indices={k['frame'] for k in sparse}
    for seg in inserted['segments']:
        for k in seg['keys']:
            if k['frame'] not in original_indices:assert 'confidence' not in k and 'evidence' not in k
    bad=dict(dense);bad.pop('source_size'); path=d/'nosize.json';write(path,bad)
    badout=d/'invalid-never-created.json'
    r=subprocess.run([rav,'simplify',str(path),str(badout),'0.4'],capture_output=True,text=True)
    assert r.returncode!=0 and 'source_size' in r.stderr and not badout.exists()
    if not args.skip_render:
        base=d/'plate.mp4';asset=d/'badge.ppm'
        subprocess.run(['ffmpeg','-loglevel','error','-y','-f','lavfi','-i','color=c=0x1c2432:s=128x96:r=24',
                        '-frames:v','32','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',str(base)],check=True)
        asset.write_bytes(b'P6\n4 4\n255\n'+bytes([246,185,67,10,177,155])*8)
        outs=[]
        for k in ['gapped-stable','gapped-stable-compact']:
            movie=d/(k+'.mp4')
            if movie.exists():movie.unlink()
            subprocess.run([rav,'stamp',str(base),str(d/(k+'.json')),str(asset),str(movie)],check=True,stdout=subprocess.DEVNULL)
            r=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(movie),'-pix_fmt','yuv420p','-f','rawvideo','pipe:1'])
            outs.append(hashlib.sha256(r).hexdigest())
        assert outs[0]==outs[1],outs
        reports[0]['rendered_yuv_sha256']=outs[0];reports[0]['pixel_identity_frames']=32
    print(json.dumps(reports,indent=2))
if __name__=='__main__':main()
