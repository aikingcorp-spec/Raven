// Prepare trusted local display pixels for composition. Scaling is opt-in;
// alpha/HDR/unsupported gamut are refused, not mislabeled as BT.709.
#pragma once
#include "native_media.hpp"
extern "C" {
#include <libavutil/display.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}
#include <algorithm>
#include <array>
#include <climits>
#include <chrono>
#include <cmath>
#include <memory>
#include <set>
namespace ravprep {
inline std::pair<const uint8_t *, size_t>
stream_side(const AVStream *v, AVPacketSideDataType type) {
#if LIBAVCODEC_VERSION_MAJOR >= 61
  auto *s = av_packet_side_data_get(v->codecpar->coded_side_data,
                                    v->codecpar->nb_coded_side_data, type);
  return s ? std::pair<const uint8_t *, size_t>{s->data, s->size}
           : std::pair<const uint8_t *, size_t>{nullptr, 0};
#else
  size_t n = 0;
  auto *data = av_stream_get_side_data(v, type, &n);
  return {data, n};
#endif
}
inline int angle(std::pair<const uint8_t *, size_t> side, int w, int h) {
  require(side.first && side.second >= 9 * sizeof(int32_t),
          "invalid orientation matrix");
  std::array<int32_t, 9> m{};
  std::memcpy(m.data(), side.first, sizeof m);
  // Exactly quarter-turn affine orientation. Reject reflection, scale, shear,
  // arbitrary translations or perspective rather than cropping silently.
  constexpr int k = 65536;
  for (int i : {0, 1, 3, 4})
    require(m[i] == 0 || m[i] == k || m[i] == -k,
            "noncanonical scaled/mirrored display orientation");
  int64_t det = int64_t(m[0]) * m[4] - int64_t(m[1]) * m[3];
  require(m[2] == 0 && m[5] == 0 && m[8] == 1073741824 &&
              det == int64_t(k) * k && (m[0] == 0 || m[0] == k || m[0] == -k) &&
              (m[1] == 0 || m[1] == k || m[1] == -k) &&
              (m[3] == 0 || m[3] == k || m[3] == -k) &&
              (m[4] == 0 || m[4] == k || m[4] == -k) &&
              std::abs(m[0]) + std::abs(m[1]) == k &&
              std::abs(m[3]) + std::abs(m[4]) == k,
          "prepare-media supports unmirrored quarter-turn display orientation "
          "only");
  const int64_t tx = -(std::min<int64_t>(0, int64_t(w) * m[0]) +
                       std::min<int64_t>(0, int64_t(h) * m[3]));
  const int64_t ty = -(std::min<int64_t>(0, int64_t(w) * m[1]) +
                       std::min<int64_t>(0, int64_t(h) * m[4]));
  require((m[6] == 0 && m[7] == 0) || (m[6] == tx && m[7] == ty),
          "noncanonical translated display matrix");
  double a = av_display_rotation_get(m.data());
  require(std::isfinite(a), "invalid display angle");
  return (int(std::llround(a / 90.)) % 4 + 4) % 4 * 90;
}
struct FFree {
  void operator()(AVFrame *f) const { av_frame_free(&f); }
};
using Frame = std::unique_ptr<AVFrame, FFree>;
inline Frame image(AVPixelFormat fmt, int w, int h) {
  Frame f(av_frame_alloc());
  require(bool(f), "cannot allocate prepare frame");
  f->format = fmt;
  f->width = w;
  f->height = h;
  check(av_frame_get_buffer(f.get(), 32));
  return f;
}
struct SFree {
  void operator()(SwsContext *s) const { sws_freeContext(s); }
};
using Scale = std::unique_ptr<SwsContext, SFree>;
inline std::pair<int, int> siting(AVChromaLocation l) {
  switch (l) {
  case AVCHROMA_LOC_LEFT:
    return {0, 128};
  case AVCHROMA_LOC_CENTER:
    return {128, 128};
  case AVCHROMA_LOC_TOPLEFT:
    return {0, 0};
  case AVCHROMA_LOC_TOP:
    return {128, 0};
  case AVCHROMA_LOC_BOTTOMLEFT:
    return {0, 256};
  case AVCHROMA_LOC_BOTTOM:
    return {128, 256};
  default:
    throw std::runtime_error("unsupported chroma sample location");
  }
}
inline Scale scaler(int w, int h, AVPixelFormat fmt, int dw, int dh,
                    AVPixelFormat dst, int srcmatrix, bool srcfull,
                    int dstmatrix, bool dstfull, AVChromaLocation src_loc,
                    AVChromaLocation dst_loc) {
  Scale s(sws_alloc_context());
  require(bool(s), "cannot allocate swscale");
  auto opt = [&](const char *k, int v) {
    check(av_opt_set_int(s.get(), k, v, 0));
  };
  opt("srcw", w);
  opt("srch", h);
  opt("src_format", fmt);
  opt("dstw", dw);
  opt("dsth", dh);
  opt("dst_format", dst);
  opt("sws_flags", (dw < w || dh < h ? SWS_AREA : SWS_BICUBIC) |
                       SWS_ACCURATE_RND | SWS_FULL_CHR_H_INT);
  auto a = siting(src_loc), b = siting(dst_loc);
  opt("src_h_chr_pos", a.first);
  opt("src_v_chr_pos", a.second);
  opt("dst_h_chr_pos", b.first);
  opt("dst_v_chr_pos", b.second);
  check(sws_init_context(s.get(), nullptr, nullptr));
  check(sws_setColorspaceDetails(s.get(), sws_getCoefficients(srcmatrix),
                                 srcfull, sws_getCoefficients(dstmatrix),
                                 dstfull, 0, 1 << 16, 1 << 16));
  return s;
}
struct Signal {
  AVPixelFormat fmt;
  AVColorSpace matrix;
  AVColorRange range;
  AVColorPrimaries prim;
  AVColorTransferCharacteristic transfer;
  AVChromaLocation loc;
  bool operator==(const Signal &) const = default;
};
inline Signal signal(const Media &m, const AVFrame *f, bool assume, bool &used,
                     std::set<std::string> &missing) {
  auto *desc = av_pix_fmt_desc_get(AVPixelFormat(f->format));
  require(desc && sws_isSupportedInput(AVPixelFormat(f->format)) &&
              !(desc->flags & (AV_PIX_FMT_FLAG_HWACCEL | AV_PIX_FMT_FLAG_PAL |
                               AV_PIX_FMT_FLAG_BAYER | AV_PIX_FMT_FLAG_ALPHA |
                               AV_PIX_FMT_FLAG_BITSTREAM)),
          "unsupported source color format or alpha; flatten an alpha-bearing "
          "source explicitly");
  require(f->format >= 0 && desc->nb_components >= 1 &&
              desc->nb_components <= 3,
          "unsupported source pixel format");
  require(!av_frame_get_side_data(f, AV_FRAME_DATA_ICC_PROFILE) &&
              !av_frame_get_side_data(
                  f, AV_FRAME_DATA_MASTERING_DISPLAY_METADATA) &&
              !av_frame_get_side_data(f, AV_FRAME_DATA_CONTENT_LIGHT_LEVEL) &&
              !av_frame_get_side_data(f, AV_FRAME_DATA_DYNAMIC_HDR_PLUS) &&
              !av_frame_get_side_data(f, AV_FRAME_DATA_DOVI_METADATA),
          "HDR/Dolby/ICC color not supported by SDR prepare-media");
  auto a = m.source_signal;
  auto pick = [](auto a, auto b, auto unspecified) {
    require(a == unspecified || b == unspecified || a == b,
            "source stream and decoded picture disagree on color metadata; normalize the separate signals explicitly");
    return a == unspecified ? b : a;
  };
  auto mat = pick(f->colorspace, a.space, AVCOL_SPC_UNSPECIFIED);
  auto range = pick(f->color_range, a.range, AVCOL_RANGE_UNSPECIFIED);
  auto prim = pick(f->color_primaries, a.prim, AVCOL_PRI_UNSPECIFIED);
  auto trc = pick(f->color_trc, a.trc, AVCOL_TRC_UNSPECIFIED);
  auto loc = pick(f->chroma_location, a.loc, AVCHROMA_LOC_UNSPECIFIED);
  const bool rgb = desc->flags & AV_PIX_FMT_FLAG_RGB;
  if (rgb) {
    require(mat == AVCOL_SPC_RGB || mat == AVCOL_SPC_UNSPECIFIED,
            "contradictory RGB matrix declaration");
    mat = AVCOL_SPC_RGB;
    if (range == AVCOL_RANGE_UNSPECIFIED)
      range = AVCOL_RANGE_JPEG;
  }
  const bool yuvj = std::string_view(desc->name).starts_with("yuvj");
  if (yuvj && range == AVCOL_RANGE_UNSPECIFIED)
    range = AVCOL_RANGE_JPEG;
  if (mat == AVCOL_SPC_UNSPECIFIED || range == AVCOL_RANGE_UNSPECIFIED ||
      prim == AVCOL_PRI_UNSPECIFIED || trc == AVCOL_TRC_UNSPECIFIED) {
    if (mat == AVCOL_SPC_UNSPECIFIED)
      missing.insert("matrix");
    if (range == AVCOL_RANGE_UNSPECIFIED)
      missing.insert("range");
    if (prim == AVCOL_PRI_UNSPECIFIED)
      missing.insert("primaries");
    if (trc == AVCOL_TRC_UNSPECIFIED)
      missing.insert("transfer");
    if (!assume) {
      std::string message = "source SDR metadata missing:";
      for (const auto &field : missing)
        message += " " + field;
      throw std::runtime_error(
          message + "; use --assume-bt709 only for known SDR BT.709 footage");
    }
    if (mat == AVCOL_SPC_UNSPECIFIED)
      mat = AVCOL_SPC_BT709;
    if (range == AVCOL_RANGE_UNSPECIFIED)
      range = rgb ? AVCOL_RANGE_JPEG : AVCOL_RANGE_MPEG;
    if (prim == AVCOL_PRI_UNSPECIFIED)
      prim = AVCOL_PRI_BT709;
    if (trc == AVCOL_TRC_UNSPECIFIED)
      trc = AVCOL_TRC_BT709;
    used = true;
  }
  require(prim == AVCOL_PRI_BT709,
          "unsupported source gamut; prepare-media supports only BT.709/sRGB "
          "primaries, not HDR/wide gamut");
  require(trc == AVCOL_TRC_BT709 || trc == AVCOL_TRC_SMPTE170M ||
              trc == AVCOL_TRC_IEC61966_2_1,
          "unsupported transfer function, no HDR tone mapping");
  require(mat == AVCOL_SPC_RGB || mat == AVCOL_SPC_BT709 ||
              mat == AVCOL_SPC_SMPTE170M || mat == AVCOL_SPC_BT470BG,
          "unsupported source YUV matrix");
  require(range == AVCOL_RANGE_MPEG || range == AVCOL_RANGE_JPEG,
          "unsupported source sample range");
  if (loc == AVCHROMA_LOC_UNSPECIFIED)
    loc = AVCHROMA_LOC_LEFT;
  return {AVPixelFormat(f->format), mat, range, prim, trc, loc};
}
struct Geometry {
  int w, h, prew, preh, rw, rh, x, y, ccw;
  AVRational sar;
  Geometry(int sw, int sh, AVRational s, int turn, int ow, int oh, bool cover)
      : w(ow), h(oh), ccw(turn), sar(s) {
    const bool swap = turn == 90 || turn == 270;
    require(s.num > 0 && s.den > 0, "invalid source sample aspect ratio");
    const double u = sw * av_q2d(s), v = sh;
    double dw = swap ? v : u, dh = swap ? u : v;
    double scale = cover ? std::max(w / dw, h / dh) : std::min(w / dw, h / dh);
    double wx = dw * scale, hy = dh * scale;
    require(std::isfinite(wx) && std::isfinite(hy) && wx <= 16384 &&
                hy <= 16384,
            "display aspect exceeds bounded prepare working dimensions");
    rw = std::max(1, int(std::lround(wx)));
    rh = std::max(1, int(std::lround(hy)));
    require(int64_t(rw) * rh <= 16777216,
            "intermediate video exceeds 16 M pixels; choose smaller canvas");
    prew = swap ? rh : rw;
    preh = swap ? rw : rh;
    x = int(std::floor(double(w - rw) / 2));
    y = int(std::floor(double(h - rh) / 2));
  }
};
using PrepClock = std::chrono::steady_clock;
struct PrepTimings {
  bool enabled=false;
  double source_scale_ms=0, placement_ms=0, output_color_ms=0, chroma_filter_ms=0, encode_mux_ms=0;
  PrepClock::time_point start() const { return enabled ? PrepClock::now() : PrepClock::time_point{}; }
  void finish(PrepClock::time_point &p, double &dst) const {
    if (enabled) { auto now=PrepClock::now(); dst+=std::chrono::duration<double,std::milli>(now-p).count(); p=now; }
  }
};
struct Convert {
  Geometry g;
  Signal sig;
  bool direct;
  Frame rgb, canvas, yuv, full_chroma;
  PrepTimings &times;
  Scale read, write;
  std::array<uint8_t, 256> lut{};
  Convert(int sw, int sh, Geometry geom, Signal s, PrepTimings &timings)
      : g(geom), sig(s),
        direct(g.ccw == 0 && g.w == sw && g.h == sh && g.rw == sw &&
               g.rh == sh && av_cmp_q(g.sar, {1, 1}) == 0 &&
               s.fmt == AV_PIX_FMT_YUV420P && s.matrix == AVCOL_SPC_BT709 &&
               s.range == AVCOL_RANGE_MPEG &&
               s.transfer != AVCOL_TRC_IEC61966_2_1 &&
               s.loc == AVCHROMA_LOC_LEFT), times(timings) {
    yuv = image(AV_PIX_FMT_YUV420P, g.w, g.h);
    if (direct)
      return;
    rgb = image(AV_PIX_FMT_RGB24, g.prew, g.preh);
    canvas = image(AV_PIX_FMT_RGB24, g.w, g.h);
    int coeff = s.matrix == AVCOL_SPC_SMPTE170M || s.matrix == AVCOL_SPC_BT470BG
                    ? SWS_CS_ITU601
                    : SWS_CS_ITU709;
    read = scaler(sw, sh, s.fmt, g.prew, g.preh, AV_PIX_FMT_RGB24, coeff,
                  s.matrix == AVCOL_SPC_RGB || s.range == AVCOL_RANGE_JPEG,
                  SWS_CS_ITU709, true, s.loc, AVCHROMA_LOC_TOPLEFT);
    full_chroma = image(AV_PIX_FMT_YUV444P, g.w, g.h);
    write = scaler(g.w, g.h, AV_PIX_FMT_RGB24, g.w, g.h, AV_PIX_FMT_YUV444P,
                   SWS_CS_ITU709, true, SWS_CS_ITU709, false, AVCHROMA_LOC_LEFT,
                   AVCHROMA_LOC_LEFT);
    for (size_t i = 0; i < lut.size(); i++) {
      // swscale RGB→RGB does not expand studio-range RGB. Keep coded
      // levels intact in the first pass and expand before transfer decoding.
      double v = s.matrix == AVCOL_SPC_RGB && s.range == AVCOL_RANGE_MPEG
                     ? std::clamp((double(i) - 16) / 219, 0., 1.)
                     : double(i) / 255;
      double b = v;
      if (s.transfer == AVCOL_TRC_IEC61966_2_1) {
        double lin =
            v <= .04045 ? v / 12.92 : std::pow((v + .055) / 1.055, 2.4);
        b = lin < .018 ? 4.5 * lin : 1.099 * std::pow(lin, .45) - .099;
      }
      lut[i] = uint8_t(std::clamp(std::lround(255 * b), 0l, 255l));
    }
  }
  AVFrame *apply(const AVFrame *f) {
    check(av_frame_make_writable(yuv.get()));
    auto tick = times.start();
    if (direct) {
      for (int p = 0; p < 3; p++)
        for (int j = 0; j < (f->height >> (p != 0)); j++)
          std::memcpy(yuv->data[p] + j * yuv->linesize[p],
                      f->data[p] + j * f->linesize[p], f->width >> (p != 0));
      times.finish(tick,times.placement_ms);
    } else {
      auto got = sws_scale(read.get(), f->data, f->linesize, 0, f->height,
                           rgb->data, rgb->linesize);
      require(got == g.preh, "incomplete source color resample");
      times.finish(tick,times.source_scale_ms);
      for (int j = 0; j < g.h; j++) {
        auto *dest = canvas->data[0] + j * canvas->linesize[0];
        std::memset(dest, 0, 3 * g.w);
        int cy = j - g.y;
        if (cy < 0 || cy >= g.rh)
          continue;
        for (int i = std::max(0, g.x); i < std::min(g.w, g.x + g.rw); i++) {
          int cx = i - g.x, x = 0, y = 0;
          switch (g.ccw) {
          case 0:
            x = cx;
            y = cy;
            break;
          case 90:
            x = g.prew - 1 - cy;
            y = cx;
            break;
          case 180:
            x = g.prew - 1 - cx;
            y = g.preh - 1 - cy;
            break;
          default:
            x = cy;
            y = g.preh - 1 - cx;
          }
          const uint8_t *src = rgb->data[0] + y * rgb->linesize[0] + 3 * x;
          auto *d = dest + 3 * i;
          if (sig.transfer == AVCOL_TRC_IEC61966_2_1 ||
              (sig.matrix == AVCOL_SPC_RGB && sig.range == AVCOL_RANGE_MPEG)) {
            for (int c = 0; c < 3; c++)
              d[c] = lut[src[c]];
          } else
            std::memcpy(d, src, 3);
        }
      }
      times.finish(tick,times.placement_ms);
      // libswscale's packed RGB -> 420 fast paths do not consistently honor
      // dst_h_chr_pos. Convert at full chroma resolution, then filter at the
      // actual LEFT output centers: luma (2*x, 2*y+.5), not (2*x+.5,2*y+.5).
      // Write luma directly to the final frame (no extra luma copy).
      uint8_t *dst444[4]={yuv->data[0],full_chroma->data[1],full_chroma->data[2],nullptr};
      int dststride[4]={yuv->linesize[0],full_chroma->linesize[1],full_chroma->linesize[2],0};
      got = sws_scale(write.get(), canvas->data, canvas->linesize, 0, g.h, dst444,dststride);
      require(got == g.h, "incomplete output YUV conversion");
      times.finish(tick,times.output_color_ms);
      for(int p=1;p<=2;p++){
        for(int j=0;j<g.h/2;j++){
          auto *a=full_chroma->data[p]+2*j*full_chroma->linesize[p], *b=a+full_chroma->linesize[p];
          auto *d=yuv->data[p]+j*yuv->linesize[p];
          for(int k=0;k<g.w/2;k++){int x=k*2, l=std::max(0,x-1),r=x+1;
            d[k]=uint8_t((a[l]+2*a[x]+a[r]+b[l]+2*b[x]+b[r]+4)/8);
          }
        }
      }
      times.finish(tick,times.chroma_filter_ms);
    }
    yuv->colorspace = AVCOL_SPC_BT709;
    yuv->color_range = AVCOL_RANGE_MPEG;
    yuv->color_primaries = AVCOL_PRI_BT709;
    yuv->color_trc = AVCOL_TRC_BT709;
    yuv->chroma_location = AVCHROMA_LOC_LEFT;
    yuv->sample_aspect_ratio = {1, 1};
    return yuv.get();
  }
};
} // namespace ravprep
