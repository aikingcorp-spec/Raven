"""Black-box PNG artwork acceptance; all samples authored here with the stdlib.

python3 tests/png_assets.py /path/to/rav [--evidence-dir NEW_DIRECTORY]
FFmpeg is used to decode the finished clip for comparison, not to write PNGs.
Oracle: same original straight RGBA pixels in an unprofiled PAM. The coded
YUV420 output of Raven from PNG must equal the PAM on every plane and frame.
"""
import argparse
import binascii
import hashlib
import json
import math
import os
from pathlib import Path
import struct
import subprocess as sp
import tempfile
import zlib

SIG = b'\x89PNG\r\n\x1a\n'
W, H = 31, 11
CW, CH, FRAMES = 72, 46, 3
SRGB_CHRM = (31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000)


def expect(ok, msg):
    if not ok:
        raise AssertionError(msg)


def run(args, *, ok=True):
    p = sp.run(list(map(str, args)), capture_output=True, timeout=60)
    if ok:
        expect(p.returncode == 0, f'{args}: {p.stderr.decode(errors="replace")[-700:]}')
    return p


def u32(*numbers):
    return struct.pack('>' + 'I' * len(numbers), *numbers)


def chunk(name, data):
    return u32(len(data)) + name + data + u32(binascii.crc32(name + data) & 0xffffffff)


def header(w, h, depth, color, interlace=0):
    return chunk(b'IHDR', u32(w, h) + bytes((depth, color, 0, 0, interlace)))


def paeth(a, b, c):
    p = a+b-c
    return min((a,b,c), key=lambda x: abs(x-p))


def filter_rows(rows, stride):
    out = bytearray()
    prev = bytes(len(rows[0]))
    for y, row in enumerate(rows):
        method = y % 5
        out.append(method)
        for i, v in enumerate(row):
            left = row[i-stride] if i >= stride else 0
            ul = prev[i-stride] if i >= stride else 0
            up = prev[i]
            pred = (0, left, up, (left+up)//2, paeth(left,up,ul))[method]
            out.append((v-pred) & 255)
        prev = row
    return bytes(out)


def pack_row(samples, depth):
    """PNG packs non-byte-aligned pixels high-bit first (each row independent)."""
    if depth == 8:
        return bytes(samples)
    if depth == 16:
        return b''.join(struct.pack('>H',x) for x in samples)
    data = bytearray(math.ceil(len(samples)*depth/8))
    for i, x in enumerate(samples):
        data[i*depth//8] |= x << (8-depth-(i*depth)%8)
    return bytes(data)


def make_png(w, h, depth, color, rows, extras=(), tail=()):
    channels = {0:1, 2:3, 3:1, 4:2, 6:4}[color]
    pixel_stride = max(1,math.ceil(channels*depth/8))
    stream = zlib.compress(filter_rows([pack_row(r,depth) for r in rows],pixel_stride))
    # Deliberately split a single valid deflate stream across chunks.
    mid = max(1,len(stream)//3)
    return (SIG + header(w,h,depth,color) + b''.join(chunk(*e) for e in extras)
            + chunk(b'IDAT',stream[:mid]) + chunk(b'IDAT',stream[mid:])
            + b''.join(chunk(*e) for e in tail) + chunk(b'IEND',b''))


def pam(w, h, rgba):
    return (f'P7\nWIDTH {w}\nHEIGHT {h}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'.encode()
            + bytes(c for pixel in rgba for c in pixel))


def adam7_rgba(w,h,pixels):
    # Seven progressively denser grids, each with its own row filters.
    passes=[(0,0,8,8),(4,0,8,8),(0,4,4,8),(2,0,4,4),(0,2,2,4),(1,0,2,2),(0,1,1,2)]
    stream=bytearray()
    for x0,y0,dx,dy in passes:
        rows=[bytes(c for x in range(x0,w,dx) for c in pixels[y*w+x]) for y in range(y0,h,dy)]
        if rows and rows[0]:stream+=filter_rows(rows,4)
    return (SIG+header(w,h,8,6,interlace=1)+chunk(b'IDAT',zlib.compress(stream))
            +chunk(b'tEXt',b'Origin\x00Raven original alpha fixture')+chunk(b'IEND',b''))


def assets():
    rows_rgba=[]; rows_rgb=[]; rows_graya=[]; rgba=[]; rgb=[]; graya=[]
    for y in range(H):
        ra=[]; rr=[]; rg=[]
        for x in range(W):
            color = ((x*37+y*5+33)%256,(x*17+y*29+58)%256,(x*7+y*41+70)%256)
            alpha=(0,13,51,127,191,254,255)[(x+y*5)%7]; g=(11*x+41*y)%256
            ra.extend((*color,alpha)); rr.extend(color); rg.extend((g,alpha))
            rgba.append((*color,alpha));rgb.append((*color,255));graya.append((g,g,g,alpha))
        rows_rgba.append(ra);rows_rgb.append(rr);rows_graya.append(rg)
    yield 'rgba8',make_png(W,H,8,6,rows_rgba),rgba,True
    yield 'rgba8-adam7',adam7_rgba(W,H,rgba),rgba,True
    yield 'rgb8-srgb',make_png(W,H,8,2,rows_rgb,[(b'sRGB',b'\0')]),rgb,True
    yield 'graya8',make_png(W,H,8,4,rows_graya),graya,True
    yield 'rgba-canonical-gamma-chrm',make_png(W,H,8,6,rows_rgba,[(b'gAMA',u32(45455)),(b'cHRM',u32(*SRGB_CHRM))]),rgba,False
    palt=[(42,33,241),(246,33,83),(25,213,111),(240,201,91),(32,204,219),(90,25,70),(225,229,239),(5,6,7)]
    for depth in (1,2,4,8):
        size=min(2**depth,len(palt)); pal=palt[:size]; alphas=[0,121,207][:size-1]
        indices=[[(x*3+y*5+(x//3))%size for x in range(W)] for y in range(H)]
        entries=[(b'PLTE',bytes(c for pixel in pal for c in pixel)),(b'tRNS',bytes(alphas))]
        expected=[(*pal[i],alphas[i] if i<len(alphas) else 255) for row in indices for i in row]
        yield f'palette-{depth}-trns',make_png(W,H,depth,3,indices,entries),expected,depth==2
    gray_indices=[[(x+3*y)%4 for x in range(W)] for y in range(H)]
    expected=[(i*85,i*85,i*85,0 if i==2 else 255) for row in gray_indices for i in row]
    yield 'gray2-key',make_png(W,H,2,0,gray_indices,[(b'tRNS',b'\x00\x02')]),expected,False
    # A color key uses a 16-bit field for each sample even when image bit depth is 8.
    rows=[[c for x in range(W) for c in palt[(x+y)%4]] for y in range(H)]
    expected=[(*palt[(x+y)%4],0 if (x+y)%4==0 else 255) for y in range(H) for x in range(W)]
    yield 'rgb8-key',make_png(W,H,8,2,rows,[(b'tRNS',struct.pack('>HHH',*palt[0]))]),expected,False


def broken_crc(data, tag):
    pos=8
    while pos<len(data):
        length=struct.unpack_from('>I',data,pos)[0]
        if data[pos+4:pos+8]==tag:
            end=pos+8+length
            return data[:end]+bytes([data[end]^1])+data[end+1:]
        pos+=12+length
    raise AssertionError(f'no chunk {tag}')


def synthetic_profile():
    """Original, valid ICC v2 RGB matrix profile (D50 PCS, single gamma)."""
    def fixed(values):
        return b''.join(struct.pack('>i',round(x*65536)) for x in values)
    def xyz(values):
        return b'XYZ '+bytes(4)+fixed(values)
    desc=b'Raven synthetic RGB fixture\x00'
    curve=b'curv'+bytes(4)+u32(1)+struct.pack('>H',round(2.2*256))
    tags=[(b'desc',b'desc'+bytes(4)+u32(len(desc))+desc+bytes(8+2+1+67)),
          (b'cprt',b'text'+bytes(4)+b'Generated synthetic QA space\x00'),
          (b'wtpt',xyz((.9642,1,.8249))),
          (b'rXYZ',xyz((.43607,.22250,.01393))),
          (b'gXYZ',xyz((.38506,.71688,.09710))),
          (b'bXYZ',xyz((.14308,.06062,.71417))),
          (b'rTRC',curve),(b'gTRC',curve),(b'bTRC',curve)]
    header=bytearray(128);header[8:24]=bytes((2,16,0,0))+b'mntrRGB XYZ '
    header[24:36]=struct.pack('>6H',2026,1,1,12,0,0)
    header[36:40]=b'acsp';header[68:80]=fixed((.9642,1,.8249))
    off=132+12*len(tags); table=bytearray(); payload=bytearray()
    for key,value in tags:
        table+=key+u32(off,len(value));pad=(-len(value))%4
        payload+=value+bytes(pad);off+=len(value)+pad
    header[:4]=u32(off)
    return bytes(header)+u32(len(tags))+table+payload


def disallowed():
    z=[[24,80,180]*2]*2
    def rgb(pre=(),post=()):return make_png(2,2,8,2,z,pre,post)
    # All negatives exercise format/contract handling for local graphics.
    yield 'non-srgb-gamma',rgb([(b'gAMA',u32(100000))])
    ch=list(SRGB_CHRM);ch[2]=68000
    yield 'non-srgb-chrm',rgb([(b'cHRM',u32(*ch))])
    # Embedded ICC is not to be silently ignored, even on a visually simple clip.
    profile=synthetic_profile()
    yield 'embedded-icc',rgb([(b'iCCP',b'SyntheticProfile\0\0'+zlib.compress(profile))])
    yield '16bit',make_png(2,2,16,6,[[0,16384,49152,65535]*2]*2)
    yield 'critical-crc',broken_crc(rgb(),b'IDAT')
    yield 'ancillary-crc',broken_crc(rgb(post=[(b'tEXt',b'Label\x00owned fixture')]),b'tEXt')
    # Complete 1-bit image just over a 16 MiPixel budget. Compressed data is
    # tiny, but legal. No multi-gigabyte allocation or intentionally corrupt payload.
    w=h=4097; bits=(w+7)//8
    data=zlib.compress(bytes((bits+1)*h),9)
    yield 'dimension-budget',SIG+header(w,h,1,0)+chunk(b'IDAT',data)+chunk(b'IEND',b'')
    # Standard two-frame APNG whose default image is also the first frame.
    fc=lambda seq:chunk(b'fcTL',u32(seq,2,2,0,0)+struct.pack('>HHBB',1,24,0,0))
    aa=zlib.compress(b'\x00'+bytes([255,13,67])*2+b'\x00'+bytes([24,29,188])*2)
    bb=zlib.compress(b'\x00'+bytes([22,188,219])*2+b'\x00'+bytes([222,40,10])*2)
    yield 'animated-png',(SIG+header(2,2,8,2)+chunk(b'acTL',u32(2,0))+fc(0)+chunk(b'IDAT',aa)
                          +fc(1)+chunk(b'fdAT',u32(2)+bb)+chunk(b'IEND',b''))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(rv):
    frames=[bytes([44+17*i])*(CW*CH)+bytes([125])*(CW*CH//4)+bytes([143])*(CW*CH//4) for i in range(FRAMES)]
    Path('plate.y4m').write_bytes(f'YUV4MPEG2 W{CW} H{CH} F24:1 Ip A1:1 C420jpeg\n'.encode()+b''.join(b'FRAME\n'+f for f in frames))
    keys=[{'frame':0,'box':[-.12,.07,.81,.59],'opacity':.9},
          {'frame':2,'box':[.24,.36,.51,.67],'opacity':.71}]
    track={'schema':'raven.track/v1','fps':24,'frames':FRAMES,'segments':[{'keys':keys}]}
    Path('track.json').write_text(json.dumps(track))
    def plan(asset,quality):
        return {'schema':'raven.edit/v1','fps':24,'clips':[{'source':'plate.y4m','in':0,'out':FRAMES}],
                'layers':[{'asset':asset,'segments':track['segments'],'sampling':'quality' if quality else 'nearest'}]}
    def command(mode,asset,out,quality,ok=True):
        if mode=='stamp':
            return run([rv,'stamp','plate.y4m','track.json',asset,out]+(['--quality'] if quality else []),ok=ok)
        Path('edit.json').write_text(json.dumps(plan(asset,quality)))
        return run([rv,'compose','edit.json',out],ok=ok)
    def decoded(f):
        return run(['ffmpeg','-v','error','-threads','1','-i',f,'-map','0:v:0','-fps_mode','passthrough',
                    '-pix_fmt','yuv420p','-f','rawvideo','-']).stdout
    evidence={'binary_sha256':digest(rv.read_bytes()),'formats':{},'refused':{}}
    for label,png,pixels,also_compose in assets():
        a=label+'.png';b=label+'.pam';Path(a).write_bytes(png);Path(b).write_bytes(pam(W,H,pixels))
        results={}
        jobs=[('stamp',False),('stamp',True)]
        if also_compose:jobs.append(('compose',True))
        for mode,q in jobs:
            cmp=[]
            for suffix,asset in [('png',a),('oracle',b)]:
                f=f'{label}-{mode}-{int(q)}-{suffix}.mp4'
                command(mode,asset,f,q);cmp.append(decoded(f))
            expect(len(cmp[0])==CW*CH*3//2*FRAMES and cmp[0]==cmp[1],
                   f'{label}/{mode}/{q}: PNG differs from straight-RGBA/PAM, '
                   f'{sum(x!=y for x,y in zip(*cmp))} coded samples differ')
            expect(max(cmp[0][:CW*CH])-min(cmp[0][:CW*CH])>25,'overlay invisibly absent')
            results[mode+('-quality' if q else '-nearest')]=digest(cmp[0])
        evidence['formats'][label]=results
        print(f'PASS {label}: {", ".join(results)} exact decoded YUV/PAM',flush=True)
    for label,contents in disallowed():
        name='unsupported-'+label+'.png';Path(name).write_bytes(contents)
        messages={}
        for mode in ['stamp','compose']:
            file='should-not-exist.mp4';before=set(Path('.').iterdir())
            r=command(mode,name,file,True,ok=False)
            expect(r.returncode>0 and r.stderr.strip(),f'{mode} {label}: unsupported graphic was accepted')
            expect(set(Path('.').iterdir())==before,f'{mode} {label}: left new destination/sidecars')
            messages[mode]=r.stderr.decode(errors='replace').strip()[-250:]
        evidence['refused'][label]=messages
        print(f'PASS {label}: both entrypoints rejected; no extra files',flush=True)
    Path('evidence.json').write_text(json.dumps(evidence,indent=2)+'\n')


if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('rav',type=Path);ap.add_argument('--evidence-dir',type=Path)
    args=ap.parse_args(); rv=args.rav.resolve(strict=True); prev=os.getcwd()
    with tempfile.TemporaryDirectory(prefix='raven-png-qa-') as tmp:
        loc=args.evidence_dir or Path(tmp);loc.mkdir(parents=True,exist_ok=True)
        expect(not any(loc.iterdir()),'evidence directory should be empty')
        os.chdir(loc)
        try: verify(rv)
        finally: os.chdir(prev)
