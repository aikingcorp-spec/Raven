"""Independent whole-plane decode of the expected and observed native transition. No hardcoded reference output pixels."""
from pathlib import Path
import numpy as np,subprocess as sp,math,json,hashlib
from PIL import Image,ImageDraw,ImageFont
from verify import read_frames
O=Path(__file__).resolve().parent/'out';D=O/'transitions';W,H=1280,720
def yuv(p,ns):
 seq=sorted(set(ns));f='select='+('+'.join('eq(n\\,%d)'%n for n in seq));data=sp.check_output(['ffmpeg','-v','error','-i',str(p),'-vf',f,'-fps_mode','vfr','-threads','1','-f','rawvideo','-pix_fmt','yuv420p','pipe:1']);a=np.frombuffer(data,np.uint8).reshape((len(seq),-1))
 return {n:[row[:W*H].reshape(H,W).astype('float32'),row[W*H:W*H*5//4].reshape(H//2,W//2).astype('float32'),row[W*H*5//4:].reshape(H//2,W//2).astype('float32')] for n,row in zip(seq,a)}
def run(fn='VNBot-Ca-Sang-transition-cut.mp4'):
 video=D/fn;truth=json.load(open(D/'expected.json'));probe=json.loads(sp.check_output(['ffprobe','-v','error','-count_frames','-show_entries','stream=codec_name,codec_type,width,height,nb_read_frames,duration','-of','json',video]))['streams'];assert len(probe)==1 and int(probe[0]['nb_read_frames'])==truth['total']==554
 suf=Path(fn).stem;rep={};allns=[]
 for mode,j in [('wipe_interval',1),('dissolve_interval',5)]:
  start,end=truth[mode];n=end-start;oldlen=json.load(open(D/'purposeful.json'))['clips'][j-1]['out'];old=yuv(O/f'plate-{j-1:02d}.mp4',range(oldlen-n,oldlen));inc=yuv(O/f'plate-{j:02d}.mp4',range(n));obs=yuv(video,range(start,end));row=[]
  for k in range(n):
   before=old[oldlen-n+k];after=inc[k];measured=obs[start+k];u=(k+1)/(n+1);p=u*u*(3-2*u);cut=round(W*p);errors=[]
   for c,(l,r,t) in enumerate(zip(before,after,measured)):
    rate=1 if c==0 else 2;xs=np.arange(t.shape[1])*rate;ys=np.arange(t.shape[0])*rate
    m=np.ones(t.shape,bool)
    if mode=='wipe_interval':e=l.copy();e[:,xs+rate<=cut]=r[:,xs+rate<=cut];e[:,(xs<cut)&(xs+rate>cut)]=(l[:,(xs<cut)&(xs+rate>cut)]+r[:,(xs<cut)&(xs+rate>cut)])*.5
    else:
     e=l*(1-p)+r*p
     # Exclude independent brand overlay that intentionally begins late during dissolve; no other mask.
     m &= ~((ys[:,None]>=.24*H)&(ys[:,None]<.5*H)&(xs[None,:]>=.29*W)&(xs[None,:]<.73*W))
    errors.append(round(float(np.mean(np.abs(e[m]-t[m]))),3))
   if mode=='dissolve_interval':
    delta=after[0]-before[0];idx=(np.abs(delta)>40);idx[165:370,358:948]=False;q=float(np.mean((measured[0]-before[0])[idx]/delta[idx]));metric=round(q,5)
   else:
    # Independent estimation of boundary directly on encoded pixels via best split objective.
    a=np.abs(measured[0]-before[0]).sum(0);b=np.abs(measured[0]-after[0]).sum(0);cost=np.r_[0,np.cumsum(b-a)]+a.sum();metric=int(np.argmin(cost))
   row.append({'f':start+k,'alpha_expected':round(p,5),'expected_boundary':cut if mode=='wipe_interval' else None,'measured_boundary_or_alpha':metric,'luma_cb_cr_mae':errors})
  rep[mode]=row;allns.extend([start,start+n//2,end-1])
 # A few key samples around moving reveal and gentle resolve. Actual output frames, no UI relayout here.
 images=read_frames(video,allns);sheet=Image.new('RGB',(3*347,2*224),'#182a1d');d=ImageDraw.Draw(sheet);font=ImageFont.truetype('DejaVuSans.ttf',15)
 for j,num in enumerate(allns):
  im=Image.fromarray(images[num].astype("uint8")).resize((337,189),Image.Resampling.LANCZOS);x=5+(j%3)*347;y=4+(j//3)*224;sheet.paste(im,(x,y));d.text((x,y+194),f'{"Reveal" if j<3 else "Resolve"} · f{num}',font=font,fill='white')
 sheet.save(D/(suf+'-transitions.jpg'),quality=92);r={'source_sha256':hashlib.sha256(video.read_bytes()).hexdigest(),'streams':probe,'mode':rep};(D/(suf+'-comparison.json')).write_text(json.dumps(r,indent=2)+'\n')
 print(fn,r['source_sha256'],'max boundary error',max(abs(a['expected_boundary']-a['measured_boundary_or_alpha']) for a in rep['wipe_interval']),'dissolve alpha max error',max(abs(a['alpha_expected']-a['measured_boundary_or_alpha']) for a in rep['dissolve_interval']),'mean YCbCr MAE',np.array([k['luma_cb_cr_mae'] for rows in rep.values() for k in rows]).mean(axis=0).round(3))
if __name__=='__main__':
 import sys
 run(*sys.argv[1:])
