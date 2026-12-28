#!/usr/bin/env python3
"""Render deterministic seek(t) frames. No account, model, or hosted service is required."""
import argparse, contextlib, io, json, os, pathlib, shutil, subprocess, threading, time
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image,ImageDraw,ImageFont
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent
OUT=ROOT/'out'
FPS=24; SEC=24; N=FPS*SEC; CUTS=[0,2.8,7.3,12.4,17,20.8,24]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self, *args): pass
def main():
 parser=argparse.ArgumentParser();parser.add_argument('--render',action='store_true');args=parser.parse_args()
 OUT.mkdir(exist_ok=True)
 server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'web')))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 with sync_playwright() as pw:
  chromium=os.environ.get('CHROMIUM') or shutil.which('chromium') or shutil.which('google-chrome')
  b=pw.chromium.launch(executable_path=chromium,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
  page=b.new_page(viewport={'width':1280,'height':720},device_scale_factor=1)
  errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.goto('http://127.0.0.1:%s/index.html'%server.server_port,wait_until='networkidle')
  page.evaluate("async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()))}")
  if errors:raise RuntimeError(errors)
  def frame(t):page.evaluate('t=>window.seek(t)',t);return page.screenshot(type='jpeg',quality=92,animations='disabled')
  moments=[1.5,5.5,10,15,19,22.5]; sheet=Image.new('RGB',(1024,3*288),(20,37,28))
  for j,t in enumerate(moments):
   img=Image.open(io.BytesIO(frame(t)));img.save(OUT/('s%d.jpg'%j),quality=92);sheet.paste(img.resize((512,288),Image.Resampling.LANCZOS),((j%2)*512,(j//2)*288))
  sheet.save(OUT/'contact.jpg',quality=92)
  # Make a small accessible matte mark asset from the ACTUAL wordmark rather than hand-drawing a lookalike.
  page.evaluate("""()=>{const card=document.createElement('div');card.id='logoasset';card.style='position:fixed;left:0;top:0;width:216px;height:68px;background:#e8f2dd;z-index:100;display:grid;place-items:center';card.innerHTML='<img src="/img/wordmark-light.svg" style="width:165px;height:auto">';document.body.append(card)}""")
  raw=page.locator('#logoasset').screenshot();Image.open(io.BytesIO(raw)).convert('RGB').save(OUT/'logo.ppm')
  page.evaluate("()=>document.querySelector('#logoasset').remove()")
  if args.render:
   start=time.perf_counter()
   cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','image2pipe','-c:v','mjpeg','-framerate','24','-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-crf','17','-pix_fmt','yuv420p','-threads','2','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',str(OUT/'VNBot-Ca-Sang.mp4')]
   with subprocess.Popen(cmd,stdin=subprocess.PIPE) as out:
    for n in range(N):
     out.stdin.write(frame(n/FPS))
     if n%96==0: print(f'{n}/{N}',flush=True)
    out.stdin.close()
    if out.wait()!=0:raise RuntimeError('ffmpeg failed')
   (OUT/'capture-report.json').write_text(json.dumps({'frames':N,'fps':FPS,'seconds':SEC,'size':[1280,720],'audio':False,'ffmpeg':subprocess.check_output(['ffmpeg','-version']).decode().splitlines()[0],'chromium':b.version,'wall_seconds':round(time.perf_counter()-start,2),'cuts_first_frame':[__import__('math').ceil(x*FPS) for x in CUTS[:-1]],'page_errors':errors},indent=2))
  b.close()
 server.shutdown()
if __name__=='__main__':main()

