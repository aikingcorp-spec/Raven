"""Optional independent 100-second NTSC/44.1k two-source fixture, including early/late real AAC offsets."""
import argparse,json,subprocess as sp
from fractions import Fraction as F
from pathlib import Path
a=argparse.ArgumentParser(description=__doc__);a.add_argument('corpus',type=Path);r=a.parse_args().corpus.resolve()
def ff(*x):sp.run(['ffmpeg','-v','error','-nostdin','-filter_threads','1',*map(str,x)],check=True)
def info(p,codec):return json.loads(sp.check_output(['ffprobe','-v','error','-select_streams',codec,'-show_streams','-of','json',str(p)]))['streams'][0]
fps=F(30000,1001);s=44100
v=r/'ntsc-picture.mp4';assert not v.exists()
ff('-f','lavfi','-i','testsrc2=size=160x90:rate=30000/1001:duration=100','-an','-c:v','libx264','-threads','1','-preset','veryfast','-crf','21','-g','30','-bf','2','-x264-params','scenecut=0:open-gop=0:b-adapt=0','-pix_fmt','yuv420p',v)
clock={}
for name,pic,aud in [('a','0.213','0'),('b','0','0.169')]:
 f=r/('ntsc-'+name+'.mp4')
 ff('-itsoffset',pic,'-i',v,'-itsoffset',aud,'-i',r/(name+'.mp4'),'-map','0:v','-map','1:a:0','-c:v','copy','-ar',s,'-c:a','aac','-b:a','128k','-t','100','-movie_timescale','35280000',f)
 vi=info(f,'v:0');ai=info(f,'a:0');origin=F(vi['start_pts'])*F(vi['time_base']);audio_start=F(ai['start_pts'])*F(ai['time_base'])
 assert vi['avg_frame_rate']=='30000/1001' and int(ai['sample_rate'])==s and int(ai['channels'])==2
 assert .125 < abs(float(origin-audio_start)) < .225
 clock[f.name]=str(origin)
def cl(k,i,j,n):
 d={'source':'ntsc-'+k+'.mp4','in':i,'out':j}
 if n:d['transition']={'type':'wipe-ltr','frames':n,'ease':'smoothstep'}
 return d
clips=[cl(k,i,i+w,n) for k,i,w,n in [('a',2712,17,0),('b',2630,24,6),('a',2719,22,3),('b',2773,13,0),('a',2712,17,0),('b',2630,24,7),('a',2681,19,0),('b',2773,13,3)]]
(r/'fractional-offset.json').write_text(json.dumps({'schema':'raven.edit/v1','fps':float(fps),'audio':'source','clips':clips},indent=2)+'\n')
(r/'fractional-clock.json').write_text(json.dumps({'rate':str(fps),'sample_rate':s,'channels':2,'video_origin_s':clock},indent=2)+'\n')
print(clock)
