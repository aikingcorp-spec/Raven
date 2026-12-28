#!/usr/bin/env python3
"""Run the immutable original-layout split with optional installed public HyperFrames.
Usage: inspect_score_corpus.py GENERATED_CORPUS RAV NEW_REPORT [--hyperframes INSTALLED_BINARY].
All source SHA256 checked, exact-frame comparison, per-clip and micro-aggregated TP/FP/FN.
"""
import argparse,hashlib,json,os,subprocess,tempfile
from pathlib import Path
def read(p):return json.loads(p.read_text())
def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1<<20),b''):h.update(b)
    return h.hexdigest()
def score(ground,pred):
    a,b=set(ground),set(pred)
    return {'TP':len(a&b),'FP':len(b-a),'FN':len(a-b)}
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('corpus',type=Path);ap.add_argument('rav',type=Path);ap.add_argument('new_report',type=Path);ap.add_argument('--hyperframes',type=Path)
    a=ap.parse_args();labels=read(a.corpus/'labels.json');rows=[];summaries={};env={**os.environ,'CI':'1','HYPERFRAMES_NO_UPDATE_CHECK':'1','DO_NOT_TRACK':'1'}
    for c in labels:
        src=(a.corpus/(c['id']+'.mp4')).resolve();assert digest(src)==c['sha256']
        with tempfile.TemporaryDirectory() as wd:
            r=Path(wd)/'r.json';subprocess.run([str(a.rav.resolve()),'inspect',str(src),str(r)],check=True,stdout=subprocess.DEVNULL)
            observed={'raven':[x['frame'] for x in read(r)['cuts']]}
            if a.hyperframes:
                j=json.loads(subprocess.check_output([str(a.hyperframes.resolve()),'measure','cuts',str(src),'--json'],env=env));observed['hyperframes']=[x['frame'] for x in j['cuts']]
        row={'id':c['id'],'split':c['split'],'source_sha256':c['sha256'],'ground_truth':c['hard']}
        for observer,pred in observed.items():
            n=score(c['hard'],pred);row[observer]={'frames':pred,**n}
            d=summaries.setdefault(c['split'],{}).setdefault(observer,{'TP':0,'FP':0,'FN':0})
            for k,v in n.items():d[k]+=v
        rows.append(row)
    result={'tolerance_frames':0,'raven_binary_sha256':digest(a.rav.resolve()),'notes':'Same generator with withheld seeds; re-running known labels is regression, not new blind evidence.','rows':rows,'totals':summaries}
    with a.new_report.open('x') as out:json.dump(result,out,indent=2);out.write('\n')
    print(json.dumps(summaries,indent=2))
if __name__=='__main__':main()
