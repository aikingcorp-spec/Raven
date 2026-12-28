"""Measure actual Linux normalizer RSS while writing a real, long variable-frame-rate Matroska master.
python3 benchmarks/prepare-memory.py /path/to/rav NEW_EVIDENCE_DIRECTORY [--rounds 3]
No external media, music, network or third-party fonts. Measure operating-system process VmHWM, not parent Python.
"""
import argparse,bisect,hashlib,json,math,platform,statistics,subprocess as sp,sys,time
from fractions import Fraction as F
from pathlib import Path
pa=argparse.ArgumentParser(description=__doc__);pa.add_argument('binary',type=Path);pa.add_argument('out',type=Path);pa.add_argument('--rounds',type=int,default=3);args=pa.parse_args();ra=args.binary.resolve(strict=True);out=args.out.resolve();out.mkdir(exist_ok=False);assert sys.platform=='linux' and 1<=args.rounds<=8
def run(*c):return sp.check_output(list(map(str,c)),stderr=sp.PIPE)
def ff(*c):return run('ffmpeg','-nostdin','-hide_banner','-v','error','-filter_threads','1',*c)
def pts(p):
 j=json.loads(run('ffprobe','-v','error','-select_streams','v:0','-show_frames','-show_streams','-show_entries','frame=pts:stream=time_base,codec_name,pix_fmt,width,height,color_range,color_space,color_transfer,color_primaries,sample_aspect_ratio','-of','json',p));s=j['streams'][0];tb=F(s['time_base'])
 return [int(v['pts'])*tb for v in j['frames']],s
def sha(p):
 h=hashlib.sha256()
 with p.open('rb') as f:
  while k:=f.read(65536):h.update(k)
 return h.hexdigest()
cases={};data={'raven_sha256':sha(ra),'linux':platform.platform(),'method':'RSS = highest /proc/PID/status VmHWM sampled while this specific native PID runs (not parent memory). 24-fps then 6-fps bands, target 12; same 640x360 contain conversion and lossless FFV1 output for 2s vs 100s. No sound, keys or external footage.','runs':[]}
for sec in (2,100):
 p=out/f'vfr-{sec}.mp4';g=f"select='lt(mod(n,48),24)+not(mod(n,4))+eq(n,{sec*24-1})',setsar=1,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709"
 ff('-f','lavfi','-i',f'testsrc2=size=320x180:rate=24:duration={sec}','-vf',g,'-fps_mode','passthrough','-enc_time_base','1/24000','-video_track_timescale','24000','-movie_timescale','24000','-an','-c:v','libx264','-preset','veryfast','-threads','1','-bf','0','-g','24',p)
 a,s=pts(p);d={y-x for x,y in zip(a,a[1:])};assert F(1,24) in d and F(1,6) in d and a[0]==0 and sec-F(1,12)<a[-1]<sec and s['color_space']=='bt709';cases[sec]=(p,a)
for rep in range(args.rounds):
 for sec in ((2,100) if rep%2==0 else (100,2)):
  src,a=cases[sec];dst=out/f'normalized-{sec}-{rep}.mkv';log=out/f'process-{sec}-{rep}.log';err=out/f'process-{sec}-{rep}.err';peak=0;start=time.monotonic()
  with log.open('w') as fo,err.open('w') as fe:
   p=sp.Popen([str(ra),'prepare-media',str(src),str(dst),'--width','640','--height','360','--fps','12/1','--fit','contain','--mute'],stdout=fo,stderr=fe)
   while p.poll() is None:
    try:
     for ln in Path('/proc',str(p.pid),'status').read_text().splitlines():
      if ln.startswith('VmHWM:'):peak=max(peak,int(ln.split()[1]))
    except (FileNotFoundError,ProcessLookupError):pass
    time.sleep(.012)
  assert p.returncode==0,err.read_text()[-500:];wall=time.monotonic()-start;assert peak>10240
  target,s=pts(dst);assert len(target)==sec*12 and s['width']==640 and s['height']==360 and s['codec_name']=='ffv1'
  origin_sha=sha(src);hh=ff('-threads','1','-i',dst,'-map','0:v:0','-fps_mode','passthrough','-f','framehash','-hash','sha256','-').decode().splitlines();hs=[v.split(',')[-1].strip() for v in hh if v and not v.startswith('#')]
  assert len(hs)==len(target);nrepeat=sum(a==b for a,b in zip(hs,hs[1:]));selected={max(0,bisect.bisect_right(a,F(i,12))-1) for i in range(sec*12)};skipped=len(a)-len(selected);assert nrepeat>=sec and skipped>=sec
  data['runs'].append({'duration_s':sec,'rep':rep+1,'source_mp4_sha256':origin_sha,'input_vfr_frames':len(a),'output_frames':len(target),'output_decoded_adjacent_repeats':nrepeat,'unused_source_pts_by_hold_clock':skipped,'wall_s':round(wall,4),'process_peak_MiB':round(peak/1024,3),'full_decoded_frame_hash_chain':hashlib.sha256(''.join(hs).encode()).hexdigest(),'master_bytes':dst.stat().st_size});dst.unlink()
  (out/'result.json').write_text(json.dumps(data,indent=2)+'\n');print(data['runs'][-1],flush=True)
gs={sec:[v for v in data['runs'] if v['duration_s']==sec] for sec in cases};assert all(len(set(x['full_decoded_frame_hash_chain'] for x in g))==1 for g in gs.values());med={k:statistics.median(v['process_peak_MiB'] for v in g) for k,g in gs.items()};delta=med[100]-med[2]
assert delta<45,f'RSS scales with duration: long-short median peak {delta:.1f} MiB'
data['summary']={'short_median_MiB':med[2],'long_median_MiB':med[100],'long_minus_short_MiB':round(delta,3),'1200_uncompressed_frame_bytes_MiB':round(1200*640*360*1.5/2**20,3),'acceptance':'Median long minus short <45 MiB on this workload; not a universal memory ceiling.'};(out/'result.json').write_text(json.dumps(data,indent=2)+'\n')
