// Benchmark-only: write the frames actually accepted by this Raven encoder.
// Link only into a new local benchmark executable, never the installed CLI.
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
extern "C" {
#include <libavcodec/avcodec.h>
}
static FILE* out=nullptr; static int width=0,height=0;
[[noreturn]] static void fail(const char* msg){std::fprintf(stderr,"YUV oracle capture: %s\n",msg); std::exit(82);}
extern "C" int __real_avcodec_send_frame(AVCodecContext*,const AVFrame*);
extern "C" int __wrap_avcodec_send_frame(AVCodecContext*c,const AVFrame*f){
 const int rc=__real_avcodec_send_frame(c,f);
 if(rc<0 || !f) return rc;
 if(!c->codec || std::strcmp(c->codec->name,"libx264") || f->format!=AV_PIX_FMT_YUV420P || f->width%2 || f->height%2)
  fail("expected an 8-bit planar YUV420 x264 encoder");
 if(!out){const char* name=std::getenv("RAVEN_ORACLE_FILE");if(!name || !(out=std::fopen(name,"wbx")))fail("need a new writable oracle filename"); width=f->width;height=f->height;}
 if(f->width!=width || f->height!=height) fail("dimensions changed");
 for(int n=0;n<3;++n){int w=width>>(n!=0), h=height>>(n!=0);if(!f->data[n]) fail("missing video plane");
  for(int y=0;y<h;y++){auto p=f->data[n]+std::ptrdiff_t(y)*f->linesize[n];if(std::fwrite(p,1,w,out)!=size_t(w))fail("failed writing output plane");}}
 return rc;
}
