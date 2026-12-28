// Native editorial cut inspector, intentionally independent implementation.
// Reference (concept, not copied source): HeyGen HyperFrames measure/cuts.ts
// https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/measure/cuts.ts
// Uses Raven's Media decoder: include after struct Media, at global scope.
#pragma once
#include "native_media.hpp"
#include "new_output.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <climits>
#include <iterator>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <vector>
#include <json.hpp>
extern "C" {
#include <libavutil/pixdesc.h>
}

namespace ravinspect {
using J = nlohmann::json;
constexpr int sw = 32, sh = 18, cells = sw * sh;
constexpr int max_source_frames = 1000000, max_report_events = 20000;
using Sig = std::array<std::array<unsigned char,3>,cells>;
struct Delta { double score=0, coverage=0; };
// Internal sampling view. Native YUV and common packed/planar RGB, including
// 9–16 bit integer planes. Uses FFmpeg's component descriptors (not guessed strides).
struct Pixels {
  const AVFrame* f;
  const AVPixFmtDescriptor* d;
  bool rgb, big, quick420;
  explicit Pixels(const AVFrame* frame):f(frame),d(av_pix_fmt_desc_get(AVPixelFormat(frame->format))) {
    if(!d || (d->flags&(AV_PIX_FMT_FLAG_HWACCEL|AV_PIX_FMT_FLAG_BITSTREAM|AV_PIX_FMT_FLAG_PAL|AV_PIX_FMT_FLAG_BAYER|AV_PIX_FMT_FLAG_FLOAT))
       || (d->nb_components!=1&&d->nb_components<3))
      throw std::runtime_error("inspect: unsupported hardware, indexed, bitstream, float, or bayer format");
    rgb=d->flags&AV_PIX_FMT_FLAG_RGB;big=d->flags&AV_PIX_FMT_FLAG_BE;
    quick420=(f->format==AV_PIX_FMT_YUV420P || f->format==AV_PIX_FMT_YUVJ420P);
    for(int c=0;c<std::min(3,int(d->nb_components));++c) {
      const auto& k=d->comp[c];
      if(k.depth<8 || k.depth>16 || k.shift<0 || k.depth+k.shift>16 || k.step<=0 ||
         k.offset<0 || k.plane<0 || k.plane>=4 || !f->data[k.plane])
        throw std::runtime_error("inspect: unsupported component packing");
    }
  }
  uint8_t component(int c,int x,int y) const {
    const auto& v=d->comp[c];
    if(!rgb && c!=0){x>>=d->log2_chroma_w;y>>=d->log2_chroma_h;}
    const auto* row=f->data[v.plane]+ptrdiff_t(y)*f->linesize[v.plane];
    const auto* q=row+ptrdiff_t(x)*v.step+v.offset;
    unsigned val=q[0];
    if(v.depth+v.shift>8)val=big?(unsigned(q[0])<<8|q[1]):(unsigned(q[1])<<8|q[0]);
    return uint8_t(((val>>v.shift)&((1u<<v.depth)-1))>>(v.depth-8));
  }
  static uint8_t byte(double v){return uint8_t(std::clamp(std::lround(v),0L,255L));}
  std::array<uint8_t,3> yuv(int x,int y) const {
    if(quick420) return {f->data[0][ptrdiff_t(y)*f->linesize[0]+x],
        f->data[1][ptrdiff_t(y/2)*f->linesize[1]+x/2],
        f->data[2][ptrdiff_t(y/2)*f->linesize[2]+x/2]};
    if(d->nb_components==1)return {component(0,x,y),128,128};
    if(!rgb)return {component(0,x,y),component(1,x,y),component(2,x,y)};
    double r=component(0,x,y),g=component(1,x,y),b=component(2,x,y),v=.2126*r+.7152*g+.0722*b;
    return {byte(v),byte(128+(b-v)/1.8556),byte(128+(r-v)/1.5748)};
  }
};
// Four taps per cell keep full-frame colour cuts visible without converting full raster planes.
inline Sig signature(const Pixels& p) {
  const auto* f=p.f; Sig s{};
  for(int gy=0;gy<sh;++gy)for(int gx=0;gx<sw;++gx) {
    std::array<unsigned,3> sum{};
    for(int yy:{1,3})for(int xx:{1,3}){
      int x=int(int64_t(4*gx+xx)*f->width/(4*sw)),y=int(int64_t(4*gy+yy)*f->height/(4*sh));
      auto value=p.yuv(x,y);for(int c=0;c<3;++c)sum[c]+=value[c];
    }
    for(int c=0;c<3;++c)s[gy*sw+gx][c]=uint8_t((sum[c]+2)/4);
  }
  return s;
}
inline Delta distance(const Sig& a,const Sig& b) {
  double total=0; int changed=0;
  for(int i=0;i<cells;++i) {
    const auto &u=a[i],&v=b[i];
    double d=std::abs(u[0]-v[0])+.45*(std::abs(u[1]-v[1])+std::abs(u[2]-v[2]));
    total+=d; changed+=d>=14.;
  }
  return {total/cells,double(changed)/cells};
}
// A near-white or near-black flash on a high/low-key design can change relatively
// few cells by 14 units. A flat extreme frame plus return-to-previous is stronger
// evidence for a transient than the hard-cut coverage gate in that special case.
inline bool flat_extreme(const Sig& s){
  double a=0,b=0;for(const auto& pixel:s){double y=pixel[0];a+=y;b+=y*y;}
  a/=cells;return (a<=22. || a>=230.)&&(b/cells-a*a<=10.);
}
// Luma correlation removes a global exposure ramp (same geometry, different brightness).
// A colour-only or very flat cut has no texture to corroborate and is never suppressed here.
inline bool same_exposed_layout(const Sig& a,const Sig& b,double threshold=.88) {
  double ax=0,bx=0,aa=0,bb=0,ab=0;
  for(int i=0;i<cells;++i){double x=a[i][0],y=b[i][0];ax+=x;bx+=y;aa+=x*x;bb+=y*y;ab+=x*y;}
  const double va=aa-ax*ax/cells,vb=bb-bx*bx/cells;
  if(va<cells*16. || vb<cells*16.) return false;
  const double corr=(ab-ax*bx/cells)/std::sqrt(va*vb);
  return corr>threshold;
}
// Robust brightness-shift estimate ignores sparse moving labels whilst tracking a camera pan.
inline std::pair<double,double> light_shift(const Sig& a,const Sig& b) {
  std::array<int,cells> ds{};for(int n=0;n<cells;++n)ds[n]=int(b[n][0])-a[n][0];
  std::nth_element(ds.begin(),ds.begin()+cells/2,ds.end());int shift=ds[cells/2];
  for(int &v:ds)v=std::abs(v-shift);
  std::nth_element(ds.begin(),ds.begin()+cells*7/10,ds.end());return {shift,ds[cells*7/10]};
}
inline bool widespread(const Sig& a,const Sig& b) {
  std::array<int,8> bins{};
  for(int i=0;i<cells;++i) {
    auto &x=a[i],&y=b[i];
    const double d=std::abs(x[0]-y[0])+.45*(std::abs(x[1]-y[1])+std::abs(x[2]-y[2]));
    if(d>=10.)++bins[(i/sw >= sh/2 ? 4:0)+(i%sw)/(sw/4)];
  }
  return std::count_if(bins.begin(),bins.end(),[](int n){return n>=4;})>=5;
}
struct Sample {int i; Sig sig; Delta d;};
struct Timeline {
  // Keep the symmetric noise window plus a small transient-return window. RAM does not grow with frames.
  std::deque<Sample> ring;
  int next=1,last=-1;
  J cuts=J::array(),non=J::array(); double rate;
  explicit Timeline(double fps):rate(fps){}
  const Sample& at(int n) const {return ring.at(size_t(n-ring.front().i));}
  static double r3(double n){return std::round(n*1000.)/1000.;}
  J event(int i,const Delta& d,const char* kind) const {
    return {{"frame",i},{"time_s",i/rate},{"kind",kind},{"delta_yuv",r3(d.score)},{"changed_fraction",r3(d.coverage)}};
  }
  void evaluate(int i) {
    const Delta d=at(i).d;
    const bool cut_size=d.score>=8.0 && (d.coverage>=.20 ||
      (d.coverage>=.09 && widespread(at(i-1).sig,at(i).sig)));
    const bool possible_flash=d.score>=4.0 &&
      (flat_extreme(at(i).sig)||flat_extreme(at(i-1).sig));
    if(!cut_size && !possible_flash) return;
    std::vector<double> env;
    for(int k=std::max(1,i-7);k<=std::min(last,i+7);++k)
      if(k!=i) env.push_back(at(k).d.score);
    std::sort(env.begin(),env.end());
    const double floor=env.empty()?0.:env[env.size()/2];
    if(d.score<(cut_size?3.1:3.5)*floor+(cut_size?4.:2.)) return;
    // If the source returns after a brief excursion, keep evidence of both edges,
    // but do not manufacture two editorial scenes. A true short cutaway is ambiguous.
    for(int dur=1;dur<=3;++dur) {
      const int partner=i+dur;
      if(partner<=last && at(partner).d.score>=d.score*.50 &&
          distance(at(i-1).sig,at(partner).sig).score<=std::max(3.,d.score*.16)) {
        auto e=event(i,d,"transient_return"); e["return_frame"]=partner;
        non.push_back(std::move(e)); return;
      }
    }
    for(int dur=1;dur<=3;++dur) {
      const int start=i-dur;
      if(start>=1 && at(start).d.score>=d.score*.50 &&
          distance(at(start-1).sig,at(i).sig).score<=std::max(3.,d.score*.16)) return;
    }
    if(!cut_size) return;
    if(!cuts.empty()) {
      const auto& prev=cuts.back();
      if(i-prev.at("frame").get<int>()<=3 && prev.at("delta_yuv").get<double>()>d.score*2.5 &&
         same_exposed_layout(at(i-1).sig,at(i).sig)) {
        non.push_back(event(i,d,"post_cut_exposure"));return;
      }
    }
    // A brief unipolar illumination pulse changes brightness while preserving edges.
    // A genuine switch between differently arranged layouts must not be rejected simply
    // because its background palette is similar.
    if(same_exposed_layout(at(i-1).sig,at(i).sig,.92)) {
      auto [shift,resid]=light_shift(at(i-1).sig,at(i).sig);
      if(std::abs(shift)>=4. && resid<=std::max(3.,std::abs(shift)*.42)) {
        for(int k=i+1;k<=std::min(last,i+5);++k) {
          if(!same_exposed_layout(at(k-1).sig,at(k).sig,.82))break;
          auto [remaining,texture]=light_shift(at(i-1).sig,at(k).sig);
          if(std::abs(remaining)<=std::max(2.,std::abs(shift)*.24) &&
             texture<=std::max(4.,std::abs(shift)*.45)){
            auto e=event(i,d,"exposure_ramp");e["return_frame"]=k;
            non.push_back(std::move(e));return;
          }
        }
      }
    }
    // Sustained motion often contains a noisy peak, not a hard edit. Compare the
    // two sides to each other: a true boundary persists beyond its first frame.
    if(i>=2 && i+1<=last) {
      const double side=distance(at(i-2).sig,at(i+1).sig).score;
      if(side<d.score*.45) {non.push_back(event(i,d,"short_motion"));return;}
    }
    cuts.push_back(event(i,d,"hard_cut_candidate"));
  }
  void process(bool eof) {
    while(next<=last&&(eof||last-next>=7)){
      evaluate(next++);
      while(!ring.empty()&&ring.front().i<next-8)ring.pop_front();
    }
  }
  void add(Sig s) {
    const auto d=ring.empty()?Delta{}:distance(ring.back().sig,s);
    ring.push_back({++last,std::move(s),d}); process(false);
  }
};
inline void sample_rgb(const AVFrame* f,std::vector<unsigned char>& canvas,int sheetw,
                       int x0,int y0,int cw,int ch) {
  int w=cw,h=std::max(1,int(int64_t(cw)*f->height/f->width));
  if(h>ch){h=ch;w=std::max(1,int(int64_t(ch)*f->width/f->height));}
  x0+=(cw-w)/2;y0+=(ch-h)/2;
  Pixels pixels(f);
  bool full=pixels.rgb || f->color_range==AVCOL_RANGE_JPEG;
  bool bt709=pixels.rgb || f->colorspace==AVCOL_SPC_BT709;
  bool bt2020=f->colorspace==AVCOL_SPC_BT2020_NCL;
  auto chan=[](double v){return static_cast<unsigned char>(std::clamp(std::lround(v),0L,255L));};
  for(int y=0;y<h;++y)for(int x=0;x<w;++x) {
    int sx=int((2LL*x+1)*f->width/(2*w)), sy=int((2LL*y+1)*f->height/(2*h));
    auto source=pixels.yuv(sx,sy);
    double yy=source[0],cb=source[1]-128.,cr=source[2]-128.;
    if(!full){yy=(yy-16.)*255./219.;cb*=255./224.;cr*=255./224.;}
    const double kr=bt2020?.2627:bt709?.2126:.299,kb=bt2020?.0593:bt709?.0722:.114,kg=1.-kr-kb;
    auto p=&canvas[(size_t(y+y0)*sheetw+x+x0)*3];
    p[0]=chan(yy+(2.-2.*kr)*cr);p[2]=chan(yy+(2.-2.*kb)*cb);
    p[1]=chan(yy-kb*(2.-2.*kb)*cb/kg-kr*(2.-2.*kr)*cr/kg);
  }
}
inline J inspect_file(const std::string& source,const std::string& contact_dir={}) {
  Media m;m.open(source.c_str());const double rate=av_q2d(m.fps);Timeline t(rate);
  std::vector<int64_t> pts;int64_t last_duration=0;bool hdr=false;
  std::string format;const double tick=av_q2d(m.v->time_base);
  m.run([&](AVFrame* f,int){
    if(pts.size()>=max_source_frames)throw std::runtime_error("inspect: 1,000,000-frame cap reached; split into shorter excerpts");
    if(t.cuts.size()+t.non.size()>max_report_events)throw std::runtime_error("inspect: more than 20,000 events; split into shorter excerpts");
    if(!pts.empty()&&f->best_effort_timestamp<=pts.back())throw std::runtime_error("inspect: repeated or nonmonotonic frame timestamps");
    if(f->width!=m.v->codecpar->width||f->height!=m.v->codecpar->height)throw std::runtime_error("inspect: changing frame dimensions unsupported");
    pts.push_back(f->best_effort_timestamp);last_duration=f->duration;
    Pixels v(f);if(format.empty())format=v.d->name;
    hdr|=f->color_trc==AVCOL_TRC_SMPTE2084||f->color_trc==AVCOL_TRC_ARIB_STD_B67;
    t.add(signature(v));
  },INT_MAX,false);t.process(true);
  auto seconds=[&](int n){return double((static_cast<long double>(pts.at(size_t(n)))-pts.front())*tick);};
  const double final_duration=last_duration>0?last_duration*tick:(pts.size()>1?seconds(m.count-1)-seconds(m.count-2):1./rate);
  const double duration=seconds(m.count-1)+final_duration;
  bool irregular=false;
  for(int i=2;i<m.count;++i)if(pts[i]-pts[i-1]!=pts[1]-pts[0]){irregular=true;break;}
  for(J* es:{&t.cuts,&t.non})for(auto& e:*es){
    e["time_s"]=seconds(e.at("frame").get<int>());
    if(e.contains("return_frame"))e["return_time_s"]=seconds(e["return_frame"].get<int>());
  }
  std::vector<int> edges{0};
  for(const auto& c:t.cuts) edges.push_back(c.at("frame").get<int>());
  edges.push_back(m.count);
  J shots=J::array(),contacts=J::array();
  std::vector<std::pair<int,int>> unstable;
  for(const auto& n:t.non) {
    int i=n.at("frame").get<int>();
    unstable.emplace_back(i,n.value("return_frame",i+1)); // return frame itself is stable
  }
  auto stable_center=[&](int a,int b){
    int n=a+(b-a)/2;
    auto it=std::upper_bound(unstable.begin(),unstable.end(),std::pair<int,int>{n,INT_MAX});
    if(it!=unstable.begin()){
      auto [lo,hi]=*std::prev(it);
      if(lo<=n && n<hi){if(hi<b)return hi; if(lo>a)return lo-1;}
    }
    return n;
  };
  for(size_t i=1;i<edges.size();++i){
    int a=edges[i-1],b=edges[i];
    shots.push_back({{"start_frame",a},{"end_exclusive",b},{"start_s",seconds(a)},{"end_s",b<m.count?seconds(b):duration},{"representative_frame",stable_center(a,b)}});
  }
  const int count=std::min(12,int(shots.size())), cols=std::min(3,count);
  constexpr int cw=224,ch=126;
  std::vector<int> picks;
  for(int i=0;i<count;++i){
    int s=count==1?0:int(int64_t(i)*(shots.size()-1)/(count-1));
    auto n=shots[s].at("representative_frame").get<int>();picks.push_back(n);
    contacts.push_back({{"shot",s},{"frame",n},{"time_s",seconds(n)},{"row",i/cols},{"col",i%cols}});
  }
  J result={{"schema","rav.inspect.v1"},{"fps",{{"num",m.fps.num},{"den",m.fps.den}}},
    {"frames",m.count},{"width",m.v->codecpar->width},{"height",m.v->codecpar->height},
    {"duration_s",duration},{"pixel_format",format},{"clock",{{"basis","decoded_video_pts_relative_to_first_frame"},{"time_base_num",m.v->time_base.num},{"time_base_den",m.v->time_base.den},{"first_pts",pts.front()},{"nominal_fps_only",true},{"non_uniform_intervals",irregular}}},{"cuts",std::move(t.cuts)},{"non_cuts",std::move(t.non)},
    {"shots",std::move(shots)},{"contacts",std::move(contacts)},
    {"warnings",J::array({"Heuristic hard boundaries only; gradients, dissolves and tiny overlay changes may not be editorial cuts. Returning cutaways of up to three frames are ambiguous."})}};
  auto sar=m.sample_aspect();
  result["geometry"]={{"basis","coded_pixels"},{"sample_aspect_num",sar.num},{"sample_aspect_den",sar.den},
      {"display_transform_identity",m.identity_display()},{"contact_transform_applied",false}};
  if(!m.identity_display()||sar.num!=sar.den)
    result["warnings"].push_back("Coded-pixel coordinates and contact sheet do not apply the source display rotation/mirroring or non-square sample aspect.");
  if(hdr) result["warnings"].push_back("HDR code values analyzed; contact preview is not tone-mapped or color-managed.");
  if(last_duration<=0) result["warnings"].push_back("Final frame duration estimated; stream did not supply it.");
  if(!contact_dir.empty()){
    auto path=std::filesystem::path(contact_dir)/"contact.ppm";
    if(std::filesystem::exists(path))throw std::runtime_error("contact.ppm already exists");
    std::filesystem::create_directories(contact_dir);
    NewOutput sheet(path);
    const int width=cols*cw,height=((count+cols-1)/cols)*ch;
    std::vector<unsigned char> canvas(size_t(width)*height*3,17);
    Media second;second.open(source.c_str());int pos=0;
    second.run([&](AVFrame* f,int i){
      if(i>=m.count || f->best_effort_timestamp!=pts[i])throw std::runtime_error("source timestamps changed during contact extraction");
      if(pos<count&&i==picks[pos]){sample_rgb(f,canvas,width,(pos%cols)*cw,(pos/cols)*ch,cw,ch);++pos;}
    },INT_MAX,false);
    if(pos!=count || second.count!=m.count)throw std::runtime_error("source changed during contact extraction");
    std::ofstream out(sheet.path(),std::ios::binary);out<<"P6\n"<<width<<" "<<height<<"\n255\n";
    out.write(reinterpret_cast<const char*>(canvas.data()),std::streamsize(canvas.size()));out.close();
    if(!out)throw std::runtime_error("could not write contact sheet");
    sheet.publish();
    result["sheet"]={{"file","contact.ppm"},{"width",width},{"height",height},{"cell_width",cw},{"cell_height",ch}};
  }
  return result;
}
} // namespace ravinspect
