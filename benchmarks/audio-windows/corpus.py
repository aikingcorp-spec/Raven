"""Small-footprint 120s stereo AAC/B-frame corpus, synthetic nonmusical noise pulses only."""
import argparse,array,json,math,random,subprocess as sp,sys,wave
from pathlib import Path
ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('newdir',type=Path);a=ap.parse_args();d=a.newdir.resolve();d.mkdir(exist_ok=False)
sr=48000;length=120;fps=30
def ff(*cmd):sp.run(['ffmpeg','-v','error','-nostdin','-filter_threads','1',*map(str,cmd)],check=True)
ff('-f','lavfi','-i',f'testsrc2=size=160x90:rate={fps}:duration={length}','-an','-c:v','libx264','-threads','1','-preset','veryfast','-crf','21','-g','30','-bf','2','-x264-params','scenecut=0:open-gop=0:b-adapt=0','-pix_fmt','yuv420p',d/'video.mp4')
for name,seed in [('a',993),('b',3622)]:
 r=random.Random(seed);p=d/(name+'.wav')
 with wave.open(str(p),'wb') as wf:
  wf.setparams((2,2,sr,0,'NONE','not compressed'))
  for sec in range(length):
   raw=array.array('h',[0])*(2*sr)
   for t in range(0,sr-sr//10,sr//10):
    start=t+r.randrange(sr//40);width=r.randrange(sr//120,sr//50);y=[0.,0.]
    for i in range(width):
     for c in range(2):
      y[c]=.7*y[c]+.3*r.uniform(-1,1)
      raw[(i+start)*2+c]=round(22000*y[c]*(1-abs(2*i/width-1)))
   if sys.byteorder!='little':raw.byteswap()
   wf.writeframes(raw.tobytes())
 ff('-i',d/'video.mp4','-i',p,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','128k','-movie_timescale','35280000',d/(name+'.mp4'));p.unlink()
def clip(source,start,end,over=0):
 x={'source':source+'.mp4','in':start,'out':end}
 if over:x['transition']={'type':'dissolve','frames':over}
 return x
plans={'early-control':[clip('a',9,69)],'single-tail':[clip('a',3490,3514)],
 'same-eight-tail':[clip('a',i,i+12) for i in [3452,3380,3428,3452,3520,3428,3380,3452]],
 'intercut-overlap':[clip(s,i,i+24,5 if k in (1,3,6) else 0) for k,(s,i) in enumerate([('a',3400),('b',3460),('a',3413),('a',3400),('b',3469),('a',3408),('b',3460),('a',3400)])],
 # Two reversed requests span >32 MiB of fp32 stereo at 48 kHz: real budget overflow control.
 'overbudget':[clip('a',1470,3570),clip('a',15,1350)],
 # Individually legal, cumulatively >32 MiB. Second repeated source cannot allocate another full window.
 'shared-budget':[clip('a',715,2085),clip('b',1020,2400),clip('a',1100,1105),clip('b',1700,1709)]}
for n,clips in plans.items():(d/(n+'.json')).write_text(json.dumps({'schema':'raven.edit/v1','fps':fps,'audio':'source','clips':clips},indent=2)+'\n')
