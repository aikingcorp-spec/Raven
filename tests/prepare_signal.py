"""Independent signal/metadata checks for the normalizer (not the cadence/SAR tests).
python3 tests/prepare_signal.py /path/to/rav [--evidence-dir NEW_DIR]. Long-vs-short RSS: benchmarks/prepare-memory.py.
All input is authored here; FFmpeg only encodes/decodes raw patches and reads public stream information.
"""
import argparse,array,hashlib,json,math,statistics,subprocess as sp,sys,tempfile
from pathlib import Path
W,H,T=128,64,6
# Source RGB points stay in gamut under both 601 and 709. Values are nonlinear light R',G',B' in [0,1].
PALETTE=[(0,0,0),(.01,.01,.01),(.095,.095,.095),(.18,.18,.18),(.5,.5,.5),(.92,.92,.92),(1,1,1),(.17,.64,.11),(.85,.20,.34),(.12,.23,.75),(.75,.67,.12),(.57,.20,.57),(.09,.68,.66),(.22,.33,.16),(.72,.58,.50),(.25,.18,.30)]
def call(*cmd,check=True,stdin=None):
 p=sp.run(list(map(str,cmd)),input=stdin,capture_output=True,timeout=180)
 if check and p.returncode:raise RuntimeError(str(cmd[0])+': '+p.stderr.decode(errors='replace')[-550:])
 return p
def ff(*cmd,stdin=None):return call('ffmpeg','-hide_banner','-nostdin','-v','error','-filter_threads','1',*cmd,stdin=stdin)
def probe(path):
 j=json.loads(call('ffprobe','-v','error','-select_streams','v:0','-show_streams','-show_frames','-show_entries','stream=codec_name,pix_fmt,sample_aspect_ratio,color_range,color_space,color_transfer,color_primaries:frame=pts,nb_samples,color_range,color_space,color_transfer,color_primaries','-of','json',path).stdout);return j['streams'][0],j['frames']
def check(b,reason):
 if not b:raise AssertionError(reason)
def k(matrix):return (.299,.114) if matrix=='smpte170m' else (.2126,.0722)
def en(rgb,matrix,full):
 kr,kb=k(matrix);r,g,b=rgb;y=kr*r+(1-kr-kb)*g+kb*b;cb=(b-y)/(2*(1-kb));cr=(r-y)/(2*(1-kr))
 return tuple(min(255,max(0,round(c))) for c in ((255*y,128+255*cb,128+255*cr) if full else (16+219*y,128+224*cb,128+224*cr)))
def de(planes,matrix,full):
 kr,kb=k(matrix);y,u,v=planes
 l=y/255 if full else (y-16)/219;cb=(u-128)/(255 if full else 224);cr=(v-128)/(255 if full else 224)
 r=l+2*(1-kr)*cr;b=l+2*(1-kb)*cb;g=(l-kr*r-kb*b)/(1-kr-kb)
 return tuple(max(0,min(1,c)) for c in (r,g,b))
def pix(data,c):return data[((c[1]%H)//32)*8+((c[0]%W)//16)]
def pack(colors,kind):
 if kind=='rgb':
  return bytes(v for y in range(H) for x in range(W) for v in (*reversed(pix(colors,(x,y))),0))
 planes=[]
 for p in range(3):
  div=1 if p==0 else 2;planes.append(bytes(pix(colors,(x*div,y*div))[p] for y in range(H//div) for x in range(W//div)))
 return b''.join(planes)
def fixture(root):
 def make(n, colors, *,matrix='bt709',ran='tv',pri='bt709',tr='bt709',kind='yuv'):
  fmt='bgr0' if kind=='rgb' else 'yuv420p';tags=[]
  for opt,v in [('-colorspace',matrix),('-color_range',ran),('-color_primaries',pri),('-color_trc',tr)]:
   if v is not None:tags += [opt,v]
  b=pack(colors,kind); f=root/(n+'.mkv')
  ff('-f','rawvideo','-pix_fmt',fmt,'-video_size',f'{W}x{H}','-framerate','10',*tags,'-i','pipe:0','-vf','setsar=1','-an','-c:v','ffv1','-threads','1','-pix_fmt',fmt,*tags,f,stdin=b*T)
  s,fr=probe(f);check(len(fr)==T and s['codec_name']=='ffv1',f'bad input frames: {n}')
  un=ff('-i',f,'-map','0:v:0','-frames:v','1','-pix_fmt',fmt,'-f','rawvideo','-threads','1','-').stdout
  check(all(un[c::4]==b[c::4] for c in range(3)) if kind=='rgb' else un==b,f'input codec unexpectedly changed source codes: {n}')
  return f,s
 a=[en(c,'bt709',False) for c in PALETTE];fu=[en(c,'bt709',True) for c in PALETTE];old=[en(c,'smpte170m',False) for c in PALETTE];rgb=[tuple(round(255*v) for v in c) for c in PALETTE]
 src={'input-709-limited':make('limited',a),'input-709-full':make('full',fu,ran='pc'),
  'input-601-matrix':make('601',old,matrix='smpte170m'),
  'input-srgb':make('srgb',rgb,kind='rgb',matrix='rgb',ran='pc',tr='iec61966-2-1'),
  'input-rgb-limited':make('rgb-limited',[tuple(round(16+219*x) for x in c) for c in PALETTE],kind='rgb',matrix='rgb',ran='tv',tr='bt709'),
  'missing':make('missing',a,matrix=None,ran=None,pri=None,tr=None),
  'pq':make('pq',a,matrix='bt2020nc',pri='bt2020',tr='smpte2084'),
  'hlg':make('hlg',a,matrix='bt2020nc',pri='bt2020',tr='arib-std-b67'),
  'p3':make('p3',a,pri='smpte432'),
  'partially-hdr':make('partial-hdr',a,matrix=None,pri=None,tr='smpte2084')}
 # Legal 10-bit SDR recording. These are genuine 10-bit codes including
 # fractional steps, not an 8-bit clip retagged BT.709.
 sy10=[tuple(round(64+876*y) if q==0 else round(512+(u-128)*4+(i%3-1)) for q,u in enumerate(c)) for i,(c,y) in enumerate(zip(a,[k[0]*.2126+k[1]*.7152+k[2]*.0722 for k in PALETTE]))]
 planes10=array.array('H');tags10=['-colorspace','bt709','-color_range','tv','-color_primaries','bt709','-color_trc','bt709']
 for q in range(3):
  div=1 if q==0 else 2;planes10.extend(pix(sy10,(x*div,y*div))[q] for y in range(H//div) for x in range(W//div))
 if sys.byteorder!='little':planes10.byteswap()
 b10=planes10.tobytes();p10=root/'sdr10.mkv'
 ff('-f','rawvideo','-pix_fmt','yuv420p10le','-video_size',f'{W}x{H}','-framerate','10',*tags10,'-i','pipe:0','-vf','setsar=1','-c:v','ffv1','-pix_fmt','yuv420p10le','-threads','1',*tags10,p10,stdin=b10*T)
 s10,_=probe(p10);check(s10['pix_fmt']=='yuv420p10le','input bitdepth not ten')
 back=ff('-i',p10,'-frames:v','1','-pix_fmt','yuv420p10le','-f','rawvideo','-threads','1','-').stdout
 check(back==b10,'input 10-bit coded values changed in fixture construction');src['input-10b-sdr']=(p10,s10)
 # A transparent source should never be silently flattened (or reveal stale RGB from transparent pixels).
 alpha=root/'alpha.mkv';plane=bytes((x*255//(W-1) for y in range(H) for x in range(W)))
 ab=pack(a,'yuv')+plane;tags=['-colorspace','bt709','-color_range','tv','-color_primaries','bt709','-color_trc','bt709']
 ff('-f','rawvideo','-pix_fmt','yuva420p','-video_size',f'{W}x{H}','-framerate','10',*tags,'-i','pipe:0','-vf','setsar=1','-c:v','ffv1','-pix_fmt','yuva420p','-threads','1',*tags,alpha,stdin=ab*T)
 ss,_=probe(alpha);check(ss['pix_fmt']=='yuva420p','alpha fixture was flattened before test');src['alpha']=(alpha,ss)
 # ffprobe names RGB 'gbr' although CLI accepts integer alias 'rgb'.
 for nm in ('input-709-limited','input-709-full','input-601-matrix','input-srgb','pq','hlg'):
  s=src[nm][1];check('color_primaries' in s and 'color_transfer' in s and 'color_space' in s,'missing source tag '+nm)
 check(src['input-709-limited'][1]['color_range']=='tv' and src['input-709-full'][1]['color_range']=='pc','no true range distinction')
 check(src['input-601-matrix'][1]['color_space']=='smpte170m' and src['partially-hdr'][1].get('color_transfer')=='smpte2084','bad matrix/HDR input')
 def gamma_srgb_to_709(v):
  x=v/255;lin=x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
  return 4.5*lin if lin<.018 else 1.099*lin**.45-.099
 expected={'input-709-limited':a,'input-709-full':[en(de(c,'bt709',True),'bt709',False) for c in fu],'input-601-matrix':[en(de(c,'smpte170m',False),'bt709',False) for c in old],'input-srgb':[en(tuple(map(gamma_srgb_to_709,c)),'bt709',False) for c in rgb],'missing':a}
 check(src['input-rgb-limited'][1].get('color_range')=='tv','fixture did not preserve limited-range RGB tag')
 expected['input-10b-sdr']=[tuple(round(z/4) for z in c) for c in sy10]
 expected['input-rgb-limited']=[en(tuple((round(16+219*v)-16)/219 for v in c),'bt709',False) for c in PALETTE]
 return src,expected
def normal(rv,src,out,flags=()):
 return call(rv,'prepare-media',src,out,'--width',W,'--height',H,'--fps','10/1','--fit','contain','--mute',*flags,check=False)
def measure_pixels(path,expected,exact):
 s,fr=probe(path);check(len(fr)==T,'changed reference frames')
 check(s['codec_name']=='ffv1' and s['pix_fmt']=='yuv420p',f'not actual 8-bit YUV420P FFV1: {s}')
 for k,v in [('color_space','bt709'),('color_range','tv'),('color_transfer','bt709'),('color_primaries','bt709')]:
  check(s.get(k)==v and all(f.get(k)==v for f in fr),f'output {k} tag not {v} at stream and decoded frames')
 raw=ff('-i',path,'-map','0:v:0','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-threads','1','-').stdout
 n=W*H*3//2;check(len(raw)==T*n,'bad raw size');check(all(raw[i*n:(i+1)*n]==raw[:n] for i in range(T)),'identical source emitted inconsistent decoded bytes')
 if exact:check(raw==pack(expected,'yuv')*T,'identity limited 709 path changed source pixels')
 measured=[];peak=[0]*3
 for i,targ in enumerate(expected):
  xx=(i%8)*16+8;yy=(i//8)*32+16;got=[]
  for p in range(3):
   div=1 if p==0 else 2;off=(0,W*H,W*H+W*H//4)[p]
   samples=[raw[off+(yy//div+y)*(W//div)+(xx//div+x)] for x in range(-1,2) for y in range(-1,2)];got.append(int(statistics.median(samples)))
  measured.append(got);peak=[max(v,abs(got[j]-targ[j])) for j,v in enumerate(peak)]
 check(max(peak)<=3,f'incorrect codes; max YUV delta={peak}; observed={measured}; expected={expected}')
 return {'max_interior_abs_error_YUV':peak,'frames':len(fr),'reference_flat_patches':len(expected),'decoded_sha256':hashlib.sha256(raw).hexdigest(),'output_stream':s}
def signal(rv,root):
 src,expected=fixture(root);rows=[]
 def run(name,flags,policy):
  path,tag=src[name];out=root/('actual-'+name+('-assume' if flags else '')+'.mkv');r=normal(rv,path,out,flags);er=r.stderr.decode(errors='replace').lower()
  row={'case':name,'flags':list(flags),'policy':policy,'input_tags':tag,'pass':False}
  try:
   if r.returncode or policy=='reject':
    check(r.returncode!=0 and not out.exists(),f'{name} must refuse without output')
    check(not list(root.glob('.rav-part-*')),'partial normalizer output')
    check('unknown command' not in er and 'rav: rav analyze' not in er and any(x in er for x in ('color','hdr','primar','transfer','matrix','range','format','sdr')),'unhelpful or unimplemented normalization: '+er[-200:])
    check(policy!='accept','rejected required input: '+er[-220:])
    row.update({'result':'explicitly unsupported','diagnostic':er.strip()[-240:]})
   else:
    check(out.is_file(),'normalizer returned success without output');row.update(measure_pixels(out,expected[name],name in ('input-709-limited','missing')));row['result']='normalized and verified'
   row['pass']=True
  except Exception as e:row['error']=str(e)[:870]
  print('PASS' if row['pass'] else 'FAIL',name,' '.join(flags),row.get('result',row.get('error')),flush=True);rows.append(row)
 for name in ('input-709-limited','input-709-full'):run(name,(), 'accept')
 for name in ('input-601-matrix','input-srgb','input-rgb-limited','input-10b-sdr'):run(name,(), 'convert accurately or explicitly refuse')
 run('missing',(), 'reject');run('missing',('--assume-bt709',),'accept')
 for n in ('pq','hlg','p3','partially-hdr','alpha'):
  run(n,(), 'reject');run(n,('--assume-bt709',),'reject')
 return rows
def main():
 pa=argparse.ArgumentParser(description=__doc__);pa.add_argument('binary',type=Path);pa.add_argument('--evidence-dir',type=Path);o=pa.parse_args();rv=o.binary.resolve(strict=True)
 def test(root):
  rows=signal(rv,root);(root/'result.json').write_text(json.dumps({'raven_sha256':hashlib.sha256(rv.read_bytes()).hexdigest(),'rows':rows},indent=2)+'\n')
  print(f'{sum(r["pass"] for r in rows)}/{len(rows)} color contracts; optional conversions explicitly distinguished',flush=True)
  return int(any(not r['pass'] for r in rows))
 if o.evidence_dir:o.evidence_dir.mkdir(exist_ok=False);return test(o.evidence_dir.resolve())
 with tempfile.TemporaryDirectory() as d:return test(Path(d))
if __name__=='__main__':raise SystemExit(main())
