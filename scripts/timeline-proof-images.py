"""Create bounded visual-review sheets from actual source resolution. Standard-library + FFmpeg."""
from pathlib import Path
import struct
import subprocess
import zlib


def balanced(terms):
    if len(terms)==1:return terms[0]
    i=len(terms)//2
    return '('+balanced(terms[:i])+'+'+balanced(terms[i:])+')'


def png(path,w,h,data):
    def chunk(t,b):
        body=t+b
        return struct.pack('>I',len(b))+body+struct.pack('>I',zlib.crc32(body)&0xffffffff)
    scan=b''.join(b'\0'+data[i:i+w*3] for i in range(0,len(data),w*3))
    path.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',w,h,8,2,0,0,0))+
                     chunk(b'IDAT',zlib.compress(scan,5))+chunk(b'IEND',b''))


def make(src,dest,rows,geometry,stream_index=0,edge=192):
    """rows = list [(new basename, distinct display indices sorted/in viewing order)].
    Decode requested frames once; each side of an image is <= edge. Returns exact sample dimensions.
    """
    if not rows:return None
    if not 48<=edge<=256 or len(rows)>192:raise ValueError('invalid review image bound')
    ids=sorted(set(f for _,seq in rows for f in seq))
    if not ids or len(ids)>1344 or min(ids)<0 or any(len(seq)>12 for _,seq in rows):raise ValueError('invalid visual sample count')
    w,h=geometry
    if w>=h:rw=edge;rh=max(2,round(edge*h/w))
    else:rh=edge;rw=max(2,round(edge*w/h))
    step=rw*rh*3
    if step*len(ids)>160*1024**2:raise ValueError('review image decode exceeds 160MiB')
    # Construct balanced expression to avoid pathological compiler recursion on many frames.
    filt='select='+balanced(['eq(n\\,'+str(i)+')' for i in ids])+f',scale={rw}:{rh}:flags=area,format=rgb24'
    b=subprocess.check_output(['ffmpeg','-v','error','-nostdin','-noautorotate','-protocol_whitelist','file,pipe',
        '-format_whitelist','mov,matroska,webm,avi,ogg,mpeg,mpegts,nut,yuv4mpegpipe','-threads','1',
        '-filter_threads','1','-i',str(src),'-map',f'0:{stream_index}','-an','-sn','-dn','-vf',filt,
        '-frames:v',str(len(ids)),'-fps_mode','passthrough','-f','rawvideo','-threads','1','pipe:1'],timeout=240)
    if len(b)!=step*len(ids):raise ValueError('requested visual evidence outside decoded clip')
    frames={f:memoryview(b)[i*step:(i+1)*step] for i,f in enumerate(ids)}
    for name,seq in rows:
        if Path(name).name!=name:raise ValueError('review image name must be a basename')
        gap=2;columns=min(4,len(seq));nr=(len(seq)+columns-1)//columns;ac=rw*columns+gap*(columns-1);ar=rh*nr+gap*(nr-1)
        px=bytearray([26])*(ac*ar*3)
        for i,f in enumerate(seq):
            col,row=i%columns,i//columns;frame=frames[f]
            for y in range(rh):
                off=((row*(rh+gap)+y)*ac+col*(rw+gap))*3;j=y*rw*3
                px[off:off+rw*3]=frame[j:j+rw*3]
        png(dest/name,ac,ar,px)
    return [rw,rh]
