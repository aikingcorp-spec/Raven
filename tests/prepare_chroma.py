"""Does normalized video put chroma samples at the location its metadata declares?
No version-dependent reference encoding is taken as ground truth. Authored sinusoidal codes have a known phase;
optional FFmpeg zscale comparison supplies a second implementation of the same geometric shift.
"""
import argparse,hashlib,json,math,statistics,subprocess as sp,tempfile
from pathlib import Path
W,H,T=160,80,3;CW,CH=W//2,H//2;AREA=W*H
LOC={'left':(0,.5),'center':(.5,.5),'topleft':(0,0),'top':(.5,0),'bottomleft':(0,1),'bottom':(.5,1)}
def check(b,m):
 if not b:raise AssertionError(m)
def ff(*args,input=None,check=True):
 return sp.run(['ffmpeg','-v','error','-filter_threads','1',*map(str,args)],input=input,capture_output=True,check=check).stdout
def source():
 return bytes([128]*AREA+[round(128+41*math.sin(2*math.pi*x/13)) for y in range(CH) for x in range(CW)]+[round(128+30*math.sin(2*math.pi*y/11)) for y in range(CH) for x in range(CW)])
def samples(p,opt=()):
 return ff('-i',p,*opt,'-map','0:v:0','-frames:v','1','-pix_fmt','yuv420p','-f','rawvideo','-threads','1','-')
def meta(p):
 return json.loads(sp.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=chroma_location,color_space,color_range,color_transfer,color_primaries','-of','json',p]))['streams'][0]
def fit(raw,plane,w=W,h=H,periods=(13,11),offset=0,axis=None,sign=1):
 # O(200*70) regression rather than iterating through the whole picture for every shift.
 cw,ch=w//2,h//2;c0=w*h+plane*cw*ch;axis=plane if axis is None else axis;counts=range(6,cw-6) if axis==0 else range(6,ch-6);other=range(6,ch-6) if axis==0 else range(6,cw-6)
 avg=[statistics.mean(raw[c0+(b*cw+a if axis==0 else a*cw+b)] for b in other) for a in counts];my=statistics.mean(avg);amp,period=((41,30)[plane],periods[plane])
 def error(delta):
  z=[math.sin(2*math.pi*(sign*n+offset+delta)/period) for n in counts];mx=statistics.mean(z);den=sum((x-mx)**2 for x in z);gain=sum((x-mx)*(y-my) for x,y in zip(z,avg))/den
  return sum((y-my-(x-mx)*gain)**2 for x,y in zip(z,avg)),gain
 points=[x/200 for x in range(-110,111)];best=min(points,key=lambda d:error(d)[0]);gain=error(best)[1];check(.60*amp<gain<1.25*amp,'chroma ramp contrast corrupted');return best
def exercise(rv,root):
 d=source();rows=[];has_zscale=' zscale ' in ff('-filters').decode()
 for ix,(loc,pos) in enumerate(LOC.items()):
  src=root/(loc+'-src.mp4');out=root/(loc+'-out.mkv');flags=['-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-color_range','tv','-chroma_sample_location',loc]
  ff('-f','rawvideo','-pix_fmt','yuv420p','-video_size',f'{W}x{H}','-framerate','5',*flags,'-i','pipe:0','-vf','setsar=1','-c:v','libx264','-threads','1','-preset','medium','-crf','0','-x264-params','chromaloc='+str(ix),'-pix_fmt','yuv420p',*flags,src,input=d*T)
  check(meta(src).get('chroma_location')==loc and samples(src)==d,'not a lossless, correctly tagged source: '+loc)
  res=sp.run([str(rv),'prepare-media',str(src),str(out),'--width',str(W),'--height',str(H),'--fps','5/1','--fit','contain','--mute'],capture_output=True)
  row={'source':loc,'pass':False}
  try:
   check(res.returncode==0 and out.is_file(),'normalization refusal: '+res.stderr.decode(errors='replace')[-190:])
   dst=meta(out).get('chroma_location');check(dst in LOC,'missing/unknown output siting');row['output']=dst
   exp=[(x-y)/2 for x,y in zip(LOC[dst],pos)];b=samples(out);meas=[fit(b,p) for p in range(2)];row.update({'analytic_expected_chroma_sample_shift':exp,'actual_shift':meas})
   if has_zscale:
    z=samples(src,('-vf',f'zscale=chromalin={loc}:chromal={dst}:filter=bilinear'));ref=[fit(z,p) for p in range(2)];row['optional_zimg_shift']=ref
    check(max(abs(a-b) for a,b in zip(ref,exp))<=.065,'independent zimg disagreed with analytic fixture')
   check(max(abs(a-b) for a,b in zip(meas,exp))<=.09,'output chroma phase differs from declared siting')
   row['pass']=True
  except Exception as e:row['error']=str(e)
  rows.append(row);print(row,flush=True)
 # RGB has a sample at each luma pixel. For a left-sited 4:2:0 export, horizontal
 # chroma must center at x=2*c, vertical at y=2*r+0.5. An ordinary centered
 # 2x2 box would incorrectly put both coordinates at half-integers.
 rgb=bytearray();periods=(5,7)
 for y in range(H):
  for x in range(W):
   yu=.5;cb=41*math.sin(math.pi*x/periods[0])/224;cr=30*math.sin(math.pi*y/periods[1])/224
   rr=yu+2*(1-.2126)*cr;bb=yu+2*(1-.0722)*cb;gg=(yu-.2126*rr-.0722*bb)/.7152
   rgb.extend([round(255*v) for v in (bb,gg,rr)]+[0])
 src=root/'packed-stripes.mkv';tags=['-color_primaries','bt709','-color_trc','bt709','-colorspace','rgb','-color_range','pc']
 ff('-f','rawvideo','-pix_fmt','bgr0','-video_size',f'{W}x{H}','-framerate','5',*tags,'-i','pipe:0','-vf','setsar=1','-c:v','ffv1','-threads','1',*tags,src,input=bytes(rgb)*T)
 assert meta(src)['color_space']=='gbr'
 chk=ff('-i',src,'-frames:v','1','-pix_fmt','bgr0','-f','rawvideo','-threads','1','-')
 check(all(chk[i::4]==rgb[i::4] for i in range(3)),'packed RGB color changed')
 for width in (W,130):
  # At 130x80 the centered cover crops exactly 15 source luma pixels, an odd
  # shift that would expose writing chroma on the original canvas grid by mistake.
  name='packed-RGB-stripes-'+str(width);out=root/(name+'.mkv');row={'source':name,'pass':False}
  try:
   res=sp.run([str(rv),'prepare-media',str(src),str(out),'--width',str(width),'--height',str(H),'--fps','5/1','--fit','cover','--mute'],capture_output=True)
   check(res.returncode==0,res.stderr.decode(errors='replace')[-180:]);loc=meta(out).get('chroma_location');check(loc in LOC,'generated chroma not tagged')
   b=samples(out);origin=((W-width)/4,0);exp=[p/2 for p in LOC[loc]];got=[fit(b,q,width,H,periods,origin[q]) for q in range(2)]
   row.update({'output':loc,'source_origin_chroma_samples':origin,'analytic_expected_chroma_sample_shift':exp,'actual_shift':got})
   if has_zscale:
    # Crop on the RGB grid BEFORE chroma conversion, including the odd offset.
    t=samples(src,('-vf',f'crop={width}:{H}:{(W-width)//2}:0,zscale=matrix=709:range=limited:chromal={loc}:filter=bilinear,format=yuv420p'))
    ref=[fit(t,q,width,H,periods,origin[q]) for q in range(2)];row['optional_zimg_shift']=ref
    check(max(abs(x-y) for x,y in zip(exp,ref))<=.08,'packed-RGB independent zimg disagreed with analytic fixture')
   check(max(abs(x-y) for x,y in zip(exp,got))<=.09,'packed-RGB chroma phase differs from coded output');row['pass']=True
  except Exception as e:row['error']=str(e)
  rows.append(row);print(row,flush=True)
 # Test color against the orientation transform, not just recognizable rotated geometry.
 # +90 display means destination (x,y) samples source (W-1-y,x). The color
 # wave travels backward down the output for U, across the output for V.
 src=root/'rot-src.mp4';out=root/'rot-out.mkv';row={'source':'center-rotated-90','pass':False}
 try:
  ff('-display_rotation:v:0','90','-i',root/'center-src.mp4','-map','0:v','-an','-c','copy',src)
  md=json.loads(sp.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_streams','-of','json',src]))['streams'][0]
  check(any(k.get('rotation')==90 for k in md.get('side_data_list',[])) and md['chroma_location']=='center','no tagged quarter-turn')
  res=sp.run([str(rv),'prepare-media',str(src),str(out),'--width',str(H),'--height',str(W),'--fps','5/1','--fit','contain','--mute'],capture_output=True)
  check(res.returncode==0,res.stderr.decode(errors='replace')[-180:]);b=samples(out);loc=meta(out).get('chroma_location');check(loc in LOC,'rotated output lacks coded chroma location')
  x,y=LOC[loc];exp=[-(y+.5)/2,(x-.5)/2];got=[fit(b,0,H,W,offset=(W-1)/2,axis=1,sign=-1),fit(b,1,H,W,axis=0)]
  row.update({'output':loc,'analytic_expected_chroma_sample_shift':exp,'actual_shift':got})
  if has_zscale:
   # Rotate full-chroma coded samples, not source subsampling labels.
   ref=ff('-noautorotate','-i',src,'-vf',f'zscale=chromalin=center:filter=bilinear,format=yuv444p,transpose=cclock,zscale=chromal={loc}:filter=bilinear,format=yuv420p','-map','0:v:0','-frames:v','1','-pix_fmt','yuv420p','-f','rawvideo','-threads','1','-')
   val=[fit(ref,0,H,W,offset=(W-1)/2,axis=1,sign=-1),fit(ref,1,H,W,axis=0)];row['optional_zimg_shift']=val
   check(max(abs(u-v) for u,v in zip(exp,val))<=.08,'rotated independent zimg disagreed with analytic fixture')
  check(max(abs(u-v) for u,v in zip(exp,got))<=.09,'chroma orientation and position disagree with declared rotated image');row['pass']=True
 except Exception as e:row['error']=str(e)
 rows.append(row);print(row,flush=True)
 (root/'result.json').write_text(json.dumps({'raven_sha256':hashlib.sha256(rv.read_bytes()).hexdigest(),'measurement':'Analytically known chroma phase, one chroma sample is two luma pixels on each axis; flat luma; two independent ramp axes; exact source byte/tag verification, optional zimg; error tolerance 0.09 chroma samples.','rows':rows},indent=2)+'\n')
 return int(any(not r['pass'] for r in rows))
if __name__=='__main__':
 a=argparse.ArgumentParser(description=__doc__);a.add_argument('rv',type=Path);a.add_argument('--evidence-dir',type=Path);n=a.parse_args();rv=n.rv.resolve(strict=True)
 if n.evidence_dir:n.evidence_dir.mkdir(exist_ok=False);raise SystemExit(exercise(rv,n.evidence_dir.resolve()))
 with tempfile.TemporaryDirectory() as d:raise SystemExit(exercise(rv,Path(d)))
