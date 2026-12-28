#!/usr/bin/env python3
"""Raven end-to-end recipe. All source assets are local or from the pinned companion checkout.
Build and QC six footage clips in Chromium; the Blood-backed Raven executable makes the final cut
and performs an independently measured logo insert. This is NOT a text-to-video generator."""
import argparse, io, json, math, os, pathlib, shutil, statistics, subprocess, sys, threading, time
from functools import partial
from http.server import ThreadingHTTPServer
from PIL import Image,ImageFont,ImageDraw
import numpy as np
from playwright.sync_api import sync_playwright
from render import ROOT,OUT,FPS,SEC,N,CUTS,Quiet
CUT=[math.ceil(t*FPS) for t in CUTS]
def run(argv): subprocess.run([str(x) for x in argv],check=True,stdout=subprocess.DEVNULL)
def cmds(a):return [str(x) for x in a]
def j(p,x):p.write_text(json.dumps(x,indent=2,ensure_ascii=False)+'\n')
def probe(p):
 r=subprocess.check_output(['ffprobe','-v','error','-count_frames','-show_entries','stream=codec_type,codec_name,width,height,avg_frame_rate,nb_read_frames,duration,color_space','-of','json',str(p)])
 return json.loads(r)['streams']
def grab(rav):
 OUT.mkdir(exist_ok=True);server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'web')));threading.Thread(target=server.serve_forever,daemon=True).start()
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
  page=b.new_page(viewport={'width':1280,'height':720},device_scale_factor=1);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto('http://127.0.0.1:%s/index.html'%server.server_port,wait_until='networkidle');page.evaluate("async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()))}")
  # No end-card lockup in source plates. Only Raven can put it back into the public render.
  page.add_style_tag(content='#s5 .endword{visibility:hidden!important}#s5 .scenebg,#s5 .speck{display:none!important}')
  page.evaluate("""()=>{const q=new Image();q.id='badge';q.src='/img/wordmark-dark.svg';q.style='position:fixed;left:0;top:0;height:144px;width:480px;z-index:100;background:#1b342a;object-fit:contain';document.body.append(q)}""")
  a=page.locator('#badge').screenshot();Image.open(io.BytesIO(a)).convert('RGB').save(OUT/'endmark.ppm');page.evaluate("()=>document.querySelector('#badge').remove()")
  rawclock=time.perf_counter()
  for i,(start,end) in enumerate(zip(CUT,CUT[1:])):
   filename=OUT/f'plate-{i:02d}.mp4'
   cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','image2pipe','-c:v','mjpeg','-framerate',str(FPS),'-i','pipe:0','-an','-vf','scale=out_range=tv:out_color_matrix=bt709','-threads','2','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',str(filename)]
   with subprocess.Popen(cmd,stdin=subprocess.PIPE) as f:
    for k in range(start,end):
     page.evaluate('t=>window.seek(t)',k/FPS);f.stdin.write(page.screenshot(type='jpeg',quality=93))
    f.stdin.close()
    if f.wait():raise RuntimeError(f'ffmpeg shot {i}')
   assert int(probe(filename)[0]['nb_read_frames'])==end-start
   print('Captured',filename.name,end-start,'frames',flush=True)
  j(OUT/'native-capture.json',dict(size=[1280,720],fps=FPS,frames=N,shot_starts=CUT[:-1],capture_seconds=round(time.perf_counter()-rawclock,3),chromium=b.version,page_errors=errors));assert not errors;b.close()
 server.shutdown()
def indicator(dst,w,h,n,fn):
 # True YUV planes, not guessed RGB color code. FFV1 makes the reference decoding deterministic.
 color=[87,211,216]; BG=[64,96,128]
 with subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','yuv420p','-s',f'{w}x{h}','-r',str(FPS),'-i','-','-an','-threads','1','-c:v','ffv1',str(dst)],stdin=subprocess.PIPE) as q:
  truth={}
  for k in range(n):
   box=fn(k)
   if box:truth[k]=box
   for c in range(3):
    scale=1 if c==0 else 2
    arr=np.full((h//scale,w//scale),BG[c],dtype=np.uint8)
    if box:
     x,y,bw,bh=box;arr[y//scale:(y+bh)//scale,x//scale:(x+bw)//scale]=color[c]
    q.stdin.write(arr.tobytes())
  q.stdin.close()
  if q.wait():raise RuntimeError('reference fixture failed')
 return truth
def end_box(k):
 if k<CUT[-2]:return
 # Eased 12-frame push-in, then quiet settling: marker edges are even on a 640x360 design grid.
 dt=(k-CUT[-2])/FPS;v=1-(1-max(0,min(1,dt/.74)))**4
 w=2*round((157+42*v)/2);h=2*round((47+13*v)/2)
 return [2*round((320-w/2)/2),2*round((109-6*v)/2),w,h]
def mini_box(k):
 if k<4 or 22<=k<27 or k>45:return
 x=(k-4)/41;e=x*x*(3-2*x);w=2*round((80+18*e)/2);h=2*round((24+6*e)/2)
 return [2*round((16+172*e)/2),2*round((38+48*math.sin(x*math.pi))/2),w,h]
def evaluate(tj,truth,w,h):
 got={key['frame']:[round(v*(w if i%2==0 else h)) for i,v in enumerate(key['box'])] for seg in tj['segments'] for key in seg['keys']}
 errors={n:max(abs(a-b) for a,b in zip(box,got[n])) for n,box in truth.items() if n in got}
 return dict(expected=len(truth),measured=len(got),false_positive_frames=sorted(got.keys()-truth.keys()),missed_frames=sorted(truth.keys()-got.keys()),max_box_error_px=max(errors.values(),default=None),median_box_error_px=statistics.median(errors.values()) if errors else None)
def do(rav,small=False):
 w,h,n=(320,180,48) if small else (640,360,N)
 name='mini' if small else 'endcard';mark=OUT/(name+'-reference.mkv');truth=indicator(mark,w,h,n,mini_box if small else end_box)
 track=OUT/(name+'-track.json');t=time.perf_counter();run([rav,'track',mark,track,87,211,216,3,'--dense']);track_sec=time.perf_counter()-t
 ev=evaluate(json.loads(track.read_text()),truth,w,h);assert not ev['missed_frames'] and not ev['false_positive_frames'] and ev['max_box_error_px']<=1,ev
 if small:
  # Real opening plate behind a moving source wordmark, with a deliberate 5-frame occlusion.
  tgt=OUT/'mini-plate.mp4'
  run(['ffmpeg','-y','-loglevel','error','-i',OUT/'plate-00.mp4','-vf','scale=320:180','-frames:v',48,'-c:v','libx264','-an','-threads','1','-pix_fmt','yuv420p',tgt])
  project={'schema':'raven.edit/v1','fps':FPS,'audio':'mute','clips':[{'source':tgt.name,'in':0,'out':48}],'layers':[{'asset':'endmark.ppm','track':track.name}]}
 else:
  project={'schema':'raven.edit/v1','fps':FPS,'audio':'mute','clips':[{'source':f'plate-{i:02d}.mp4','in':0,'out':end-start} for i,(start,end) in enumerate(zip(CUT,CUT[1:]))],'layers':[{'asset':'endmark.ppm','track':track.name}]}
 pf=OUT/('edit-'+name+'.json');j(pf,project);run([rav,'validate',pf])
 output=OUT/('VNBot-Ca-Sang-Blood.mp4' if not small else 'VNBot-mini-Blood.mp4')
 if output.exists():raise SystemExit('Output exists; choose clean output directory or move it aside: '+str(output))
 t=time.perf_counter();run([rav,'compose',pf,output]);render_sec=time.perf_counter()-t
 ss=probe(output);assert len(ss)==1 and int(ss[0]['nb_read_frames'])==n and ss[0]['avg_frame_rate']=='24/1',ss
 j(OUT/('report-'+name+'.json'),dict(input=mark.name,model='none (native deterministic)',analysis_seconds=round(track_sec,3),compose_seconds=round(render_sec,3),render_fps=round(n/render_sec,2),geometry=ev,streams=ss))
 print(name,ev,'=>',output,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument('rav');p.add_argument('--reuse-plates',action='store_true');a=p.parse_args();rav=str(pathlib.Path(a.rav).resolve())
 if not a.reuse_plates:grab(rav)
 do(rav,True);do(rav,False)
if __name__=='__main__': main()

