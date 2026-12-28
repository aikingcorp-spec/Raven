"""Same decoded frames, mask, thresholds, compiler and labels. Only grid density changes.
Usage: python3 benchmarks/track.py build/rav build-blood/rav [OUT.json]
"""
import hashlib,importlib.util,json,os,platform,statistics,subprocess,sys,tempfile,time
from pathlib import Path
root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("motion",root/"tests/motion.py");m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def median(v): return round(statistics.median(v),5)
bins=[Path(x).resolve() for x in sys.argv[1:3]]
assert len(bins)==2
res={"workload":{"width":960,"height":540,"frames":96,"rate":24,"positive_frames":56,"runs":5,"metric":"whole CLI wall seconds incl decode and JSON write; interleaved order, one untimed warmup per cell"},"platform":platform.platform(),"ffmpeg":m.run("ffmpeg","-version").splitlines()[0],"runners":{},"samples":[]}
with tempfile.TemporaryDirectory() as d:
 d=Path(d);truth=m.make(d,960,540,96);ref=d/"reference.mp4";res["source_sha256"]=hashlib.sha256(ref.read_bytes()).hexdigest()
 cells=[(i,g) for i in range(2) for g in ("sparse","dense")];measures={c:[] for c in cells};outputs={}
 for i,b in enumerate(bins):res["runners"][str(i)]=m.run(b,"--version").strip()
 for r in range(6):
  order=cells[r%4:]+cells[:r%4];order=order if r%2==0 else order[::-1]
  for i,g in order:
   out=d/f"{r}-{i}-{g}.json";start=time.perf_counter();m.run(bins[i],"track",ref,out,150,70,218,14,*(["--dense"] if g=="dense" else []));elapsed=time.perf_counter()-start
   j=json.loads(out.read_text());q=m.score(j,truth);assert q["mean_iou"]>.92 and q["false_frames"]==0 and q["recall"]==1,q
   if r>0:measures[i,g].append(round(elapsed,5))
   outputs[i,g]=j
 for g in ("sparse","dense"):assert outputs[0,g]==outputs[1,g],g
 for (i,g),times in measures.items():
  j=outputs[i,g];res["samples"].append({"runner":i,"grid":g,"step_px":j["grid_step_px"],"times_s":times,"median_s":median(times),**m.score(j,truth)})
res["byte_equivalent_track_json_between_backends"]=True
payload=json.dumps(res,indent=2);print(payload)
if len(sys.argv)>3:Path(sys.argv[3]).write_text(payload+"\n")
