"""Build local native preset probe; it never changes the installed Raven executable."""
import argparse
from pathlib import Path
from link_probe import link_probe
a=argparse.ArgumentParser(description=__doc__);a.add_argument('build',type=Path);a.add_argument('newdir',type=Path);a.add_argument('--object',type=Path,help='Optional previously frozen Raven object from the same toolchain.');o=a.parse_args()
p=o.newdir.resolve();p.mkdir(exist_ok=False)
print(link_probe(o.build.resolve(),p,Path(__file__).with_name('set-preset.cpp').resolve(),'avcodec_open2','rav-preset-probe',o.object))
