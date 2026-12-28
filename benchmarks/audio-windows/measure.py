"""Decoded AAC cost and correctness on distant source windows; Linux, Python, ffmpeg/ffprobe. No external media.
Usage: python3 measure.py CORPUS NEW_OUTPUT --bin baseline /path/to/meter [--bin candidate /path/to/meter] --rounds 3
"""
import argparse,array,hashlib,json,math,os,platform,statistics,subprocess as sp,sys,time
from pathlib import Path
from fractions import Fraction as F
ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('corpus',type=Path);ap.add_argument('out',type=Path);ap.add_argument('--bin',action='append',nargs=2,required=True);ap.add_argument('--rounds',type=int,default=3);ap.add_argument('--linear-audio',action='append',default=[],help='Label using the exact same build with source-window caching disabled');ap.add_argument('--cases',nargs='+');a=ap.parse_args()
assert sys.platform=='linux' and 1<=a.rounds<=10
root=a.corpus.resolve();dest=a.out.resolve();dest.mkdir(exist_ok=False);bins={k:Path(f).resolve() for k,f in a.bin};cases=['early-control','single-tail','same-eight-tail','intercut-overlap','overbudget','shared-budget'];seen={};names=list(bins)
if (root/'fractional-offset.json').is_file():cases.append('fractional-offset')
if a.cases:assert set(a.cases)<=set(cases);cases=[c for c in cases if c in a.cases]
assert set(a.linear_audio)<=set(bins)
def nearest(x):return (2*x.numerator+x.denominator)//(2*x.denominator)
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def ff(*a):return sp.check_output([str(x) for x in a],stderr=sp.PIPE)
doc={'source_sha256':{q.name:sha(q) for q in sorted(root.glob('*.mp4'))},'renderer_sha256':{k:sha(v) for k,v in bins.items()},'os':platform.platform(),'linear_audio_labels':a.linear_audio,'method':'Compiler link wrapper counts libav successful AAC receive_frame and nb_samples, separately from video; Linux VmHWM read inside each isolated render process before exit; wall from individual processes. Source PCM-window bytes count excludes interleaved overlaps already seen on the same source. Source contains isolated deterministic noise pulses only.','runs':[]}
for rep in range(a.rounds):
 for j,case in enumerate(cases[rep%len(cases):]+cases[:rep%len(cases)]):
  plan=root/(case+'.json');edl=json.loads(plan.read_text());clips=edl['clips'];frames=sum(c['out']-c['in']-c.get('transition',{}).get('frames',0) for c in clips)
  if case=='fractional-offset':
   clock=json.loads((root/'fractional-clock.json').read_text());rate=F(clock['rate']);sr=clock['sample_rate'];nch=clock['channels'];origins={k:F(v) for k,v in clock['video_origin_s'].items()}
  else:rate=F(30);sr=48000;nch=2;origins={c['source']:F(0) for c in clips}
  ns=nearest(F(frames)*sr/rate)
  bysrc={s:[] for s in set(c['source'] for c in clips)};total=fetched=0
  for c in clips:bysrc[c['source']].append(tuple(nearest((origins[c['source']]+F(c[k])/rate)*sr) for k in ('in','out')))
  for spans in bysrc.values():
   end=-1
   for i,k in sorted(spans):total+=max(0,k-max(end,i));end=max(end,k)
  order=names if (rep+j)%2==0 else list(reversed(names))
  for name in order:
   rv=bins[name];stem=f'{case}-{name}-{rep+1}';video=dest/(stem+'.mp4');count=dest/(stem+'.json');stdout=dest/(stem+'.out');stderr=dest/(stem+'.err')
   env={**os.environ,'RAVEN_BLOCK_ACCOUNT':str(count)}
   with stdout.open('w') as of,stderr.open('w') as ef:
    t=time.monotonic();p=sp.Popen([rv,'compose',plan,video]+(['--linear-audio'] if name in a.linear_audio else []),stdout=of,stderr=ef,env=env)
    _,st,ru=os.wait4(p.pid,0);p.returncode=os.waitstatus_to_exitcode(st);wall=time.monotonic()-t
   assert p.returncode==0,stderr.read_text()[-500:];jcnt=json.loads(count.read_text());assert jcnt['raven_kernel_VmHWM_KiB']>0;stat=json.loads(stdout.read_text());assert stat['frames']==frames
   h=sha(video);assert case not in seen or seen[case]==h,(case,name,h,seen.get(case));seen[case]=h
   row={'rep':rep+1,'engine':name,'case':case,'nominal_output_samples_per_channel':ns,'union_needed_samples_per_channel':total,'union_float_stereo_MiB':round(total*nch*4/2**20,4),'fps':str(rate),'sample_rate':sr,
        'frames':frames,'native_stats':stat,'counter':jcnt,'wall_s':round(wall,6),'peak_rss_MiB':round(jcnt['raven_kernel_VmHWM_KiB']/1024,3),'cpu_s':round(ru.ru_utime+ru.ru_stime,6),'mp4_sha256':h}
   if rep==0:
    stream=json.loads(ff('ffprobe','-v','error','-select_streams','a:0','-show_streams','-of','json',video))['streams'][0]
    assert stream['time_base']==f'1/{sr}' and int(stream['duration_ts'])==ns and stream['channels']==nch
    with sp.Popen(['ffmpeg','-v','error','-threads','1','-i',str(video),'-map','0:a:0','-f','s16le','-c:a','pcm_s16le','-'],stdout=sp.PIPE,stderr=sp.DEVNULL) as decoder:
     remaining=ns*nch*2;hpcm=hashlib.sha256();hi=lo=0
     while block:=decoder.stdout.read(65536):
      piece=block[:remaining];remaining-=len(piece)
      if piece:
       hpcm.update(piece);xx=array.array('h');xx.frombytes(piece)
       if sys.byteorder!='little':xx.byteswap()
       hi=max(hi,max(xx));lo=min(lo,min(xx))
     assert decoder.wait()==0 and remaining==0 and hi>800 and lo< -800,'empty/truncated PCM or silent fixture'
    row['pcm_sha256']=hpcm.hexdigest()
    row['video_yuv_sha256']=ff('ffmpeg','-v','error','-threads','1','-i',video,'-map','0:v:0','-f','hash','-hash','sha256','-').decode().strip().split('=')[-1]
   video.unlink();doc['runs'].append(row);(dest/'results.json').write_text(json.dumps(doc,indent=2)+'\n')
   print(case,name,rep+1,jcnt,round(wall,3),row['peak_rss_MiB'],flush=True)
