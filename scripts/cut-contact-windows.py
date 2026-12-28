#!/usr/bin/env python3
"""Build an offline visual evidence pack around disputed editorial boundaries.
Give frame numbers, a same-file cross-check JSON, or an installed rav to find review windows.
Writes a new directory with PNG proof pages and a JSON index of every displayed frame.
Requires installed ffmpeg/ffprobe; no Pillow, browser, AI, hosted API, or network.
"""
import argparse,hashlib,json,random,shutil,struct,subprocess,sys,tempfile,zlib
from pathlib import Path
def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for part in iter(lambda:f.read(1<<20),b''):h.update(part)
    return h.hexdigest()
def cmd(v,timeout):return subprocess.run(v,stdout=subprocess.PIPE,check=True,timeout=timeout).stdout
def chunk(typ,payload):return struct.pack('>I',len(payload))+typ+payload+struct.pack('>I',zlib.crc32(typ+payload)&0xffffffff)
def png(rows,width,height):
    rgb=b''.join(b'\0'+s for s in rows)
    assert len(rgb)==(width*3+1)*height
    return (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',width,height,8,2,0,0,0))
            +chunk(b'IDAT',zlib.compress(rgb,4))+chunk(b'IEND',b''))
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('source',type=Path);ap.add_argument('new_directory',type=Path)
    how=ap.add_mutually_exclusive_group(required=True);how.add_argument('--frames',help='Comma-separated 0-based first frames; max 24')
    how.add_argument('--report',type=Path,help='Same-source rav.cut-crosscheck.v1 JSON (SHA256 required)')
    how.add_argument('--native',metavar='RAV',help='Run an already-installed native rav inspect and use its top candidate windows; no HyperFrames needed')
    ap.add_argument('--include-hard','--also-agreement',dest='include_hard',action='store_true',help='Include all native hard boundaries, or agreements in a two-detector report')
    ap.add_argument('--include-transients',action='store_true',help='Also inspect start AND end of short returns: can be an inserted shot or a flash')
    ap.add_argument('--shuffle',type=int,help='Deterministic shuffle for review without report order')
    ap.add_argument('--timeout',type=int,default=180);a=ap.parse_args()
    src=a.source.resolve(strict=True);out=a.new_directory.absolute()
    if not src.is_file() or not 1<=a.timeout<=3600:raise ValueError('invalid source or timeout')
    if out.exists() or out.is_symlink():raise ValueError('output directory must be new')
    if not out.parent.is_dir():raise ValueError('output parent does not exist')
    fp=shutil.which('ffprobe');ff=shutil.which('ffmpeg')
    if not(fp and ff):raise ValueError('ffprobe and ffmpeg must be installed')
    stamp=digest(src)
    if a.report:
        r=json.loads(a.report.read_text())
        if r.get('source_sha256')!=stamp or r.get('schema')!='rav.cut-crosscheck.v1':raise ValueError('report is not bound to this source')
        centers=[i['first_frame'] for i in r['review']]+[i['frame'] for i in r.get('native_ambiguities',[])]
        if a.include_hard:centers.extend(i['raven'] for i in r['agreement'])
        if a.include_transients:centers.extend(r.get('native_transient_endpoints',[]))
    elif a.native:
        rv=shutil.which(a.native)
        if not rv:raise ValueError('native inspector not installed; no package will be fetched')
        with tempfile.TemporaryDirectory() as td:
            report=Path(td)/'inspect.json'
            cmd([rv,'inspect',str(src),str(report)],a.timeout);r=json.loads(report.read_text())
        if r.get('schema')!='rav.inspect.v1' or 'review_candidates' not in r:raise ValueError('native binary lacks the v1 review-candidate signal')
        centers=[q['frame'] for q in r['review_candidates']]
        if a.include_hard:centers.extend(q['frame'] for q in r['cuts'])
        if a.include_transients:
            centers.extend(j for w in r.get('non_cuts',[]) if w.get('kind')=='transient_return'
                           for j in (w.get('frame'),w.get('return_frame')) if type(j) is int)
    else:centers=[int(t) for t in a.frames.split(',') if t.strip()]
    centers=list(dict.fromkeys(centers))
    if not centers:raise ValueError("no candidate windows reported; use --include-hard or explicit --frames for spot checks")
    if not 1<=len(centers)<=24 or any(type(k) is not int or not 0<k<1000000 for k in centers):
        raise ValueError('choose 1 to 24 unique frame numbers in (0,1000000); narrow large reports with --frames')
    if a.shuffle is not None:random.Random(a.shuffle).shuffle(centers)
    # Explicitly refuse multiview/multi-video files: guessing which stream an observer meant is unsafe.
    streams=json.loads(cmd([fp,'-v','error','-protocol_whitelist','file','-select_streams','v','-show_entries','stream=index,width,height,nb_frames','-of','json',str(src)],a.timeout))['streams']
    if len(streams)!=1:raise ValueError('exactly one video stream required')
    v=streams[0];width,height=v['width'],v['height']
    if not 0<width<=8192 or not 0<height<=8192 or width*height>33554432:raise ValueError('unsupported source size')
    # Cells have a fixed canvas; never stretch the input or render HDR as if it were mastered for SDR.
    cw,ch=(202,360) if height>width else (320,180)
    offsets=[-8,-2,-1,0,2,8]; requested=sorted({max(0,k+o) for k in centers for o in offsets})
    if any(k>=1000000 for k in requested):raise ValueError('outside frame cap')
    expr='+'.join(f'eq(n\\,{i})' for i in requested)
    vf=(f'select={expr},scale={cw}:{ch}:force_original_aspect_ratio=decrease,'
        f'pad={cw}:{ch}:(ow-iw)/2:(oh-ih)/2:color=0x111317,setsar=1,format=rgb24')
    raw=cmd([ff,'-v','error','-nostdin','-protocol_whitelist','file','-noautorotate','-threads','2','-i',str(src),'-an','-sn','-dn',
        '-map',f"0:{v['index']}",'-filter_threads','1','-vf',vf,'-fps_mode','passthrough','-frames:v',str(len(requested)),
        '-threads','1','-c:v','rawvideo','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],a.timeout)
    stride=cw*ch*3;count=len(raw)//stride
    if len(raw)%stride or count==0:raise ValueError('incomplete contact strip output')
    decoded={k:raw[j*stride:(j+1)*stride] for j,k in enumerate(requested[:count])}
    if any(c not in decoded for c in centers):raise ValueError('requested center beyond last frame')
    # Out-of-range samples at end are omitted (not mislabeled as the final frame).
    if digest(src)!=stamp:raise ValueError('source changed while decoding')
    temp=Path(tempfile.mkdtemp(prefix='.rv-contacts-',dir=out.parent))
    try:
        rows=[]
        for start in range(0,len(centers),4):
            group=centers[start:start+4];pixrows=[];page=f"page-{start//4+1:02d}.png"
            for j,k in enumerate(group):
                indices=[max(0,k+o) if max(0,k+o) in decoded else None for o in offsets]
                rows.append({'row_id':f'R{start+j+1:02d}','page':page,'row_in_page':j+1,'center_frame':k,'sampled_frames':indices})
                for y in range(ch):
                    lo=y*cw*3;hi=lo+cw*3
                    pixrows.append(b''.join(decoded[i][lo:hi] if i is not None else bytes(cw*3) for i in indices))
            (temp/page).write_bytes(png(pixrows,cw*len(offsets),ch*len(group)))
        index={'schema':'rav.visual-review.v1','source_sha256':stamp,'source_geometry':[width,height],'coded_coords':True,
               'sample_offsets':offsets,'center_column_one_based':4,'rows':rows,
               'limits':'Sampled frames, not playback. Null = after EOF. No rotation, HDR tone-map, audio or edit-intent inference.'}
        ip=temp/'index.json';ip.write_text(json.dumps(index,indent=2)+'\n')
        template={'schema':'rav.editor-decisions.v1','index_sha256':digest(ip),'rows':[
            {'row_id':r['row_id'],'center_frame':r['center_frame'],'verdict':'uncertain','observation':''} for r in rows]}
        (temp/'decisions-template.json').write_text(json.dumps(template,indent=2)+'\n')
        (temp/'REVIEW.txt').write_text('Look at each PNG row using index.json. Is column 4 the first frame of a NEW shot/layout? Moving overlays, a short exposure change or an easing tail are not by themselves cuts. Mark hard_cut, no_cut or uncertain and cite one observed visual detail. Fill a copy of decisions-template.json. No need to guess. A populated template covers only these sampled windows, not the entire video.\n')
        if out.exists() or out.is_symlink():raise ValueError('output directory already exists')
        # Reserve destination to avoid overwriting a pre-existing empty directory during race.
        out.mkdir()
        created=[]
        try:
            for f in sorted(temp.iterdir()):
                dst=out/f.name
                with dst.open("xb") as target:
                    created.append(dst)
                    with f.open("rb") as source:shutil.copyfileobj(source,target)
        except OSError:
            for dst in created:
                try:dst.unlink()
                except FileNotFoundError:pass
            try:out.rmdir()
            except OSError:pass
            raise
    finally:shutil.rmtree(temp)
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as exc:
        print(f'contact windows: {exc}',file=sys.stderr);sys.exit(1)
