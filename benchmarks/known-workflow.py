#!/usr/bin/env python3
"""Repeat actual source-manifest → fit → transfer → native compose → oracle compare.
All input paths explicitly passed; works with same-ordinal novel replacement media.
Python stdlib + installed FFmpeg/rav; final metric helper additionally uses NumPy.
No remote/LLM/media download.
"""
from pathlib import Path
import argparse,hashlib,json,os,shutil,subprocess,sys,time

P=Path(__file__).resolve().parents[1];S=P/'scripts'
def sha(p):
 h=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1<<20),b''):h.update(b)
 return h.hexdigest()

MEASURE="""import sys,time,subprocess,json,resource
a=sys.argv[1:]
t=time.perf_counter()
r=subprocess.run(a,capture_output=True,text=True,timeout=700)
v=resource.getrusage(resource.RUSAGE_CHILDREN)
print(json.dumps({'returncode':r.returncode,'wall_seconds':time.perf_counter()-t,'peak_child_rss_kib_linux':v.ru_maxrss,
                  'stdout':r.stdout[-1200:],'stderr':r.stderr[-1000:]}))
"""
def stage(argv):
 x=subprocess.run([sys.executable,'-c',MEASURE,*[str(a) for a in argv]],capture_output=True,text=True,timeout=730,check=True)
 j=json.loads(x.stdout)
 if j['returncode']:raise RuntimeError(str(j))
 return j

def main():
 a=argparse.ArgumentParser(description=__doc__)
 a.add_argument('reference',type=Path);a.add_argument('--manifest',type=Path,required=True)
 a.add_argument('--replacement-left',type=Path,required=True);a.add_argument('--replacement-right',type=Path,required=True)
 a.add_argument('--oracle-bracket',type=Path,required=True);a.add_argument('--from',dest='lo',type=int,required=True)
 a.add_argument('--to',dest='hi',type=int,required=True);a.add_argument('--rav',type=Path,required=True)
 a.add_argument('--runs',type=int,default=2);a.add_argument('--combined',action='store_true');a.add_argument('--reuse-mib',type=int,default=64)
 a.add_argument('--new-directory',type=Path,required=True);opt=a.parse_args()
 if not 1<=opt.runs<=5:raise ValueError('1..5 bounded repeats')
 ref=opt.reference.resolve(strict=True);manifest=opt.manifest.resolve(strict=True);rv=opt.rav.resolve(strict=True);oracle=opt.oracle_bracket.resolve(strict=True)
 lb=opt.replacement_left.resolve(strict=True);rb=opt.replacement_right.resolve(strict=True);out=opt.new_directory.resolve()
 out.mkdir(exist_ok=False)
 rep={'schema':'raven.known-moving-workflow-timing/v1','reference_sha256':sha(ref),'manifest_sha256':sha(manifest),'replacement_sha256':[sha(lb),sha(rb)],
      'oracle_sha256':sha(oracle),'native_binary_sha256':sha(rv),'window_inclusive':[opt.lo,opt.hi],
      'source_ranker_sha256':sha(S/'rank-known-sources.py'),'source_fit_sha256':sha(S/'fit-known-transition.py'),
      'transfer_helper_sha256':sha(S/'transfer-transitions.py'),
      'scope':'All stages local CPU, original R09 labels already known before these timing trials, no model calls, no network. Timings include fresh helper processes, source decode/alignment, hashes, plan validation, actual native render, and separate independent-oracle QA. Peak child RSS is Linux wait-reported max, not sum of simultaneous process memory.',
      'combined_rank_fit':opt.combined,'reuse_mib':opt.reuse_mib if opt.combined else 0,'runs':[]}
 for i in range(opt.runs):
  d=out/f'run-{i+1}';d.mkdir();row={'stages':{}}
  # Separate project paths, source clips never mutated. Copy/hardlink authorized
  # originals before timed execution; do not count scratch duplication as render.
  for name,src in [('target-a.mkv',lb),('target-b.mkv',rb)]:
   try:os.link(src,d/name)
   except OSError:shutil.copy2(src,d/name)
  rank=d/'ranking.json';fit=d/'fit.json';tar=d/'targets.json';plan=d/'plan.json';render=d/'render.mp4';score=d/'compare.json'
  t=time.perf_counter()
  args=[sys.executable,S/'rank-known-sources.py',ref,'--manifest',manifest,'--from',opt.lo,'--to',opt.hi,'--out',rank]
  if opt.combined:
   row['stages']['combined_rank_and_known_fit']=stage([*args,'--fit-out',fit,'--max-reuse-mib',opt.reuse_mib])
  else:row['stages']['rank_explicit_sources']=stage(args)
  r=json.loads(rank.read_text())
  if not r['selected_pair']:raise RuntimeError('no unique source pair; measure abstention separately')
  if not opt.combined:
   row['stages']['fit_ranked_sources']=stage([sys.executable,S/'fit-known-transition.py',ref,'--ranked-sources',rank,
          '--manifest',manifest,'--out',fit])
  f=json.loads(fit.read_text())
  if f['status']!='fitted':raise RuntimeError('fit did not return transferable primitive')
  trim=f['recommended_clip_ranges'];tar.write_text(json.dumps([{'source':'target-a.mkv','in':trim['left'][0]},
      {'source':'target-b.mkv','in':trim['right'][0]}],sort_keys=True)+'\n')
  row['stages']['validate_transfer_plan']=stage([sys.executable,S/'transfer-transitions.py',ref,tar,plan,'--start',opt.lo,
        '--end',opt.hi+1,'--fit',fit,'--rav',rv])
  row['stages']['native_compose']=stage([rv,'compose',plan,render])
  row['wall_seconds_rank_through_actual_native_file']=time.perf_counter()-t
  mix=f['best_mixed_source_range'];window=f'{mix[0]-opt.lo}:{mix[1]-opt.lo}'
  row['stages']['independent_decoded_oracle_QA']=stage([sys.executable,P/'benchmarks/compare-transition-transfer.py',
      oracle,render,'--window',window,'--out',score])
  row['sha256']={x.name:sha(x) for x in (rank,fit,tar,plan,plan.with_name('plan.json.transfer.json'),render,score)}
  row['selected_pair']=r['selected_pair'];row['source_frames_decoded_for_selection']=r['successfully_decoded_source_frames']
  row['incoming_effect']=f['incoming_clip_transition'];row['source_offsets']=f['source_alignment'];row['actual_metrics']=json.loads(score.read_text())['fitted_edit']
  rep['runs'].append(row)
  print('run',i+1,'through-render',round(row['wall_seconds_rank_through_actual_native_file'],4),
        'stages',{k:round(v['wall_seconds'],3) for k,v in row['stages'].items()},'SHA',row['sha256']['render.mp4'],flush=True)
 rep['identical_outputs_and_receipts_across_repeats']=len({tuple(sorted(r['sha256'].items())) for r in rep['runs']})==1
 (out/'report.json').write_text(json.dumps(rep,indent=2)+'\n')
if __name__=='__main__':main()
