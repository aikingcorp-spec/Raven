#!/usr/bin/env python3
"""Generate and score TWO noncommercial internal QA montages from local, verified video-only Xiph public-domain camera test sequences.
Requires Python/NumPy and ffmpeg/ffprobe. Does not download anything. Do not redistribute raw source files.
Usage: tests/inspect_camera_corpus.py SOURCE_DIRECTORY NEW_RESULTS --rav INSTALLED_RAV [--hyperframes INSTALLED_HF]
Xiph source/rights index: https://media.xiph.org/video/derf/ (FourPeople, Johnny, KristenAndSara = public domain).
Video-only source folder: https://media.xiph.org/video/derf/webm/
"""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import numpy as np

SOURCES={'FourPeople_1280x720_60.webm':'1e4a5df7e67ae985370321cc2c91b8595f7e3433ad8ee1e84da7a26ff5254deb',
         'Johnny_1280x720_60.webm':'58e58fb9d7f980b241123b04146058b12f386f59a6a56db6f293199824772ace',
         'KristenAndSara_1280x720_60.webm':'7d32a6d6864804b986832272ed570a2e4b43552d5958fc1f614d1e7e0fbd2436'}
W,H=448,252
def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for part in iter(lambda:f.read(1<<20),b''):h.update(part)
    return h.hexdigest()
def output(argv,**kw):return subprocess.check_output(argv,**kw)
def read_frames(p):
    ss=json.loads(output(['ffprobe','-v','error','-show_entries','stream=codec_type','-of','json',str(p)]))
    assert [s['codec_type'] for s in ss['streams']]==['video'],'video-only sources required'
    bits=output(['ffmpeg','-v','error','-nostdin','-threads','1','-i',str(p),'-an','-filter_threads','1','-vf',f'fps=25,scale={W}:{H},format=rgb24','-fps_mode','passthrough','-frames:v','220','-f','rawvideo','-threads','1','pipe:1'])
    return np.frombuffer(bits,dtype=np.uint8).reshape(-1,H,W,3)
def encode(path,arr):
    subprocess.run(['ffmpeg','-v','error','-nostdin','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','25','-i','-','-an',
                    '-c:v','libx264','-preset','veryfast','-crf','18','-threads','1','-pix_fmt','yuv420p',str(path)],
                    input=arr.tobytes(),check=True)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('source_directory',type=Path);ap.add_argument('new_results',type=Path)
    ap.add_argument('--rav',type=Path,required=True);ap.add_argument('--hyperframes',type=Path);a=ap.parse_args()
    arr=[]
    for k,v in SOURCES.items():
        p=a.source_directory/k
        if digest(p)!=v:raise ValueError('source checksum mismatch: '+k)
        arr.append(read_frames(p))
    F,J,K=arr;out=a.new_results;out.mkdir(parents=True,exist_ok=False)
    suite=[('camera-A',np.concatenate([F[0:45],J[12:58],K[10:62],F[72:121],J[130:178]]),[45,91,143,192],
            {'type':'four authored hard transitions in ordinary office video-conference shots; final shot revisits another take of a prior scene'}),
           ('camera-B',np.array(F[:207]),[38,40,151],
            {'type':'two-frame true insertion; cross-dissolve; one-frame exposure pulse; abrupt same-camera reframing',
             'true_cutaway':[38,40],'dissolve_inclusive':[80,89],'illumination_flash':119,'abrupt_edit_reframe':151})]
    # The edit schedule was preregistered before either detector ran. Deliberately don't label
    # the beginning/end of a gradual dissolve as a hard first-frame scene break.
    B=suite[1][1];B[38:40]=J[61:63]
    for i in range(80,90):
        alpha=(i-79)/11.;B[i]=np.rint((1.-alpha)*F[i]+alpha*K[i]).astype(np.uint8)
    B[90:]=K[90:207]
    B[119]=np.rint(.18*B[119]+.82*255).astype(np.uint8)
    # Crop to x=[64,399],y=[24,212], then nearest-center resize. Preserve frame count.
    xs=64+(np.arange(W)+.5)*336/W;ys=24+(np.arange(H)+.5)*189/H
    B[151:]=B[151:][:,ys.astype(int)[:,None],xs.astype(int)[None,:],:]
    report={'schema':'rav.camera-evaluation.v1','source_index':'https://media.xiph.org/video/derf/','source_video_base':'https://media.xiph.org/video/derf/webm/',
            'source_rights':'Sequence index explicitly labels three sources public-domain; all three parsed video-only before full retrieval. Only hashes, script and numeric results in repository.',
            'exact_sources_sha256':SOURCES,'rule':'Exact first-frame matches. Both detectors frozen; separately report true short flash-like cutaway, intentional same-shot reframe, gradual transition and exposure. Not a benchmark of general editors.',
            'results':[]}
    for name,video,hard,special in suite:
        f=out/(name+'.mp4');encode(f,video);rp=out/(name+'.raven.json')
        subprocess.run([str(a.rav.resolve()),'inspect',str(f),str(rp)],check=True,stdout=subprocess.DEVNULL)
        rv=json.loads(rp.read_text());r={'id':name,'source_sha256':digest(f),'frames':len(video),'fps':25,'ground_truth':hard,'details':special,
                                       'raven':[v['frame'] for v in rv['cuts']],'native_review':[{k:v[k] for k in ['frame','kind']} for v in rv.get('review_candidates',[])],
                                       'native_non_cuts':[{k:v[k] for k in ['frame','kind','return_frame'] if k in v} for v in rv['non_cuts']]}
        if a.hyperframes:
            j=json.loads(output([str(a.hyperframes.resolve()),'measure','cuts',str(f),'--json'],env={**os.environ,'CI':'1','HYPERFRAMES_NO_UPDATE_CHECK':'1','DO_NOT_TRACK':'1'}))
            r['hyperframes']=[c['frame'] for c in j['cuts']];r['hf_non_cuts']=j.get('not_cuts',[]);r['hf_version']=j['_meta']['version']
        for k in ('raven','hyperframes'):
            if k not in r:continue
            x,y=set(hard),set(r[k]);r[k+'_counts']={'TP':len(x&y),'FP':len(y-x),'FN':len(x-y)}
        print(name,hard,'rv',r['raven'],r['native_non_cuts'],'hf',r.get('hyperframes'),flush=True)
        report['results'].append(r)
    (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
if __name__=='__main__':main()
