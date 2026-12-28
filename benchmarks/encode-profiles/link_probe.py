"""Link one measurement-only symbol wrapper against a frozen copy of the regular native Raven object."""
import shlex,shutil,subprocess as sp,sys
from pathlib import Path
def link_probe(build,dest,cpp,symbol,label,main_object=None,allow_blood=False,kernel=None):
 target=build/'CMakeFiles/rav.dir';flags=(target/'flags.make').read_text().splitlines()
 def flag(k):return shlex.split(next((s.split('=',1)[1] for s in flags if s.startswith(k+' =')),''))
 blood=any('RAV_BLOOD' in x for x in flag('CXX_DEFINES'))
 if sys.platform!='linux' or (blood and not allow_blood):raise ValueError('supply a supported Linux CMake Unix Makefiles native build')
 if blood:shutil.copy2(kernel or build/'libravkernel.so',dest/'libravkernel.so')
 link=shlex.split((target/'link.txt').read_text());compiler=link[0];oldmain='CMakeFiles/rav.dir/src/main.cpp.o'
 shutil.copy2(main_object or build/oldmain,dest/'main.o')
 sp.run([compiler,*flag('CXX_FLAGS'),*flag('CXX_INCLUDES'),'-c',str(cpp),'-o',str(dest/'probe.o')],check=True)
 command=[compiler,'-Wl,--wrap='+symbol];i=1
 while i<len(link):
  s=link[i]
  if s.endswith(oldmain):command.extend([str(dest/'main.o'),str(dest/'probe.o')])
  elif s.startswith('-Wl,--dependency-file'):pass
  elif blood and s.startswith('-Wl,-rpath,'):command.append('-Wl,-rpath,$ORIGIN')
  elif blood and s=='-L'+str(build):command.append('-L'+str(dest))
  elif s=='-o':command.extend(['-o',str(dest/label)]);i+=1
  else:command.append(s)
  i+=1
 sp.run(command,cwd=build,check=True)
 return dest/label
