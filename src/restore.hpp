// Put back the current post-transition, pre-artwork plate through a supplied
// alpha mask. No pixels are inferred: flattened translucent edges still contain
// their original backdrop. This is not matting or background reconstruction.
#pragma once
#include "resample.hpp"
namespace ravrestore {
struct Frame {
  AVFrame *p = nullptr;
  Frame() = default;
  Frame(const Frame &) = delete;
  ~Frame() { av_frame_free(&p); }
  void protect(const AVFrame *src) {
    p = av_frame_clone(src);
    require(p != nullptr, "cannot retain current plate");
  }
};
inline void apply(AVFrame *dst, const AVFrame *plate,
                  const ravtrack::Image &mask, ravtrack::Bounds box,
                  double opacity, bool quality) {
  if (opacity <= 0)
    return;
  require(plate && plate->width == dst->width && plate->height == dst->height,
          "restore requires current plate");
  auto pos = [](double v, int n) { return int(std::lround(v * n)); };
  int rx = pos(box[0], dst->width), ry = pos(box[1], dst->height);
  int dw = pos(box[0] + box[2], dst->width) - rx,
      dh = pos(box[1] + box[3], dst->height) - ry;
  int x0 = std::clamp(rx, 0, dst->width),
      x1 = std::clamp(rx + dw, 0, dst->width);
  int y0 = std::clamp(ry, 0, dst->height),
      y1 = std::clamp(ry + dh, 0, dst->height);
  if (dw <= 0 || dh <= 0 || x0 >= x1 || y0 >= y1)
    return;
  // Work on only the visible window. Chroma coverage averages the four *luma*
  // source-mask samples, including zero outside the mask's destination.
  std::optional<ravresample::Axis> ax, ay;
  if (quality && (dw != mask.w || dh != mask.h)) {
    ax.emplace(mask.w, dw, x0 - rx, x1 - x0);
    ay.emplace(mask.h, dh, y0 - ry, y1 - y0);
  }
  auto alpha = [&](int x, int y) -> unsigned {
    if (!ax) {
      auto ix = (int64_t(2 * (x - rx) + 1) * mask.w) / (2 * dw),
           iy = (int64_t(2 * (y - ry) + 1) * mask.h) / (2 * dh);
      return mask.pixels[iy * mask.w + ix][3];
    }
    uint64_t sum = 0;
    for (auto v = ay->offset[y - y0]; v < ay->offset[y - y0 + 1]; v++) {
      const auto &t = ay->taps[v];
      const auto *row = mask.pixels.data() + size_t(t.source) * mask.w;
      for (auto u = ax->offset[x - x0]; u < ax->offset[x - x0 + 1]; u++) {
        const auto &k = ax->taps[u];
        sum += uint64_t(t.weight) * k.weight * row[k.source][3];
      }
    }
    const uint64_t weight = uint64_t(ax->scale) * ay->scale;
    return unsigned((sum + weight / 2) / weight);
  };
  auto lerp = [&](uint8_t a, uint8_t b, double coverage) {
    return uint8_t(std::lround(a + (int(b) - a) * coverage * opacity));
  };
  for (int gy = y0 / 2; gy <= (y1 - 1) / 2; gy++)
    for (int gx = x0 / 2; gx <= (x1 - 1) / 2; gx++) {
      unsigned coverage = 0;
      for (int y = std::max(2 * gy, y0); y < std::min(2 * gy + 2, y1); y++)
        for (int x = std::max(2 * gx, x0); x < std::min(2 * gx + 2, x1); x++) {
          unsigned a = alpha(x, y);
          if (!a)
            continue;
          auto &px = dst->data[0][size_t(y) * dst->linesize[0] + x];
          auto src = plate->data[0][size_t(y) * plate->linesize[0] + x];
          px = lerp(px, src, a / 255.);
          coverage += a;
        }
      if (!coverage)
        continue;
      for (int c = 1; c <= 2; c++) {
        auto &px = dst->data[c][size_t(gy) * dst->linesize[c] + gx];
        auto src = plate->data[c][size_t(gy) * plate->linesize[c] + gx];
        px = lerp(px, src, coverage / 1020.);
      }
    }
}
} // namespace ravrestore
