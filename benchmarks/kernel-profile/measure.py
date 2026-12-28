"""Matched compiler/build pair; interleaved 3+ across both engines with optional independent C-ABI metering."""
import argparse, hashlib,json,os,platform,subprocess as sp,time,statistics,sys
from pathlib import Path
a=argparse.ArgumentParser();a.add_argument('bin',type=Path);a.add_argument('out',type=Path);a.add_argument('--rounds',type=int,default=3);a.add_argument('--no-profile',action='store_true');a.add_argument('--direct-only',action='store_true')
a.add_argument('--product-plan',type=Path,help="Optional locally regenerated VNBot purposeful.json (554 frames).")
a.add_argument('--canonical-product-yuv',help="Optional SHA256 of decoded YUV, never a promise of stable H.264 container across versions.")
a.add_argument('--synthetic-dir',type=Path,help="Reuse previously generated a.mp4 and b.mp4 in this folder instead of generating them.")
opts=a.parse_args()
if sys.platform!='linux' or not 1<=opts.rounds<=20: a.error('Linux only, 1..20 rounds')
product=opts.product_plan.resolve(strict=True) if opts.product_plan else None
reuse=opts.synthetic_dir.resolve(strict=True) if opts.synthetic_dir else None
frozen=opts.bin.resolve();dest=opts.out.resolve();dest.mkdir(exist_ok=False);os.chdir(dest)
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def run(args):return sp.check_output([str(x) for x in args],stderr=sp.PIPE,timeout=150)
def put(p,d):Path(p).write_text(json.dumps(d,indent=2)+'\n')
if reuse:
 for n in ['a.mp4','b.mp4']:
  import shutil
  shutil.copyfile(reuse/n,n)
else:
 for ch,fx in [('a',[]),('b',['-vf','hflip,hue=h=100'])]:
  run(['ffmpeg','-v','error','-nostdin','-filter_threads','1','-f','lavfi','-i',
   'testsrc2=size=1280x720:rate=24:duration=11',*fx,'-c:v','libx264','-threads','2',
   '-preset','veryfast','-crf','19','-g','48','-bf','2','-an',ch+'.mp4'])
for n in (120,240):
 length=(272+n)//2
 put(str(n)+'.json',{'schema':'raven.edit/v1','fps':24,'audio':'mute','clips':[
  {'source':'a.mp4','in':0,'out':length},{'source':'b.mp4','in':0,'out':length,
  'transition':{'type':'dissolve','frames':n,'ease':'linear'}}]})
put('hard.json',{'schema':'raven.edit/v1','fps':24,'clips':[{'source':'a.mp4','in':0,'out':136},{'source':'b.mp4','in':0,'out':136}]})
cases=[('vnbot-554',product,554,12),('720p-hardcut',dest/'hard.json',272,0),
        ('720p-120-dissolve',dest/'120.json',272,120),('720p-240-dissolve',dest/'240.json',272,240)]
if not product:cases=cases[1:]
mode={'portable':frozen/'rav-native','blood':frozen/'rav-blood','ffi-meter':frozen/'rav-blood-meter'}
if opts.direct_only: del mode['ffi-meter']
flags=[] if opts.no_profile else ['--profile']
versions={k:run([rv,'--version']).decode().strip() for k,rv in mode.items()}
if not opts.no_profile: assert all('--profile' in run([rv,'--help']).decode() for rv in mode.values()),'engines not from same profile-capable revision'
r={'versions':versions,'binary_sha256':{k:sha(rv) for k,rv in mode.items()},'kernel_sha256':sha(frozen/'libravkernel.so'),
   'source_sha256':{'a.mp4':sha('a.mp4'),'b.mp4':sha('b.mp4'),'product_edl':sha(product) if product else None},'ffmpeg':run(['ffmpeg','-version']).decode().splitlines()[0],'platform':platform.platform(),
   'method':'Interleaved case rotation with each engine order alternated. Main process wall + process CPU are distinct. Link-wrapped direct calls report inclusive elapsed on caller thread, excluding nested FFmpeg worker CPU: never add worker CPU to elapsed buckets. Counts/bytes/YUV hash independent of main profile. No claim timing transfers to other machines.','profile_enabled':not opts.no_profile,'runs':[]}
provenance=frozen/'provenance.json'
if provenance.is_file(): r['main_object_sha256']=json.loads(provenance.read_text())['main_object_sha256']
checks={}; keys=list(mode); n=opts.rounds
for rep in range(n):
 schedule=cases[rep%len(cases):]+cases[:rep%len(cases)]
 for ix,(case,edl,nf,blends) in enumerate(schedule):
  seq=keys[(ix+rep)%len(keys):]+keys[:(ix+rep)%len(keys)]
  if rep%2: seq=list(reversed(seq))
  for k in seq:
   stem=f'r{rep+1}-{case}-{k}';f=dest/(stem+'.mp4');rv=mode[k]
   env=os.environ.copy(); env['RAVEN_QA_LINK_METER_FILE']=str(dest/(stem+'-ffi.json'));env['RAVEN_QA_AV_METER_FILE']=str(dest/(stem+'-codec.json'))
   with open(stem+'.out','w') as of,open(stem+'.err','w') as ef:
    t=time.monotonic();p=sp.Popen([str(rv),'compose',str(edl),str(f),*flags],stdout=of,stderr=ef,env=env)
    _,status,usage=os.wait4(p.pid,0);elapsed=time.monotonic()-t;p.returncode=os.waitstatus_to_exitcode(status)
   assert not p.returncode,(case,k,Path(stem+'.err').read_text()[-700:]);j=json.loads(Path(stem+'.out').read_text());assert j['frames']==nf
   if opts.no_profile: assert 'profile' not in j,'profiling not opt-in'
   h=sha(f);assert case not in checks or h==checks[case],(case,k,'containers differ',h,checks.get(case))
   checks[case]=h
   row={'rep':rep+1,'workload':case,'backend':k,'wall_s':round(elapsed,6),'cpu_user_s':round(usage.ru_utime,6),
    'cpu_sys_s':round(usage.ru_stime,6),'rss_MiB':round(usage.ru_maxrss/1024,3),'mp4_sha256':h,'native':j}
   if not opts.no_profile:
    pr=j['profile'];dk=pr['dissolve_kernel']
    assert dk['plane_calls']==3*blends and dk['plane_samples']==1280*720*3//2*blends
    exclusive=['open_and_index_ns','read_decode_ns','apply_layers_ns','mix_transitions_ns','submit_encode_and_mux_ns']
    assert sum(pr[k2] for k2 in exclusive)<=pr['total_ns'] and dk['ns']<=pr['mix_transitions_ns']
   if k=='ffi-meter':
    ff=json.loads(Path(stem+'-ffi.json').read_text());lib=json.loads(Path(stem+'-codec.json').read_text())
    assert ff['rav_mix_plane']['calls']==3*blends and ff['rav_mix_plane']['sample_units']==(1280*720*3//2)*blends
    assert lib['decode_receive_frame']['ok']==j['decoded_frames'] and lib['encode_receive_packet']['ok']==nf
    if not opts.no_profile:
     assert dk['plane_calls']==ff['rav_mix_plane']['calls'] and dk['plane_samples']==ff['rav_mix_plane']['sample_units']
    row.update(ffi=ff,libav=lib)
   if rep==0:
    row['yuv_sha256']=run(['ffmpeg','-v','error','-i',str(f),'-map','0:v:0','-f','hash','-hash','sha256','-']).decode().strip()
   if case=='vnbot-554' and rep==0 and opts.canonical_product_yuv: assert row['yuv_sha256'].split('=')[-1]==opts.canonical_product_yuv,'canonical product decoded YUV differs'
   f.unlink();r['runs'].append(row);put('results.json',r)
   print(case,k,rep+1,row['wall_s'],flush=True)
for case,_,_,_ in cases:
 print(case, {k: statistics.median(z['wall_s'] for z in r['runs'] if z['workload']==case and z['backend']==k) for k in keys})
