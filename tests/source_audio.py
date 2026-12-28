"""Source AAC edits: independent sample-clock, overlap and rejection checks on harmless generated clicks/noise.
python3 tests/source_audio.py /path/to/rav [--evidence-dir NEW_DIR]
Requires Python stdlib and FFmpeg + ffprobe with libx264, native AAC and ALAC.
"""
import argparse,array,bisect,hashlib,json,math,os,random,shutil,statistics,subprocess as sp,sys,tempfile,wave
from fractions import Fraction as F
from pathlib import Path
def run(*a,ok=True):
 p=sp.run([str(x) for x in a],capture_output=True,timeout=90)
 if ok and p.returncode:raise RuntimeError(f'{a}: {p.stderr.decode(errors="replace")[-650:]}')
 return p
def ff(*a):return run('ffmpeg','-y','-v','error','-nostdin','-filter_threads','1',*a)
def probe(p,*a):return json.loads(run('ffprobe','-v','error',*a,'-of','json',p).stdout)
def require(cond,msg):
 if not cond:raise AssertionError(msg)
def nearest(x):return (2*x.numerator+x.denominator)//(2*x.denominator)
def digest(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def dump(path,data):Path(path).write_text(json.dumps(data,indent=2)+'\n')
def makewav(file,seed,sr,ch):
 # Seeded, low-pass, nonmusical noise bursts and short isolated impulses. Each
 # channel / source has a different fingerprint; a shifted or swapped cut fails.
 rng=random.Random(seed);z=[0.0]*ch;out=array.array('h');amp=.3
 for i in range(sr*4):
  if i%(sr//9)==0:amp=rng.uniform(.22,.85)
  t=(i%(sr//9))/(sr//9); env=.12+.82*max(0,1-abs(t-.42)/.4)
  for c in range(ch):
   z[c]=.73*z[c]+.27*rng.uniform(-1,1)
   click=(.38 if (i+193*c+seed)%13847==0 else 0)
   out.append(round(26000*min(.97,max(-.97,z[c]*env*amp+click))))
 if sys.byteorder!='little':out.byteswap()
 with wave.open(str(file),'wb') as f:f.setparams((ch,2,sr,0,'NONE','not compressed'));f.writeframes(out.tobytes())
def fixtures(root,label,fps,sr,ch):
 d=root/label;d.mkdir();video=d/'picture.mp4'
 ff('-f','lavfi','-i',f'testsrc2=size=128x80:rate={fps}:duration=4','-an','-c:v','libx264','-threads','1','-g','24','-bf','2','-pix_fmt','yuv420p',video)
 for tag,seed,video_delay,audio_delay in [('a',31,'0.213','0'),('b',823,'0','0.169')]:
  wav=d/(tag+'.wav');makewav(wav,seed,sr,ch)
  ff('-itsoffset',video_delay,'-i',video,'-itsoffset',audio_delay,'-i',wav,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','192k','-movie_timescale','35280000',d/(tag+'.mp4'))
 return d
def picture_info(file):
 j=probe(file,'-select_streams','v:0','-show_streams','-show_frames','-show_entries','stream=time_base,avg_frame_rate,r_frame_rate:frame=best_effort_timestamp,pict_type')
 s=j['streams'][0]; tb=F(s['time_base']); q=j['frames']
 return int(q[0]['best_effort_timestamp'])*tb,F(s['avg_frame_rate']),len(q),any(x.get('pict_type')=='B' for x in q)
def rawvid(file):
 return run('ffmpeg','-v','error','-threads','1','-i',file,'-map','0:v:0','-fps_mode','passthrough','-f','hash','-hash','sha256','-').stdout.decode().strip()
def audio(file):
 j=probe(file,'-select_streams','a:0','-show_streams','-show_frames','-show_entries','stream=time_base,start_pts,duration_ts,codec_name,profile,sample_rate,channels:frame=best_effort_timestamp,nb_samples')
 s=j['streams'][0];sr=int(s['sample_rate']);ch=int(s['channels']);tb=F(s['time_base']);frames=j['frames'];parts=[]
 for v in frames:parts.append((nearest(F(int(v['best_effort_timestamp']))*tb*sr),int(v['nb_samples'])))
 base=min(0,parts[0][0]);n=parts[-1][0]+parts[-1][1]-base
 dat=run('ffmpeg','-v','error','-threads','1','-i',file,'-map','0:a:0','-f','f32le','-c:a','pcm_f32le','-').stdout
 x=array.array('f');x.frombytes(dat)
 if sys.byteorder!='little':x.byteswap()
 require(len(x)==ch*sum(k for _,k in parts),f'decoded concatenated sample count differs ({file.name})')
 out=[array.array('f',[0])*n for _ in range(ch)];at=0;spans=[]
 for t,k in parts:
  for c in range(ch):out[c][t-base:t-base+k]=x[at*ch+c:(at+k)*ch:ch]
  if spans and spans[-1][1]==t:spans[-1][1]=t+k
  else:spans.append([t,t+k])
  at+=k
 beg=nearest(F(int(s['start_pts']))*tb*sr);dur=nearest(F(int(s['duration_ts']))*tb*sr)
 return {'sr':sr,'ch':ch,'base':base,'spans':spans,'first':beg,'duration':dur,'data':out,'codec':s['codec_name'],'profile':s.get('profile'),'end':beg+dur}
def spec(rate,clips,mode='source'):
 j={'schema':'raven.edit/v1','fps':float(rate),'clips':clips}
 if mode is not None:j['audio']=mode
 return j
def cl(src,i,o,n=0,ty='dissolve'):
 c={'source':src,'in':i,'out':o}
 if n:c['transition']={'type':ty,'frames':n,'ease':'smoothstep'}
 return c
def oracle(spec,inputs,sr):
 rate=F(spec['fps']).limit_denominator(100000);clock=lambda f:nearest(F(f)*sr/rate)
 total=0;nch=next(iter(inputs.values()))[0]['ch'];acc=[array.array('f') for _ in range(nch)];regions=[]
 for clip in spec['clips']:
  md,video_time=inputs[clip['source']];f0=clip['in'];length=clip['out']-f0;overlap=clip.get('transition',{}).get('frames',0)
  start=total-overlap;end=start+length;begin=clock(start);ov=clock(total)-begin;count=clock(end)-begin
  orig=nearest((video_time+F(f0)/rate)*sr);end_audio=nearest((video_time+F(clip['out'])/rate)*sr)
  require(any(a<=orig and b>=end_audio for a,b in md['spans']) and orig>=md['first'] and end_audio<=md['end'],f'oracle samples unavailable: {clip}')
  cut=[]
  for c in range(nch):
   vals=md['data'][c][orig-md['base']:end_audio-md['base']]
   require(abs(count-len(vals))<=1,'source/output rounding disagreement > 1 sample')
   if len(vals)<count:vals.append(vals[-1])
   cut.append(vals[:count])
  if ov:regions.append({'start':begin,'n':ov,'a':[acc[c][begin:begin+ov] for c in range(nch)],'b':[v[:ov] for v in cut]})
  for c in range(nch):
   for i in range(ov):
    w=i/(ov-1) if ov>1 else .5
    acc[c][begin+i]=acc[c][begin+i]*(1-w)+cut[c][i]*w
   acc[c].extend(cut[c][ov:])
  total=end
 return acc,total,regions
def corr(a,b):
 xy=sum(x*y for x,y in zip(a,b));xx=sum(x*x for x in a);yy=sum(y*y for y in b)
 return xy/math.sqrt(max(1e-30,xx*yy))
def fit2(a,b,y):
 aa=sum(x*x for x in a);ab=sum(x*z for x,z in zip(a,b));bb=sum(z*z for z in b);ay=sum(x*z for x,z in zip(a,y));by=sum(x*z for x,z in zip(b,y));det=aa*bb-ab*ab
 return (bb*ay-ab*by)/det,(aa*by-ab*ay)/det
def compare(out,expected,nframes,regions,fps,sr,ch,raw_floor=None):
 m=audio(out); vp,fr,n,_=picture_info(out);require(m['sr']==sr and m['ch']==ch and m['codec']=='aac' and m['profile']=='LC',f"output stream wrong: {m['codec']} {m['profile']}")
 require(vp==0 and fr==fps and n==nframes,'video cadence/count changed')
 nt=nearest(F(nframes)*sr/fps);require(abs(m['first'])<=1 and abs(m['duration']-nt)<=1,f"audio presentation expected 0+{nt}, got {m['first']}+{m['duration']} samples")
 require(len(expected[0])==nt and len(m['spans'])==1 and m['spans'][0][0]<=1 and m['spans'][0][1]>=nt-1,'output PCM not continuous')
 got=[v[-m['base']:nt-m['base']] for v in m['data']];co=[];lags=[];coeff=[]
 for c in range(ch):
  xx,yy=expected[c],got[c];co.append(corr(xx,yy));require(co[-1]>(raw_floor if raw_floor is not None else (.91 if ch==1 else .84)),f'weak sample correlation channel {c}: {co[-1]:.3f}')
  # With unique nonperiodic source pulses, a 2ms error or an AAC-frame lag cannot pass.
  for pct in (.08,.29,.51,.74,.91):
   mid=int(nt*pct);a0=mid-450; a1=mid+450; pairs=[]
   for lag in range(-16,17):
    pairs.append((corr(xx[a0:a1],yy[a0+lag:a1+lag]),lag))
   r,lag=max(pairs);require(abs(lag)<=2 and r>(.78 if ch==1 else .68),f'local lag/noise {lag} samples, correlation {r:.3f}')
   lags.append(lag)
  pure_intervals=[];head=0
  for z in regions:
   pure_intervals.append((head,z['start']));head=z['start']+z['n']
  pure_intervals.append((head,nt))
  xy=xx2=0.
  for l,r in pure_intervals:
   for i in range(l+90,max(l+90,r-90),5):xy+=xx[i]*yy[i];xx2+=xx[i]*xx[i]
  single_gain=xy/max(xx2,1e-30)
  for z in regions:
   for frac in (.2,.5,.8):
    mid=int(frac*z['n']);spn=min(420,z['n']//12);l=mid-spn;r=mid+spn;off=z['start']
    alpha,beta=fit2(z['a'][c][l:r],z['b'][c][l:r],yy[off+l:off+r]);coeff.append([round(alpha,4),round(beta,4),frac])
    require(alpha+beta>0 and abs(beta/(alpha+beta)-frac)<.06 and abs((alpha+beta)/single_gain-1)<.19,
     f'PCM mix not linear at {frac}: A/B={alpha:.3f}/{beta:.3f}, single-source codec gain={single_gain:.3f}')
 return {'frames':nframes,'samples':nt,'stream_duration_samples':m['duration'],'correlation':[round(x,6) for x in co],'lags_samples':lags,'overlap_gain_A_B_fraction':coeff}
def exercise(rv,root,calibrate):
 rows=[];report=root/'result.json';meta={'backend':rv.name,'sha256':digest(rv),'rows':rows}
 def row(case,fn):
  try:r=fn();rows.append({'case':case,'pass':True,**(r or {})});print('PASS',case,flush=True)
  except Exception as e:rows.append({'case':case,'pass':False,'detail':str(e)[:950]});print('FAIL',case,str(e)[:200],flush=True)
  dump(report,meta)
 def invoke(d,name,j,output=None,expect=True):
  plan=d/(name+'.json');dest=d/(output or name+'.mp4');dump(plan,j);p=run(rv,'compose',plan,dest,ok=False);err=p.stderr.decode(errors='replace')
  if expect: require(p.returncode==0 and dest.is_file(),f'{name}: {err[-420:]}')
  else:
   require(p.returncode!=0 and not dest.exists(),f'{name}: accepted unsupported coverage/format')
   require(not list(d.glob('.rav-part-*')),f'{name}: left partial output')
   require('audio=mute only' not in err and any(w in err.lower() for w in ('aac','audio','sample','mp4','channel','layout','gap','cover','track','stream')),f'{name}: not an actionable source-audio diagnostic: {err[-380:]}')
  return dest,err.strip()
 def write_pcm(refpath,pcm):
  nch=len(pcm);out=array.array('f',[0])*(nch*len(pcm[0]))
  for c,x in enumerate(pcm):out[c::nch]=x
  if sys.byteorder!='little':out.byteswap()
  refpath.write_bytes(out.tobytes())
 for lbl,fps,sr,ch in [('early-late',F(30),48000,1),('ntsc-stereo',F(30000,1001),44100,2)]:
  d=fixtures(root,lbl,fps,sr,ch);sources={}
  for tag in ['a','b']:
   f=d/(tag+'.mp4');m=audio(f);v,r,n,hb=picture_info(f);require(hb and r==fps and m['sr']==sr and m['ch']==ch,'invalid source A/V fixture')
   sources[f.name]=(m,v)
  require(sources['a.mp4'][0]['first']/sr<float(sources['a.mp4'][1])-.1 and sources['b.mp4'][0]['first']/sr>float(sources['b.mp4'][1])+.1,'expected genuine early and late sound')
  clips=[cl('a.mp4',45,69),cl('b.mp4',18,50,7,'wipe-rtl'),cl('a.mp4',10,31),cl('b.mp4',13,29)]
  j=spec(fps,clips);ex,frames,regions=oracle(j,sources,sr)
  def positive():
   target,_=invoke(d,'edit-source',j);mute=spec(fps,clips,'mute');other,_=invoke(d,'edit-mute',mute)
   require(not probe(other,'-select_streams','a','-show_streams')['streams'],'explicit mute produced audio')
   require(rawvid(target)==rawvid(other),'source audio changed decoded video pixels')
   return compare(target,ex,frames,regions,fps,sr,ch)
  row(lbl+' reordered/repeated slices + linear audio under a smoothstep wipe',positive)
  def mute_is_default():
   a,_=invoke(d,'muted-auto',spec(fps,clips,None));b,_=invoke(d,'muted-explicit',spec(fps,clips,'mute'))
   require(digest(a)==digest(b) and not probe(a,'-select_streams','a','-show_streams')['streams'],'default/explicit mute changed')
  row(lbl+' default mute byte identity',mute_is_default)
  if calibrate:
   def calibrated():
    # Independent lossless PCM oracle re-encoded once with FFmpeg's native AAC.
    # This is NOT evidence the tested Raven binary edited audio correctly.
    raw=d/'oracle.f32';write_pcm(raw,ex);v,_=invoke(d,'cal-video',spec(fps,clips,'mute'));out=d/'cal-aac.mp4'
    ff('-i',v,'-f','f32le','-ar',sr,'-ac',ch,'-i',raw,'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-movie_timescale','35280000',out)
    res=compare(out,ex,frames,regions,fps,sr,ch);res['independent_reference_only']=True;return res
   row(lbl+' independent FFmpeg/AAC metric calibration',calibrated)
  if lbl=='ntsc-stereo':
   # 33 small slices, fractional frames/sample; no accumulation of integer truncation.
   cs=[cl('a.mp4' if i%2==0 else 'b.mp4',x,x+(2,3,5,7)[i%4]) for i in range(33) for x in [12+(i*11)%59]]
   p=spec(fps,cs);x,nn,z=oracle(p,sources,sr)
   row('NTSC 33 reordered fractional cuts without sample-count drift',lambda:compare(invoke(d,'short-slices',p)[0],x,nn,z,fps,sr,ch))
  if lbl!='early-late':continue
  def reject(name,clips):
   _,detail=invoke(d,name,spec(fps,clips),expect=False)
   return {'error':detail[:280]}
  def recovery():
   target='same-destination.mp4';p=spec(fps,[cl('b.mp4',0,23)]);invoke(d,'start-underhang',p,target,False)
   q=spec(fps,[cl('b.mp4',18,41)]);x,n,z=oracle(q,sources,sr)
   return compare(invoke(d,'covered-later-trim',q,target)[0],x,n,z,fps,sr,ch)
  row('reject uncovered leading audio then retry covered range with same filename',recovery)
  row('refuse end beyond actual audio duration',lambda:reject('underhang-tail',[cl('a.mp4',110,119)]))
  # Drop complete AAC packet frames without closing the timestamp hole.
  ff('-i',d/'b.mp4','-map','0:v','-map','0:a','-c','copy','-bsf:a',"noise=drop='between(n,47,55)'",d/'gap.mp4')
  gap=audio(d/'gap.mp4');vg,_,_,_=picture_info(d/'gap.mp4');require(len(gap['spans'])>=2,'fixture failed to preserve a real AAC timestamp gap')
  left,right=gap['spans'][0][1],gap['spans'][1][0];require(right-left>sr//15,'audio gap not long enough')
  fs=max(0,int((F(left,sr)-vg)*fps)-3);fe=int((F(right,sr)-vg)*fps)+4
  row('refuse internal timestamp gap crossing',lambda:reject('hole',[cl('gap.mp4',fs,fe)]))
  after=spec(fps,[cl('gap.mp4',fe+1,fe+15)]);x,n,z=oracle(after,{'gap.mp4':(gap,vg)},sr)
  def after_gap():
   target,_=invoke(d,'after-hole',after)
   # A 96k AAC encoder slightly decorrelates noise. Use external synthesis at
   # equal bit rate and exact input sample PTS, not an arbitrary raw threshold.
   wav=d/'postgap-reference.f32';write_pcm(wav,x);ctl=d/'postgap-96k-control.mp4'
   ff('-i',target,'-f','f32le','-ar',sr,'-ac',ch,'-i',wav,'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','96k','-movie_timescale','35280000',ctl)
   res=compare(target,x,n,z,fps,sr,ch,.84)
   actual=audio(target)['data'][0][:len(x[0])];control=audio(ctl)['data'][0][:len(x[0])]
   res['equal_bitrate_control_correlation']=round(corr(actual,control),7)
   res['equal_bitrate_PCM_identical']=actual.tobytes()==control.tobytes()
   require(res['equal_bitrate_control_correlation']>.99,'native decode differs from equal-bitrate known sample cut')
   return res
  row('trim entirely after real timestamp gap; equal-bitrate independent PCM oracle',after_gap)
  # Replaying covered parts on *both* sides is valid; a cache must not
  # require samples in the unselected gap between clipped windows.
  def gap_union():
   clips=[cl('gap.mp4',fe+2,fe+17),cl('gap.mp4',fs-15,fs-2),cl('gap.mp4',fe+3,fe+12)]
   q=spec(fps,clips);xx,fr,rr=oracle(q,{'gap.mp4':(gap,vg)},sr)
   return compare(invoke(d,'disjoint-across-gap',q)[0],xx,fr,rr,fps,sr,ch,.84)
  row('reordered covered windows straddle but do not select timestamp gap',gap_union)
  row('repeated source clean refusal when exactly one requested window crosses gap',
   lambda:reject('one-bad-window',[cl('gap.mp4',fe+3,fe+15),cl('gap.mp4',fs-2,fe+1),cl('gap.mp4',fs-15,fs-2)]))
  def basename_collision():
   sub=d/'different';sub.mkdir();shutil.copyfile(d/'b.mp4',sub/'a.mp4')
   q=spec(fps,[cl('a.mp4',18,35),cl('different/a.mp4',18,35),cl('a.mp4',18,35)])
   xx,fr,rr=oracle(q,{'a.mp4':sources['a.mp4'],'different/a.mp4':sources['b.mp4']},sr)
   return compare(invoke(d,'same-name',q)[0],xx,fr,rr,fps,sr,ch,.84)
  row('distinct source files sharing basename must not share cached PCM',basename_collision)
  ff('-i',d/'a.mp4','-map','0:v','-an','-c','copy',d/'silent.mp4')
  ff('-i',d/'a.mp4','-c:v','copy','-c:a','alac',d/'alac.mp4')
  ff('-i',d/'a.mp4','-map','0:v','-map','0:a','-map','0:a','-c','copy',d/'two.mp4')
  ff('-i',d/'a.mp4','-c','copy',d/'other.mkv')
  ff('-i',d/'a.mp4','-c:v','copy','-c:a','aac','-ar','44100',d/'rate.mp4')
  ff('-i',d/'a.mp4','-c:v','copy','-c:a','aac','-ac','2',d/'layout.mp4')
  for name,flags,key,expected in [('aac-main',['-profile:a','aac_main','-strict','-2'],'profile','Main'),('32khz',['-ar','32000'],'sample_rate','32000'),('surround',['-ac','6'],'channels',6)]:
   bad=d/(name+'.mp4');ff('-i',d/'a.mp4','-c:v','copy','-c:a','aac',*flags,bad)
   info=probe(bad,'-select_streams','a:0','-show_streams')['streams'][0]
   require(info['codec_name']=='aac' and info[key]==expected,f'invalid control {name}: {info.get(key)}')
   row('single-source unsupported '+name,lambda name=name:reject('unsupported-'+name,[cl(name+'.mp4',18,36)]))
  for name in ['silent.mp4','alac.mp4','two.mp4','other.mkv','rate.mp4','layout.mp4']:
   row('refuse '+name,lambda name=name:reject('reject-'+name.split('.')[0],[cl('a.mp4',12,24),cl(name,12,24)]))
 return rows
def main():
 a=argparse.ArgumentParser(description=__doc__);a.add_argument('binary',type=Path);a.add_argument('--evidence-dir',type=Path);a.add_argument('--calibrate',action='store_true');o=a.parse_args();rv=o.binary.resolve(strict=True)
 if o.evidence_dir:
  root=o.evidence_dir.resolve();root.mkdir(exist_ok=False);rows=exercise(rv,root,o.calibrate)
 else:
  with tempfile.TemporaryDirectory() as d:rows=exercise(rv,Path(d),o.calibrate)
 print(f'{sum(x["pass"] for x in rows)}/{len(rows)} source-audio checks passed');return int(any(not x['pass'] for x in rows))
if __name__=='__main__':raise SystemExit(main())
