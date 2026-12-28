"""Empirical re-edit of the original six source clips, not a crossfade added to the flattened result."""
import json,os,sys,shutil,subprocess as sp,time
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw,ImageFont
R=Path(__file__).resolve().parent;O=R/'out';D=O/'transitions';D.mkdir(exist_ok=True);W,H=1280,720;FPS=24
def pam(a,p):
 a=np.ascontiguousarray(a,np.uint8);h,w=a.shape[:2];p.write_bytes(f'P7\nWIDTH {w}\nHEIGHT {h}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'.encode()+a.tobytes())
def main():
 orig=json.loads((O/'edit-endcard.json').read_text());track=json.loads((O/'endcard-track.json').read_text());clips=orig['clips'];N1,N2=10,12
 for c in clips:
  if not (D/c['source']).is_file():
   try:os.link(O/c['source'],D/c['source'])
   except OSError:shutil.copyfile(O/c['source'],D/c['source'])
 # Reveal left-to-right from the opening editorial card to the first working screen; no wipes between text-heavy steps.
 clips[1]['transition']=dict(type='wipe-ltr',frames=N1,ease='smoothstep')
 # Release the final files screen into the brand with a deliberately short, half-second resolve.
 clips[5]['transition']=dict(type='dissolve',frames=N2,ease='smoothstep')
 st=[];total=0
 for c in clips:
  st.append(total-c.get('transition',{}).get('frames',0));total=st[-1]+c['out']-c['in']
 last=st[-1];lp=[]
 for k in track['segments'][0]['keys']:
  kk=dict(k);kk.pop('confidence',None);kk['frame']-=N1+N2;rel=kk['frame']-last;u=np.clip((rel-5)/9,0.,1.);kk['opacity']=round(float(u*u*(3-2*u)),6);lp.append(kk)
 logo=Image.open(O/'endmark.ppm').convert('RGB');src=np.array(logo).astype('float32');bg=src[0,0];md=np.abs(src-bg).max(2);alpha=np.clip((md-2)/52,0,1);rgb=np.clip(bg+(src-bg)/np.maximum(alpha[:,:,None],1e-8),0,255).astype('uint8');rgba=np.dstack([rgb,(alpha*255).round()]);pam(rgba,D/'brand.pam')
 pr={'schema':'raven.edit/v1','fps':24,'audio':'mute','clips':clips,'layers':[{'asset':'brand.pam','sampling':'quality','segments':[{'keys':lp}]}]};(D/'purposeful.json').write_text(json.dumps(pr,indent=2)+'\n');(D/'expected.json').write_text(json.dumps({'starts':st,'total':total,'wipe_interval':[st[1],st[1]+N1],'dissolve_interval':[last,last+N2]})+'\n')
 if len(sys.argv)>1:
  rav=sys.argv[1];sp.run([rav,'validate',D/'purposeful.json'],check=True);t=time.perf_counter();sp.run([rav,'compose',D/'purposeful.json',D/(sys.argv[2] if len(sys.argv)>2 else 'VNBot-Ca-Sang-transition-cut.mp4')],check=True);(D/'elapsed.txt').write_text(str(time.perf_counter()-t)+'\n')
 print(st,total,'frames')
if __name__=='__main__':main()
