#!/usr/bin/env python3
"""Score fixed candidate review budgets against *already authored* event labels.

Truth JSON fields: source_sha256, events [{id, range:[start,end), kind:
"hard_cut"|"transition"|"unsupported", type/ease for supported transition}].
A hard cut uses [f,f]. Ground truth must be authored independently before scan.
Candidate recall and exact editable recovery are different metrics.
"""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json


def overlap(a,b):
    lo,hi=a;st,en=b
    if hi==lo or en==st:return False
    intersect=max(0,min(hi,en)-max(lo,st));union=max(hi,en)-min(lo,st)
    return intersect/union>=.25 or (lo<=(st+en)/2<=hi and hi-lo<=3*(en-st))


def covers(atom,event):
    an=atom['range'];en=event['range']
    if event['kind']=='hard_cut':return an[0]==an[1]==en[0]
    return an[0]<an[1] and overlap(an,en)


def exact(atom,event):
    if atom['range']!=event['range']:return False
    if event['kind']=='hard_cut':return atom['kind'] in ('hard_cut_candidate','weak_cut_candidate')
    tr=atom.get('incoming_clip_transition')
    return (event['kind']=='transition' and tr is not None and tr['type']==event['type'] and tr['ease']==event['ease'])


def score(index,events,selected):
    picked=[g for g in index['groups'] if g['group'] in selected]
    evidence=[a for g in picked for a in g['evidence']]
    relevant={g['group'] for g in picked if any(covers(a,e) for a in g['evidence'] for e in events)}
    matched={e['id']:[a['id'] for a in evidence if covers(a,e)] for e in events}
    x=[a for a in evidence if a['kind']=='fitted_transition']
    fit_ok={a['id'] for a in x if any(exact(a,e) for e in events)}
    admitted=[e['id'] for e in events if e['kind']!='unsupported' and any(exact(a,e) for a in evidence)]
    truth_by={e['id']:e for e in events}
    return {'groups':len(picked),'pictures':sum(1+len(g.get('additional_pictures',[])) for g in picked),
            'matched_true_events':[e for e,c in matched.items() if c],'missed_true_events':[e for e,c in matched.items() if not c],
            'matched_supported_candidates':[e for e,c in matched.items() if c and truth_by[e]['kind']!='unsupported'],
            'matched_unsupported_candidates':[e for e,c in matched.items() if c and truth_by[e]['kind']=='unsupported'],
            'exact_supported_candidates':admitted,'unsupported_not_pictured':[e for e,c in matched.items() if not c and truth_by[e]['kind']=='unsupported'],
            'false_review_groups':[g['group'] for g in picked if g['group'] not in relevant],
            'fitted_transition_exact_ids':sorted(fit_ok),'fitted_transition_wrong_ids':[a['id'] for a in x if a['id'] not in fit_ok],
            'matched_atom_ids_by_event':matched}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('index',type=Path)
    p.add_argument('labels',type=Path);p.add_argument('new_report',type=Path);p.add_argument('--budgets',nargs='+',type=int,default=[4,8]);a=p.parse_args()
    ix=json.loads(a.index.read_bytes());lab=json.loads(a.labels.read_bytes())
    if lab['source_sha256']!=ix['source_sha256']:raise ValueError('different source')
    events=lab['events'];ids={x['id'] for x in events}
    if len(ids)!=len(events):raise ValueError('duplicate truth event ID')
    helper=Path(__file__).resolve().parents[1]/'scripts/timeline-ranking.py'
    s=importlib.util.spec_from_file_location('ranking',helper);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
    ranks=m.rank(a.index.resolve(),ix)
    b={}
    for k in sorted(set(a.budgets+[len(ranks)])):
        b[str(k)]=score(ix,events,{r['group'] for r in ranks[:k]})
    r={'schema':'raven.timeline-budget-evaluation/v1','source':ix['source_sha256'],'index_sha256':hashlib.sha256(a.index.read_bytes()).hexdigest(),'truth_sha256':hashlib.sha256(a.labels.read_bytes()).hexdigest(),
      'rule':'Hard exact first frame. Gradual candidate overlap IoU>=.25 OR midpoint contained with proposed span <=3x true duration. Exact native effect requires family/ease/frame count/range exact. No credit for broad group alone. Selected candidate recall is not reviewer precision. Unsupported only gets nomination, never exact native recovery.',
      'author_labels':lab,'ranker_sha256':hashlib.sha256(helper.read_bytes()).hexdigest(),'ranks_preference':ranks,'fixed_budgets':b}
    with a.new_report.open('x') as f:json.dump(r,f,indent=2);f.write('\n')
    print(json.dumps(b,indent=2))
if __name__=='__main__':main()
