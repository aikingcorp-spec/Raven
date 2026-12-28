#!/usr/bin/env python3
"""Paired Linux local cut-command benchmark (not a render/agent/reverse benchmark).
usage: tests/bench_inspect.py REF.mp4 RAV_BINARY HYPERFRAMES_BINARY OUT_DIRECTORY [--pairs 9]
No network or hosted services. Install published npm package hyperframes@0.10.80 beforehand.
Identical source and shared CPU affinity, default tools' thread settings. Raven writes a
small JSON; HF writes its JSON to stdout. No contact-sheet generation; HF also matches returning shots.
Prewarming both avoids charging individual tools for install/initial launch. Independent
processes per sample so wall time includes normal CLI startup. No kernel-speed inference.
"""
import argparse,hashlib,json,math,os,platform,shutil,statistics,subprocess,sys,time
from pathlib import Path
def sha256(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for block in iter(lambda:f.read(1<<20),b''):h.update(block)
    return h.hexdigest()
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("source",type=Path)
    p.add_argument("rav",type=Path);p.add_argument("hyperframes",type=Path);p.add_argument("out",type=Path)
    p.add_argument("--pairs",type=int,default=9);p.add_argument("--cpus",type=int,default=4)
    a=p.parse_args()
    if not hasattr(os,"wait4") or not hasattr(os,"sched_getaffinity"):p.error('Linux resource accounting required')
    if not 3<=a.pairs<=99 or not 1<=a.cpus<=128:p.error("invalid pair or CPU count")
    r,h,v,out=[x.resolve() for x in [a.rav,a.hyperframes,a.source,a.out]]
    out.mkdir(parents=True,exist_ok=False); cpus=sorted(os.sched_getaffinity(0))[:a.cpus]
    env={**os.environ,"HYPERFRAMES_NO_UPDATE_CHECK":"1","DO_NOT_TRACK":"1","CI":"1","NO_COLOR":"1"}
    results=[]; labels={}
    def once(tool,i):
        sep=f'{i:02d}-{tool}'
        path=out/(sep+'.json'); stdout=out/(sep+'.stdout'); stderr=out/(sep+'.stderr')
        args=[str(r),"inspect",str(v),str(path)] if tool=="raven" else [str(h),"measure","cuts",str(v),"--json"]
        with (stdout if tool=="raven" else path).open("wb") as f,stderr.open("wb") as e:
            t=time.perf_counter_ns()
            child=subprocess.Popen(args,stdout=f,stderr=e,env=env,preexec_fn=lambda: os.sched_setaffinity(0,set(cpus)))
            _,status,usage=os.wait4(child.pid,0);dt=(time.perf_counter_ns()-t)/1e9
            child.returncode=os.waitstatus_to_exitcode(status)
            if child.returncode:raise SystemExit(f'{tool} exit {child.returncode}: {stderr.read_text()[-1200:]}')
        j=json.loads(path.read_text()); cuts=[q['frame'] for q in j['cuts']];labels[tool]=cuts
        if i>=1:results.append(dict(pair=i,tool=tool,wall_s=dt,peak_rss_kib=usage.ru_maxrss,cuts=cuts,
                                     user_s=usage.ru_utime,sys_s=usage.ru_stime))
        return j
    once("raven",0);hmeta=once("hyperframes",0).get("_meta")
    for i in range(1,a.pairs+1):
        for tool in (["raven","hyperframes"] if i%2 else ["hyperframes","raven"]):once(tool,i)
    summary={}
    for tool in ["raven","hyperframes"]:
        wall=[q["wall_s"] for q in results if q['tool']==tool];rss=[q["peak_rss_kib"] for q in results if q['tool']==tool]
        summary[tool]=dict(median_wall_s=statistics.median(wall),p95_wall_s=sorted(wall)[math.ceil(.95*len(wall))-1],
                           median_peak_rss_kib=statistics.median(rss),max_peak_rss_kib=max(rss),cuts=labels[tool])
    report=dict(method="paired-local-cut-cli/v1",source_sha256=sha256(v),raven_sha256=sha256(r),
                hyperframes=hmeta,cpus=cpus,system=platform.uname()._asdict(),pairs=a.pairs,
                results=results,summary=summary,
                caveat="End-to-end cut command only; default decoder threading and duties differ. No contact sheets rendered. SSIM, reconstruction, and agent quality not measured.")
    (out/'summary.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(summary,indent=2))
if __name__=='__main__':main()
