// Independent local libav decoder accounting for sparse native edit tests.
// Only calls from Raven's own object are wrapped. Encoder output is not a decoder count.
#include <cstdio>
#include <cstdlib>
extern "C" {
#include <libavcodec/avcodec.h>
}
using U=unsigned long long;
static U audio_frames=0, audio_samples=0, video_frames=0;
extern "C" int __real_avcodec_receive_frame(AVCodecContext*,AVFrame*);
extern "C" int __wrap_avcodec_receive_frame(AVCodecContext*c,AVFrame*f){
 int r=__real_avcodec_receive_frame(c,f);
 if(r==0 && c && f){
  if(c->codec_type==AVMEDIA_TYPE_AUDIO){++audio_frames;audio_samples+=f->nb_samples;}
  if(c->codec_type==AVMEDIA_TYPE_VIDEO){++video_frames;}
 }
 return r;
}
struct End{
 ~End(){const char* path=std::getenv("RAVEN_BLOCK_ACCOUNT");if(!path)return;FILE* f=std::fopen(path,"wx");if(!f)return;
 U peak=0; if(FILE* proc=std::fopen("/proc/self/status","r")) {char line[256];while(std::fgets(line,sizeof(line),proc)){ if(std::sscanf(line,"VmHWM: %llu kB",&peak)==1)break;}std::fclose(proc);}
 std::fprintf(f,"{\"actual_decoded_AAC_frames\":%llu,\"actual_decoded_AAC_samples_per_channel\":%llu,\"actual_decoded_video_frames\":%llu,\"raven_kernel_VmHWM_KiB\":%llu}\n",audio_frames,audio_samples,video_frames,peak);std::fclose(f);}
};static End end;
