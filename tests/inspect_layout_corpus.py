#!/usr/bin/env python3
"""Generate the six original local motion-graphics clips used in the layout comparison.
Usage: python3 tests/inspect_layout_corpus.py /tmp/new-raven-layout
Requires Pillow, DejaVu Sans and ffmpeg/libx264. No footage, internet or music.
The later three seeds/layout-family mapping were withheld until the v5 header was frozen;
re-running them now is a regression, not a new blind test. Names 'natural-*' are legacy
file IDs; these are procedural layouts, not camera footage.
"""
import re,math,random,subprocess,sys,json,hashlib
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
W,H=480,270
out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=False)
samples=[('calibrate',337),('calibrate',441),('calibrate',113),('holdout',819),('holdout',1013),('holdout',3517)]
summary=[]
for split,seed in samples:
    rng=random.Random(seed);font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',13)
    breaks=[rng.randint(32,45),rng.randint(74,88),rng.randint(123,138),rng.randint(161,177)]
    pulses=[rng.randint(13,22),rng.randint(99,112),rng.randint(145,153)];fid='natural-'+str(seed);p=out/f'{fid}.mp4'
    # Different authoring primitive families across development and sealed split.
    # One true cut intentionally keeps an identical background/palette and changes layout/text.
    scenes=[]
    for shot in range(5):
        mode=shot if split=='calibrate' else (shot+2)%5
        local=random.Random(rng.randrange(10**7)); bright=shot in (0,1,2,4)
        bg=(228,232,235) if bright else (48,55,70); im=Image.new('RGB',(W+12,H+8),bg); d=ImageDraw.Draw(im)
        for i in range(16):
            xx=local.randrange(-50,W);yy=local.randrange(-10,H);rr=local.randrange(4,52);c=(local.randrange(195,216),local.randrange(203,222),local.randrange(210,229)) if bright else (local.randrange(62,93),local.randrange(62,93),local.randrange(68,109))
            if mode in (0,2): d.line((xx,yy,xx+rr,yy-rr),fill=c,width=3)
            elif mode==1: d.ellipse((xx,yy,xx+rr,yy+rr),outline=c,width=3)
            elif mode==3: d.polygon((xx,yy,xx+rr,yy+10,xx-20,yy+rr),fill=c)
            else:d.rectangle((xx,yy,xx+rr,yy+rr//2),outline=c,width=2)
        # Localized map pins/sheet labels keep scene structurally distinct, not necessarily high-coverage.
        for j in range(4):
            xx,yy=local.randrange(12,W-100),local.randrange(10,H-32)
            text=local.choice(['Northern route','Atlas hub','Image study','Night shift','Pipeline','Archive','Gate house'])
            col=(31,56,84) if bright else (204,224,229)
            d.text((xx,yy),text,font=font,fill=col)
            d.line((xx,yy+17,xx+local.randint(32,91),yy+17),fill=(53,138,141),width=3)
        scenes.append(im)
    proc=subprocess.Popen(['ffmpeg','-v','error','-nostdin','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','24','-i','-','-frames:v','203','-c:v','libx264','-crf','19','-preset','veryfast','-threads','1','-pix_fmt','yuv420p',str(p)],stdin=subprocess.PIPE)
    for n in range(203):
        scene=sum(n>=b for b in breaks); x0=int(4+3*math.sin(n*.051));y0=int(3+2*math.cos(n*.041))
        im=scenes[scene].crop((x0,y0,x0+W,y0+H));d=ImageDraw.Draw(im)
        if 52<=n<61: d.rounded_rectangle((22,184,166,216),6,fill=(47,63,82)); d.text((30,192),'New task',font=font,fill='white')
        # Last dark cut is hidden under a short, strong brightness ramp on its destination.
        level=0.0
        if breaks[2]<=n<breaks[2]+5:level=[.62,.42,.24,.10,.03][n-breaks[2]]
        for start,weights in zip(pulses,[[.25,.19,.12,.06],[.13,.29,.25,.18,.11,.04],[.85]]):
            if start<=n<start+len(weights):level=max(level,weights[n-start])
        if level:im=Image.blend(im,Image.new('RGB',(W,H),'white'),level)
        proc.stdin.write(im.tobytes())
    proc.stdin.close();assert proc.wait()==0
    summary.append(dict(id=fid,split=split,hard=breaks,pulses=pulses,sha256=hashlib.sha256(p.read_bytes()).hexdigest()))
(out/'labels.json').write_text(json.dumps(summary,indent=2))
