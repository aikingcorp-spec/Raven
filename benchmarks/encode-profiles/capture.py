"""Make a *new* native-only Raven binary with a local pre-encoder pixel tap and render an authorized EDL.
Linux, GNU-compatible linker, CMake Unix Makefiles C++ fallback build, FFmpeg tools. Does not modify Raven.
"""
import argparse,hashlib,json,os,subprocess as sp,sys
from link_probe import link_probe
from pathlib import Path
def digest(path):
 h=hashlib.sha256()
 with Path(path).open('rb') as f:
  for b in iter(lambda:f.read(2**20),b''):h.update(b)
 return h.hexdigest()
a=argparse.ArgumentParser(description=__doc__)
for n in ['build','edl','dest']:a.add_argument(n,type=Path)
o=a.parse_args()
if sys.platform!='linux':a.error('only locally qualified with GNU ld on Linux')
build=o.build.resolve(strict=True); edl=o.edl.resolve(strict=True); out=o.dest.resolve();out.mkdir(exist_ok=False)
link_probe(build,out,Path(__file__).with_name('capture.cpp').resolve(),'avcodec_send_frame','rav-oracle')
env={**os.environ,'RAVEN_ORACLE_FILE':str(out/'source.yuv')}
stats=json.loads(sp.check_output([out/'rav-oracle','compose',edl,out/'reference.mp4'],env=env))
stream=json.loads(sp.check_output(['ffprobe','-v','error','-select_streams','v','-show_streams','-of','json',out/'reference.mp4']))['streams'][0]
w,h,n=stream['width'],stream['height'],stats['frames']
assert n==int(stream['nb_frames']) and (out/'source.yuv').stat().st_size==n*w*h*3//2
data={'frames':n,'size':[w,h],'rate':stream['r_frame_rate'],'bits':'8-bit planar YUV420',
      'source_edl_sha256':digest(edl),'preencode_yuv_sha256':digest(out/'source.yuv'),'container_sha256':digest(out/'reference.mp4'),
      'raven_object_sha256':digest(out/'main.o'),'stream':{k:stream.get(k) for k in ['color_space','color_range','chroma_location','sample_aspect_ratio']}}
(out/'capture.json').write_text(json.dumps(data,indent=2)+'\n'); print(json.dumps(data))
