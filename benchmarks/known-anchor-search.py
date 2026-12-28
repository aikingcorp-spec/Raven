#!/usr/bin/env python3
"""Compare exact lower-bound alignment to independent exhaustive nearest/runner-up.
Consumes explicitly supplied local compatible source videos and a reference bracket.
Long-search fixture repeats real decoded thumbnail content with a unique inserted
anchor sequence; generation is in memory, NOT a long-video decoder benchmark.
"""
from pathlib import Path
import argparse,hashlib,importlib.util,json,math,resource,statistics,time

p=Path(__file__).resolve().parents[1]/'scripts/fit-known-transition.py'
s=importlib.util.spec_from_file_location('fit_known',p);known=importlib.util.module_from_spec(s);s.loader.exec_module(known)


def brute(frames,q):
    scores=[]
    for i in range(len(frames)-len(q)+1):
        e=0
        for j,key in enumerate(q):
            e+=sum((int(x)-int(y))**2 for x,y in zip(key,frames[i+j]))
        scores.append((e,i))
    a,b=sorted(scores)[:2];den=len(q)*len(q[0])
    return a[1],b[1],math.sqrt(a[0]/den),math.sqrt(b[0]/den)


def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('reference',type=Path)
    ap.add_argument('true_source',type=Path);ap.add_argument('distractor',type=Path)
    ap.add_argument('--ref-start',type=int,required=True);ap.add_argument('--known-offset',type=int,required=True)
    ap.add_argument('--sizes',nargs='+',type=int,default=[256,1024,4096,12000]);ap.add_argument('--out',type=Path,required=True);a=ap.parse_args()
    if not all(128<=x<=12000 for x in a.sizes):raise ValueError('bounded sizes')
    files=[x.resolve(strict=True) for x in (a.reference,a.true_source,a.distractor)]
    decode_start=time.perf_counter()
    x,_,_,_,_=known.fitmod.media(files[0],a.ref_start,a.ref_start+8);q=x[:3]
    src,_,_,_,_=known.scan.decode(files[1],4096);dst,_,_,_,_=known.scan.decode(files[2],4096)
    decode_time=time.perf_counter()-decode_start
    k=a.known_offset
    if not 7<=k<len(src)-11:raise ValueError('need 7 frames around known anchor')
    splice=src[k-7:k+10];cases=[]
    for N in a.sizes:
        seq=[dst[i%len(dst)] for i in range(N)];place=N//2
        seq[place:place+len(splice)]=splice
        t=time.perf_counter();pos,row=known.search_anchor(seq,q);fast=time.perf_counter()-t
        t=time.perf_counter();v=brute(seq,q);slow=time.perf_counter()-t
        assert row['anchor_source_first_frame']==v[0] and row['runner_source_first_frame']==v[1] and abs(row['rms_8bit']-v[2])<=1e-6 and abs(row['alternate_rms_8bit']-v[3])<=1e-6
        assert pos==place+7
        dup=seq.copy();p2=N//4;dup[p2:p2+len(splice)]=splice
        t=time.perf_counter();bad,amb=known.search_anchor(dup,q);ambtime=time.perf_counter()-t
        assert bad is None and 'ambiguous' in amb['state']
        peak=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        case={'source_thumbnail_frames':N,'legal_offsets':N-2,'known_insert_anchor':place+7,'exact_alignment':row,'branch_bound_seconds':round(fast,6),
              'brute_force_seconds':round(slow,6),'exact_brute_force_match':True,'brute_offsets':v[:2],
              'two_identical_insertions_abstain':amb,'duplicate_wall_seconds':round(ambtime,6),'process_peak_rss_kib_cumulative_linux':peak}
        cases.append(case);print(N,'fast',round(fast,5),'brute',round(slow,5),'full evaluations',row['full_evaluations'],'duplicate',amb['state'],flush=True)
    # Deliberately adversarial near-identical takes: unique changes mostly
    # outside the coarse/medium sampled subset. A nearest-shortlist method
    # would miss near aliases; exact pruning must still find both minima.
    dense=[]
    for i in range(4096):
        v=bytearray(q[i%len(q)]);pix=1+(i*13)%(len(v)-2)
        if pix%8==0:pix+=1
        v[pix]=v[pix]+1 if v[pix]<255 else v[pix]-1
        dense.append(bytes(v))
    tt=time.perf_counter();dpos,drow=known.search_anchor(dense,q);dfast=time.perf_counter()-tt
    tt=time.perf_counter();db=brute(dense,q);dslow=time.perf_counter()-tt
    assert dpos is None and drow['anchor_source_first_frame']==db[0] and drow['runner_source_first_frame']==db[1]
    dense_case={'source_thumbnail_frames':len(dense),'state':drow['state'],'exact_offsets':list(db[:2]),'branch_bound_seconds':dfast,
                'brute_force_seconds':dslow,'actual_alignment':drow,
                'process_peak_rss_kib_cumulative_linux':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                'scope':'Unique one-sample UI-like perturbations, many strong true ties outside coarse subset; generated from actual decoded query thumbnail.'
               }
    print('adversarial near-identical',len(dense),drow['state'],'full evaluations',drow['full_evaluations'],
          'fast',round(dfast,5),'brute',round(dslow,5),flush=True)
    rep={'schema':'raven.known-anchor-search-bench/v1','source_sha256':[known.fitmod.digest(f) for f in files],
         'decoded_seed_seconds':decode_time,'source_fit_sha256':known.fitmod.digest(p),
         'host':'same Linux worker; ru_maxrss is cumulative process peak; CPU can contend with other jobs',
         'scope':'Exact sampled-pixel alignment only, repeated actual decoded UI thumbnails in memory. Brute force independent pure-Python all-offset SSE for equivalence; no comparison to an optimized C++ decoder or end-to-end editor.',
         'cases':cases,'near_identical_adversarial':dense_case}
    with a.out.open('x') as f:json.dump(rep,f,indent=2);f.write('\n')
if __name__=='__main__':main()
