#!/usr/bin/env python3
"""Import a strict solid-path SVG subset into Raven's native vector JSON.

Only explicit svg/g/path, inherited solid fill/fill-rule/fill-opacity, and
affine translate/scale/matrix are accepted. No resources, CSS, scripts, text,
strokes, masks, filters, links, or curves outside M/L/H/V/Q/C/Z.
"""
import argparse
import json
import math
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

NS='{http://www.w3.org/2000/svg}'
IDENTITY=(1.,0.,0.,1.,0.,0.)
NUMBER=r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?'
NUMBER_RE=re.compile(NUMBER)
TRANSFORM_RE=re.compile(r'\s*([A-Za-z]+)\s*\(([^()]*)\)')
SVG_BYTES=1024*1024


def need(ok,msg):
    if not ok:raise ValueError(msg)


def finite(v,limit=65536):
    v=float(v);need(math.isfinite(v) and abs(v)<=limit,'number outside finite bounds')
    return v


def number_list(text):
    """Whitespace and commas separate values; consume the entire string."""
    items=[];at=0;comma=False
    while at<len(text):
        ch=text[at]
        if ch.isspace():at+=1;continue
        if ch==',':
            need(items and not comma,'unexpected or repeated comma')
            comma=True;at+=1;continue
        m=NUMBER_RE.match(text,at);need(m is not None,f'invalid numeric list at offset {at}')
        items.append(finite(m[0]));at=m.end();comma=False
        need(len(items)<=32,'numeric list too long')
        if at<len(text) and not(text[at].isspace() or text[at]==',' or text[at] in '+-.'):
            raise ValueError(f'invalid numeric list separator at offset {at}')
    need(not comma,'trailing comma')
    return items


def multiply(m,n):
    a,b,c,d,e,f=m;A,B,C,D,E,F=n
    return tuple(finite(x) for x in (a*A+c*B,b*A+d*B,a*C+c*D,b*C+d*D,a*E+c*F+e,b*E+d*F+f))


def transform(s):
    if not s:return IDENTITY
    out=IDENTITY;at=0;count=0
    while at<len(s):
        if s[at:].strip()=='':break
        m=TRANSFORM_RE.match(s,at);need(m is not None,f'invalid transform at offset {at}')
        kind=m[1];v=number_list(m[2]);at=m.end();count+=1
        need(count<=32,'too many transform operations')
        if kind=='translate' and len(v) in (1,2):t=(1,0,0,1,v[0],v[1] if len(v)==2 else 0)
        elif kind=='scale' and len(v) in (1,2):t=(v[0],0,0,v[-1],0,0)
        elif kind=='matrix' and len(v)==6:t=tuple(v)
        else:raise ValueError(f'unsupported transform {kind} or wrong argument count')
        out=multiply(out,t)
        # SVG permits comma-separated transform lists.
        z=re.match(r'\s*,\s*',s[at:])
        if z:
            at+=z.end();need(at<len(s),'trailing transform comma')
    return out


def alpha(value):
    need(NUMBER_RE.fullmatch(value.strip()) is not None,'opacity must be an explicit number 0..1')
    n=finite(value,1);need(n>=0,'opacity outside 0..1')
    return n


def parse_fill(value):
    if value=='none':return (0,0,0,0)
    if value=='black':return (0,0,0,255)
    if value=='white':return (255,255,255,255)
    if re.fullmatch(r'#[0-9a-fA-F]{3,4}',value):
        v=[int(x*2,16) for x in value[1:]]
    elif re.fullmatch(r'#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?',value):
        v=[int(value[i:i+2],16) for i in range(1,len(value),2)]
    else:raise ValueError('only explicit hex/black/white/none fills are supported')
    return tuple(v+[255] if len(v)==3 else v)


def check_d(d):
    """Independent strict preflight; native parser additionally checks geometry."""
    need(isinstance(d,str) and 0<len(d)<=65536,'path data must be 1..65536 bytes')
    at=0;tokens=[];previous='';comma=False
    while at<len(d):
        ch=d[at]
        if ch.isspace():at+=1;continue
        if ch==',':
            need(previous=='number' and not comma,'unexpected path comma');comma=True;at+=1;continue
        m=NUMBER_RE.match(d,at)
        if m:
            tokens.append(finite(m[0]));at=m.end();previous='number';comma=False
        elif ch.isascii() and ch.isalpha():
            need(not comma,'comma before path command')
            need(ch.upper() in 'MLHVQCZ',f'unsupported SVG path command {ch}')
            tokens.append(ch);previous='command';at+=1
        else:raise ValueError(f'invalid path token at offset {at}')
        need(len(tokens)<=8192*7,'too many path tokens')
    need(not comma,'trailing path comma')
    need(tokens and tokens[0] in ('M','m'),'path must begin with M/m')
    i=0;cmd=None;groups=0
    counts={'M':2,'L':2,'H':1,'V':1,'Q':4,'C':6}
    while i<len(tokens):
        if isinstance(tokens[i],str):
            cmd=tokens[i];i+=1
            if cmd.upper()=='Z':
                cmd=None;groups+=1;need(groups<=8192,'path exceeds 8192 command groups');continue
        need(cmd is not None and cmd.upper() in counts,'expected path command')
        n=counts[cmd.upper()]
        need(i+n<=len(tokens) and all(isinstance(v,float) for v in tokens[i:i+n]),'wrong number of path arguments')
        i+=n;groups+=1
        if cmd=='M':cmd='L'
        if cmd=='m':cmd='l'
        need(groups<=8192,'path exceeds 8192 command groups')


def read_svg(path,width,height):
    need(1<=width<=8192 and 1<=height<=8192 and width*height<=16777216,'canvas exceeds pixel bounds')
    with path.open('rb') as f:data=f.read(SVG_BYTES+1)
    need(len(data)<=SVG_BYTES,'SVG input exceeds 1 MiB')
    # One UTF-8 document; reject XML entity declarations, DTD, processing
    # instructions etc. before parser invocation. External resources are also
    # eliminated by the positive element/attribute allow-list below.
    text=data.decode('utf-8-sig')
    text=re.sub(r'^\s*<\?xml\s+[^?]+\?>','',text,count=1,flags=re.I)
    need(not re.search(r'<!\s*(?:DOCTYPE|ENTITY)|<\?',text,re.I),'DTD/entity declarations and processing instructions are unsupported')
    root=ET.fromstring(text)
    need(root.tag in ('svg',NS+'svg'),'root must be SVG')
    ns=NS if root.tag.startswith(NS) else ''
    root_allowed={'viewBox','width','height','role','aria-label','preserveAspectRatio','fill','fill-opacity','fill-rule','id'}
    common={'id','role','aria-label','fill','fill-opacity','fill-rule','transform'}
    need(set(root.attrib)<=root_allowed,f'unsupported root attributes: {sorted(set(root.attrib)-root_allowed)}')
    need('viewBox' in root.attrib,'explicit viewBox is required')
    for field in ('width','height'):
        if field in root.attrib:
            s=root.attrib[field]
            need(re.fullmatch(NUMBER+r'(?:px)?',s) is not None,f'unsupported SVG {field} unit')
            need(finite(s.removesuffix('px'))>0,f'invalid {field}')
    need(root.attrib.get('preserveAspectRatio','xMidYMid meet') in ('xMidYMid','xMidYMid meet'),
         'only xMidYMid meet viewBox mapping is supported')
    vb=number_list(root.attrib['viewBox']);need(len(vb)==4 and vb[2]>0 and vb[3]>0,'invalid viewBox')
    x,y,w,h=vb;scale=min(width/w,height/h)
    matrix=tuple(finite(v) for v in (scale,0,0,scale,(width-w*scale)/2-x*scale,(height-h*scale)/2-y*scale))
    out=[];count=0

    def walk(e,parent,fill,opacity,rule,depth,where):
        nonlocal count
        count+=1;need(count<=4096 and depth<=24,'SVG element/depth budget exceeded')
        tag=e.tag.removeprefix(ns) if e.tag.startswith(ns) else e.tag
        label=e.attrib.get('id',where);need(len(label.encode())<=256,'element id too long')
        try:
            need(tag in (('svg',) if depth==0 else ('g','path')),f'unsupported element {tag}')
            allowed=root_allowed if depth==0 else common|({'d','opacity'} if tag=='path' else set())
            need(set(e.attrib)<=allowed,f'unsupported attributes {sorted(set(e.attrib)-allowed)}')
            need(not(e.text and e.text.strip()),'SVG text content is unsupported')
            need(not(e.tail and e.tail.strip()),'unexpected SVG tail text')
            f=e.attrib.get('fill',fill);col=parse_fill(f)
            fo=alpha(e.attrib['fill-opacity']) if 'fill-opacity' in e.attrib else opacity
            fr=e.attrib.get('fill-rule',rule);need(fr in ('evenodd','nonzero'),'unsupported fill-rule')
            tx=multiply(parent,transform(e.attrib.get('transform','')))
            if tag=='path':
                need(not len(e),'path may not contain child elements')
                need('d' in e.attrib,'path requires d')
                check_d(e.attrib['d'])
                # Path opacity is local; group opacity is intentionally refused
                # because applying it per child changes overlapping colors.
                op=alpha(e.attrib['opacity']) if 'opacity' in e.attrib else 1.
                out.append({'type':'path','source_id':label,'d':e.attrib['d'],
                    'fill':[*col[:3],math.floor(col[3]*fo*op+.5)],
                    'transform':list(tx),'fill_rule':fr})
            else:
                for i,child in enumerate(e):walk(child,tx,f,fo,fr,depth+1,f'{where}/{i}')
        except ValueError as exc:
            raise ValueError(f'{label}: {exc}') from exc
    walk(root,matrix,'black',1.,'nonzero',0,'svg')
    need(out,'SVG contains no paths')
    result={'schema':'raven.vector/v1','width':width,'height':height,'shapes':out}
    raw=(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)+'\n').encode('utf8')
    need(len(raw)<=SVG_BYTES,'converted vector JSON exceeds 1 MiB')
    return raw


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('input',type=pathlib.Path);p.add_argument('output',type=pathlib.Path)
    p.add_argument('--width',required=True,type=int);p.add_argument('--height',required=True,type=int)
    a=p.parse_args()
    try:
        need(a.output.name.endswith('.vector.json'),'output name must end in .vector.json')
        need(a.input.is_file(),'input must be a local regular file')
        raw=read_svg(a.input,a.width,a.height)
        # Exclusive creation; validation completes before writing any bytes.
        with a.output.open('xb') as out:out.write(raw)
        print(json.dumps({'output':str(a.output),'width':a.width,'height':a.height,'bytes':len(raw)}))
    except (ValueError,OSError,UnicodeError,ET.ParseError) as e:
        print(f'import-svg: {e}',file=sys.stderr);return 1
    return 0


if __name__=='__main__':
    raise SystemExit(main())
