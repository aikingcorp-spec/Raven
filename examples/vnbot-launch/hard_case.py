#!/usr/bin/env python3
"""Held-out detector stress fixture assembled from original VNBot UI plates, not synthetic solids.
Keeps the authored boundaries, transient events and source metrics separate from predictions."""
import json,sys,subprocess as sp,pathlib,hashlib,math
import numpy as np
from PIL import Image,ImageDraw
from render_native import OUT
W,H,N,FPS=480,270,216,24
TRUTH=[37,87,126,181]
def crop(f,z,dx,dy):
 iw,ih=f.size;cw=iw/z;ch=ih/z;left=(iw-cw)*dx;top=(ih-ch)*dy
 return f.transform((W,H),Image.Transform.EXTENT,(left,top,left+cw,top+ch),Image.Resampling.BICUBIC)
def samples():
 picks=[(1,30),(4,50),(2,69),(3,46),(0,32)];ret=[]
 for p,n in picks:
  raw=sp.check_output(['ffmpeg','-loglevel','error','-threads','1','-i',str(OUT/f'plate-{p:02d}.mp4'),'-vf','select=eq(n\\,%d),scale=768:432'%n,'-frames:v','1','-f','rawvideo','-threads','1','-pix_fmt','rgb24','pipe:1'])
  ret.append(Image.frombytes('RGB',(768,432),raw))
 return ret
def build():
 refs=samples(); loc=[0]+TRUTH+[N];path=OUT/'heldout-motion.mp4';reference=OUT/'heldout-truth.json'
 cmds=['ffmpeg','-y','-loglevel','error','-framerate','24','-s',f'{W}x{H}','-f','rawvideo','-pix_fmt','rgb24','-i','pipe:0','-an','-threads','1','-vf','scale=out_color_matrix=bt709:out_range=tv','-colorspace','bt709','-color_range','tv','-color_trc','bt709','-color_primaries','bt709','-c:v','libx264','-crf','18','-pix_fmt','yuv420p',str(path)]
 with sp.Popen(cmds,stdin=sp.PIPE) as proc:
  for frame in range(N):
   j=sum(frame>=c for c in TRUTH);u=(frame-loc[j])/max(1,(loc[j+1]-loc[j]-1));w=math.sin(2*math.pi*u);ix=.35+.26*math.sin(1.7*u+.7*j);iy=.48+.30*math.sin(2.8*u+j)
   scale=1.06+.09*u
   if 149<=frame<=164: # same physical shot; fast camera excursion and recovery
    shake=math.sin(math.pi*(frame-149)/15);ix=min(1,ix+.5*shake);scale+=.12*shake
   pic=crop(refs[j],scale,ix,iy);arr=np.asarray(pic).astype(float)
   if j in (0,1):
    # deliberate shared grade and similar backgrounds, different semantic content and spatial geometry
    arr=.88*arr + .12*np.array([225.,236.,221.])
   if 63<=frame<=65:  # no edit, transient warm exposure then return
    v={63:.43,64:.29,65:.11}[frame];arr=arr*(1-v)+np.array([255.,255.,239.])*v
   if frame in (126,127,128): # separate designed impact on a TRUE transition
    v={126:.32,127:.18,128:.07}[frame];arr=arr*(1-v)+np.array([245.,255.,235.])*v
   if frame==192:arr[:]=[245,247,239] # single frame flash
   proc.stdin.write(arr.clip(0,255).astype('uint8').tobytes())
  proc.stdin.close();assert proc.wait()==0
 gt=dict(schema='raven.fixture.truth/v1',source='original VNBot component plates from public pinned landing',frames=N,fps=24,resolution=[W,H],cuts=TRUTH,noncuts=[{'frames':[63,64,65],'kind':'same-shot exposure ramp'},{'frames':[149,164],'kind':'same continuous shot; camera whip and recovery'},{'frames':[192],'kind':'one-frame flash returning to same shot'}],cut_with_transient={'frame':126,'settles_at':129},sha256=hashlib.sha256(path.read_bytes()).hexdigest());reference.write_text(json.dumps(gt,indent=2)+'\n');return path
def measure(rav,name):
 p=OUT/'heldout-motion.mp4';raw=OUT/f'heldout-inspect-{name}.json'
 sp.run([rav,'inspect',str(p),str(raw)],check=True)
 pred=[c['frame'] for c in json.loads(raw.read_text())['cuts']]
 pairs=[];assigned=set()
 for a in TRUTH:
  candidates=[(abs(v-a),v) for v in pred if v not in assigned and abs(v-a)<=2]
  if candidates:
   v=min(candidates)[1];pairs.append((a,v));assigned.add(v)
 result={'schema':'raven.qc.cut/v1','truth':TRUTH,'predicted':pred,'one_to_one_tolerance':2,'tp':len(pairs),'missed':[x for x in TRUTH if x not in dict(pairs)],'false_positives':[x for x in pred if x not in assigned],'source_sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'rav_sha256':hashlib.sha256(pathlib.Path(rav).read_bytes()).hexdigest()}
 print(result);(OUT/f'heldout-score-{name}.json').write_text(json.dumps(result,indent=2)+'\n')
if __name__=='__main__':
 if not (OUT/'heldout-motion.mp4').exists():build()
 measure(sys.argv[1],sys.argv[2])

