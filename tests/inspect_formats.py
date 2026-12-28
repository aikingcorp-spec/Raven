#!/usr/bin/env python3
"""Check that inspector timestamps match ffprobe packet presentation times, not frame/fps.
Requires ffmpeg+ffprobe w/ FFV1; 8/10-bit YUV, packed RGB and grayscale cases are generated fresh.
"""
import argparse,json,subprocess,tempfile
from pathlib import Path
def cmd(x):return subprocess.check_output(x,stderr=subprocess.PIPE)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('rav',type=Path); a=ap.parse_args();rav=str(a.rav.resolve())
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        for pix in ['yuv420p','yuv422p10le','yuv444p','bgr0','gray']:
            infile=root/(pix+'.mkv');out=root/(pix+'.json'); sheets=root/(pix+'-sheet')
            vf="geq=lum='if(lt(N,17),68,187)':cb=118:cr=130,settb=1/3000,setpts='100*(N+floor(N/6))'"
            cmd(['ffmpeg','-v','error','-nostdin','-filter_threads','1','-f','lavfi','-i','nullsrc=s=256x144:r=30','-vf',vf,
                 '-frames:v','36','-fps_mode','vfr','-c:v','ffv1','-threads','1','-pix_fmt',pix,str(infile)])
            src=json.loads(cmd(['ffprobe','-v','error','-select_streams','v','-show_frames','-show_entries',
                'frame=best_effort_timestamp_time,width,height,pix_fmt','-of','json',str(infile)]))['frames']
            cmd([rav,'inspect',str(infile),str(out),str(sheets)])
            r=json.loads(out.read_text()); assert r['pixel_format']==src[0]['pix_fmt'],r['pixel_format']
            assert [q['frame'] for q in r['cuts']]==[17],r['cuts']
            assert r['clock']['non_uniform_intervals'] and r['clock']['basis']=='decoded_video_pts_relative_to_first_frame'
            actual=float(src[17]['best_effort_timestamp_time'])-float(src[0]['best_effort_timestamp_time'])
            assert abs(r['cuts'][0]['time_s']-actual)<1e-6,(actual,r['cuts'])
            assert abs(r['cuts'][0]['time_s']-17/30)>.05,'fixture was not truly variable-rate'
            assert abs(r['shots'][1]['start_s']-actual)<1e-6 and r['frames']==36
            assert (sheets/'contact.ppm').stat().st_size>100000
            print(f'{pix}: decoded PTS cut=17 at {actual:.3f}s; heuristic frame/30 would be 0.567s (wrong)')
if __name__=='__main__':main()
