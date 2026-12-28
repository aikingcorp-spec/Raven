// Native editorial cut inspector, intentionally independent implementation.
// Reference (concept, not copied source): HeyGen HyperFrames measure/cuts.ts
// https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/measure/cuts.ts
// Uses the shared native Media decoder with relaxed input rules for inspection only.
#pragma once
#include "utf8_io.hpp"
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
// Coarse spatial structure, resilient to whole-frame exposure changes and subpixel camera drift.
// Compare signed tile luminance and local detail separately after centering; constant-color
// images have no usable structure and are not evidence of correspondence.
struct Layout {
  std::array<double,32> light{},detail{};
};
inline Layout layout(const Sig& s) {
  Layout l{};
  for(int y=0;y<sh;++y)for(int x=0;x<sw;++x){
    int k=(y*4/sh)*8+x*8/sw;
    const auto& p=s[y*sw+x];l.light[k]+=p[0];
    if(x&&y){
      auto q=s[y*sw+x-1],r=s[(y-1)*sw+x];
      l.detail[k]+=std::abs(int(p[0])-q[0])+std::abs(int(p[0])-r[0]);
    }
  }
  for(int gy=0;gy<4;++gy)for(int gx=0;gx<8;++gx){
    int k=gy*8+gx;const int rows=((gy+1)*sh+3)/4-(gy*sh+3)/4; // ceil endpoints
    l.light[k]/=rows*(sw/8);l.detail[k]/=rows*(sw/8);
  }
  return l;
}
inline double correlation(const std::array<double,32>& a,const std::array<double,32>& b) {
  double ax=0,bx=0,aa=0,bb=0,ab=0;for(int i=0;i<32;i++){ax+=a[i];bx+=b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];ab+=a[i]*b[i];}
  double va=aa-ax*ax/32.,vb=bb-bx*bx/32.;
  if(va<32.||vb<32.)return -2.;
  return std::clamp((ab-ax*bx/32.)/std::sqrt(va*vb),-1.,1.);
}

inline bool layout_edit(const Sig& a,const Sig& b,const Delta& d) {
  // A new slide can have the same paper background and very little changed ink.
  // A merely appearing badge normally adds (or removes) ink in one region only.
  int pos=0,neg=0;std::array<unsigned,32> bins{},energy{};
  for(int i=0;i<cells;++i){
    int dy=int(b[i][0])-a[i][0];pos+=std::max(0,dy-5);neg+=std::max(0,-dy-5);
    int tile=((i/sw)*4/sh)*8+(i%sw)*8/sw;
    if(std::abs(dy)>9)++bins[tile];
    energy[tile]+=std::max(0,std::abs(dy)-5);
  }
  if(std::min(pos,neg)<.22*(pos+neg) || pos+neg==0) return false;
  int ntiles=0,rows=0,cols=0;
  for(int j=0;j<32;j++)if(bins[j]>=2){++ntiles;rows|=1<<(j/8);cols|=1<<(j%8);}
  auto pop=[](int n){int k=0;while(n){n&=n-1;++k;}return k;};
  // Do not promote one animated widget merely because compression/noise also touches distant tiles.
  if(ntiles<7||pop(rows)<3||pop(cols)<4||*std::max_element(energy.begin(),energy.end())>(pos+neg)/3.)return false;
  auto l=layout(a),r=layout(b);double light=correlation(l.light,r.light),detail=correlation(l.detail,r.detail);
  return light>=-1 && detail>=-1 && light<.76 && detail<.76 && d.coverage>=.025;
}
struct Sample {int i; Sig sig; Delta d;};
struct Timeline {
  // Keep the symmetric noise window plus a small transient-return window. RAM does not grow with frames.
  std::deque<Sample> ring;
  int next=1,last=-1;
  J cuts=J::array(),non=J::array();
  // Top bounded review signals, not automatic cuts or probabilities.
  std::vector<std::pair<double,J>> review; double rate;
  explicit Timeline(double fps):rate(fps){}
  const Sample& at(int n) const {return ring.at(size_t(n-ring.front().i));}
  static double r3(double n){return std::round(n*1000.)/1000.;}
  J event(int i,const Delta& d,const char* kind) const {
    return {{"frame",i},{"time_s",i/rate},{"kind",kind},{"delta_yuv",r3(d.score)},{"changed_fraction",r3(d.coverage)}};
  }
  void propose_review(int i,const Delta& d,const char* why,double z,double noise,double layout_corr) {
    auto q=event(i,d,why);
    q["local_baseline_yuv"]=r3(noise);q["local_spike_score"]=r3(z);
    if(layout_corr>=-1.)q["tile_layout_correlation"]=r3(layout_corr);
    double priority=std::min(100.,z)+std::min(8.,d.score/10.);
    if(review.size()>=24){
      auto weakest=std::min_element(review.begin(),review.end(),[](const auto& a,const auto& b){return a.first<b.first;});
      if(weakest->first>=priority)return;
      *weakest={priority,std::move(q)};
    }else review.emplace_back(priority,std::move(q));
  }
  void evaluate(int i) {
    const Delta d=at(i).d;
    const bool large=d.score>=8.0 && (d.coverage>=.20 ||
      (d.coverage>=.09 && widespread(at(i-1).sig,at(i).sig)));
    const bool subtle=!large && d.score>=2.5 && d.coverage>=.025 &&
      layout_edit(at(i-1).sig,at(i).sig,d);
    const bool cut_size=large||subtle;
    const bool possible_flash=d.score>=4.0 &&
      (flat_extreme(at(i).sig)||flat_extreme(at(i-1).sig));
    if(!cut_size && !possible_flash) return;
    std::vector<double> env;
    for(int k=std::max(1,i-7);k<=std::min(last,i+7);++k)
      if(k!=i) env.push_back(at(k).d.score);
    std::sort(env.begin(),env.end());
    const double floor=env.empty()?0.:env[env.size()/2];
    // A relative score is useful on busy moving footage where an absolute-ratio gate
    // can miss a cut. It nominates a narrow review window; it never adds an automatic cut.
    std::vector<double> deviations;deviations.reserve(env.size());
    for(auto v:env)deviations.push_back(std::abs(v-floor));
    std::sort(deviations.begin(),deviations.end());
    double mad=deviations.empty()?0.:deviations[deviations.size()/2];
    double z=(d.score-floor)/(1.+1.4826*mad);
    if(d.score<(subtle?3.8:cut_size?3.1:3.5)*floor+(subtle?1.65:cut_size?4.:2.)){
      if(large && z>=3.5 && widespread(at(i-1).sig,at(i).sig)){
        auto l=layout(at(i-1).sig),r=layout(at(i).sig);
        propose_review(i,d,"relative_change_below_cut_gate",z,floor,correlation(l.light,r.light));
      }
      return;
    }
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
    if(!cuts.empty() && i-cuts.back().at("frame").get<int>()<=4) {
      const auto& old=at(i-1).sig;const auto& cur=at(i).sig;
      auto l=layout(old),r=layout(cur);const double detail=correlation(l.detail,r.detail);
      const bool exposure_shape=same_exposed_layout(old,cur,.90) || detail>.91 || (correlation(l.light,r.light)>.90 && detail>.78);
      if(exposure_shape){
        auto [shift,resid]=light_shift(old,cur);
        if(std::abs(shift)>=4 && resid<=std::max(3.,.34*std::abs(shift))){
          non.push_back(event(i,d,"post_cut_exposure"));return;
        }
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
    // Two highly correlated coarse layouts with almost one-way global luminance
    // movement can be the same scene under exposure. Keep the hard candidate, but
    // flag it for the agent's before/after verification rather than asserting truth.
    if(large && d.coverage>.15){
      auto l=layout(at(i-1).sig),r=layout(at(i).sig);
      double lc=correlation(l.light,r.light),tc=correlation(l.detail,r.detail);
      if(lc>.90 && tc>.80){
        unsigned pos=0,neg=0;
        for(int k=0;k<cells;++k){int dy=int(at(i).sig[k][0])-at(i-1).sig[k][0];pos+=std::max(0,dy-4);neg+=std::max(0,-dy-4);}
        if(pos+neg>cells && std::min(pos,neg)<.16*(pos+neg))propose_review(i,d,"hard_candidate_or_exposure",z,floor,lc);
      }
    }
    auto e=event(i,d,"hard_cut_candidate");e["signal"]=subtle?"distributed_layout_change":"global_color_change";cuts.push_back(std::move(e));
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
                       int x0,int y0,int cw,int ch,
                       std::array<int,4> region={0,0,0,0}) {
  if(region[2]==0&&region[3]==0)region={0,0,f->width,f->height};
  if(region[0]<0||region[1]<0||region[2]<=0||region[3]<=0||
     int64_t(region[0])+region[2]>f->width||int64_t(region[1])+region[3]>f->height)
    throw std::runtime_error("preview RGB source region outside coded frame");
  const int rw=region[2],rh=region[3];
  int w=cw,h=std::max(1,int(int64_t(cw)*rh/rw));
  if(h>ch){h=ch;w=std::max(1,int(int64_t(ch)*rw/rh));}
  x0+=(cw-w)/2;y0+=(ch-h)/2;
  Pixels pixels(f);
  bool full=pixels.rgb || f->color_range==AVCOL_RANGE_JPEG;
  bool bt709=pixels.rgb || f->colorspace==AVCOL_SPC_BT709;
  bool bt2020=f->colorspace==AVCOL_SPC_BT2020_NCL;
  auto chan=[](double v){return static_cast<unsigned char>(std::clamp(std::lround(v),0L,255L));};
  for(int y=0;y<h;++y)for(int x=0;x<w;++x) {
    int sx=region[0]+int((2LL*x+1)*rw/(2*w)), sy=region[1]+int((2LL*y+1)*rh/(2*h));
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
  if(t.cuts.size()+t.non.size()>max_report_events)throw std::runtime_error("inspect: more than 20,000 events; split into shorter excerpts");
  auto seconds=[&](int n){return double((static_cast<long double>(pts.at(size_t(n)))-pts.front())*tick);};
  const double final_duration=last_duration>0?last_duration*tick:(pts.size()>1?seconds(m.count-1)-seconds(m.count-2):1./rate);
  const double duration=seconds(m.count-1)+final_duration;
  bool irregular=false;
  for(int i=2;i<m.count;++i)if(uint64_t(pts[i])-uint64_t(pts[i-1])!=uint64_t(pts[1])-uint64_t(pts[0])){irregular=true;break;}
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
    // Choose by elapsed presentation time, *not* by index when a shot is VFR.
    double start=seconds(a),finish=b<m.count?seconds(b):duration;
    const double center=start+(finish-start)*.5;int left=a,right=b;
    while(left<right){int mid=left+(right-left)/2;if(seconds(mid)<=center+1e-12)left=mid+1;else right=mid;}
    int n=std::clamp(left-1,a,b-1);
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
  std::sort(t.review.begin(),t.review.end(),[](const auto& a,const auto& b){
    if(a.first!=b.first)return a.first>b.first;
    return a.second.at("frame").template get<int>()<b.second.at("frame").template get<int>();
  });
  J review=J::array();for(auto& ranked:t.review){
    auto &e=ranked.second;int n=e.at("frame").get<int>();e["time_s"]=seconds(n);
    e["window_inclusive"]={std::max(0,n-2),std::min(m.count-1,n+2)};
    review.push_back(std::move(e));
  }
  result["review_candidates"]=std::move(review);result["video_stream_index"]=m.v->index;
  result["audio"]={{"stream_present",m.audio!=nullptr},{"analysis","not_performed"}};
  if(m.audio)result["audio"]["selected_codec"]=avcodec_get_name(m.audio->codecpar->codec_id);
  auto sar=m.sample_aspect();
  result["geometry"]={{"basis","coded_pixels"},{"sample_aspect_num",sar.num},{"sample_aspect_den",sar.den},
      {"display_transform_identity",m.identity_display()},{"contact_transform_applied",false}};
  if(!m.identity_display()||sar.num!=sar.den)
    result["warnings"].push_back("Coded-pixel coordinates and contact sheet do not apply the source display rotation/mirroring or non-square sample aspect.");
  if(hdr) result["warnings"].push_back("HDR code values analyzed; contact preview is not tone-mapped or color-managed.");
  if(last_duration<=0) result["warnings"].push_back("Final frame duration estimated; stream did not supply it.");
  if(!contact_dir.empty()){
    auto path=ravio::from(contact_dir)/"contact.ppm";
    if(std::filesystem::exists(path))throw std::runtime_error("contact.ppm already exists");
    std::filesystem::create_directories(ravio::from(contact_dir));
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
