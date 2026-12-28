#!/usr/bin/env python3
"""Deterministic, original pixel/geometry ground truth for rav follow. No downloads.
python3 tests/follow.py /path/to/rav [--keep DIR] [--seed 20261229]
Requires Python 3 and ffmpeg with libx264; only stdlib is imported.
"""
import argparse, json, math, pathlib, random, statistics, subprocess, sys, tempfile, time

def card(w,h,seed,low=False):
    rng=random.Random(seed); lo,hi=(99,119) if low else (52,207)
    rows=[bytearray([lo]) * w for _ in range(h)]
    def rect(x,y,a,b,c):
        for j in range(y,min(y+b,h)):rows[j][x:min(x+a,w)]=bytes([c])*max(0,min(a,w-x))
    rect(1,1,w-2,h-2,lo+4); rect(3,3,w//3,h//3,hi); rect(w//2+1,4,w//3,3,hi-6)
    for j in range(h//2,h-3,5):
        x=4
        while x<w-5:
            a=rng.randint(2,7); rect(x,j,a,rng.randint(1,3),rng.randint(hi-6,hi));x+=a+rng.randint(1,4)
    rect(w-9,h-9,5,5,hi)
    return rows

def fixture(path,case,seed):
    w,h=320,180;frames=68
    if case=='ambiguity':frames=32
    if case=='flat':frames=12
    basew,baseh=(56,38) if case!='ambiguity' else (36,30)
    tex=card(basew,baseh,seed,low=(case=='low-ui'))
    if case=='flat': tex=[bytes([110])*basew for _ in range(baseh)]
    # Generated scene with independent pan, tonal variation, and thin ink-like shapes.
    pattern=[bytes(int(73+17*math.sin((x+2*y)/31)+11*math.cos((3*x-y)/42)
                +8*((x//23 + y//15) % 2)) for x in range(w)) for y in range(h)]
    gt={}
    p=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo',
        '-pixel_format','gray','-video_size',f'{w}x{h}','-framerate','24','-i','pipe:0',
        '-c:v','libx264','-threads','1','-crf','22','-pix_fmt','yuv420p',str(path)],stdin=subprocess.PIPE)
    for t in range(frames):
        b=[bytearray(row[(2*t)%w:]+row[:(2*t)%w]) for row in (pattern[(y+t//3)%h] for y in range(h))]
        s=1+.28*math.sin(t*.057) if case in ('low-ui','edge-return') else 1
        cw=round(basew*s);ch=round(baseh*s)
        if case=='edge-return':
            # leaves ~one-third of box beyond the left edge, vanishes, returns elsewhere.
            x=round(54-2.7*t) if t<28 else round(145+1.4*(t-39));y=round(62+12*math.sin(t*.12))
            if t>=49:x=round(163+2.5*(t-49))
        elif case=='ambiguity': x=130;y=74
        else: x=round(20+2.9*t);y=round(56+21*math.sin(t*.077))
        def paint(x,y):
            xm=[k*basew//cw for k in range(cw)];left=max(0,-x);right=min(cw,w-x)
            for j in range(max(0,-y),min(ch,h-y)):
                row=tex[j*baseh//ch]
                if right>left:b[y+j][x+left:x+right]=bytes(row[i] for i in xm[left:right])
        if case=='edge-return' and 28<=t<39:gt[t]=None
        elif case=='ambiguity' and 11<=t<18:
            # two identical nearby alternatives instead of the previous centre.
            paint(x-20,y);paint(x+20,y);gt[t]=None
        else:
            paint(x,y)
            gt[t]=None if case=='flat' and t>0 else (x,y,cw,ch)
        p.stdin.write(b''.join(b))
    p.stdin.close()
    if p.wait()!=0:raise RuntimeError('ffmpeg encode failed')
    return w,h,gt

def chroma_fixture(path,seed):
    # Equal Y for the entire scene: a luma-only tracker must fail on this.
    w,h,n=320,180,52;cw,ch=68,44;tile=card(cw//2,ch//2,seed)
    pipe=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','yuv420p',
       '-video_size',f'{w}x{h}','-framerate','24','-i','pipe:0','-c:v','libx264','-qp','0',
       '-pix_fmt','yuv420p','-threads','1',str(path)],stdin=subprocess.PIPE)
    truth={};Y=bytes([120])*(w*h);V=bytes([131])*(w*h//4)
    for f in range(n):
        U=[bytearray(115+((x//9+(j+f)//5)%3)*4 for x in range(w//2)) for j in range(h//2)]
        x=18+4*f;y=36+2*round(9*math.sin(.11*f))
        if 23<=f<=27:truth[f]=None
        else:
            for j,row in enumerate(tile):U[y//2+j][x//2:x//2+cw//2]=row
            truth[f]=(x,y,cw,ch)
        pipe.stdin.write(Y+b''.join(U)+V)
    pipe.stdin.close()
    if pipe.wait():raise RuntimeError('chroma fixture encoding failed')
    return w,h,truth

def iou(a,b):
    x,y,w,h=a; xx,yy,ww,hh=b
    intersection=max(0,min(x+w,xx+ww)-max(x,xx))*max(0,min(y+h,yy+hh)-max(y,yy))
    return intersection/(w*h+ww*hh-intersection)

def run(rav,temp,case,seed,seedframe):
    video=temp/(case+'.mp4');out=temp/(case+'.json')
    w,h,gt=chroma_fixture(video,seed) if case=='chroma-ui' else fixture(video,case,seed)
    b=[n/d for n,d in zip(gt[seedframe],(w,h,w,h))]
    t=time.perf_counter()
    subprocess.run([rav,'follow',str(video),str(out),str(seedframe),*map(str,b)],check=True,stdout=subprocess.DEVNULL)
    duration=time.perf_counter()-t
    j=json.loads(out.read_text()); assert j['schema']=='raven.track/v1' and j['frames']==len(gt)
    pred={k['frame']:[v*d for v,d in zip(k['box'],(w,h,w,h))] for sec in j['segments'] for k in sec['keys']}
    scores=[iou(pred[f],box) if f in pred else 0 for f,box in gt.items() if f>=seedframe and box]
    false_frames=[f for f,box in gt.items() if box is None and f in pred]
    misses=[f for f,box in gt.items() if f>=seedframe and box and (f not in pred or iou(pred[f],box)<.5)]
    if case=='chroma-ui':assert j['signal_plane']=='Cb',j['signal_plane']
    assert not any(f<seedframe for f in pred)
    assert set(pred)=={f for sec in j['segments'] for f in range(sec['keys'][0]['frame'],sec['keys'][-1]['frame']+1)}
    return {'case':case,'seed_frame':seedframe,'visible':len(scores),'median_iou':round(statistics.median(scores),4),
            'mean_iou':round(statistics.mean(scores),4),'success_iou50':round(sum(v>=.5 for v in scores)/len(scores),4),
            'bad_visible_frames':misses,'false_frames':false_frames,'elapsed_s':round(duration,4),
            'decoded_fps':round(len(gt)/duration,1),'summary':j['summary']}
def opencv_baseline(method,video,out,box):
    """Optional reference: pin opencv-contrib-python-headless==4.12.0.88.
    Examples in docs/FOLLOW.md. No tuning by video or access to oracle labels.
    """
    import cv2
    cv2.setNumThreads(1)
    start=time.perf_counter(); cap=cv2.VideoCapture(str(video))
    fps=cap.get(cv2.CAP_PROP_FPS); n=0; segs=[]; keys=[]
    tracker=None; template=None
    while True:
        ok,image=cap.read()
        if not ok:break
        H,W=image.shape[:2]
        # Identical analysis dimensions for both reference implementations.
        s=max(1,math.ceil(max(W,H)/768))
        if s>1:image=cv2.resize(image,((W+s-1)//s,(H+s-1)//s),interpolation=cv2.INTER_AREA)
        h,w=image.shape[:2]; gray=cv2.cvtColor(image,cv2.COLOR_BGR2GRAY)
        if n==0:
            rect=tuple(round(v*d) for v,d in zip(box,(w,h,w,h)));x,y,bw,bh=rect
            if method=='csrt':
                tracker=cv2.TrackerCSRT_create();tracker.init(image,rect)
            else:template=gray[y:y+bh,x:x+bw].copy()
            det=rect
        elif method=='csrt':
            ok,det=tracker.update(image)
            if not ok:det=None
        else:
            result=cv2.matchTemplate(gray,template,cv2.TM_CCOEFF_NORMED)
            _,score,_,(x,y)=cv2.minMaxLoc(result)
            det=(x,y,bw,bh) if score>=.70 else None
        if det is not None: keys.append({'frame':n,'box':[v/d for v,d in zip(det,(w,h,w,h))]})
        elif keys:segs.append({'keys':keys});keys=[]
        n+=1
    if keys:segs.append({'keys':keys})
    cap.release()
    if not n: raise ValueError('no video frames')
    result={'schema':'raven.track/v1','method':method,'frames':n,'fps':fps,'segments':segs,
            'opencv_version':cv2.__version__,'analysis_scale':s,'elapsed_s':round(time.perf_counter()-start,4)}
    pathlib.Path(out).write_text(json.dumps(result))
    print(method,video,cv2.__version__,n,result['elapsed_s'])
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('rav',nargs='?')
    ap.add_argument('--opencv', choices=['csrt','ncc']);ap.add_argument('--input');ap.add_argument('--output')
    ap.add_argument('--box', nargs=4,type=float);ap.add_argument('--keep',type=pathlib.Path)
    ap.add_argument('--seed',type=int,default=20261229);args=ap.parse_args()
    if args.opencv:
        if args.output and pathlib.Path(args.output).exists():ap.error('output exists; choose a new filename')
        if not (args.input and args.output and args.box):ap.error('--opencv requires --input --output --box X Y W H')
        opencv_baseline(args.opencv,args.input,args.output,args.box);return
    if not args.rav:ap.error('provide the path to rav')
    scratch=tempfile.TemporaryDirectory();folder=pathlib.Path(scratch.name)
    if args.keep:
        args.keep.mkdir(parents=True,exist_ok=True);folder=pathlib.Path(tempfile.mkdtemp(prefix='follow-',dir=args.keep))
        print(f'fixtures: {folder}',file=sys.stderr)
    records=[run(str(pathlib.Path(args.rav).resolve()),folder,case,args.seed+i*327 if i else args.seed,start)
             for i,(case,start) in enumerate([('low-ui',4),('edge-return',0),('ambiguity',0),('flat',0),('chroma-ui',0)])]
    print(json.dumps(records,indent=2),flush=True)
    for r in records:
        assert r['success_iou50']>=.90 and r['median_iou']>=.85, r
        assert not r['false_frames'],r
if __name__=='__main__':main()
