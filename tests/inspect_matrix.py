#!/usr/bin/env python3
"""Pre-labelled, license-clean inspector cases. No images/music/downloads, no model or network.
Usage: python3 tests/inspect_matrix.py --rav /path/to/rav --out /new/folder [--hyperframes /path/to/hyperframes]
Raven failures exit 1. Optional third-party comparator is reported, never treated as ground truth.
Accuracy on these synthetic fixtures is regression evidence, not a natural-video benchmark.
"""
import argparse, hashlib, json, math, os, subprocess, sys
from pathlib import Path

# id, output size/rate/count, generated Y/Cb, expected first frame of each shot/flash.
# Composite at 160x90 before nearest-neighbour upscaling: avoids codec noise
# dominating the designed experiment. A real-camera corpus remains necessary.
CASES=[
 ("high-key-flash", "1280:720", "24",61,
  "if(eq(N,30),235,if(lt(X,15),123,228))", "128", [], [30]),
 ("chroma-two-cuts", "270:480", "30000/1001",79,
  "118", "if(lt(N,13),60,if(lt(N,58),195,90))", [13,58], []),
 ("continuous-pan", "854:480", "30",105,
  "108+46*sin((X+3*N)/13)+17*cos(Y/7)", "128", [], []),
 ("slow-fade", "320:180", "25",64,
  "45+145*max(0,min(1,(N-10)/18))", "125", [], []),
 ("camera-cut-in-motion","1920:1080","60000/1001",110,
  "if(lt(N,77),70+23*sin((X+2*N)/17),172+35*cos((Y+2*N)/11))",
  "if(lt(N,77),89,170)", [77], []),
 ("small-ui-popup","320:180","30",73,
  "if(between(N,21,52)*lt(X,25)*lt(Y,18),200,58)", "122", [], []),
 ("short-black-cutaway","640:360","30",68,
  "if(between(N,25,29),16,140+23*sin(X/10))","126", [25,30], []),
 ("first-and-final-cut","320:240","24",39,
  "if(lt(N,1),48,if(lt(N,38),166,89))","118",[1,38],[]),
 ("two-frame-flash", "320:180","30",72,
  "if(between(N,35,36),224,68+15*cos(Y/6))","118",[],[35])
]
def run(argv,ok=True,**kw):
    r=subprocess.run(argv,check=False,stdout=subprocess.PIPE,stderr=subprocess.PIPE,**kw)
    if ok and r.returncode:
        raise RuntimeError(f"{argv[0]} exit {r.returncode}: {r.stderr.decode(errors='replace')[-700:]}")
    return r
def json_out(path,value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding="utf8")
def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda:f.read(1<<20),b""):h.update(block)
    return h.hexdigest()
def get_args():
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument('--rav',required=True,type=Path);a.add_argument('--out',required=True,type=Path)
    a.add_argument('--hyperframes',type=Path)
    return a.parse_args()
def main():
    args=get_args(); rav=str(args.rav.resolve()); out=args.out.resolve()
    out.mkdir(parents=True,exist_ok=False)
    json_out(out/'labels.json',[{'id':c[0],'size':c[1],'rate':c[2],'frames':c[3],'cuts':c[6],'non_cuts_at':c[7]} for c in CASES])
    results=[]
    for slug,size,rate,n,y,cb,cuts,flashes in CASES:
        d=out/slug;d.mkdir();mp4=d/'reference.mp4';report=d/'raven.json'
        ff_expr=f"geq=lum='{y}':cb='{cb}':cr=130,scale={size}:flags=neighbor"
        run(['ffmpeg','-v','error','-nostdin','-filter_threads','1','-f','lavfi','-i',
             f'nullsrc=s=160x90:r={rate}','-vf',ff_expr,'-frames:v',str(n),
             '-pix_fmt','yuv420p','-c:v','libx264','-threads','1','-preset','ultrafast','-qp','0',str(mp4)])
        run([rav,'inspect',str(mp4),str(report),str(d/'contacts')])
        data=json.loads(report.read_text())
        rc=[x['frame'] for x in data['cuts']]
        rf=[x['frame'] for x in data['non_cuts'] if x['kind']=='transient_return']
        skipped={f for e in data['non_cuts'] if e['kind']=='transient_return' for f in range(e['frame'],e['return_frame'])}
        accepted=rc==cuts and rf==flashes and data['frames']==n and not any(c['frame'] in skipped for c in data['contacts'])
        result={'id':slug,'fixture_sha256':digest(mp4),'expected_cuts':cuts,'detected_cuts':rc,'expected_flashes':flashes,'detected_flashes':rf,'pass':accepted}
        if args.hyperframes:
            rr=run([str(args.hyperframes.resolve()),'measure','cuts',str(mp4),'--json'],ok=False)
            try:
                alt=json.loads(rr.stdout);result['hyperframes_cuts']=[e['frame'] for e in alt['cuts']];result['hyperframes_non_cuts']=alt.get('not_cuts',[])
                json_out(d/'hyperframes.json',alt)
            except (KeyError,TypeError,ValueError):
                result['hyperframes_error']=f"exit {rr.returncode}: "+(rr.stderr+rr.stdout).decode(errors='replace')[-800:]
        results.append(result)
    json_out(out/'results.json',results)
    print(json.dumps(results,indent=1));return 0 if all(r['pass'] for r in results) else 1
if __name__=='__main__':
    sys.exit(main())
