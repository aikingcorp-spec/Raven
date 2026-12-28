"""Real MP4 delivery: presentation sync, selected audio, optional fast-start.

python3 tests/av_delivery.py /absolute/path/to/rav [--evidence-dir EMPTY_DIR]
Needs FFmpeg (libx264/AAC) and Python. Fixtures are silent apart from one
synthetic click per stream. Numeric expectations come from the actual muxed
source ticks; wall-clock CLI offsets and encoder preroll aren't ground truth.
"""
import argparse
import array
from fractions import Fraction as F
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess as sp
import sys
import tempfile
import wave


def need(value,msg):
    if not value: raise AssertionError(msg)


def run(*args):
    p=sp.run(list(map(str,args)),capture_output=True,timeout=75)
    if p.returncode: raise RuntimeError(f'{args}: {p.stderr.decode(errors="replace")[-500:]}')
    return p.stdout


def fields(path, *args):
    return json.loads(run('ffprobe','-v','error',*args,'-of','json',path))


def atoms(path):
    """Physical top-level boxes, including extended sizes; does not grep payload."""
    buf=Path(path).read_bytes(); offset=0;out=[]
    while offset<len(buf):
        need(offset+8<=len(buf),'truncated atom header')
        n,typ=struct.unpack_from('>I4s',buf,offset); hdr=8
        if n==1: n=struct.unpack_from('>Q',buf,offset+8)[0];hdr=16
        if n==0: n=len(buf)-offset
        need(hdr<=n<=len(buf)-offset,'invalid atom extent')
        out.append(typ.decode('ascii'));offset+=n
    need(out.count('moov')==1 and 'mdat' in out,'missing MP4 movie or data')
    return out


def sound_boxes(path, audio_index):
    """Read source/deployed sound-track presentation independently of FFprobe's guessed packet durations."""
    def children(buf):
        off=0
        while off<len(buf):
            need(len(buf)-off>=8,"truncated nested MP4 header")
            n,typ=struct.unpack_from(">I4s",buf,off);h=8
            if n==1:n=struct.unpack_from(">Q",buf,off+8)[0];h=16
            if n==0:n=len(buf)-off
            need(h<=n<=len(buf)-off,"invalid nested MP4 size")
            yield typ,buf[off+h:off+n];off+=n
    def get(buf,typ):return next(child for name,child in children(buf) if name==typ)
    def duration(b):
        return (struct.unpack_from(">IQ",b,20) if b[0] else struct.unpack_from(">II",b,12))
    def u32(b,o):return struct.unpack_from(">I",b,o)[0]
    movie=get(Path(path).read_bytes(),b"moov"); movie_scale,_=duration(get(movie,b"mvhd"))
    ts=[b for k,b in children(movie) if k==b"trak"]
    track=ts[audio_index];media=get(track,b"mdia")
    need(get(media,b"hdlr")[8:12]==b"soun","fixture audio tracks/indices disagree")
    scale,dur=duration(get(media,b"mdhd"))
    stts=get(get(get(media,b"minf"),b"stbl"),b"stts")
    timing=[struct.unpack_from(">II",stts,8+8*i) for i in range(u32(stts,4))]
    elst=get(get(track,b"edts"),b"elst");w=bool(elst[0])
    edit=[struct.unpack_from(">Qqhh" if w else ">Iihh",elst,8+i*(20 if w else 12))
          for i in range(u32(elst,4))]
    return {"movie_timebase":movie_scale,"audio_timebase":scale,"mdhd_duration":dur,"stts":timing,"elst":edit}


def packet_set(path, idx):
    return fields(path,'-select_streams',str(idx),'-show_packets','-show_data_hash','sha256','-show_entries',
                  'packet=pts,dts,duration,data_hash:packet_side_data=side_data_type,skip_samples,discard_padding')['packets']


def sha(data):return hashlib.sha256(data).hexdigest()


def inspect(path):
    streams=fields(path,'-show_streams')['streams']
    video=next(s for s in streams if s['codec_type']=='video')
    au=[s for s in streams if s['codec_type']=='audio']
    preferred=next((s for s in au if s['disposition'].get('default')),au[0] if au else None)
    frames=fields(path,'-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp,pict_type')['frames']
    vtb=F(video['time_base']); vp=[int(f['best_effort_timestamp'])*vtb for f in frames]
    pix=run('ffmpeg','-v','error','-threads','1','-i',path,'-map','0:v:0','-fps_mode','passthrough',
            '-pix_fmt','yuv420p','-f','rawvideo','-')
    meta={'atoms':atoms(path),'vfirst':vp[0],'vpts':vp,'has_b':any(f['pict_type']=='B' for f in frames),
          'pix':sha(pix),'n_audio':len(au),'a':None}
    if preferred:
        a=preferred;idx=a['index']; atb=F(a['time_base']);packets=packet_set(path,idx)
        pcm=run('ffmpeg','-v','error','-threads','1','-i',path,'-map',f'0:{idx}',
                '-f','s16le','-c:a','pcm_s16le','-ac','1','-ar','48000','-')
        samples=array.array('h');samples.frombytes(pcm)
        if sys.byteorder!='little':samples.byteswap()
        peak=max(range(len(samples)),key=lambda i:abs(samples[i]))
        need(abs(samples[peak])>200,'actual source or target click disappeared')
        meta['a']={'language':a.get('tags',{}).get('language'),'default':a['disposition'].get('default'),
            'atb':atb,'first':int(a['start_pts'])*atb,'duration':int(a['duration_ts'])*atb,
            'rel_pts':[(int(p['pts'])*atb-vp[0]) for p in packets],
            'packet_duration':[int(p['duration'])*atb for p in packets],
            'digests':[p['data_hash'] for p in packets],'boxes':sound_boxes(path,idx),
            'skip':[(s.get('skip_samples',0),s.get('discard_padding',0)) for p in packets
                    for s in p.get('side_data_list',[]) if s.get('side_data_type')=='Skip Samples'],
            'pcm':sha(pcm),'pcm_n':len(samples),'click_from_audio_start':F(peak,48000)}
    return meta


def setup(label, fps, video_delay, audio_delay):
    # Audio is input at sample rate 48 kHz. Only the second language is marked
    # default, so an accidental choice of the first changes both PCM and digest.
    for label2,index in [('one',6123),('two',17547)]:
        f=label2+'.wav'
        if not Path(f).exists():
            raw=bytearray(48000*2*2)
            for k,v in enumerate((14000,27000,15300,-17000,-8500,1700)):
                struct.pack_into('<h',raw,(index+k)*2,v)
            with wave.open(f,'wb') as w:
                w.setparams((1,2,48000,0,'NONE','not compressed'));w.writeframes(raw)
    vid=f'v{fps}.mp4'
    if not Path(vid).exists():
        run('ffmpeg','-v','error','-y','-nostdin','-filter_threads','1','-f','lavfi','-i',
            f'testsrc2=size=120x84:rate={fps}:duration=2','-c:v','libx264','-pix_fmt','yuv420p','-threads','1',
            '-g',max(fps,8),'-bf','2','-x264-params','b-adapt=0:scenecut=0','-an',vid)
    out=label+'.mp4'
    run('ffmpeg','-v','error','-y','-nostdin','-itsoffset',video_delay,'-i',vid,
        '-itsoffset',audio_delay,'-i','one.wav','-itsoffset',audio_delay,'-i','two.wav',
        '-map','0:v:0','-map','1:a:0','-map','2:a:0','-c:v','copy','-c:a','aac','-b:a','96k',
        '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=vie',
        '-disposition:a:0','0','-disposition:a:1','default',out)
    source=inspect(out);a=source['a']
    need(source['has_b'] and source['n_audio']==2 and a['language']=='vie' and a['default']==1,'bad multi-AAC/B source')
    lead=source['vfirst']-a['first']
    requested=F(video_delay)-F(audio_delay)
    # Input AAC delayed as a whole can expose one extra initial 1024-sample priming packet.
    # Do not assume the muxer's offset; ensure the scenario exists then compare to actual.
    need(abs(lead-requested)<F(25,1000),'source no longer exercises requested relative offset')
    if not F(audio_delay):
        need(any(n>0 for n,_ in a['skip']) and a['rel_pts'][0] < -lead,
             'expected genuine AAC encoder preroll/skip samples on undelayed audio')
    return source


def observe(ref,target):
    issues=[];a=ref['a'];b=target['a']
    def ck(value,why):
        if not value:issues.append(why)
    if not b:return ['selected audio absent']
    # MP4 edit lists conventionally use 1ms movie ticks. Use up to 2 ms
    # including source+destination rounding; this is FAR below a 4 fps frame.
    tol=F(2,1000)
    ck(target['n_audio']==1,'not exactly one selected AAC')
    ck(a['language']==b['language'] and b['default']==1,f"selected {a['language']} -> {b['language']}")
    ck(a['digests']==b['digests'],'AAC packet count/order/content changed')
    ck(a['skip']==b['skip'],f"encoder priming {a['skip']} -> {b['skip']}")
    ck(a['pcm']==b['pcm'] and a['pcm_n']==b['pcm_n'],'decoded sample payload or padding changed')
    ck(abs(a['duration']-b['duration'])<=tol,'playable audio duration changed')
    # Equal source durations but different track-timebase units are valid.
    def original_sample_times(meta):
        box=meta['boxes']; t=F(1,box['audio_timebase'])
        return [n*t for reps,n in box['stts'] for _ in range(reps)]
    ck(original_sample_times(a)==original_sample_times(b),'physical MP4 sound sample-time table changed')
    ck(len(a['rel_pts'])==len(b['rel_pts']) and all(abs(x-y)<=tol for x,y in zip(a['rel_pts'],b['rel_pts'])),
       'audio packet/video relative clock shifted')
    ck(len(a['packet_duration'])==len(b['packet_duration']) and
       all(abs(x-y)<=tol for x,y in zip(a['packet_duration'],b['packet_duration'])),'audio packet durations shifted')
    av_ref=a['first']+a['click_from_audio_start']-ref['vfirst'];av_new=b['first']+b['click_from_audio_start']-target['vfirst']
    ck(abs(av_ref-av_new)<=tol,f'actual decoded click relative to first video frame shifted {float(1000*(av_new-av_ref)):+.3f}ms')
    ck(len(ref['vpts'])==len(target['vpts']) and all(abs((x-ref['vfirst'])-(y-target['vfirst']))<=tol
       for x,y in zip(ref['vpts'],target['vpts'])),'video presentation cadence changed')
    return issues


def main(rv):
    Path('badge.ppm').write_bytes(b'P6\n2 2\n255\n'+bytes([215,225,18])*4)
    report={'binary_sha256':sha(rv.read_bytes()),'cases':{},'failures':[]}
    for label,fps,vd,ad in [('slow',4,'0.119','0'),('regular',30,'0.213','0'),('audio-late',30,'0','0.457')]:
        ref=setup(label,fps,vd,ad); count=len(ref['vpts']);a=ref['a']
        def put(name,obj):Path(name).write_text(json.dumps(obj))
        put('timeline.json',dict(version=1,fps=fps,wipes=[],rects=[],cut_candidates=[]))
        put('track.json',{'schema':'raven.track/v1','fps':fps,'frames':count,'segments':[{'keys':[
            {'frame':0,'box':[.12,.11,.21,.24]},{'frame':count-1,'box':[.42,.21,.21,.24]}]}]})
        put('edit.json',{'schema':'raven.edit/v1','fps':fps,'clips':[{'source':label+'.mp4','in':0,'out':count}]})
        row={'source_video_minus_audio_ms':float(1000*(ref['vfirst']-a['first'])),'source_audio_packets':len(a['digests']),
             'source_pcm_sha256':a['pcm'],'source_click_relative_to_video_ms':float(1000*(a['first']+a['click_from_audio_start']-ref['vfirst'])),'source_mp4_audio_boxes':a['boxes'],'source_skip_discard':a['skip'],'source_audio_language':a['language'],'outputs':{}}
        report['cases'][label]=row
        for mode in ['render','stamp','compose']:
            modes=[False,True] if label=='slow' else [False]
            checked={}
            for fast in modes:
                tag=mode+('-fast' if fast else '-normal');fn=f'{label}-{tag}.mp4'
                args=([rv,'render',label+'.mp4','timeline.json',fn] if mode=='render' else
                      [rv,'stamp',label+'.mp4','track.json','badge.ppm',fn,'--quality'] if mode=='stamp' else
                      [rv,'compose','edit.json',fn])
                issues=[];record={}
                try:
                    run(*args,*(['--faststart'] if fast else []));t=inspect(fn)
                    if mode=='compose':
                        if t['n_audio']!=0:issues.append('mute compose unexpectedly exported audio')
                    else:issues.extend(observe(ref,t))
                    ordered=t['atoms'].index('moov') < t['atoms'].index('mdat')
                    if ordered!=fast:issues.append(f'wrong actual moov/mdat order: {t["atoms"]}')
                    if fast and False in checked:
                        base=checked[False]
                        if base['pix']!=t['pix']:issues.append('faststart changed decoded pixels')
                        if t['a'] and t['a']['digests']!=base['a']['digests']:issues.append('faststart changed coded AAC')
                    checked[fast]=t
                    record={'atoms':t['atoms'],'decoded_yuv_sha256':t['pix'],'audio':bool(t['a']),
                            'output_video_minus_audio_ms':float(1000*(t['vfirst']-t['a']['first'])) if t['a'] else None,
                            'output_pcm_sha256':t['a']['pcm'] if t['a'] else None,'output_mp4_audio_boxes':t['a']['boxes'] if t['a'] else None,
                            'output_click_relative_to_video_ms':float(1000*(t['a']['first']+t['a']['click_from_audio_start']-t['vfirst'])) if t['a'] else None}
                except (RuntimeError,AssertionError) as e:
                    issues.append(str(e).replace(str(rv),'rav')[-650:])
                record['issues']=issues;row['outputs'][tag]=record
                if issues:report['failures'].append(label+'/'+tag+': '+'; '.join(issues))
                print(('FAIL' if issues else 'PASS'),label,tag,issues,flush=True)
    Path('evidence.json').write_text(json.dumps(report,indent=2)+'\n')
    need(not report['failures'],f'{len(report["failures"])} delivery cases failed; see output above')


if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('rav',type=Path);ap.add_argument('--evidence-dir',type=Path)
    args=ap.parse_args(); rv=args.rav.resolve(strict=True);prev=os.getcwd()
    with tempfile.TemporaryDirectory(prefix='raven-av-qa-') as tmp:
        d=args.evidence_dir or Path(tmp);d.mkdir(parents=True,exist_ok=True);need(not any(d.iterdir()),'choose an empty directory')
        os.chdir(d)
        try:main(rv)
        finally:os.chdir(prev)
