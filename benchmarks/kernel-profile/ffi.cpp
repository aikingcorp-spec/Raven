// Independent measurement-only linker wrapper for Raven's public C ABI.
// Original C++ objects and real Blood shared object are unmodified.
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
using U=uint64_t;using B=uint8_t;
using clock_type=std::chrono::steady_clock;
struct Measure{
  U calls=0,samples=0,nanos=0;
  template<class F> int32_t count(U touched,F fn){
    ++calls;samples+=touched;auto beg=clock_type::now();auto rc=fn();
    nanos+=std::chrono::duration_cast<std::chrono::nanoseconds>(clock_type::now()-beg).count();return rc;
  }
};
static Measure blend,fill,cols,mask;
static void print(FILE* f,const char* key,const Measure& m){
 std::fprintf(f,"\"%s\":{\"calls\":%llu,\"sample_units\":%llu,\"elapsed_ns\":%llu}",key,
 (unsigned long long)m.calls,(unsigned long long)m.samples,(unsigned long long)m.nanos);
}
static void write_report(){
 const char* path=std::getenv("RAVEN_QA_LINK_METER_FILE");if(!path || !*path)return;
 FILE* f=std::fopen(path,"wx");if(!f)return; std::fputs("{",f);
 print(f,"rav_mix_plane",blend);std::fputs(",",f);print(f,"rav_fill",fill);std::fputs(",",f);
 print(f,"rav_columns",cols);std::fputs(",",f);print(f,"rav_color_mask",mask);std::fputs("}\n",f);std::fclose(f);
}
struct End{~End(){write_report();}};static End end;
extern "C" int32_t __real_rav_mix_plane(B*,size_t,U,const B*,size_t,U,U,U,U);
extern "C" int32_t __wrap_rav_mix_plane(B* a,size_t al,U as,const B* b,size_t bl,U bs,U w,U h,U weight){
 return blend.count(w*h,[&](){return __real_rav_mix_plane(a,al,as,b,bl,bs,w,h,weight);});}
extern "C" int32_t __real_rav_fill(B*,size_t,U,U,U,U,U,B);
extern "C" int32_t __wrap_rav_fill(B* p,size_t len,U st,U l,U r,U t,U b,B c){
 return fill.count((r-l)*(b-t),[&](){return __real_rav_fill(p,len,st,l,r,t,b,c);});}
extern "C" int32_t __real_rav_columns(const B*,size_t,U,U,U,U,U,B*,size_t);
extern "C" int32_t __wrap_rav_columns(const B* p,size_t len,U st,U w,U h,U sub,U n,B* o,size_t olen){
 return cols.count(n,[&](){return __real_rav_columns(p,len,st,w,h,sub,n,o,olen);});}
extern "C" int32_t __real_rav_color_mask(const B*,size_t,const B*,size_t,const B*,size_t,U,U,U,U,U,U,B,B,B,B,B*,size_t);
extern "C" int32_t __wrap_rav_color_mask(const B* y,size_t yl,const B* u,size_t ul,const B* v,size_t vl,U ys,U us,U vs,U w,U h,U step,B ty,B tu,B tv,B tol,B* o,size_t ol){
 return mask.count(((w+step-1)/step)*((h+step-1)/step),[&](){return __real_rav_color_mask(y,yl,u,ul,v,vl,ys,us,vs,w,h,step,ty,tu,tv,tol,o,ol);});}
