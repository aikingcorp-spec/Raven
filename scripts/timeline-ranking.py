"""Rank groups without assigning new edits or changing the frozen index.

The strata are deliberate: measured/ordinary native candidates first, then
weak native candidates, then unresolved motion. A group is ranked by the best
constituent signal, not count (many nested guesses cannot swamp a strong event).
Ranks guide a finite inspection budget, not truth or calibrated probability.
"""
import hashlib
import json
import math
from pathlib import Path


def read_bound(p,expected,max_bytes=2<<20):
    p=Path(p)
    if not p.is_file() or p.is_symlink() or p.stat().st_size>max_bytes:raise ValueError('invalid bounded diagnostic')
    b=p.read_bytes()
    if expected is not None and hashlib.sha256(b).hexdigest()!=expected:raise ValueError('diagnostic changed since scan')
    return json.loads(b)


def rank(index_path,index):
    base=index_path.parent
    native=read_bound(base/'native.json',index['native_report_sha256'])
    gradual=read_bound(base/'gradual/index.json',index['gradual_report_sha256'])
    cand={c['fit_report']:c for c in gradual.get('candidates',[])}
    points={}
    for key in ('cuts','review_candidates','non_cuts'):
        for z in native.get(key,[]):
            f=z['frame'];val=max(float(z.get('delta_yuv',0)),float(z.get('changed_fraction',0))*9)
            points[f]=max(val,points.get(f,0))
            if 'return_frame' in z:points[z['return_frame']]=max(val,points.get(z['return_frame'],0))
    rows=[]
    for group in index['groups']:
        scores=[]
        for a in group['evidence']:
            f=a['range'][0];typ=a['kind']
            if typ in ('hard_cut_candidate','fitted_transition'):
                # Supported edit candidates are never lower tier than nuisance motion.
                stratum=2
                if typ=='hard_cut_candidate':num=points.get(f,0.)
                else:
                    n=a['fit_report'].split('/')[-1];v=cand.get(n,{})
                    num=float(v.get('endpoints_rms_8bit',0))
            elif typ=='weak_cut_candidate':
                stratum=1;num=points.get(f,0.)
            else:
                stratum=0
                n=a['fit_report'].split('/')[-1];c=cand.get(n)
                if c is None:raise ValueError('gradual evidence not found')
                contrast=float(c['endpoints_rms_8bit']);noise=float(c['shoulder_step_rms_8bit'])
                # Endpoint contrast relative to actual neighboring motion. More
                # gate agreement raises rank modestly. Normalize each fraction to
                # physically interpretable 8-bit distances, never to labels.
                num=math.log1p(contrast/max(1,2*noise))*math.log1p(max(0,contrast))
                num*=1+0.08*(len(c['support_noise_gates'])-1)
            if not math.isfinite(num):raise ValueError('nonfinite proposal score')
            scores.append((stratum,num,a['id']))
        if not scores:raise ValueError('empty candidate group')
        tier,score,tag=max(scores);rows.append({'group':group['group'],'tier':int(tier),'within_tier_score':round(score,8),'strongest_id':tag})
    return sorted(rows,key=lambda r:(-r['tier'],-r['within_tier_score'],r['group']))
