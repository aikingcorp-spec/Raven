#!/usr/bin/env python3
"""Fetch only the original VNBot landing components that this independent example renders."""
import urllib.request as u, pathlib, concurrent.futures, sys
root=pathlib.Path(__file__).resolve().parent
ref='9d274e386b3db39f7b5e1714c4ed78283c10cdc2'
base=f'https://raw.githubusercontent.com/aikingcorp-spec/VNBot/{ref}/'
bot='apps/www/public/landing/'
comp='apps/www/landing-v2/'
assets={'licenses/VNBot-AGPL.txt':'LICENSE','licenses/VNBot-NOTICE.txt':'NOTICE','licenses/VNBot-Apache.txt':'LICENSE-APACHE','licenses/BVP-OFL.txt':bot+'fonts/OFL.txt'}
for x in ['product-showcase.mjs','html.mjs','icons.mjs','styles.css']:
 assets['src/'+comp+x]=comp+x
for f in ['Regular','SemiBold','Bold','ExtraBold']: assets[f'web/fonts/bvp-{f}.woff2']=bot+f'fonts/bvp-{f}.woff2'
for n in ['non','sen','tre','chung','ran','aodai','suong','longden']:
 assets[f'web/img/mascots/{n}/jump-128.webp']=bot+f'img/mascots/{n}/jump-128.webp'
for n in ['non','sen','tre','chung']: assets[f'web/img/mascots/{n}/prop-256.webp']=bot+f'img/mascots/{n}/prop-256.webp'
for m in ['light','dark']:assets['web/img/wordmark-'+m+'.svg']='apps/web/public/brand/vnbot-wordmark-'+m+'.svg'

def fetch(kv):
 import hashlib,os,tempfile
 dst,src=kv;p=root/dst;p.parent.mkdir(exist_ok=True,parents=True)
 expected=manifest[src]
 if p.exists():
  if hashlib.sha256(p.read_bytes()).hexdigest()!=expected:
   raise RuntimeError(f'Unexpected modified local file: {p}; move it aside before a clean fetch.')
  return src
 data=u.urlopen(base+src,timeout=60).read()
 if hashlib.sha256(data).hexdigest()!=expected:
  raise RuntimeError(f'Integrity mismatch for {src}; no file installed')
 with tempfile.NamedTemporaryFile(dir=p.parent,delete=False) as tmp:
  tmp.write(data)
 os.replace(tmp.name,p)
 return src
if __name__=='__main__':
 import json,shutil
 manifest=json.loads((root/'source-digests.json').read_text())
 assert set(manifest)==set(assets.values())
 dest=root/'src/apps/web';dest.mkdir(exist_ok=True,parents=True)
 for name in ['package.json','package-lock.json']:
  source=root/'renderer-deps'/name;output=dest/name
  if output.exists() and output.read_bytes()!=source.read_bytes():raise SystemExit(f'Unexpected modified {output}')
  shutil.copyfile(source,output)
 with concurrent.futures.ThreadPoolExecutor(8) as e:
  for x in e.map(fetch,assets.items()):print(x)
