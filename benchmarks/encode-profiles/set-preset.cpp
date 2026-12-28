// Only the benchmark executable links this adapter. Keep all native frame
// metadata, muxing and encoder flags; change only the libx264 preset in the primary benchmark.
// The separate preview bracket optionally supplies one of four fixed CRF values.
#include <cstdio>
#include <cstdlib>
#include <cstring>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/opt.h>
}
extern "C" int __real_avcodec_open2(AVCodecContext*,const AVCodec*,AVDictionary**);
extern "C" int __wrap_avcodec_open2(AVCodecContext*c,const AVCodec*codec,AVDictionary**opts){
 if(codec && std::strcmp(codec->name,"libx264")==0){
  const char* val=std::getenv("RAVEN_BENCH_X264");
  if(!val) {std::fputs("Missing benchmark x264 preset\n",stderr);std::exit(83);}
  if(std::strcmp(val,"ultrafast") && std::strcmp(val,"veryfast") && std::strcmp(val,"faster") && std::strcmp(val,"medium")){
   std::fputs("Not a measured x264 preset\n",stderr);std::exit(83);}
  const char* crf=std::getenv("RAVEN_BENCH_CRF");
  if(crf){
   if(std::strcmp(crf,"18") && std::strcmp(crf,"24") && std::strcmp(crf,"28") && std::strcmp(crf,"32")){std::fputs("Not a measured CRF\n",stderr);std::exit(83);}
   if(av_opt_set(c->priv_data,"crf",crf,0)<0){std::fputs("Cannot set benchmark CRF\n",stderr);std::exit(83);}
  }
  if(av_opt_set(c->priv_data,"preset",val,0)<0){std::fputs("Benchmark x264 setup failed\n",stderr);std::exit(83);}
 }
 return __real_avcodec_open2(c,codec,opts);
}
