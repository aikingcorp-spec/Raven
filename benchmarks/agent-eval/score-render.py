#!/usr/bin/env python3
"""Independent decoded-pixel scorer for the *first-card transfer* task only.
Given an agent's directory with result.json, reference, blank target, replacement-card.ppm, and
edited.mp4, writes machine-readable results. Requires ffprobe, ffmpeg, numpy, Pillow. No network.
The original fixture's geometry is pre-specified in generate.py; don't provide it to consumer agents.
"""
import argparse, hashlib, json, math, statistics, subprocess
from pathlib import Path
import numpy as np
from PIL import Image

W,H,N=640,360,180
def digest(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        for b in iter(lambda:f.read(1<<20),b""):h.update(b)
    return h.hexdigest()
def probe(path):
    cmd=['ffprobe','-v','error','-count_frames','-show_entries','stream=codec_type,codec_name,width,height,nb_read_frames,r_frame_rate,time_base:format=duration','-of','json',str(path)]
    return json.loads(subprocess.check_output(cmd))
def errors(actual,expected):return max(abs(a-b) for a,b in zip(actual,expected))
def frames(p):
    r=subprocess.Popen(['ffmpeg','-v','error','-nostdin','-threads','1','-i',str(p),'-filter_threads','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],stdout=subprocess.PIPE)
    try:
        while True:
            x=r.stdout.read(W*H*3)
            if not x: break
            if len(x)!=W*H*3:raise ValueError("short raw frame")
            yield np.frombuffer(x,dtype=np.uint8).reshape(H,W,3)
    finally:
        r.stdout.close();status=r.wait()
        if status:raise RuntimeError(f'decode exit {status}')
def geom(mask):
    # Ignore isolated compression ringing: a genuine edge covers ≥10 adjacent rows/columns.
    x=np.flatnonzero(mask.sum(axis=0)>=10); y=np.flatnonzero(mask.sum(axis=1)>=10)
    if not len(x) or not len(y):return None
    return [int(x[0]),int(y[0]),int(x[-1])+1,int(y[-1])+1]
def iou(p,q):
    area=lambda v:max(0,v[2]-v[0])*max(0,v[3]-v[1])
    inter=area([max(p[0],q[0]),max(p[1],q[1]),min(p[2],q[2]),min(p[3],q[3])])
    return inter/(area(p)+area(q)-inter)
def avg(xs):return round(sum(xs)/len(xs),5)
def score(work):
    output=work/'edited.mp4';target=work/'blank-target.mp4';ref=work/'raven-eval-reference.mp4'; asset=work/'replacement-card.ppm'
    result=json.loads((work/'result.json').read_text())
    media=probe(output); stream=next(s for s in media['streams'] if s['codec_type']=='video')
    if (int(stream['nb_read_frames']),stream['width'],stream['height'])!=(N,W,H):raise ValueError("fixture format mismatch")
    texture=Image.open(asset).convert('RGB')
    ideal=np.asarray(texture.resize((173,171),resample=Image.Resampling.NEAREST)).astype(np.int16)
    predicted=[];edge=[];left=[];overlaps=[];mae=[];blank_mae=[];nominal=[];seen=0
    for n,(bg,im) in enumerate(zip(frames(target),frames(output),strict=True)):
        seen+=1
        diff_rgb=np.abs(im.astype(np.int16)-bg.astype(np.int16))
        if n>=60:
            if diff_rgb.max()>=32 and np.sum(diff_rgb.max(axis=2)>=32)>=64: raise ValueError(f'unexpected substantial content at {n}')
            blank_mae.append(float(diff_rgb.mean()));continue
        x=int(385+85*(1-min(1,n/36))**3); expectation=[x,100,min(W,x+173),271]; native=[x,100,min(W,x+172),270]
        # Card outer pixels on this supplied pale card contrast strongly with navy blank target.
        measured=geom(diff_rgb.max(axis=2)>=32)
        if measured is None:raise ValueError(f'no transferred card found at {n}')
        predicted.append(measured);edge.append(errors(measured,expectation));nominal.append(errors(measured,native));left.append(abs(measured[0]-x));overlaps.append(iou(measured,expectation))
        got=im[100:271,x:expectation[2],:].astype(np.int16); ideal_vis=ideal[:,:expectation[2]-x,:]
        mae.append(float(np.abs(got-ideal_vis).mean()))
    if seen!=N:raise ValueError("wrong decoded frame count")
    # First deterministic settled frame (all subsequent x positions exactly equal).
    true_x=[int(385+85*(1-min(1,n/36))**3) for n in range(60)]
    first_hold=lambda xs: next(i for i,v in enumerate(xs) if all(w==v for w in xs[i:]))
    got_hold=first_hold([p[0] for p in predicted]); true_hold=first_hold(true_x)
    cuts=result.get('hard_cut_frames'); flashes=result.get('transient_frames')
    return {'protocol':'raven.first-card.decoded.qa/v1','files_sha256':{p.name:digest(p) for p in (output,ref,target,asset,work/'plan.json')},
        'ffprobe':media,'declared_cuts':cuts,'declared_transients':flashes,'cut_and_flash_exact':cuts==[60,123] and flashes==[91],
        'elapsed_agent_reported_s':result.get('elapsed_wall_seconds'),'active_frames':[0,59],'first_inactive_frame':60,
        'first_visible_rectangle_xyxy':predicted[0],'truth_visible_open_xyxy':[470,100,640,271],
        'max_box_edge_error_px':max(edge),'mean_max_box_edge_error_px':avg(edge),'max_left_edge_error_px':max(left),'mean_left_edge_error_px':avg(left),
        'max_box_edge_error_vs_native_172x170_px':max(nominal),'min_iou':round(min(overlaps),6),'mean_iou':avg(overlaps),
        'first_settled_x_frame':got_hold,'truth_quantized_settled_x_frame':true_hold,'settle_error_frames':got_hold-true_hold,
        'reference_texture_rgb_mae_inside_expected_box_0_to_255':avg(mae),
        'reference_texture_rgb_mae_open':round(mae[0],5),
        'unchanged_tail_rgb_mae_0_to_255':avg(blank_mae),
        'geometry_edge_meanings':'xyxy half-open, physical original plate 173×171 before clipping. PPM native dimensions 172×170. Lossy output and 1px footprint differences affect texture MAE.',
        'boxes_xyxy_first60':predicted,'iou_first60':[round(x,5) for x in overlaps]}
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('directory',type=Path);a.add_argument('out',type=Path);args=a.parse_args()
    args.out.write_text(json.dumps(score(args.directory),indent=2)+'\n')
