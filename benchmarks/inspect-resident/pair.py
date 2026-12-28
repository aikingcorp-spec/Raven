import json,os,subprocess,sys,statistics,hashlib,platform
from pathlib import Path
if len(sys.argv)<5:raise SystemExit("pair.py <resident-native-exe> <path-to-node_modules/hyperframes/dist> <report.json> <video...>")
p=Path(__file__).resolve().parent;native=Path(sys.argv[1]).resolve();dist=Path(sys.argv[2]).resolve();out=Path(sys.argv[3]);cpus=sorted(os.sched_getaffinity(0))[:4]
env={**os.environ,"CI":"1","HYPERFRAMES_NO_UPDATE_CHECK":"1","DO_NOT_TRACK":"1"}
procs=[subprocess.Popen(argv,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,preexec_fn=lambda:os.sched_setaffinity(0,set(cpus))) for argv in [[str(native)],['node',str(p/'hf.mjs'),str(dist)]]]
def one(k,source):
    pr=procs[k]; pr.stdin.write(source+'\n');pr.stdin.flush();line=pr.stdout.readline()
    if not line:raise RuntimeError(f'empty from process {k}')
    r=json.loads(line)
    if 'error'in r:raise RuntimeError(r)
    return r
def sha(source):return hashlib.sha256(Path(source).read_bytes()).hexdigest()
report={'version':'resident-cut-analysis/v1','hf_version':json.loads((dist.parent/'package.json').read_text())['version'],'cpu':cpus,'host_cpu':[l.split(':',1)[1].strip() for l in open('/proc/cpuinfo') if l.startswith('model name')][0],'raven_harness_sha256':sha(native),'sources':{}}
try:
  for source in sys.argv[4:]:
    one(0,source);one(1,source); runs=[[],[]]
    for i in range(7):
      for k in ([0,1] if i%2==0 else [1,0]):runs[k].append(one(k,source))
    med=[statistics.median(r['secs'] for r in rs) for rs in runs]; print(source,med,flush=True)
    report['sources'][Path(source).name]={'sha256':sha(source),'medians_s':dict(zip(['raven','hyperframes'],med)),'runs':dict(zip(['raven','hyperframes'],runs))}
  out.write_text(json.dumps(report,indent=2)+'\n')
finally:
  for pr in procs:pr.stdin.close();pr.wait(timeout=10)
