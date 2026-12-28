"""Offline all-frame video QC against raw YUV420P. Needs Python, NumPy, local ffmpeg+ssim; never part of timed trials.
Strong-edge scores are a text/UI proxy within preselected rectangles, not OCR/human legibility scores.
"""
import argparse,hashlib,json,math,re,subprocess as sp
from pathlib import Path
import numpy as np

# Name -> half-open intervals [first,last,x0,y0,x1,y1], chosen from the original
# VNBot contact sheets BEFORE opening any preset outputs. Include small app text too.
ROIS={
 'scene':[(2,55,47,179,536,464),(70,155,50,200,565,525),(170,275,655,305,1095,528),
          (294,390,666,288,1120,535),(403,473,668,260,1110,520),(494,549,450,290,861,460)],
 'app':[(2,81,44,202,860,478),(101,169,44,200,889,477),(194,261,101,610,800,926),
        (301,365,103,742,793,989),(418,492,70,522,880,830)],
}
def psnr(m):return round(10*math.log10(255**2/m),5) if m>0 else None
def grad(a):
 # central differences would vanish on a one-pixel bar. Use the max of the four
 # one-sided differences so either side of an ideal glyph contour is sampled.
 a=a.astype(np.int16);c=a[1:-1,1:-1]
 return np.maximum.reduce([np.abs(c-a[1:-1,:-2]),np.abs(c-a[1:-1,2:]),np.abs(c-a[:-2,1:-1]),np.abs(c-a[2:,1:-1])])
def score(name,cap,video,out):
 m=json.loads((cap/'capture.json').read_text());w,h=m['size'];n=m['frames'];area=w*h;bs=area*3//2
 rr=np.memmap(cap/'source.yuv',dtype=np.uint8,mode='r',shape=(n,bs)); yuvhash=hashlib.sha256()
 dec=sp.Popen(['ffmpeg','-v','error','-nostdin','-threads','2','-i',video,'-map','0:v:0','-an','-sn','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-threads','1','-'],stdout=sp.PIPE)
 errs=np.zeros(3,dtype=np.float64);frame_y=[];eh=np.zeros(256,dtype=np.int64);sumgrad=0;targetgrad=0
 for i in range(n):
  b=dec.stdout.read(bs);assert len(b)==bs,(name,i,'short decode');yuvhash.update(b);cur=np.frombuffer(b,dtype=np.uint8)
  delta=(cur.astype(np.int16)-rr[i]).astype(np.int32);np.square(delta,out=delta)
  ey=delta[:area].sum(dtype=np.uint64); frame_y.append(ey/area)
  errs += np.asarray([ey,delta[area:area+area//4].sum(dtype=np.uint64),delta[area+area//4:].sum(dtype=np.uint64)],dtype=np.float64)
  for a,z,x0,y0,x1,y1 in ROIS.get(name,[]):
   if not a<=i<z:continue
   y=rr[i,:area].reshape(h,w)[y0:y1,x0:x1];f=cur[:area].reshape(h,w)[y0:y1,x0:x1];ref=grad(y);mask=ref>=24
   ad=np.abs(y[1:-1,1:-1].astype(np.int16)-f[1:-1,1:-1]);eh+=np.bincount(ad[mask],minlength=256)
   sumgrad+=int(ref[mask].sum());targetgrad+=int(grad(f)[mask].sum())
 assert dec.stdout.read(1)==b'' and dec.wait()==0
 key=video.stem;ss=out/(key+'-ssim.txt')
 # ffmpeg reports named per-frame channel scores; use that full signal for aggregate and 5th percentile.
 sp.run(['ffmpeg','-hide_banner','-nostdin','-v','error','-threads','2','-i',video,'-f','rawvideo','-pixel_format','yuv420p','-video_size',f'{w}x{h}','-framerate',m['rate'],'-i',cap/'source.yuv','-filter_complex_threads','2','-filter_complex',f'[0:v]setparams=range=limited:colorspace=bt709,settb=1/24,setpts=N[a];[1:v]setparams=range=limited:colorspace=bt709,settb=1/24,setpts=N[b];[a][b]ssim=stats_file={ss.name}','-fps_mode','passthrough','-an','-sn','-f','null','-'],cwd=out,check=True)
 per=[]
 for ln in ss.read_text().splitlines():
  v={a:float(b) for a,b in re.findall(r'\b(Y|U|V|All):([-+.0-9]+)',ln)};per.append([v[k] for k in ['Y','U','V','All']])
 assert len(per)==n;ssim=np.array(per);mse=errs/(n*np.array([area,area//4,area//4],dtype=np.float64));counts=int(eh.sum())
 return {'decoded_yuv_sha256':yuvhash.hexdigest(),'frames':n,
 'psnr_dB':dict(zip('YUV',[psnr(v) for v in mse])),'psnr_y_p05_frame_dB':psnr(np.percentile(frame_y,95)),
 'ssim_mean':dict(zip(['Y','U','V','All'],[round(float(x),7) for x in ssim.mean(axis=0)])),
 'ssim_y_p05_frame':round(float(np.percentile(ssim[:,0],5)),7),
 'text_UI_edge':{'samples':counts,'MAE_luma_255':round(float(eh.dot(np.arange(256)))/counts,6),
     'p95_absolute_luma_error':int(np.searchsorted(np.cumsum(eh),.95*counts)),'gradient_contrast_ratio':round(targetgrad/sumgrad,6)} if counts else None}

def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('study',type=Path)
 ap.add_argument('--case',nargs=2,action='append',metavar=('NAME','CAPTURE_DIR'),required=True)
 a=ap.parse_args();root=a.study.resolve();caps={k:Path(d).resolve() for k,d in a.case};tim=json.loads((root/'timing.json').read_text());target=root/'quality.json'
 report=json.loads(target.read_text()) if target.exists() else {'ROI_half_open':ROIS,'methods':'Full matched-frame YUV420P PSNR by plane (peak=255); FFmpeg structural similarity by plane and fifth-percentile on luma frames. VI text/UI ROI gradient >=24 selects strong authored source edges; report unsigned absolute pixel error and gradient-ratio, not an OCR claim. No ROI is scored on synthetic moving chart.','configurations':{}}
 for key in sorted({(r['case'],r['path'],r['preset']) for r in tim['runs']}):
  name,method,preset=key;id='-'.join(key);video=root/(id+'.mp4')
  if id in report['configurations']:continue
  result=score(name,caps[name],video,root);report['configurations'][id]=result;target.write_text(json.dumps(report,indent=2)+'\n')
  print(id,result['psnr_dB'],result['text_UI_edge'],flush=True)

if __name__=="__main__":main()
