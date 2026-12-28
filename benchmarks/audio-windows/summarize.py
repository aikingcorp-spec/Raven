"""Verify the two-path exactness, decoder accounting and global 32MiB policy before exporting compact evidence.
python3 summarize.py RESULTS_DIRECTORY NEW_FILE [--legacy-results RESULT_FILE ...] [--production PATH_TO_RAV]
"""
import argparse,hashlib,json,statistics as stat
from pathlib import Path
p=argparse.ArgumentParser(description=__doc__);p.add_argument('results',type=Path);p.add_argument('out',type=Path);p.add_argument('--legacy-results',nargs='*',type=Path,default=[]);p.add_argument('--production',type=Path)
a=p.parse_args();v=json.loads((a.results/'results.json').read_text());rows=v['runs'];assert len(rows)%2==0 and len(rows)>=2
assert set(v['renderer_sha256'])=={'cached','linear'} and len(set(v['renderer_sha256'].values()))==1
cal={x['case']:x for path in a.legacy_results for x in json.loads(path.read_text())['runs'] if x['rep']==1}
data={k:v[k] for k in ('source_sha256','renderer_sha256','os','linear_audio_labels','method')}
if a.production:
 data['unmodified_raven_sha256']=hashlib.sha256(a.production.read_bytes()).hexdigest()
 for file in ('main.o','libravkernel.so'):
  f=a.production.parent/file
  if f.is_file():data[file+'_sha256']=hashlib.sha256(f.read_bytes()).hexdigest()
data['timing']='Each native process includes ingest/decoder/composition/filterbank/AAC and H264 encoding/muxing. Wall time on shared machine; no speed claim for other material. Unreported libav internal allocations are not included in cached PCM bytes; peak_RSS is total Linux VmHWM at render exit.'
data['cases']={}
for case in dict.fromkeys(x['case'] for x in rows):
 by={key:[x for x in rows if x['case']==case and x['engine']==key] for key in ('cached','linear')}
 assert len(by['cached'])==len(by['linear']) and len(by['cached'])>0
 allrows=by['cached']+by['linear'];first=by['cached'][0];other=by['linear'][0]
 for x in allrows:
  ac=x['native_stats']['audio'];ctr=x['counter']
  assert ac['decoded_aac_blocks']==ctr['actual_decoded_AAC_frames'] and ac['samples_per_channel']==x['nominal_output_samples_per_channel']
  assert ac['cached_pcm_bytes']<=32*2**20 and x['mp4_sha256']==first['mp4_sha256']
  assert x['peak_rss_MiB']==round(ctr['raven_kernel_VmHWM_KiB']/1024,3)
 for f in ('pcm_sha256','video_yuv_sha256','mp4_sha256'):assert first[f]==other[f]
 legacy=False
 if case in cal:
  b=cal[case]
  for f in ('pcm_sha256','video_yuv_sha256','mp4_sha256'):assert first[f]==b[f],(case,f)
  assert b['counter']['actual_decoded_AAC_frames']==other['counter']['actual_decoded_AAC_frames'];legacy=True
 record={k:first[k] for k in ('fps','sample_rate','frames','nominal_output_samples_per_channel','union_needed_samples_per_channel','union_float_stereo_MiB','mp4_sha256','pcm_sha256','video_yuv_sha256')}
 record['legacy_build_whole_file_pixel_pcm_independent_match']=legacy
 for mode,g in by.items():
  s=g[0]['native_stats']['audio'];n=g[0]['counter']
  assert all(x['counter']['actual_decoded_AAC_frames']==n['actual_decoded_AAC_frames'] and x['native_stats']['audio']['cached_pcm_bytes']==s['cached_pcm_bytes'] for x in g)
  record[mode]={'actual_decoded_aac_blocks':n['actual_decoded_AAC_frames'],'actual_decoded_aac_samples_per_channel':n['actual_decoded_AAC_samples_per_channel'],'actual_decoded_video_frames':n['actual_decoded_video_frames'],
    'cached_pcm_bytes':s['cached_pcm_bytes'],'cached_sources':s['cached_sources'],'window_cache_hits':s['window_cache_hits'],'over_budget_streamed_sources':s['over_budget_streamed_sources'],
    'wall_s':[x['wall_s'] for x in g],'median_wall_s':round(stat.median(x['wall_s'] for x in g),6),'cpu_s':[x['cpu_s'] for x in g],'peak_rss_MiB':[x['peak_rss_MiB'] for x in g]}
 assert record['linear']['cached_pcm_bytes']==0 and record['linear']['window_cache_hits']==0
 cc,ll=record['cached'],record['linear']
 if case in ('early-control','single-tail','overbudget'):
  assert cc['actual_decoded_aac_blocks']==ll['actual_decoded_aac_blocks'] and cc['cached_pcm_bytes']==0
 if case=='overbudget':assert cc['over_budget_streamed_sources']==1
 if case in ('same-eight-tail','intercut-overlap','fractional-offset'):
  assert cc['actual_decoded_aac_blocks']<ll['actual_decoded_aac_blocks']*.5 and cc['window_cache_hits']>0
  # NTSC input and output endpoints each round independently; per-window union may omit up to a final sample.
  assert abs(cc['cached_pcm_bytes']-record['union_needed_samples_per_channel']*8)<=64
 if case=='shared-budget':
  assert record['union_float_stereo_MiB']>32 and 0<cc['cached_pcm_bytes']<32*2**20 and cc['over_budget_streamed_sources']>=1
 record['aac_blocks_reduction_factor']=round(ll['actual_decoded_aac_blocks']/cc['actual_decoded_aac_blocks'],5)
 record['wall_median_ratio_linear_over_cached']=round(ll['median_wall_s']/cc['median_wall_s'],5)
 data['cases'][case]=record
assert not a.out.exists()
a.out.write_text(json.dumps(data,indent=2)+'\n')
for k,v in data['cases'].items():print(k,v['aac_blocks_reduction_factor'],v['wall_median_ratio_linear_over_cached'],v['cached']['cached_pcm_bytes'])
