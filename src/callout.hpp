// Inverse fit of ONE opaque flat-colored rounded box on an observed flat
// backdrop, optionally containing a known single text line in a supplied font.
// No OCR, typeface identification, palette hallucination or arbitrary UI
// export.
#pragma once
#include "frame_preview.hpp"
#include "native_media.hpp"
#include "vector_asset.hpp"
#include <numeric>

namespace ravcallout {
using Pix = std::array<int, 3>;
using Rect = std::array<int, 4>;
inline double d2(Pix a, Pix b) {
  double d = 0;
  for (int k = 0; k < 3; k++)
    d += (a[k] - b[k]) * (a[k] - b[k]);
  return d;
}
inline Pix get(const std::vector<uint8_t> &rgb, size_t i) {
  return {rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]};
}
inline auto rgba(Pix p) { return std::array<int, 4>{p[0], p[1], p[2], 255}; }
inline double proj(Pix p, Pix from, Pix to) {
  double n = 0, d = 0;
  for (int k = 0; k < 3; k++) {
    n += (p[k] - from[k]) * (to[k] - from[k]);
    d += (to[k] - from[k]) * (to[k] - from[k]);
  }
  return std::clamp(n / std::max(d, 1.), 0., 1.);
}
inline int median(std::vector<int> v) {
  if (v.empty())
    return 0;
  auto it = v.begin() + v.size() / 2;
  std::nth_element(v.begin(), it, v.end());
  return *it;
}
inline Pix middle(std::vector<Pix> const &v) {
  Pix c{};
  for (int k = 0; k < 3; k++) {
    std::vector<int> s;
    s.reserve(v.size());
    for (auto p : v)
      s.push_back(p[k]);
    c[k] = median(std::move(s));
  }
  return c;
}
inline Pix mode(std::vector<Pix> const &samples) {
  // Coarsely vote, then use original near-mode median, not quantized colors.
  std::vector<int> bins(32 * 32 * 32);
  for (auto p : samples)
    ++bins[(p[0] / 8) * 1024 + (p[1] / 8) * 32 + p[2] / 8];
  int i = int(std::max_element(bins.begin(), bins.end()) - bins.begin());
  Pix rough{(i / 1024) * 8 + 4, (i / 32 % 32) * 8 + 4, (i % 32) * 8 + 4};
  std::vector<Pix> near;
  for (auto p : samples)
    if (d2(p, rough) <= 16 * 16)
      near.push_back(p);
  return middle(near);
}
inline double signed_distance(double x, double y, const Rect &b, double r) {
  double qx = std::abs(x - (b[0] + b[2] * .5)) - (b[2] * .5 - r);
  double qy = std::abs(y - (b[1] + b[3] * .5)) - (b[3] * .5 - r);
  return std::hypot(std::max(0., qx), std::max(0., qy)) +
         std::min(0., std::max(qx, qy)) - r;
}
inline Json vector_doc(int w, int h, Json shape) {
  return {{"schema", "raven.vector/v1"},
          {"width", w},
          {"height", h},
          {"shapes", Json::array({shape})}};
}
inline Rect bounds(const std::vector<double> &a, int w, int h,
                   double threshold) {
  int x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      if (a[size_t(y) * w + x] >= threshold) {
        x0 = std::min(x0, x);
        y0 = std::min(y0, y);
        x1 = std::max(x1, x);
        y1 = std::max(y1, y);
      }
  return {x0, y0, std::max(0, x1 + 1 - x0), std::max(0, y1 + 1 - y0)};
}
struct Fit {
  Json evidence, asset;
};
inline Fit pixels(const std::vector<uint8_t> &rgb, int w, int h,
                  const std::filesystem::path &root, const std::string &text,
                  const std::string &font) {
  Fit result;
  auto &e = result.evidence;
  e = {{"schema", "raven.callout-fit/v1"},
       {"status", "abstained"},
       {"method",
        "single-flat-opaque-panel; font and text supplied, not discovered"}};
  auto no = [&](const char *why) {
    e["reason"] = why;
    return result;
  };
  std::vector<Pix> rim, colors;
  const int N = w * h;
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++)
      if (x <= 1 || y <= 1 || x + 2 >= w || y + 2 >= h)
        rim.push_back(get(rgb, size_t(y) * w + x));
  auto bg = mode(rim);
  e["sampled_background_rgb"] = bg;
  int rimGood = 0;
  for (auto p : rim)
    rimGood += d2(p, bg) < 25 * 25;
  if (rimGood < .9 * rim.size())
    return no("crop needs at least two pixels of uniform background around "
              "every side");
  for (int i = 0; i < N; i++) {
    auto p = get(rgb, i);
    if (d2(p, bg) > 35 * 35)
      colors.push_back(p);
  }
  if (colors.size() < 64)
    return no("not enough contrasting panel pixels");
  Pix fill = mode(colors);
  const double separation = std::sqrt(d2(bg, fill));
  e["sampled_panel_rgb"] = fill;
  if (separation < 50)
    return no("panel and backdrop do not have sufficient contrast");
  std::vector<int> xs(w), ys(h);
  double flatTol = std::clamp(.15 * separation, 15., 30.);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      int i = y * w + x;
      auto p = get(rgb, i);
      if (d2(p, fill) <= flatTol * flatTol) {
        ++xs[x];
        ++ys[y];
      }
    }
  auto span = [](const std::vector<int> &s) {
    int m = *std::max_element(s.begin(), s.end());
    int t = std::max(2, int(std::ceil(.19 * m))), l = 0, r = int(s.size());
    while (l < r && s[l] < t)
      ++l;
    while (r > l && s[r - 1] < t)
      --r;
    return std::pair{l, r - l};
  };
  auto [x0, bw] = span(xs);
  auto [y0, bh] = span(ys);
  if (bw < 12 || bh < 10 || x0 < 2 || y0 < 2 || x0 + bw > w - 2 ||
      y0 + bh > h - 2)
    return no("panel is too small, cropped, or has no clear margin");
  Rect box{x0, y0, bw, bh};
  // Estimate radius from panel-to-background mixing ONLY in the four corners.
  // The straight edges also permit subpixel loss in compressed inputs.
  double bestLoss = 1e99;
  int rad = 0;
  int radiusMax = std::min({bw / 2, bh / 2, 96}),
      corner = std::min(radiusMax + 1, 80);
  for (int r = 0; r <= radiusMax; r++) {
    double err = 0;
    for (int yy = 0; yy < corner; yy++)
      for (int xx = 0; xx < corner; xx++) {
        if (xx + yy > corner + 2)
          continue;
        for (int side = 0; side < 4; side++) {
          int x = (side & 1) ? x0 + bw - 1 - xx : x0 + xx,
              y = (side & 2) ? y0 + bh - 1 - yy : y0 + yy;
          double coverage =
              std::clamp(.5 - signed_distance(x + .5, y + .5, box, r), 0., 1.);
          auto p = get(rgb, size_t(y) * w + x);
          double mix = proj(p, bg, fill);
          err += std::min(.8, std::abs(coverage - mix));
        }
      }
    if (err < bestLoss) {
      bestLoss = err;
      rad = r;
    }
  }
  Json panel = {{"type", rad ? "roundrect" : "rect"},
                {"x", x0},
                {"y", y0},
                {"width", bw},
                {"height", bh},
                {"fill", rgba(fill)}};
  if (rad)
    panel["radius"] = rad;
  Json shapes = vector_doc(w, h, panel);
  e["box_px"] = box;
  e["radius_px"] = rad;
  std::vector<Pix> ink;
  std::vector<uint8_t> inner(N);
  int innerCount = 0, off = 0, offN = 0, flat = 0;
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      int i = y * w + x;
      auto p = get(rgb, i);
      double sd = signed_distance(x + .5, y + .5, box, rad);
      if (sd > 2) {
        ++offN;
        off += d2(bg, p) > 30 * 30;
      }
      if (sd < -2.4) {
        inner[i] = 1;
        ++innerCount;
        if (d2(p, fill) < 20 * 20)
          ++flat;
        else if (d2(p, fill) > 30 * 30)
          ink.push_back(p);
      }
    }
  if (!offN || double(off) / offN > .025)
    return no(
        "extra shapes, a shadow or nonuniform backdrop outside fitted panel");
  if (!innerCount || double(flat) / innerCount < .62)
    return no("panel interior is not a dominant flat solid color");
  if (text.empty() &&
      ink.size() > std::max<size_t>(4, size_t(innerCount / 450)))
    return no("panel contains marks; supply exact text and a font, or use "
              "original artwork");
  if (!text.empty()) {
#ifndef RAV_VECTOR_TEXT
    (void)root;
    (void)font;
    return no("this build has no FreeType + HarfBuzz text support");
#else
    if (ink.size() < 7)
      return no("no sufficient text evidence inside panel");
    std::sort(ink.begin(), ink.end(),
              [&](auto a, auto b) { return d2(a, fill) > d2(b, fill); });
    size_t nCore = std::max<size_t>(4, ink.size() / 7);
    std::vector<Pix> cores(ink.begin(), ink.begin() + nCore);
    Pix inkColor = middle(cores);
    double contrast = std::sqrt(d2(inkColor, fill));
    if (contrast < 55)
      return no("second ink color too close to recover the text");
    e["sampled_ink_rgb"] = inkColor;
    std::vector<double> obs(N);
    double actual = 0;
    int badPalette = 0;
    for (int i = 0; i < N; i++)
      if (inner[i]) {
        auto p = get(rgb, i);
        double a = proj(p, fill, inkColor);
        if (a < .075)
          a = 0;
        obs[i] = a;
        actual += a;
        double err = 0;
        for (int k = 0; k < 3; k++) {
          double v = fill[k] + a * (inkColor[k] - fill[k]) - p[k];
          err += v * v;
        }
        if (err > 42 * 42)
          ++badPalette;
      }
    if (double(badPalette) / innerCount > .025)
      return no("interior colors cannot be explained by one text color and the "
                "panel");
    auto target = bounds(obs, w, h, .39);
    if (target[2] < 2 || target[3] < 3 || actual < 3)
      return no("no reliably separated glyph region");
    const int offset = 6, gw = std::min(1024, target[2] + 36),
              gh = std::min(432, std::max(36, target[3] * 3 + 24)),
              baseY = std::min(gh - 2, target[3] * 2 + 12);
    double best = -1;
    int bx = 0, by = 0;
    double bestSize = 0;

    ravvector::FontBook book;
    auto trial = [&](double size) {
      ravvector::Canvas c(gw, gh, {0, 0, 0, 0});
      Json txt = {{"type", "text"},
                  {"x", offset},
                  {"y", baseY},
                  {"font", font},
                  {"text", text},
                  {"size", size},
                  {"fill", {255, 255, 255, 255}}};
      ravvector::text(c, book, txt, root, {255, 255, 255, 255});
      auto img = c.finish();
      int l = gw, t = gh, r = -1, b = -1;
      std::vector<std::tuple<int, int, double>> a;
      a.reserve(ink.size() * 2);
      double mass = 0;
      for (int y = 0; y < gh; y++)
        for (int x = 0; x < gw; x++) {
          double v = img.rgba[(size_t(y) * gw + x) * 4 + 3] / 255.;
          if (v > .01) {
            a.emplace_back(x, y, v);
            mass += v;
          }
          if (v >= .39) {
            l = std::min(l, x);
            r = std::max(r, x);
            t = std::min(t, y);
            b = std::max(b, y);
          }
        }
      if (l == 0 || r >= gw - 1 || t == 0 || b >= gh - 1 || r < l || b < t ||
          std::abs(r - l + 1 - target[2]) > std::max(7, target[2] / 10) ||
          std::abs(b - t + 1 - target[3]) > std::max(4, target[3] / 5))
        return;
      for (int dy = -2; dy <= 2; dy++)
        for (int dx = -2; dx <= 2; dx++) {
          int tx = target[0] - l + dx, ty = target[1] - t + dy;
          double inter = 0;
          for (auto [x, y, v] : a) {
            int xx = x + tx, yy = y + ty;
            if (xx >= 0 && xx < w && yy >= 0 && yy < h)
              inter += std::min(v, obs[yy * w + xx]);
          }
          double score = inter / std::max(1e-9, actual + mass - inter);
          if (score > best) {
            best = score;
            bestSize = size;
            bx = offset + tx;
            by = baseY + ty;
          }
        }
    };
    int lo = std::max(5, target[3] / 2), hi = std::min(128, target[3] * 3 + 5);
    for (int size = lo; size <= hi; size += 2)
      trial(size);
    if (bestSize > 0) {
      double around = bestSize;
      for (double s = std::max(double(lo), around - 2);
           s <= std::min(double(hi), around + 2); s += .25)
        trial(s);
    }
    e["text_soft_iou"] = std::max(0., best);
    e["minimum_text_soft_iou"] = .66;
    e["text_ink_bbox"] = target;
    if (best < .66)
      return no(
          "supplied text/font does not match measured glyphs closely enough");
    shapes["shapes"].push_back({{"type", "text"},
                                {"x", bx},
                                {"y", by},
                                {"text", text},
                                {"font", font},
                                {"size", bestSize},
                                {"fill", rgba(inkColor)}});
#endif
  }
  // Authoring decision is gated by a real full-resolution recomposition, not
  // just color clustering or whether a valid vector command could be produced.
  auto recon = ravvector::rasterize(shapes, root);
  double sum = 0;
  int large = 0;
  for (int i = 0; i < N; i++) {
    auto p = get(rgb, i);
    int maxe = 0;
    auto a = recon.rgba[4 * i + 3];
    for (int k = 0; k < 3; k++) {
      int predicted =
          (recon.rgba[4 * i + k] * a + bg[k] * (255 - a) + 127) / 255;
      int err = std::abs(predicted - p[k]);
      sum += err;
      maxe = std::max(maxe, err);
    }
    large += maxe > 36;
  }
  e["rgb_mae_255"] = sum / (3 * N);
  e["pixels_over_36_fraction"] = double(large) / N;
  if (sum / (3 * N) > 6.5 || double(large) / N > .055)
    return no("full-color re-render differs too much from observed pixels");
  e["status"] = "fit";
  e["statement"] = "observed approximation in this one frame, not original "
                   "design/source or a discovered font";
  result.asset = std::move(shapes);
  return result;
}
inline Fit fit(const std::string &source, int ordinal, Rect roi,
               const std::filesystem::path &base, std::string text,
               std::string font, const std::string &align = "left",
               double max_width = 0) {
  require(roi[2] >= 16 && roi[3] >= 14 && roi[2] <= 768 && roi[3] <= 384,
          "callout ROI must be 16..768 by 14..384 coded pixels");
  require(text.empty() == font.empty() && text.size() <= 256,
          "supply one exact text (at most 256 UTF-8 bytes) together with a "
          "relative font path");
  Fit out;
  Media media;
  media.open(source.c_str());
  bool found = false;
  int64_t prior = AV_NOPTS_VALUE;
  media.run(
      [&](AVFrame *f, int n) {
        require(prior == AV_NOPTS_VALUE || f->best_effort_timestamp > prior,
                "callout input has ambiguous presentation order");
        prior = f->best_effort_timestamp;
        if (n != ordinal)
          return;
        require(f->width == media.v->codecpar->width &&
                    f->height == media.v->codecpar->height &&
                    media.identity_display() &&
                    ravpreview::frame_display_identity(f),
                "callout fitting requires fixed dimensions and unrotated coded "
                "pixels");
        require(f->color_trc != AVCOL_TRC_SMPTE2084 &&
                    f->color_trc != AVCOL_TRC_ARIB_STD_B67,
                "normalize HDR to SDR before fitting colors");
        require(f->colorspace == AVCOL_SPC_UNSPECIFIED ||
                    f->colorspace == AVCOL_SPC_RGB ||
                    f->colorspace == AVCOL_SPC_BT709 ||
                    f->colorspace == AVCOL_SPC_BT470BG ||
                    f->colorspace == AVCOL_SPC_SMPTE170M ||
                    f->colorspace == AVCOL_SPC_BT2020_NCL,
                "normalize uncommon color matrix before fitting a callout");
        std::vector<uint8_t> rgb(size_t(roi[2]) * roi[3] * 3);
        ravinspect::sample_rgb(f, rgb, roi[2], 0, 0, roi[2], roi[3], roi);
        out = pixels(rgb, roi[2], roi[3], base, text, font);
#ifdef RAV_VECTOR_TEXT
        if (!out.asset.is_null() && !text.empty()) {
          auto &label = out.asset.at("shapes").at(1);
          ravvector::FontBook book;
          double advance = ravvector::advance_px(book, base, label);
          out.evidence["observed_text_advance_px"] = advance;
          out.evidence["replacement_anchor_policy"] = align;
          if (max_width > 0 && advance > max_width) {
            out.evidence["status"] = "abstained";
            out.evidence["reason"] =
                "observed run already exceeds caller maximum width";
            out.asset = nullptr;
          } else {
            double shift = align == "center"
                               ? std::ceil(advance * 32.) / 64.
                               : (align == "right" ? advance : 0.);
            label["x"] = label.at("x").get<double>() + shift;
            label["align"] = align;
            if (max_width > 0)
              label["max_width"] = max_width;
          }
        }
#else
        (void)align;
        (void)max_width;
#endif
        out.evidence["source_frame"] = ordinal;
        out.evidence["source_pts"] = f->best_effort_timestamp;
        out.evidence["time_base"] = {media.v->time_base.num,
                                     media.v->time_base.den};
        out.evidence["source_dimensions"] = {f->width, f->height};
        out.evidence["roi_px"] = roi;
        out.evidence["layer_box_normalized"] = {
            double(roi[0]) / f->width, double(roi[1]) / f->height,
            double(roi[2]) / f->width, double(roi[3]) / f->height};
        found = true;
      },
      ordinal + 1, false);
  require(found, "callout source frame beyond EOF");
  return out;
}
} // namespace ravcallout
