// Area-average reduction; linear enlargement uses pixel centers. Interpolate
// premultiplied color, then unpremultiply to avoid colored transparent halos.
// Apply the resulting straight YUVA artwork with the usual chroma-aware blend.
#pragma once
#include "track.hpp"
namespace ravresample {
struct Tap {
  int source;
  unsigned weight;
};
struct Axis {
  unsigned scale;
  std::vector<size_t> offset;
  std::vector<Tap> taps;
  Axis(int s, int d, int first, int n)
      : scale(d < s ? unsigned(s) : unsigned(2 * d)) {
    // Entries describe only the visible part of the destination rect.
    // Integral weights sum exactly to scale on every destination coordinate.
    offset.reserve(n + 1);
    taps.reserve(2 * n + s);
    for (int j = first; j < first + n; ++j) {
      offset.push_back(taps.size());
      if (d < s) {
        const int64_t left = int64_t(j) * s, right = left + s;
        int a = int(left / d), b = int((right - 1) / d);
        for (int k = a; k <= b; ++k) {
          unsigned w = unsigned(std::min(right, int64_t(k + 1) * d) -
                                std::max(left, int64_t(k) * d));
          taps.push_back({k, w});
        }
      } else {
        int64_t numerator = int64_t(2 * j + 1) * s - d;
        if (numerator <= 0)
          taps.push_back({0, scale});
        else if (numerator >= int64_t(s - 1) * scale)
          taps.push_back({s - 1, scale});
        else {
          int k = int(numerator / scale);
          unsigned frac = unsigned(numerator % scale);
          taps.push_back({k, scale - frac});
          if (frac)
            taps.push_back({k + 1, frac});
        }
      }
    }
    offset.push_back(taps.size());
  }
};
inline ravtrack::Image window(const ravtrack::Image &in, int dw, int dh, int ox,
                              int oy, int w, int h) {
  Axis ax(in.w, dw, ox, w), ay(in.h, dh, oy, h);
  const uint64_t area = uint64_t(ax.scale) * ay.scale;
  ravtrack::Image im{w, h, {}, false};
  im.pixels.resize(size_t(w) * h);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      std::array<uint64_t, 3> channels{};
      uint64_t alpha = 0;
      for (size_t v = ay.offset[y]; v < ay.offset[y + 1]; ++v) {
        const auto &bt = ay.taps[v];
        auto *row = in.pixels.data() + size_t(bt.source) * in.w;
        for (size_t u = ax.offset[x]; u < ax.offset[x + 1]; ++u) {
          const auto &at = ax.taps[u];
          const auto &p = row[at.source];
          uint64_t a = uint64_t(at.weight) * bt.weight * p[3];
          alpha += a;
          for (int c = 0; c < 3; c++)
            channels[c] += a * p[c];
        }
      }
      auto &p = im.pixels[size_t(y) * w + x];
      p[3] = uint8_t((alpha + area / 2) / area);
      im.has_alpha |= p[3] != 255;
      for (int c = 0; c < 3; c++)
        p[c] = alpha ? uint8_t((channels[c] + alpha / 2) / alpha) : 0;
    }
  return im;
}
struct Cache {
  const ravtrack::Image *source = nullptr;
  std::array<int, 6> geometry{};
  ravtrack::Image bitmap{};
  void apply(AVFrame *f, const ravtrack::Image &in, ravtrack::Bounds box,
             double alpha) {
    auto pix = [](double x, int n) { return int(std::lround(x * n)); };
    int rx = pix(box[0], f->width), ry = pix(box[1], f->height);
    int dw = pix(box[0] + box[2], f->width) - rx,
        dh = pix(box[1] + box[3], f->height) - ry;
    int x0 = std::clamp(rx, 0, f->width), x1 = std::clamp(rx + dw, 0, f->width);
    int y0 = std::clamp(ry, 0, f->height),
        y1 = std::clamp(ry + dh, 0, f->height);
    if (x1 <= x0 || y1 <= y0 || alpha <= 0)
      return;
    if (dw == in.w && dh == in.h) {
      ravtrack::stamp(f, in, box, alpha);
      return;
    }
    auto draw = [&](const ravtrack::Image &image, int y) {
      ravtrack::stamp(f, image,
                      {double(x0) / f->width, double(y) / f->height,
                       double(image.w) / f->width, double(image.h) / f->height},
                      alpha);
    };
    int w = x1 - x0, h = y1 - y0;
    std::array<int, 6> signature = {dw, dh, x0 - rx, y0 - ry, w, h};
    if (size_t(w) * h <= 262144) {
      if (source != &in || geometry != signature) {
        bitmap = window(in, dw, dh, x0 - rx, y0 - ry, w, h);
        source = &in;
        geometry = signature;
      }
      draw(bitmap, y0);
      return;
    }
    // Limit large temporary bitmaps to at most 32 output rows. Internal band
    // seams lie on a 4:2:0 cell boundary, including when y0 is odd.
    for (int y = y0; y < y1;) {
      int end = std::min(y1, (y / 32 + 1) * 32);
      auto band = window(in, dw, dh, x0 - rx, y - ry, w, end - y);
      draw(band, y);
      y = end;
    }
  }
};
} // namespace ravresample
