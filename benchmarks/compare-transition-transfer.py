#!/usr/bin/env python3
"""Compare a decoded target render to an independently authored target oracle, all YUV samples.

Use --window START:END for each transition, ends exclusive. Optional --wrong
compares a deliberate mis-edit separately. Requires NumPy, ffprobe and ffmpeg.
"""
import argparse
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path
import subprocess
import numpy as np


def filehash(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1<<20),b''):h.update(b)
    return h.hexdigest()


def probe(p):
    data=json.loads(subprocess.check_output(['ffprobe','-v','error','-protocol_whitelist','file',
          '-select_streams','v:0','-show_entries','stream=width,height,time_base:frame=best_effort_timestamp',
          '-of','json',str(p)],timeout=120))
    s=data['streams'][0];ts=[int(x['best_effort_timestamp'])*Fraction(s['time_base']) for x in data['frames']]
    return int(s['width']),int(s['height']),ts


def proc(p):
    return subprocess.Popen(['ffmpeg','-loglevel','error','-nostdin','-protocol_whitelist','file,pipe',
            '-threads','1','-i',str(p),'-map','0:v:0','-an','-sn','-dn','-filter_threads','1',
            '-fps_mode','passthrough','-pix_fmt','yuv420p','-threads','1','-f','rawvideo','pipe:1'],stdout=subprocess.PIPE)

def analyze(pa,pb,ranges):
    a,b=probe(pa),probe(pb);w,h,ta=a;wb,hb,tb=b
    if (w,h)!=(wb,hb) or len(ta)!=len(tb) or min(w,h)<2 or w%2 or h%2 or not ta:
        raise ValueError('incompatible geometry or frame count')
    if any(i<0 or j>len(ta) or j<=i for i,j in ranges):raise ValueError('invalid test window')
    step=w*h*3//2
    if step>45_000_000:raise ValueError('comparison memory limit')
    runs=[]; total_sq=0.;peak=0
    p1=proc(pa);p2=proc(pb)
    try:
        for i in range(len(ta)):
            x=p1.stdout.read(step); y=p2.stdout.read(step)
            if len(x)!=step or len(y)!=step:raise ValueError('short frame')
            d=np.abs(np.frombuffer(x,dtype=np.uint8).astype(np.int16)-np.frombuffer(y,dtype=np.uint8).astype(np.int16))
            mx=int(d.max());peak=max(peak,mx);sq=float(d.astype(np.float32).dot(d.astype(np.float32)))/len(d);total_sq+=sq
            runs.append([float(d.mean()),mx,sq])
        if p1.stdout.read(1) or p2.stdout.read(1):raise ValueError('extra frames')
        if p1.wait(10) or p2.wait(10):raise ValueError('decode failed')
    finally:
        for p in [p1,p2]:
            if p.poll() is None:p.kill()
            p.wait()
    def summary(lo,hi):
        x=runs[lo:hi];ss=sum(r[2] for r in x)/len(x)
        return {'frames':len(x),'reference_range':[lo,hi],
                'mean_abs_yuv_8bit':round(sum(r[0] for r in x)/len(x),6),
                'worst_frame_mean_abs_yuv_8bit':round(max(r[0] for r in x),6),
                'peak_single_sample_error':max(r[1] for r in x),
                'psnr_db':round(10*math.log10(255**2/ss),4) if ss else None,
                'identical':ss==0}
    return {'actual_sha256':filehash(pb),'dims':[w,h],'frames':len(ta),
        'maximum_relative_timestamp_error_seconds':float(max(abs((u-ta[0])-(v-tb[0])) for u,v in zip(ta,tb))),
        'all':summary(0,len(runs)),'selected_overlaps':[summary(i,j) for i,j in ranges],
        'per_frame_mae':[round(r[0],4) for r in runs]}


def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('oracle',type=Path)
    ap.add_argument('actual',type=Path);ap.add_argument('--window',action='append',default=[])
    ap.add_argument('--wrong',type=Path);ap.add_argument('--out',type=Path,required=True);a=ap.parse_args()
    if a.out.exists():raise ValueError('comparison file must be new')
    ranges=[tuple(map(int,p.split(':'))) for p in a.window]
    report={'schema':'raven.full-frame-transfer-comparison/v1','oracle_sha256':filehash(a.oracle),
            'metric':'all decoded gamma-coded yuv420p samples equally weighted (4Y:1U:1V); no registration, per-frame fitting, crop or filtering',
            'fitted_edit':analyze(a.oracle,a.actual,ranges)}
    if a.wrong:report['deliberately_wrong_edit']=analyze(a.oracle,a.wrong,ranges)
    with a.out.open('x') as f:json.dump(report,f,indent=2);f.write('\n')
    for k in ['fitted_edit','deliberately_wrong_edit']:
        if k in report:print(k,report[k]['all'],report[k]['selected_overlaps'])

if __name__=='__main__':main()
