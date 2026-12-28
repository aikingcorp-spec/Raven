"""Known-answer metric check: lossless and exactly +12 luma, U/V unchanged, all UI edges preserved."""
import json,math,subprocess,tempfile
from pathlib import Path
import numpy as np
from quality import ROIS,score
w,h,n=64,32,7
with tempfile.TemporaryDirectory() as d:
 d=Path(d);ref=d/'source.yuv';plus=d/'plus.yuv'
 y=np.indices((h,w)).sum(axis=0)//3%2*120+42;u=np.full((h//2,w//2),94,dtype=np.uint8);v=np.full_like(u,158)
 frames=[np.roll(y,shift=i,axis=1).astype(np.uint8) for i in range(n)]
 for path,inc in ((ref,0),(plus,12)):
  with path.open('wb') as f:
   for a in frames:f.write((a+inc).tobytes()+u.tobytes()+v.tobytes())
 (d/'capture.json').write_text(json.dumps({'size':[w,h],'frames':n,'rate':'24/1'}))
 ROIS['metrics-control']=[(0,n,0,0,w,h)]
 for path,inc in ((ref,0),(plus,12)):
  video=path.with_suffix('.mkv');subprocess.run(['ffmpeg','-v','error','-f','rawvideo','-pix_fmt','yuv420p','-s',f'{w}x{h}','-r','24','-i',path,'-c:v','ffv1','-threads','1',video],check=True)
  result=score('metrics-control',d,video,d);edge=result['text_UI_edge']
  assert result['psnr_dB']['U'] is None and result['psnr_dB']['V'] is None
  assert edge['samples']>0 and edge['MAE_luma_255']==inc and edge['p95_absolute_luma_error']==inc and edge['gradient_contrast_ratio']==1
  if inc:assert abs(result['psnr_dB']['Y']-20*math.log10(255/inc))<.00001 and .9<result['ssim_mean']['Y']<1
  else:assert result['psnr_dB']['Y'] is None and result['ssim_mean']['Y']==1,result
print('PASS exact/offset/edge calibration; no named media or network used.')
