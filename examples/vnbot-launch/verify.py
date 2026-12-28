#!/usr/bin/env python3
"""QC the encoded Blood output, not the browser viewport or an authored screenshot."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import numpy as np, subprocess as sp, io,json,math,hashlib
from render_native import OUT,CUT,FPS,probe
W,H=1280,720
def read_frames(file,seq):
 seq=sorted(set(seq));filter='select='+('+'.join('eq(n\\,%d)'%n for n in seq))
 raw=sp.check_output(['ffmpeg','-loglevel','error','-threads','2','-i',str(file),'-vf',filter,'-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgb24','-threads','1','pipe:1'])
 ary=np.frombuffer(raw,np.uint8).reshape((len(seq),H,W,3))
 return {n:a for n,a in zip(seq,ary)}
def im(x):return Image.fromarray(x)
def td(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def main():
 final=OUT/'VNBot-Ca-Sang-Blood.mp4';marks=[34,123,239,354,455,540];looks=read_frames(final,marks);mont=Image.new('RGB',(1024,3*288))
 for i,n in enumerate(marks):mont.paste(im(looks[n]).resize((512,288),Image.Resampling.LANCZOS),((i%2)*512,int(i/2)*288))
 mont.save(OUT/'VNBot-QC.jpg',quality=93)
 samples={}; errs=[]; bgerr=[];markerr=[]
 for i,(a,b) in enumerate(zip(CUT,CUT[1:])):
  ix=[2,(b-a)//2,b-a-2];orig=read_frames(OUT/f'plate-{i:02d}.mp4',ix);new=read_frames(final,[n+a for n in ix])
  for n in ix:
   o,v=orig[n],new[a+n];delta=np.abs(o.astype(float)-v.astype(float))
   if i==5:
    roi=delta[190:400,405:878,:];outside=delta.copy();outside[160:405,390:900,:]=0
    markerr.append(round(float(roi.mean()),2));bgerr.append(round(float(outside.mean()),2))
   else:errs.append(round(float(delta.mean()),2))
   if i==5:samples[n]=(o,v)
 
 try:font=ImageFont.truetype('DejaVuSans.ttf',17)
 except OSError:font=ImageFont.load_default(size=17)
 sh=Image.new('RGB',(980,3*168+45),'#11291c');d=ImageDraw.Draw(sh)
 d.text((28,12),'BEFORE  /  Chromium plate',font=font,fill='#eef2dc');d.text((514,12),'AFTER  /  Blood composition',font=font,fill='#eef2dc')
 for row,(n,(o,v)) in enumerate(samples.items()):
  for c,x in enumerate([o,v]):sh.paste(im(x[152:470,250:1030]).resize((419,168),Image.Resampling.LANCZOS),(28+c*486,43+row*168))
 sh.save(OUT/'VNBot-Before-After.jpg',quality=92)
 assert max(errs)<3 and min(markerr)>4 and max(bgerr)<2,(errs,markerr,bgerr)
 truth=CUT[1:-1];doc=json.loads((OUT/'inspect-html-reference.json').read_text());got=[c['frame'] for c in doc['cuts']]
 def score(ref,obs,tol=2):
  # maximum-cardinality matching, then minimum total error; deterministic tie-break on earlier match
  from functools import lru_cache
  @lru_cache(None)
  def dp(i,j):
   if i>=len(ref) or j>=len(obs):return 0,0,()
   choices=[dp(i+1,j),dp(i,j+1)]
   if abs(ref[i]-obs[j])<=tol:
    c,e,m=dp(i+1,j+1);choices.append((c+1,e-abs(ref[i]-obs[j]),((ref[i],obs[j]),)+m))
   return max(choices,key=lambda e:(e[0],e[1]))
  count,err,m=dp(0,0);return dict(truth=ref,observed=obs,true_positive=count,missed=[f for f in ref if f not in dict(m)],false_positive=[f for f in obs if f not in dict((b,a) for a,b in m)],tolerance_frames=tol)
 result=dict(scoped_checks='18 decoded frames vs source; six representative QC frames + three final logo comparisons. Not a claim of universal design transfer.',real_cuts_baseline=score(truth,got),frames_compared=18,before_logo_rgb_MAE=errs,inserted_region_delta=markerr,outside_logo_delta=bgerr,sha256=td(final))
 (OUT/'verification.json').write_text(json.dumps(result,indent=2)+'\n')
 print(result)
if __name__=='__main__':main()

