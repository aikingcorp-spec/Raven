"""Measure native and FFmpeg CLI x264 presets, identical CRF=18, 4 encoder threads, source pixels and output geometry."""
import argparse, hashlib,itertools,json,os,platform,statistics,subprocess as sp,sys,time
from pathlib import Path
P=['ultrafast','veryfast','faster','medium']
ap=argparse.ArgumentParser(description=__doc__)
ap.add_argument('probe',type=Path);ap.add_argument('dest',type=Path)
ap.add_argument('--case',nargs=3,action='append',metavar=('NAME','CAPTURE_DIR','EDL'),required=True)
ap.add_argument('--rounds',type=int,default=4)
ap.add_argument('--paths',nargs='+',choices=['native','cli'],default=['native','cli'])
a=ap.parse_args()
if not 1<=a.rounds<=12 or sys.platform!='linux':ap.error('Linux; choose between 1 and 12 rounds')
exe=a.probe.resolve();dest=a.dest.resolve();dest.mkdir(exist_ok=False);cases={}
def sha(path):
 h=hashlib.sha256()
 with open(path,'rb') as f:
  for b in iter(lambda:f.read(2**20),b''):h.update(b)
 return h.hexdigest()
for name,d,plan in a.case:
 if not name.replace('-','').isalnum() or name in cases:ap.error('unique alphanumeric/hyphen case names required')
 cap=Path(d).resolve(); meta=json.loads((cap/'capture.json').read_text()); plan=Path(plan).resolve()
 if sha(plan)!=meta['source_edl_sha256'] or sha(cap/'source.yuv')!=meta['preencode_yuv_sha256']:ap.error('source or EDL mismatch')
 cases[name]=(cap,meta,plan)
print('verified source pixels for',', '.join(cases),flush=True)
def cli(cap,c,preset,file):
 w,h=c['size'];s=c['stream']
 tags=[]
 for opt,key in [('-colorspace','color_space'),('-color_range','color_range'),('-chroma_sample_location','chroma_location')]:
  if s.get(key):tags.extend([opt,s[key]])
 # A raw demuxer cannot infer BT.709 or chroma siting. Tag its INPUT too;
 # setting only output color would make FFmpeg silently convert the pixels.
 cmd=['ffmpeg','-hide_banner','-nostdin','-v','error','-f','rawvideo','-pixel_format','yuv420p','-video_size',f'{w}x{h}','-framerate',c['rate'],*tags,'-i',str(cap/'source.yuv'),'-map','0:v:0','-vf','setsar=1','-c:v','libx264','-threads','4','-preset',preset,'-crf','18','-pix_fmt','yuv420p',*tags]
 return cmd+['-fps_mode','passthrough','-an','-sn',str(file)]
version=sp.check_output(['ffmpeg','-version'],text=True).splitlines()[0]
report={'oracle':'Real pre-libx264 YUV420P from Raven, with finite frame count and per-source hashes.',
 'source':{k:v[1] for k,v in cases.items()},'preset_probe_sha256':sha(exe),'ffmpeg':version,'os':platform.platform(),
 'methods':{'native':'Raven compose --profile; link wrapper changes only preset at libx264 open; includes real decode/layers/codec/mux. veryfast must match byte-for-byte the original unmodified binary.',
 'cli':'FFmpeg raw input from the identical pixel oracle, libx264 CRF18 4 threads, matching raw INPUT and output fps/matrix/range/chroma siting; no decoding or composition of sources. Not claimed byte-identical to Raven; decoded comparison is done against the raw oracle.',
 'time':'Per-process wait4, individual wall/CPU/RSS; 4 preset positions Latin-rotated; encoded once per configuration per repetition. Quality evaluation outside timed region.'},'runs':[]}
seen={}; names=list(cases); fns=a.paths
for rep in range(a.rounds):
 for j,name in enumerate(names[rep%len(names):]+names[:rep%len(names)]):
  cap,m,edl=cases[name]
  ordering=P[(rep+j)%4:]+P[:(rep+j)%4]
  for i,preset in enumerate(ordering):
   order=fns if (rep+j+i)%2==0 else list(reversed(fns))
   for method in order:
    stem=f'r{rep+1}-{name}-{method}-{preset}';file=dest/(stem+'.mp4');log=dest/(stem+'.stdout');err=dest/(stem+'.stderr')
    e=os.environ.copy();e.pop('RAVEN_BENCH_CRF',None);e['RAVEN_BENCH_X264']=preset
    cmd=cli(cap,m,preset,file) if method=='cli' else [str(exe),'compose',str(edl),str(file),'--profile']
    with log.open('w') as l,err.open('w') as f:
     start=time.monotonic();proc=sp.Popen(cmd,stdout=l,stderr=f,env=e)
     _,status,ru=os.wait4(proc.pid,0);wall=time.monotonic()-start;proc.returncode=os.waitstatus_to_exitcode(status)
    if proc.returncode:raise RuntimeError((stem,err.read_text()[-500:]))
    h=sha(file); ident=(name,method,preset)
    if ident in seen and h!=seen[ident]:raise RuntimeError((ident,'repeat output changed'))
    seen[ident]=h
    r={'rep':rep+1,'case':name,'path':method,'preset':preset,'mp4_sha256':h,'size_bytes':file.stat().st_size,'wall_s':round(wall,6),'cpu_user_s':round(ru.ru_utime,6),'cpu_sys_s':round(ru.ru_stime,6),'peak_rss_MiB':round(ru.ru_maxrss/1024,3)}
    if method=='native':
     stats=json.loads(log.read_text());assert stats['frames']==m['frames']; r['native_submit_encode_and_mux_ms']=round(stats['profile']['submit_encode_and_mux_ns']/1e6,3)
     if preset=='veryfast':assert h==m['container_sha256'],(name,h,m['container_sha256'],'native default must reproduce original bytes')
    if rep==0:file.rename(dest/f'{name}-{method}-{preset}.mp4')
    else:file.unlink()
    report['runs'].append(r);(dest/'timing.json').write_text(json.dumps(report,indent=2)+'\n')
    print(rep+1,name,method,preset,r['wall_s'],r['size_bytes'],flush=True)
