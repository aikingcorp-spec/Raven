"""Create a new Linux GNU-linked metered native CLI without modifying the engine or shared libraries."""
import argparse,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'encode-profiles'))
from link_probe import link_probe
a=argparse.ArgumentParser(description=__doc__);a.add_argument('build',type=Path);a.add_argument('out',type=Path);a.add_argument('--object',type=Path);a.add_argument('--kernel',type=Path);o=a.parse_args()
out=o.out.resolve();out.mkdir(exist_ok=False)
print(link_probe(o.build.resolve(),out,Path(__file__).with_name('meter.cpp').resolve(),'avcodec_receive_frame','rav-audio-counter',o.object,allow_blood=True,kernel=o.kernel))
