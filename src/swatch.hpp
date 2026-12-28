// Bounded, original native-YUV region measurements for track's seed color.
#pragma once
#include "native_media.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>
extern "C" {
#include <libavutil/pixdesc.h>
}

namespace ravswatch {
using Histogram = std::array<int, 256>;
inline int quantile(const Histogram &hist, int index) {
  for (int byte = 0; byte < 256; ++byte) {
    index -= hist[byte];
    if (index < 0)
      return byte;
  }
  throw std::runtime_error("bad swatch quantile");
}
inline const char *label(const char *s) { return s ? s : "unknown"; }

// ROI is fully in-frame, in normalized coded-pixel edge coordinates. Round
// endpoints to the nearest pixel; the resulting integer interval is half-open.
// Sample one pixel per deterministic grid cell (up to 64x64), retaining native
// chroma subsampling. A joint score guards against misleading separate medians.
inline Json measure(const std::string &file, int frame, std::array<double, 4> box) {
  require(frame >= 0 && frame < 1000000, "swatch frame outside allowed range");
  for (double v : box)
    require(std::isfinite(v), "non-finite swatch coordinate");
  require(box[0] >= 0 && box[1] >= 0 && box[2] > 0 && box[3] > 0 &&
              box[0] + box[2] <= 1.00000001 && box[1] + box[3] <= 1.00000001,
          "swatch ROI must be fully visible normalized X Y W H");
  Media m;
  m.open(file.c_str());
  Json result;
  m.run([&](AVFrame *f, int n) {
    if (n != frame)
      return;
    int w = f->width, h = f->height;
    auto edge = [](double v, int dim) {
      return std::clamp(int(std::lround(v * dim)), 0, dim);
    };
    int left = edge(box[0], w), top = edge(box[1], h),
        rw = edge(box[0] + box[2], w) - left,
        rh = edge(box[1] + box[3], h) - top;
    require(rw > 0 && rh > 0, "swatch ROI rounded to an empty pixel region");
    for (int i = 0; i < 3; ++i)
      require(f->data[i] && f->linesize[i] >= (w >> (i != 0)),
              "swatch requires readable positive-stride YUV420P planes");
    int nx = std::min(64, rw), ny = std::min(64, rh), count = nx * ny;
    std::array<Histogram, 3> hist{};
    std::vector<Color> samples;
    samples.reserve(count);
    for (int j = 0; j < ny; ++j) {
      int y = top + ((2 * j + 1) * rh) / (2 * ny);
      auto *yp = f->data[0] + size_t(y) * f->linesize[0];
      auto *up = f->data[1] + size_t(y / 2) * f->linesize[1];
      auto *vp = f->data[2] + size_t(y / 2) * f->linesize[2];
      for (int i = 0; i < nx; ++i) {
        int x = left + ((2 * i + 1) * rw) / (2 * nx);
        Color c{yp[x], up[x / 2], vp[x / 2]};
        for (int k = 0; k < 3; ++k)
          ++hist[k][c[k]];
        samples.push_back(c);
      }
    }
    Color median{}, p10{}, p90{}, mad{};
    int spread = 0;
    for (int k = 0; k < 3; ++k) {
      median[k] = quantile(hist[k], (count - 1) / 2);
      p10[k] = quantile(hist[k], (count - 1) / 10);
      p90[k] = quantile(hist[k], ((count - 1) * 9) / 10);
      spread = std::max(spread, p90[k] - p10[k]);
      Histogram deviations{};
      for (int b = 0; b < 256; ++b)
        deviations[std::abs(b - median[k])] += hist[k][b];
      mad[k] = quantile(deviations, (count - 1) / 2);
    }
    constexpr int joint_threshold = 8;
    int near_count = 0;
    for (const auto &s : samples)
      if (std::abs(s[0] - median[0]) <= joint_threshold &&
          std::abs(s[1] - median[1]) <= joint_threshold &&
          std::abs(s[2] - median[2]) <= joint_threshold)
        ++near_count;
    double fraction = double(near_count) / count;
    bool mixed = spread > 24 || fraction < .8;
    Json warnings = Json::array();
    if (mixed)
      warnings.push_back("ROI has mixed decoded colors or broad spread. Select a uniform interior or use appearance tracking; median may not be the foreground.");
    if (count < 16)
      warnings.push_back("Fewer than 16 pixel samples; color estimate is fragile.");
    if (rw > nx || rh > ny)
      warnings.push_back("Regular grid samples only part of the ROI; fine periodic texture can be missed.");
    if (f->colorspace == AVCOL_SPC_UNSPECIFIED || f->color_range == AVCOL_RANGE_UNSPECIFIED)
      warnings.push_back("Color metadata is unspecified; values are actual decoder bytes, not inferred RGB or display colors.");
    if (f->color_trc == AVCOL_TRC_SMPTE2084 || f->color_trc == AVCOL_TRC_ARIB_STD_B67)
      warnings.push_back("HDR metadata is present. Native bytes are not tone-mapped; this does not establish render compatibility.");
    result = {{"schema", "raven.swatch/v1"},
              {"frame", frame},
              {"fps", av_q2d(m.fps)},
              {"time_s", double(f->best_effort_timestamp - m.first) * av_q2d(m.v->time_base)},
              {"source_size", {w, h}},
              {"requested_box", box},
              {"roi_pixels", {left, top, rw, rh}},
              {"sample_grid", {nx, ny}},
              {"samples", count},
              {"pixel_format", "yuv420p"},
              {"colorspace", label(av_color_space_name(f->colorspace))},
              {"color_range", label(av_color_range_name(f->color_range))},
              {"color_primaries", label(av_color_primaries_name(f->color_primaries))},
              {"color_transfer", label(av_color_transfer_name(f->color_trc))},
              {"median_yuv", median},
              {"mad_yuv", mad},
              {"p10_yuv", p10},
              {"p90_yuv", p90},
              {"near_median_threshold", joint_threshold},
              {"near_median_fraction", fraction},
              {"mixed_roi", mixed},
              {"warnings", warnings},
              {"limits", {"The integer median is the lower order statistic per channel; that tuple might not occur in a mixed ROI.",
                          "The joint fraction is a heuristic concentration of sampled bytes, not a confidence probability or guaranteed tracker tolerance.",
                          "Coordinates follow coded pixels; no RGB/color-space conversion or display transformation. Decoding stopped at the requested frame."}}};
  }, frame + 1);
  require(!result.is_null(), "swatch frame beyond EOF");
  return result;
}
} // namespace ravswatch
