#!/usr/bin/env python3
"""Export a compact, local, hash-verified timeline visual-review ZIP (no source video).

The returned decision JSON still binds the original index SHA-256. Excludes native
diagnostics, unneeded PPMs, source video, target clips and any unrelated files.
"""
from pathlib import Path
import argparse
import hashlib
import json
import importlib.util
import sys
import zipfile


def hash_bytes(data):return hashlib.sha256(data).hexdigest()


def main():
    q=argparse.ArgumentParser(description=__doc__);q.add_argument('index',type=Path)
    q.add_argument('new_zip',type=Path);q.add_argument('--max-groups',type=int,default=None,
                   help='Optional fixed visual review budget; omitted groups are marked uncertain, never no-edit.')
    a=q.parse_args()
    idx=a.index.resolve(strict=True);base=idx.parent
    buf=idx.read_bytes();j=json.loads(buf)
    if len(buf)>2<<20 or j.get('schema') not in ('raven.timeline-evidence/v1','raven.timeline-evidence/v2') or not 0<=len(j['groups'])<=128:
        raise ValueError('invalid bounded timeline index')
    if a.new_zip.exists() or a.new_zip.is_symlink():raise ValueError('output ZIP already exists')
    # Use index.json bytes *exactly* to preserve the original review binding.
    files={'index.json':buf}
    common=base/'REVIEW.txt';tmp=base/'decisions-template.json'
    for p in [common,tmp]:
        if p.is_symlink() or not p.is_file() or p.stat().st_size>2<<20:raise ValueError('review pack missing/potentially foreign template')
        files[p.name]=p.read_bytes()
    td=json.loads(files['decisions-template.json'])
    if td.get('schema')!='raven.timeline-decisions/v1' or td.get('index_sha256')!=hash_bytes(buf):raise ValueError('stale decision template')
    if len(td['groups'])!=len(j['groups']) or {x['group'] for x in td['groups']}!={g['group'] for g in j['groups']}:raise ValueError('inconsistent decision groups')
    ranking=None
    selected={g['group'] for g in j['groups']}
    deferred=set()
    if a.max_groups is not None:
        if not 0<=a.max_groups<=128:raise ValueError('max-groups must be 0..128')
        py=Path(__file__).with_name('timeline-ranking.py')
        spec=importlib.util.spec_from_file_location('rav_rank',py);ranker=importlib.util.module_from_spec(spec);spec.loader.exec_module(ranker)
        ranking=ranker.rank(idx,j);selected={r['group'] for r in ranking[:a.max_groups]}
        deferred={g['group'] for g in j['groups']}-selected
        for r in td['groups']:
            if r['group'] in deferred:r.update(decision='uncertain',keep=[],block=[],
                  observation='Deferred by the explicit visual-review budget; no pixels inspected and no conclusion about this candidate.')
        files['decisions-template.json']=(json.dumps(td,indent=2)+'\n').encode()
        files['REVIEW.txt']+=('\nBudgeted packet: review ONLY pictured groups '+', '.join(sorted(selected))
             +'. Keep deferred rows uncertain until you receive and inspect their proofs: '+', '.join(sorted(deferred))+'.\n').encode()
    for g in j['groups']:
        if g['group'] not in selected:continue
        for f in [g,*g.get('additional_pictures',[])]:

            name=f['picture'];p=Path(name)
            if p.name!=name or p.suffix!='.png' or name in files:raise ValueError('invalid or repeated proof image path')
            path=base/p
            if path.is_symlink() or not path.is_file() or path.stat().st_size>8<<20:raise ValueError('missing/foreign/unbounded proof image')
            b=path.read_bytes()
            if not b.startswith(b'\x89PNG\r\n\x1a\n') or hash_bytes(b)!=f['picture_sha256']:raise ValueError('proof image changed since scan')
            files[name]=b
    if len(files)>196 or sum(map(len,files.values()))>160<<20:raise ValueError('visual review pack exceeds limit; split or scan smaller')
    md={'schema':'raven.timeline-visual-pack/v1','source_sha256':j['source_sha256'],'index_sha256':hash_bytes(buf),
        'groups':len(j['groups']),'pictured_groups':sorted(selected),'deferred_groups':sorted(deferred),'review_ranking':ranking,
        'picture_count':sum(k.endswith('.png') for k in files),
        'files':{name:{'sha256':hash_bytes(b),'bytes':len(b)} for name,b in sorted(files.items())},
        'scope':'Local visual proof only; original video and fit reports excluded. Pictured frames are derived from source content and may still be private.'}
    files['manifest.json']=(json.dumps(md,indent=2)+'\n').encode()
    created=False
    try:
        with a.new_zip.open('xb') as dst:
            created=True
            with zipfile.ZipFile(dst,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
                for k,b in sorted(files.items()):
                    info=zipfile.ZipInfo(k);info.compress_type=zipfile.ZIP_DEFLATED
                    info.external_attr=0o644<<16;z.writestr(info,b)
    except BaseException:
        if created:a.new_zip.unlink(missing_ok=True)
        raise
    print(json.dumps({'groups':len(j['groups']),'images':md['picture_count'],'zip_bytes':a.new_zip.stat().st_size,
                      'zip_sha256':hash_bytes(a.new_zip.read_bytes())}))
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,TypeError,KeyError,zipfile.BadZipFile) as e:sys.exit(f'timeline-pack: {e}')
