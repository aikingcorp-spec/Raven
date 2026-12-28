// Meter only calls made by Raven's own linked object, not recursive libav calls.
// nanoseconds are inclusive wall time in a call, not total FFmpeg worker CPU.
#include <chrono>
#include <cinttypes>
#include <cstdio>
#include <cstdlib>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
}
using Clock=std::chrono::steady_clock;using U=uint64_t;
struct Sample {
 U calls=0, ok=0, units=0, ns=0;
 template<class F> int count(F fn){calls++;auto t=Clock::now();int r=fn();ns+=std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-t).count();if(r>=0)ok++;return r;}
};
static Sample rx_frame, tx_packet, rx_packet, tx_frame, demux, mux, open_codec, open_file, lookup_streams, header, trailer;
struct Flush{
 ~Flush(){
 const char* path=std::getenv("RAVEN_QA_AV_METER_FILE");if(!path)return;FILE* f=std::fopen(path,"wx");if(!f)return;
 auto item=[&](const char* n,const Sample& s,bool last=false){std::fprintf(f,"\"%s\":{\"calls\":%" PRIu64 ",\"ok\":%" PRIu64 ",\"units\":%" PRIu64 ",\"elapsed_ns\":%" PRIu64 "}%s",n,s.calls,s.ok,s.units,s.ns,last?"":",");};
 std::fputs("{",f);item("decode_receive_frame",rx_frame);item("decode_send_packet",tx_packet);
 item("encode_receive_packet",rx_packet);item("encode_send_frame",tx_frame);
 item("demux_read_frame",demux);item("mux_write_frame",mux);item("codec_open",open_codec);item("input_open",open_file);
 item("stream_discovery",lookup_streams);item("mux_header",header);item("mux_trailer",trailer,true);
 std::fputs("}\n",f);std::fclose(f);
 }};static Flush flush;
extern "C" int __real_avcodec_receive_frame(AVCodecContext*, AVFrame*);
extern "C" int __wrap_avcodec_receive_frame(AVCodecContext*c,AVFrame*f){int r=rx_frame.count([&]{return __real_avcodec_receive_frame(c,f);});if(r>=0)rx_frame.units+=U(f->width)*f->height;return r;}
extern "C" int __real_avcodec_send_packet(AVCodecContext*,const AVPacket*);
extern "C" int __wrap_avcodec_send_packet(AVCodecContext*c,const AVPacket*p){int r=tx_packet.count([&]{return __real_avcodec_send_packet(c,p);});if(r>=0&&p)tx_packet.units+=p->size;return r;}
extern "C" int __real_avcodec_receive_packet(AVCodecContext*,AVPacket*);
extern "C" int __wrap_avcodec_receive_packet(AVCodecContext*c,AVPacket*p){int r=rx_packet.count([&]{return __real_avcodec_receive_packet(c,p);});if(r>=0)rx_packet.units+=p->size;return r;}
extern "C" int __real_avcodec_send_frame(AVCodecContext*,const AVFrame*);
extern "C" int __wrap_avcodec_send_frame(AVCodecContext*c,const AVFrame*f){int r=tx_frame.count([&]{return __real_avcodec_send_frame(c,f);});if(r>=0&&f)tx_frame.units+=U(f->width)*f->height;return r;}
extern "C" int __real_av_read_frame(AVFormatContext*,AVPacket*);
extern "C" int __wrap_av_read_frame(AVFormatContext*c,AVPacket*p){int r=demux.count([&]{return __real_av_read_frame(c,p);});if(r>=0)demux.units+=p->size;return r;}
extern "C" int __real_av_interleaved_write_frame(AVFormatContext*,AVPacket*);
extern "C" int __wrap_av_interleaved_write_frame(AVFormatContext*c,AVPacket*p){U sz=p?p->size:0;int r=mux.count([&]{return __real_av_interleaved_write_frame(c,p);});if(r>=0)mux.units+=sz;return r;}
extern "C" int __real_avcodec_open2(AVCodecContext*,const AVCodec*,AVDictionary**);
extern "C" int __wrap_avcodec_open2(AVCodecContext*c,const AVCodec*s,AVDictionary**o){return open_codec.count([&]{return __real_avcodec_open2(c,s,o);});}
extern "C" int __real_avformat_open_input(AVFormatContext**,const char*,const AVInputFormat*,AVDictionary**);
extern "C" int __wrap_avformat_open_input(AVFormatContext**c,const char*p,const AVInputFormat*f,AVDictionary**o){return open_file.count([&]{return __real_avformat_open_input(c,p,f,o);});}
extern "C" int __real_avformat_find_stream_info(AVFormatContext*,AVDictionary**);
extern "C" int __wrap_avformat_find_stream_info(AVFormatContext*c,AVDictionary**o){return lookup_streams.count([&]{return __real_avformat_find_stream_info(c,o);});}
extern "C" int __real_avformat_write_header(AVFormatContext*,AVDictionary**);
extern "C" int __wrap_avformat_write_header(AVFormatContext*c,AVDictionary**o){return header.count([&]{return __real_avformat_write_header(c,o);});}
extern "C" int __real_av_write_trailer(AVFormatContext*);
extern "C" int __wrap_av_write_trailer(AVFormatContext*c){return trailer.count([&]{return __real_av_write_trailer(c);});}
