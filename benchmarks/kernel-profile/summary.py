"""Compact evidence: medians + all per-run timing inputs, exact counts/hashes and A/B spread."""
import argparse,json,statistics as st
from pathlib import Path
ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('raw',type=Path);ap.add_argument('out',type=Path)
ap.add_argument('--provenance',type=Path,help="Optional frozen binary provenance: matches regular binaries and the Blood library or refuses.")
ap.add_argument('--synthetic-dir',type=Path)
ap.add_argument('--product-plan',type=Path)
a=ap.parse_args()
orig=json.loads(a.raw.read_text()); rows=orig['runs']
keep={k:v for k,v in orig.items() if k!='runs'}
if a.provenance:
 prov=json.loads(a.provenance.read_text()); known=prov['binaries']
 assert orig['binary_sha256']['blood']==known['rav-blood'] and orig['binary_sha256']['portable']==known['rav-native']
 assert orig['kernel_sha256']==known['libravkernel.so']
 keep['main_object_sha256']=prov['main_object_sha256']
if a.synthetic_dir or a.product_plan:
 from hashlib import sha256
 source=keep.setdefault('source_sha256',{})
 if a.synthetic_dir: source.update({f:sha256((a.synthetic_dir/f).read_bytes()).hexdigest() for f in ['a.mp4','b.mp4']})
 if a.product_plan: source['product_edl']=sha256(a.product_plan.read_bytes()).hexdigest()
keep['duration_units']='All *_ms and duration percentages are caller-wall (not FFmpeg thread CPU); raw reps retained.'
keep['workloads']={}
def ms(ns):return round(ns/1e6,3)
def med(rows,key): return round(st.median(key(r) for r in rows),4)
for case in sorted(set(r['workload'] for r in rows)):
 rr=[r for r in rows if r['workload']==case]; modes=sorted(set(r['backend'] for r in rr))
 sha=set(r['mp4_sha256'] for r in rr); yu=set(r['yuv_sha256'] for r in rr if 'yuv_sha256' in r)
 assert len(sha)==len(yu)==1
 d={'decoded_yuv_sha256':yu.pop().replace('SHA256=',''),'mp4_sha256':sha.pop(),'frames':rr[0]['native']['frames'],
   'decoded_frames':rr[0]['native']['decoded_frames'],'runs_per_backend':len(rr)//len(modes),'backends':{}}
 keep['workloads'][case]=d
 for m in modes:
  group=[r for r in rr if r['backend']==m]; assert len(group)==d['runs_per_backend']
  t={'wall_s':[r['wall_s'] for r in group],'wall_median_s':med(group,lambda r:r['wall_s']),
     'cpu_user_s':[r['cpu_user_s'] for r in group],'cpu_system_s':[r['cpu_sys_s'] for r in group],'peak_RSS_MiB':[r['rss_MiB'] for r in group]}
  if orig['profile_enabled']:
   keys=['open_and_index_ns','read_decode_ns','apply_layers_ns','mix_transitions_ns','submit_encode_and_mux_ns','total_ns']
   t['profile_medians_ms']={k.replace('_ns',''):med(group,lambda r:ms(r['native']['profile'][k])) for k in keys}
   t['kernel_ms']=[ms(r['native']['profile']['dissolve_kernel']['ns']) for r in group]
   t['kernel_share_pct_of_profiled_render']=med(group,lambda r:100*r['native']['profile']['dissolve_kernel']['ns']/r['native']['profile']['total_ns'])
   p=group[0]['native']['profile']['dissolve_kernel'];t['actual_method_calls']=p['plane_calls'];t['method_plane_samples']=p['plane_samples']
  if m=='ffi-meter':
   t['independent_linker']={}
   for sym in group[0]['ffi']:
    obs=[r['ffi'][sym] for r in group]
    assert len(set(x['calls'] for x in obs))==1 and len(set(x['sample_units'] for x in obs))==1
    t['independent_linker'][sym]={'calls':obs[0]['calls'],'sample_units':obs[0]['sample_units'],'ms':[ms(x['elapsed_ns']) for x in obs]}
   t['libav_api']={}
   for sym in group[0]['libav']:
    obs=[r['libav'][sym] for r in group]
    assert len(set(x['calls'] for x in obs))==1 and len(set(x['ok'] for x in obs))==1 and len(set(x['units'] for x in obs))==1
    t['libav_api'][sym]={'calls':obs[0]['calls'],'ok':obs[0]['ok'],'units':obs[0]['units'],
      'median_ms':round(st.median(ms(x['elapsed_ns']) for x in obs),3)}
  d['backends'][m]=t
 ratio=[x/y for x,y in zip(d['backends']['portable']['wall_s'],d['backends']['blood']['wall_s'])]
 d['paired_wall_ratio_portable_over_blood']={'median':round(st.median(ratio),5),'min':round(min(ratio),5),'max':round(max(ratio),5)}
a.out.write_text(json.dumps(keep,indent=2)+'\n')
