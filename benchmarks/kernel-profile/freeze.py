"""Linux + CMake Unix Makefiles/GNU-compatible linker. Freeze without changing source or invoking the compiler on Raven code.
python3 benchmarks/kernel-profile/freeze.py BUILD_PORTABLE BUILD_BLOOD NEW_BIN_DIR
"""
import argparse, hashlib,json,os,shlex,shutil,subprocess,sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
ap=argparse.ArgumentParser(description=__doc__)
for arg in ('portable','blood','dest'):ap.add_argument(arg,type=Path)
a=ap.parse_args()
if sys.platform!='linux': ap.error('the independent object-level meter presently supports Linux only')
native,blood,dest=(p.resolve() for p in (a.portable,a.blood,a.dest))
dest.mkdir(parents=True,exist_ok=False)
target=blood/'CMakeFiles/rav.dir'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def run(*args):subprocess.run(list(map(str,args)),check=True)
def copy(p,name):shutil.copy2(p,dest/name)
for p,name in [(native/'rav','rav-native'),(blood/'rav','rav-blood'),(blood/'libravkernel.so','libravkernel.so'),(target/'src/main.cpp.o','main.o')]: copy(p,name)
raw=(target/'flags.make').read_text().splitlines()
def flag(k):
 parts=next((s.split('=',1)[1].strip() for s in raw if s.startswith(k+' =')),'')
 return shlex.split(parts)
link=shlex.split((target/'link.txt').read_text())
cxx=link[0]
for source,ob in [('ffi.cpp','ffi.o'),('libav-calls.cpp','libav-calls.o')]:
 run(cxx,*flag('CXX_INCLUDES'),*flag('CXX_FLAGS'),'-std=c++20','-c',HERE/source,'-o',dest/ob)
syms='rav_mix_plane rav_fill rav_columns rav_color_mask avcodec_receive_frame avcodec_send_packet avcodec_receive_packet avcodec_send_frame av_read_frame av_interleaved_write_frame avcodec_open2 avformat_open_input avformat_find_stream_info avformat_write_header av_write_trailer'.split()
out=[cxx,'-L'+str(dest),'-Wl,-rpath,$ORIGIN']+['-Wl,--wrap='+x for x in syms]
i=1
while i<len(link):
 tok=link[i]
 if tok.endswith('CMakeFiles/rav.dir/src/main.cpp.o'):
  out.extend([str(dest/'main.o'),str(dest/'ffi.o'),str(dest/'libav-calls.o')])
 elif tok=='-o':
  i+=1;out+=['-o',str(dest/'rav-blood-meter')]
 elif tok.startswith('-Wl,--dependency-file') or tok.startswith('-Wl,-rpath') or tok=='-L'+str(blood): pass
 elif tok.endswith('/libravkernel.so'):out.append('-lravkernel')
 else:out.append(tok)
 i+=1
run(*out)
for exe in ['rav-native','rav-blood','rav-blood-meter']:
 v=subprocess.check_output([dest/exe,'--version'],text=True).strip();print(exe,v)
 if '--profile' not in subprocess.check_output([dest/exe,'--help'],text=True):sys.exit('Both builds must support --profile')
report={'main_object_sha256':{'portable':sha(native/'CMakeFiles/rav.dir/src/main.cpp.o'),'blood':sha(dest/'main.o')},
 'binaries':{p:sha(dest/p) for p in ['rav-native','rav-blood','rav-blood-meter','libravkernel.so']}}
(dest/'provenance.json').write_text(json.dumps(report,indent=2)+'\n')
