from PIL import Image, ImageDraw, ImageFont
import math, subprocess, json, os
W,H,FPS=640,360,30
F=os.environ.get('RAVEN_EVAL_FONT','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
B=os.environ.get('RAVEN_EVAL_FONT_BOLD','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
font=lambda sz,b=False: ImageFont.truetype(B if b else F,sz)
out=os.path.join(os.path.dirname(__file__),'raven-eval-reference.mp4')
p=subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pixel_format','rgb24','-video_size',f'{W}x{H}','-framerate',str(FPS),'-i','-','-c:v','libx264','-preset','fast','-crf','16','-pix_fmt','yuv420p',out],stdin=subprocess.PIPE)
for frame in range(180):
    t=frame/FPS
    if frame<60:
        im=Image.new('RGB',(W,H),'#102542'); d=ImageDraw.Draw(im)
        d.text((37,38),'RAVEN / LAB',font=font(16,True),fill='#b6cee6')
        d.text((37,118),'Turn a brief',font=font(33,True),fill='#ffffff')
        d.text((37,158),'into a workflow.',font=font(33,True),fill='#ffffff')
        d.rounded_rectangle((38,240,230,279),radius=9,fill='#27c1b4')
        d.text((51,250),'Start a task',font=font(17,True),fill='#102542')
        a=min(1,t/1.2); x=int(385+85*(1-a)**3)
        d.rounded_rectangle((x,100,x+172,270),12,fill='#f4f8fc')
        for i in range(3):
            d.rounded_rectangle((x+13,129+i*39,x+158,157+i*39),5,fill='#d7e6f4')
        d.rounded_rectangle((x+15,111,x+88,119),4,fill='#27c1b4')
    elif frame<123:
        im=Image.new('RGB',(W,H),'#f0f5fb'); d=ImageDraw.Draw(im)
        d.text((36,37),'02 / RESEARCH',font=font(16,True),fill='#305b91')
        d.text((37,72),'Find the signal.',font=font(30,True),fill='#11243a')
        a=min(1,(t-2)/1.0); y=int(163+45*(1-a)**3)
        d.rounded_rectangle((37,y,602,y+115),10,fill='#ffffff',outline='#b0c5d8',width=2)
        for i,(name,col) in enumerate([('Sources','#286bbd'),('Context','#285e7b'),('Action','#27a695')]):
            x=52+180*i
            d.text((x,y+12),name,font=font(17,True),fill='#11243a')
            d.rectangle((x,y+50,x+140,y+58),fill='#dce8f2')
            d.rectangle((x,y+50,x+int(140*min(1,a+0.11*i)),y+58),fill=col)
            d.text((x,y+76),'verified',font=font(13),fill='#456581')
        if frame==91: im=Image.new('RGB',(W,H),'#ffffff')
    else:
        im=Image.new('RGB',(W,H),'#0e1b2b');d=ImageDraw.Draw(im)
        d.text((35,36),'03 / DELIVER',font=font(16,True),fill='#95bde8')
        d.text((37,94),'Ready to share.',font=font(31,True),fill='#ffffff')
        a=min(1,(t-4.1)/.8); x=int(45 + 36*(1-a)**3)
        d.rounded_rectangle((x,175,x+550,276),12,fill='#f3f8fc')
        d.ellipse((x+18,191,x+60,233),fill='#26b5a2')
        d.text((x+76,194),'Campaign package',font=font(22,True),fill='#11243a')
        d.text((x+76,229),'Research • plan • publish-ready draft',font=font(16),fill='#456581')
    p.stdin.write(im.tobytes())
p.stdin.close()
assert p.wait()==0
print(out)
