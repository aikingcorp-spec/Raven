"""Qualification of transition RSS + visually varying frames (linux or macOS).
Usage: python3 benchmarks/transition-memory.py /path/to/rav NEW_EVIDENCE_DIR
Requires FFmpeg with libx264, Python >=3.9 and os.wait4. No internet/media downloads.
Linux reports ru_maxrss in KiB; macOS reports it in bytes. Compare 2/120/240-frame
dissolves at a constant 272 output frames. Delta is a scalability diagnostic,
not a universal memory cap; total RSS includes decoders, encoder and runtime.
"""
import argparse,hashlib,json,os,platform,statistics,subprocess as sp,sys,time
from pathlib import Path
ap=argparse.ArgumentParser();ap.add_argument('binary',type=Path);ap.add_argument('out',type=Path);ap.add_argument('--rounds',type=int,default=3);a=ap.parse_args();rv=a.binary.resolve(strict=True);out=a.out.resolve();out.mkdir(exist_ok=False);os.chdir(out)
if sys.platform not in ('darwin','linux'): raise SystemExit('requires Linux or macOS wait4 RSS units')
if not 1 <= a.rounds <= 20: raise SystemExit('choose 1..20 rounds')
rss_unit = (1024**2 if sys.platform=='darwin' else 1024)
def run(*args):
 p=sp.run(list(map(str,args)),capture_output=True,timeout=120)
 if p.returncode:raise RuntimeError(p.stderr.decode()[-600:])
 return p.stdout
def ff(*args):run('ffmpeg','-v','error','-y','-nostdin','-filter_threads','1',*args)
def luminance(path):
 b=run('ffmpeg','-v','error','-nostdin','-filter_threads','1','-threads','2','-i',path,'-vf','scale=32:18:flags=area,format=gray','-fps_mode','passthrough','-f','rawvideo','-')
 return [b[i:i+576] for i in range(0,len(b),576)]
for name,post in [('a',[]),('b',['-vf','hflip,hue=h=100'])]:
 ff('-f','lavfi','-i','testsrc2=size=1280x720:rate=24:duration=11',*post,'-c:v','libx264','-threads','2','-preset','veryfast','-crf','19','-g','48','-bf','2','-an',name+'.mp4')
frame_total=272;raw={s:luminance(s+'.mp4') for s in ('a','b')};report={'renderer_sha256':hashlib.sha256(rv.read_bytes()).hexdigest(),'input':'2 animated 1280x720 H.264 sources at 24fps; flipped and recolored B. Constant 272 output frames for each plan. wait4 in MiB (peak total process, not isolated compositor allocation).','input_sha256':{s:hashlib.sha256(Path(s+'.mp4').read_bytes()).hexdigest() for s in raw},'platform':platform.platform(),'ffmpeg':run('ffmpeg','-version').decode().splitlines()[0],'rounds':a.rounds,'runs':[]}
for n in [2,120,240]:
 l=(frame_total+n)//2
 spec={'schema':'raven.edit/v1','fps':24,'audio':'mute','clips':[{'source':'a.mp4','in':0,'out':l},{'source':'b.mp4','in':0,'out':l,'transition':{'type':'dissolve','frames':n,'ease':'linear'}}]}
 Path(f'{n}.json').write_text(json.dumps(spec))
for rep in range(a.rounds):
 seq=[2,120,240];seq=seq[rep%3:]+seq[:rep%3]
 for n in seq:
  stem=f'r{rep+1}-n{n}';f=stem+'.mp4'
  with Path(stem+'.log').open('w') as log:
   st=time.monotonic();p=sp.Popen([str(rv),'compose',f'{n}.json',f],stdout=log,stderr=sp.STDOUT);_,rc,usage=os.wait4(p.pid,0);p.returncode=os.waitstatus_to_exitcode(rc);wall=time.monotonic()-st
  assert not p.returncode,Path(stem+'.log').read_text()
  output=luminance(f);assert len(output)==frame_total
  l=(frame_total+n)//2;begin=l-n
  # Actual first/middle/last blended frames + neighboring straight frames.
  ids=[0,begin-1,begin,begin+n//2,begin+n-1,begin+n,frame_total-1]
  errs=[]
  for i in sorted(set(ids)):
   if i<begin: expected=raw['a'][i]
   elif i>=begin+n: expected=raw['b'][i-begin]
   else:
    k=i-begin;t=(k+1)/(n+1); expected=[x*(1-t)+y*t for x,y in zip(raw['a'][i],raw['b'][k])]
   errs.append(sum(abs(x-y) for x,y in zip(output[i],expected))/576)
  assert max(errs)<3,(n,rep,errs)
  row={'rep':rep+1,'overlap':n,'output_frames':len(output),'rss_MiB':round(usage.ru_maxrss/rss_unit,3),'wall_s':round(wall,4),'max_oracle_luma_MAE_8bit':round(max(errs),4),'mp4_sha256':hashlib.sha256(Path(f).read_bytes()).hexdigest(),'stats':json.loads(Path(stem+'.log').read_text())}
  report['runs'].append(row);print(n,row['rss_MiB'],row['wall_s'],row['max_oracle_luma_MAE_8bit'],flush=True)
  Path('results.json').write_text(json.dumps(report,indent=2))
report['median_rss_MiB']={str(n):statistics.median(r['rss_MiB'] for r in report['runs'] if r['overlap']==n) for n in [2,120,240]}
delta=report['median_rss_MiB']['240']-report['median_rss_MiB']['2'];report['delta_MiB_240_minus_2']=round(delta,3)
assert delta<96,'RSS grew approximately with overlap duration; investigate full-frame queue'
Path('results.json').write_text(json.dumps(report,indent=2));print(report['median_rss_MiB'],report['delta_MiB_240_minus_2'])
