// Native editorial cut inspector, intentionally independent implementation.
// Reference (concept, not copied source): HeyGen HyperFrames measure/cuts.ts
// https://github.com/heygen-com/hyperframes/blob/f02db1338e9a4c9ead4dd6132cd2658b6555841c/packages/cli/src/measure/cuts.ts
// Uses Raven's Media decoder: include after struct Media, at global scope.
#pragma once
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

namespace ravinspect {
using J = nlohmann::json;
constexpr int sw = 32, sh = 18, cells = sw * sh;
using Sig = std::array<std::array<unsigned char,3>,cells>;
struct Delta { double score=0, coverage=0; };
// Average 4 taps per cell in native YUV so equally bright cuts between distinct hues remain visible.
inline Sig signature(const AVFrame* f) {
  Sig s{};
  for(int gy=0;gy<sh;++gy) for(int gx=0;gx<sw;++gx) {
    for(int c=0;c<3;++c) {
      unsigned sum=0;
      for(int yy:{1,3}) for(int xx:{1,3}) {
        int x=(int64_t(4*gx+xx)*f->width/(4*sw))>>(c!=0);
        int y=(int64_t(4*gy+yy)*f->height/(4*sh))>>(c!=0);
        sum+=f->data[c][ptrdiff_t(y)*f->linesize[c]+x];
      }
      s[gy*sw+gx][c]=static_cast<unsigned char>((sum+2)/4);
    }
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
    const bool cut_size=d.score>=8.0 && d.coverage>=.20;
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
  bool full=f->color_range==AVCOL_RANGE_JPEG;
  bool bt709=f->colorspace==AVCOL_SPC_BT709;
  auto chan=[](double v){return static_cast<unsigned char>(std::clamp(std::lround(v),0L,255L));};
  for(int y=0;y<h;++y)for(int x=0;x<w;++x) {
    int sx=int((2LL*x+1)*f->width/(2*w)), sy=int((2LL*y+1)*f->height/(2*h));
    double yy=f->data[0][ptrdiff_t(sy)*f->linesize[0]+sx];
    double cb=f->data[1][ptrdiff_t(sy/2)*f->linesize[1]+sx/2]-128.;
    double cr=f->data[2][ptrdiff_t(sy/2)*f->linesize[2]+sx/2]-128.;
    if(!full){yy=(yy-16.)*255./219.;cb*=255./224.;cr*=255./224.;}
    const double kr=bt709?.2126:.299,kb=bt709?.0722:.114,kg=1.-kr-kb;
    auto p=&canvas[(size_t(y+y0)*sheetw+x+x0)*3];
    p[0]=chan(yy+(2.-2.*kr)*cr);p[2]=chan(yy+(2.-2.*kb)*cb);
    p[1]=chan(yy-kb*(2.-2.*kb)*cb/kg-kr*(2.-2.*kr)*cr/kg);
  }
}
inline J inspect_file(const std::string& source,const std::string& contact_dir={}) {
  Media m;m.open(source.c_str());const double rate=av_q2d(m.fps);Timeline t(rate);
  m.run([&](AVFrame* f,int){t.add(signature(f));});t.process(true);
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
    shots.push_back({{"start_frame",a},{"end_exclusive",b},{"representative_frame",stable_center(a,b)}});
  }
  const int count=std::min(12,int(shots.size())), cols=std::min(3,count);
  constexpr int cw=224,ch=126;
  std::vector<int> picks;
  for(int i=0;i<count;++i){
    int s=count==1?0:int(int64_t(i)*(shots.size()-1)/(count-1));
    auto n=shots[s].at("representative_frame").get<int>();picks.push_back(n);
    contacts.push_back({{"shot",s},{"frame",n},{"time_s",n/rate},{"row",i/cols},{"col",i%cols}});
  }
  J result={{"schema","rav.inspect.v1"},{"fps",{{"num",m.fps.num},{"den",m.fps.den}}},
    {"frames",m.count},{"width",m.v->codecpar->width},{"height",m.v->codecpar->height},
    {"duration_s",m.count/rate},{"cuts",std::move(t.cuts)},{"non_cuts",std::move(t.non)},
    {"shots",std::move(shots)},{"contacts",std::move(contacts)},
    {"warnings",J::array({"Heuristic hard boundaries only; gradients, dissolves and tiny overlay changes may not be editorial cuts. Returning cutaways of up to three frames are ambiguous."})}};
  if(!contact_dir.empty()){
    auto path=std::filesystem::path(contact_dir)/"contact.ppm";
    if(std::filesystem::exists(path))throw std::runtime_error("contact.ppm already exists");
    std::filesystem::create_directories(contact_dir);
    const int width=cols*cw,height=((count+cols-1)/cols)*ch;
    std::vector<unsigned char> canvas(size_t(width)*height*3,17);
    Media second;second.open(source.c_str());int pos=0;
    second.run([&](AVFrame* f,int i){
      if(pos<count&&i==picks[pos]){sample_rgb(f,canvas,width,(pos%cols)*cw,(pos/cols)*ch,cw,ch);++pos;}
    });
    if(pos!=count || second.count!=m.count)throw std::runtime_error("source changed during contact extraction");
    std::ofstream out(path,std::ios::binary);out<<"P6\n"<<width<<" "<<height<<"\n255\n";
    out.write(reinterpret_cast<const char*>(canvas.data()),std::streamsize(canvas.size()));out.close();
    if(!out)throw std::runtime_error("could not write contact sheet");
    result["sheet"]={{"file","contact.ppm"},{"width",width},{"height",height},{"cell_width",cw},{"cell_height",ch}};
  }
  return result;
}
} // namespace ravinspect
