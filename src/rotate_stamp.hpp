// Native planar rotation: inverse mapping in actual canvas pixels, sampled
// source YUVA with premultiplied interpolation and 4:2:0 cell compositing.
#pragma once
#include "resample.hpp"
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <numbers>

namespace ravrotate {

using ravtrack::Bounds;
using ravtrack::Image;

struct Premul {
  double a = 0, y = 0, u = 0, v = 0;
  void add(const std::array<uint8_t, 4> &p, double weight) {
    if (!p[3] || weight <= 0.)
      return;
    const double a1 = double(p[3]) * (weight / 255.);
    a += a1;
    y += a1 * p[0];
    u += a1 * p[1];
    v += a1 * p[2];
  }
  void add(const Premul &p) {
    a += p.a;
    y += p.y;
    u += p.u;
    v += p.v;
  }
  void scale(double w) {
    a *= w;
    y *= w;
    u *= w;
    v *= w;
  }
};
struct Geometry {
  int64_t rx = 0, ry = 0, rw = 0, rh = 0;
  double px = 0, py = 0, ax = 0, ay = 0, c = 1, s = 0;
  int x0 = 0, y0 = 0, x1 = 0, y1 = 0;
  bool aligned_quarter = false;
  Geometry(const AVFrame *f, const Bounds &b, double degrees,
           std::array<double, 2> anchor) {
    using ravtrack::insist;
    for (double v : b)
      insist(std::isfinite(v), "nonfinite rotated layer box");
    insist(b[0] >= -4 && b[0] <= 4 && b[1] >= -4 && b[1] <= 4 && b[2] > 0 &&
               b[2] <= 4 && b[3] > 0 && b[3] <= 4,
           "rotated layer box outside normalized bounds");
    insist(std::isfinite(degrees) && std::abs(degrees) <= 36000,
           "rotation angle outside [-36000,36000] degrees");
    insist(ravtrack::unit(anchor[0]) && ravtrack::unit(anchor[1]),
           "rotation anchor must be [0..1,0..1]");
    auto pos = [](double x, int size) {
      return int64_t(std::llround(x * size));
    };
    rx = pos(b[0], f->width);
    ry = pos(b[1], f->height);
    rw = pos(b[0] + b[2], f->width) - rx;
    rh = pos(b[1] + b[3], f->height) - ry;
    if (rw <= 0 || rh <= 0)
      return;
    ax = anchor[0] * rw;
    ay = anchor[1] * rh;
    px = rx + ax;
    py = ry + ay;
    const double norm = std::remainder(degrees, 360.);
    const auto quadrant = std::llround(norm / 90.);
    bool quarter = std::abs(norm - quadrant * 90.) <= 1e-10;
    if (quarter) {
      constexpr std::array<double, 4> cosq{1, 0, -1, 0}, sinq{0, 1, 0, -1};
      auto k = size_t((quadrant % 4 + 4) % 4);
      c = cosq[k];
      s = sinq[k];
    } else {
      double r = norm * std::numbers::pi / 180.;
      c = std::cos(r);
      s = std::sin(r);
    }
    double left = std::numeric_limits<double>::infinity(), right = -left,
           top = left, bottom = -left;
    for (double y : {-ay, double(rh) - ay})
      for (double x : {-ax, double(rw) - ax}) {
        double X = px + c * x - s * y, Y = py + s * x + c * y;
        left = std::min(left, X);
        right = std::max(right, X);
        top = std::min(top, Y);
        bottom = std::max(bottom, Y);
      }
    auto near_integer = [](double t) {
      return std::abs(t - std::round(t)) < 1e-9;
    };
    aligned_quarter = quarter && near_integer(left) && near_integer(right) &&
                      near_integer(top) && near_integer(bottom);
    x0 = int(std::clamp(std::floor(left), 0., double(f->width)));
    x1 = int(std::clamp(std::ceil(right), 0., double(f->width)));
    y0 = int(std::clamp(std::floor(top), 0., double(f->height)));
    y1 = int(std::clamp(std::ceil(bottom), 0., double(f->height)));
  }
  bool empty() const { return x0 >= x1 || y0 >= y1; }
  std::array<double, 2> local(double X, double Y) const {
    double x = X - px, y = Y - py;
    return {ax + c * x + s * y, ay - s * x + c * y};
  }
};
struct Sampler {
  const Geometry &g;
  const Image &image;
  bool quality;
  int grid;
  double sx, sy;
  Sampler(const Geometry &geom, const Image &in, bool q, int n)
      : g(geom), image(in), quality(q), grid(n), sx(double(in.w) / geom.rw),
        sy(double(in.h) / geom.rh) {}
  Premul point(double X, double Y) const {
    auto p = g.local(X, Y);
    if (p[0] < 0 || p[1] < 0 || p[0] >= double(g.rw) || p[1] >= double(g.rh))
      return {};
    double x = p[0] * sx, y = p[1] * sy;
    Premul result;
    if (!quality) {
      int i = std::clamp(int(x), 0, image.w - 1),
          j = std::clamp(int(y), 0, image.h - 1);
      result.add(image.pixels[size_t(j) * image.w + i], 1.);
      return result;
    }
    // Clamp bilinear edge texels *inside* the analytic unrotated rectangle.
    // Outside samples above are transparent. This prevents an alpha halo or
    // artificial shrinking at the boundary of an otherwise opaque asset.
    x = std::clamp(x - .5, 0., double(image.w - 1));
    y = std::clamp(y - .5, 0., double(image.h - 1));
    int i = int(x), j = int(y), i2 = std::min(i + 1, image.w - 1),
        j2 = std::min(j + 1, image.h - 1);
    double fx = x - i, fy = y - j;
    const auto *r0 = image.pixels.data() + size_t(j) * image.w;
    const auto *r1 = image.pixels.data() + size_t(j2) * image.w;
    result.add(r0[i], (1 - fx) * (1 - fy));
    result.add(r0[i2], fx * (1 - fy));
    result.add(r1[i], (1 - fx) * fy);
    result.add(r1[i2], fx * fy);
    return result;
  }
  Premul pixel(int x, int y) const {
    if (grid == 1)
      return point(x + .5, y + .5);
    const auto center = g.local(x + .5, y + .5);
    const double radius =
        (std::abs(g.c) + std::abs(g.s)) * .5 * (1. - 1. / grid);
    const double x0 = center[0] - radius, x1 = center[0] + radius,
                 y0 = center[1] - radius, y1 = center[1] + radius;
    if (x1 < 0 || y1 < 0 || x0 >= g.rw || y0 >= g.rh)
      return {};
    const double lx = x0 * sx - .5, rx = x1 * sx - .5, ly = y0 * sy - .5,
                 ry = y1 * sy - .5;
    auto same_cell = [](double lo, double hi, int n) {
      if (n == 1 || hi <= 0 || lo >= n - 1)
        return true;
      if (lo < 0 || hi > n - 1)
        return false;
      return hi <= std::floor(lo) + 1.;
    };
    // Orthogonal inverse mapping of a symmetric square grid has zero
    // covariance between its two source axes. Within a single bilinear
    // interpolation cell (and no clamp/geometry boundary), averaging all
    // sub-samples of a premultiplied channel equals evaluating the centre.
    if (x0 >= 0 && y0 >= 0 && x1 < g.rw && y1 < g.rh &&
        same_cell(lx, rx, image.w) && same_cell(ly, ry, image.h))
      return point(x + .5, y + .5);
    if (image.has_alpha) {
      // All potentially sampled texels transparent: exact empty support.
      int l = int(std::clamp(lx, 0., double(image.w - 1))),
          r = std::min(image.w - 1,
                       int(std::clamp(rx, 0., double(image.w - 1))) + 1),
          t = int(std::clamp(ly, 0., double(image.h - 1))),
          b = std::min(image.h - 1,
                       int(std::clamp(ry, 0., double(image.h - 1))) + 1);
      bool found = false;
      for (int sy = t; sy <= b && !found; sy++)
        for (int sx = l; sx <= r; sx++)
          if (image.pixels[size_t(sy) * image.w + sx][3]) {
            found = true;
            break;
          }
      if (!found)
        return {};
    }
    // Fixed centre sub-samples in each output pixel, so fractional coverage
    // is deterministic across calls (no random temporal shimmer).
    Premul result;
    double n = grid;
    for (int j = 0; j < grid; j++)
      for (int i = 0; i < grid; i++)
        result.add(point(x + (i + .5) / n, y + (j + .5) / n));
    result.scale(1. / (n * n));
    return result;
  }
};

inline void apply(AVFrame *f, const Image &in, const Bounds &box,
                  double opacity, double angle_deg,
                  std::array<double, 2> anchor, bool quality) {
  using ravtrack::insist;
  insist(f && f->format == AV_PIX_FMT_YUV420P && f->width > 0 &&
             f->height > 0 && f->width % 2 == 0 && f->height % 2 == 0 &&
             f->width <= 32768 && f->height <= 32768,
         "rotation requires a bounded even-size yuv420p frame");
  insist(in.w > 0 && in.h > 0 && size_t(in.w) * in.h <= 16777216 &&
             in.pixels.size() == size_t(in.w) * in.h,
         "rotated artwork exceeds raster bounds");
  insist(ravtrack::unit(opacity), "invalid rotated layer opacity");
  Geometry g(f, box, angle_deg, anchor);
  if (opacity == 0 || g.rw <= 0 || g.rh <= 0)
    return;
  // Preserve the existing exact zero-angle compositing contract. The lead's
  // caller may route to a persistent cache to avoid rebuilding it each frame.
  if (std::remainder(angle_deg, 360.) == 0.) {
    if (quality) {
      ravresample::Cache cache;
      cache.apply(f, in, box, opacity);
    } else
      ravtrack::stamp(f, in, box, opacity);
    return;
  }
  if (g.empty())
    return;
  const uint64_t pixels = uint64_t(g.x1 - g.x0) * (g.y1 - g.y0);
  insist(pixels <= 16777216, "visible rotated extent exceeds 16 megapixels");
  // For reductions greater than 2:1, existing exact premultiplied area
  // filtering creates only a reduced (never enlarged) intermediate. This
  // avoids sparse sub-samples missing all detail of a heavily minified logo.
  const Image *image = &in;
  Image reduced{};
  if (quality) {
    int w = int(std::min<int64_t>(in.w, 2 * g.rw)),
        h = int(std::min<int64_t>(in.h, 2 * g.rh));
    if (w != in.w || h != in.h) {
      reduced = ravresample::window(in, w, h, 0, 0, w, h);
      image = &reduced;
    }
  }
  int grid = 1;
  if (quality && !(g.aligned_quarter && g.rw == image->w && g.rh == image->h))
    grid = pixels <= 4194304
               ? 4
               : 2; // At most 64 Mi point samples per layer/frame.
  Sampler sample(g, *image, quality, grid);
  auto blend = [](uint8_t d, double a, double premul, double op) {
    return uint8_t(std::clamp(
        std::lround(double(d) * (1. - op * a) + op * premul), 0L, 255L));
  };
  // Iterate subsampled chroma cells, not rows of independently overwritten
  // chroma. Accumulate exactly the affected alpha/premul color of all of the
  // four luma pixels (outside/clipped pixels implicitly contribute zero).
  for (int gy = g.y0 / 2; gy <= (g.y1 - 1) / 2; gy++) {
    auto *du = f->data[1] + int64_t(gy) * f->linesize[1];
    auto *dv = f->data[2] + int64_t(gy) * f->linesize[2];
    for (int gx = g.x0 / 2; gx <= (g.x1 - 1) / 2; gx++) {
      Premul sum;
      for (int y = std::max(gy * 2, g.y0); y < std::min(gy * 2 + 2, g.y1);
           y++) {
        auto *dy = f->data[0] + int64_t(y) * f->linesize[0];
        for (int x = std::max(gx * 2, g.x0); x < std::min(gx * 2 + 2, g.x1);
             x++) {
          auto p = sample.pixel(x, y);
          if (p.a <= 0)
            continue;
          dy[x] = blend(dy[x], p.a, p.y, opacity);
          sum.add(p);
        }
      }
      if (sum.a > 0) {
        du[gx] = blend(du[gx], sum.a * .25, sum.u * .25, opacity);
        dv[gx] = blend(dv[gx], sum.a * .25, sum.v * .25, opacity);
      }
    }
  }
}

} // namespace ravrotate
