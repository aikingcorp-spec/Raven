"""Package median timings, every raw repetition and full-frame quality values; no video or host paths."""
import argparse,json,statistics as S,subprocess
from pathlib import Path
a=argparse.ArgumentParser(description=__doc__);a.add_argument('study',type=Path);a.add_argument('out',type=Path);o=a.parse_args();root=o.study.resolve()
t=json.loads((root/'timing.json').read_text());q=json.loads((root/'quality.json').read_text());runs=t.pop('runs')
doc={**t,'quality_method':q['methods'],'text_UI_ROIs':q['ROI_half_open'],'cases':{}}
def median(v):return round(S.median(v),5)
for case in t['source']:
 doc['cases'][case]={}
 for route in sorted({v['path'] for v in runs}):
  bucket={}
  for p in ['ultrafast','veryfast','faster','medium']:
   g=[v for v in runs if (v['case'],v['path'],v['preset'])==(case,route,p)];assert len(g)>=1
   assert len({(v['size_bytes'],v['mp4_sha256']) for v in g})==1
   key='-'.join([case,route,p]);qq=q['configurations'][key];container=root/(key+'.mp4')
   probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=profile,level,has_b_frames,pix_fmt,r_frame_rate,width,height,nb_frames,chroma_location','-of','json',container]))['streams'][0]
   assert int(probe['nb_frames'])==qq['frames']==t['source'][case]['frames']
   v={'wall_s':[r['wall_s'] for r in g],'cpu_s':[round(r['cpu_user_s']+r['cpu_sys_s'],6) for r in g],
      'peak_rss_MiB':[r['peak_rss_MiB'] for r in g],'wall_median_s':median([r['wall_s'] for r in g]),
      'size_bytes':g[0]['size_bytes'],'mp4_sha256':g[0]['mp4_sha256'],'stream':probe,'quality':qq}
   if route=='native':v['encoder_submit_and_mux_ms']=[r['native_submit_encode_and_mux_ms'] for r in g]
   bucket[p]=v
  base=bucket['veryfast']
  for v in bucket.values():
   v['wall_vs_default']=round(v['wall_median_s']/base['wall_median_s'],5);v['bytes_vs_default']=round(v['size_bytes']/base['size_bytes'],5)
  doc['cases'][case][route]=bucket
for c in doc['cases'].values():
 if 'cli' in c and 'native' in c:
  for p in c['native']:
   assert c['native'][p]['quality']['decoded_yuv_sha256']==c['cli'][p]['quality']['decoded_yuv_sha256'],('CLI and native picture mismatch',p)
doc['all_compared_raster_outputs_match_by_route']=True
o.out.write_text(json.dumps(doc,indent=2)+'\n')
