"""A separate precommitted size-target experiment: choose on product size alone; evaluate independent moving content."""
import argparse,hashlib,json,math,os,statistics,subprocess as sp,time
from pathlib import Path
from quality import score
a=argparse.ArgumentParser(description=__doc__);a.add_argument('probe',type=Path);a.add_argument('dest',type=Path)
a.add_argument('--case',nargs=3,metavar=('scene|motion','CAPTURE','EDL'),action='append',required=True);a.add_argument('--rounds',type=int,default=4);o=a.parse_args()
dst=o.dest.resolve();dst.mkdir(exist_ok=False);rv=o.probe.resolve();inputs={}
for k,d,j in o.case:
 c=Path(d).resolve();plan=Path(j).resolve();m=json.loads((c/'capture.json').read_text());assert hashlib.sha256(plan.read_bytes()).hexdigest()==m['source_edl_sha256']
 inputs[k]=(c,plan,m)
assert set(inputs)=={'scene','motion'} and 1<=o.rounds<=12
profiles=[('standard',18),('ultrafast',24),('ultrafast',28),('ultrafast',32)]
r={'preregistered':'Three and only three ultrafast candidates: CRF24,28,32. Choose solely on absolute log2 byte ratio to the six-plate launch standard output for scene (not any quality measure); motion held out. Report pixel fidelity after choosing. Size alone is not a reason to ship a preview mode.',
   'method':'Same native object, 4 encoder threads, same EDL, unchanged default veryfast CRF18; all 4 profiles interleaved. Quality scoring only after timing finishes.',
   'probe_sha256':hashlib.sha256(rv.read_bytes()).hexdigest(),'rounds':o.rounds,'inputs':{k:v[2] for k,v in inputs.items()},'runs':[]}
saved={}
for rep in range(o.rounds):
 for j,name in enumerate(['scene','motion'][::1 if rep%2==0 else -1]):
  c,plan,m=inputs[name];order=profiles[(rep+j)%4:]+profiles[:(rep+j)%4]
  for preset,crf in order:
   lab=f'{name}-{preset}-{crf}';out=dst/f'{lab}-r{rep}.mp4';e={**os.environ,'RAVEN_BENCH_X264':'veryfast' if preset=='standard' else preset,'RAVEN_BENCH_CRF':str(crf)}
   with (dst/f'{lab}-r{rep}.log').open('w') as log,(dst/f'{lab}-r{rep}.err').open('w') as err:
    t=time.monotonic();p=sp.Popen([rv,'compose',plan,out,'--profile'],env=e,stdout=log,stderr=err)
    _,status,ru=os.wait4(p.pid,0);wall=time.monotonic()-t;p.returncode=os.waitstatus_to_exitcode(status);assert not p.returncode,lab
   native=json.loads((dst/f'{lab}-r{rep}.log').read_text())
   h=hashlib.sha256(out.read_bytes()).hexdigest();assert lab not in saved or saved[lab]==h; saved[lab]=h
   if preset=='standard':assert h==m['container_sha256']
   row={'rep':rep+1,'label':lab,'bytes':out.stat().st_size,'wall_s':round(wall,6),'native_encode_mux_ms':round(native['profile']['submit_encode_and_mux_ns']/1e6,3),'cpu_s':round(ru.ru_stime+ru.ru_utime,6),'sha256':h}
   if rep==0:out.rename(dst/f'{lab}.mp4')
   else:out.unlink()
   r['runs'].append(row);(dst/'partial.json').write_text(json.dumps(r,indent=2)+'\n')
first={z['label']:z for z in r['runs'] if z['rep']==1}
winner=min((24,28,32),key=lambda cr:abs(math.log2(first[f'scene-ultrafast-{cr}']['bytes']/first['scene-standard-18']['bytes'])))
r['chosen_on_scene_bytes_only']=winner;r['quality_and_medians']={}
for name,(c,_,m) in inputs.items():
 for preset,crf in profiles:
  key=f'{name}-{preset}-{crf}';group=[z for z in r['runs'] if z['label']==key];q=score(name,c,dst/f'{key}.mp4',dst)
  r['quality_and_medians'][key]={'median_wall_s':round(statistics.median(x['wall_s'] for x in group),5),'size_bytes':group[0]['bytes'],'quality':q}
(dst/'result.json').write_text(json.dumps(r,indent=2)+'\n');print('Selected only from scene bytes:',winner)
