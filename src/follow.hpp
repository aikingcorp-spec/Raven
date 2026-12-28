// Seeded, forward-only appearance tracking on decoded luma. Original
// implementation. Coordinates use half-open canvas-edge units, not integer
// pixel centres.
#pragma once
#include "native_media.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <memory>
#include <vector>

namespace ravfollow {
struct Box {
  double cx, cy, w, h;
};
struct Hit {
  Box b;
  double q = -1;
};

// One compact integral image per frame. Row/column samples are averaged rather
// than stretching/cropping decoded pixels. Even at 8K, scoring stays bounded.
struct Plane {
  int w = 0, h = 0, step = 1;
  std::vector<int32_t> sat;
  std::vector<unsigned char> pix;
  explicit Plane(const AVFrame *f, int channel = 0) {
    const int sh = channel ? 1 : 0;
    step = std::max(1, (std::max(f->width, f->height) + 767) / 768);
    w = (f->width + step - 1) / step;
    h = (f->height + step - 1) / step;
    sat.assign(size_t(w + 1) * (h + 1), 0);
    pix.resize(size_t(w) * h);
    for (int y = 0; y < h; y++) {
      int row = 0;
      const int sy = y * step,
                y1 = std::min(f->height - 1, sy + (3 * step) / 4);
      const auto *a = f->data[channel] +
                      ((sy + std::min(step / 4, f->height - 1 - sy)) >> sh) *
                          f->linesize[channel];
      const auto *b = f->data[channel] + (y1 >> sh) * f->linesize[channel];
      for (int x = 0; x < w; x++) {
        const int sx = x * step,
                  x0 = std::min(f->width - 1, sx + step / 4) >> sh,
                  x1 = std::min(f->width - 1, sx + (3 * step) / 4) >> sh;
        pix[size_t(y) * w + x] = (a[x0] + a[x1] + b[x0] + b[x1] + 2) / 4;
        row += pix[size_t(y) * w + x];
        sat[size_t(y + 1) * (w + 1) + x + 1] =
            sat[size_t(y) * (w + 1) + x + 1] + row;
      }
    }
  }
  int sum(int l, int t, int r, int d) const {
    auto a = sat.data() + size_t(t) * (w + 1),
         b = sat.data() + size_t(d) * (w + 1);
    return b[r] - b[l] - a[r] + a[l];
  }
};

template <int N> struct Patch {
  std::array<float, N * N> a{};
  std::array<int, N + 1> col{}, row{};
  void read(const Plane &p, Box b) {
    for (int i = 0; i <= N; i++) {
      col[i] = int(std::lround(b.cx + b.w * (double(i) / N - .5)));
      row[i] = int(std::lround(b.cy + b.h * (double(i) / N - .5)));
    }
    for (int j = 0; j < N; j++)
      for (int i = 0; i < N; i++) {
        const int l = col[i], t = row[j], r = std::max(l + 1, col[i + 1]),
                  d = std::max(t + 1, row[j + 1]);
        const int idx = j * N + i;
        // Drop, not clamp, clipped template cells: the full geometry remains
        // stable when part of the artwork travels outside the viewport.
        a[idx] = (l < 0 || t < 0 || r > p.w || d > p.h)
                     ? -1.f
                     : float(p.sum(l, t, r, d)) / ((r - l) * (d - t));
      }
  }
  double deviation() const {
    double sum = 0, squares = 0;
    int n = 0;
    for (float x : a)
      if (x >= 0) {
        sum += x;
        squares += x * x;
        ++n;
      }
    return n ? std::sqrt(std::max(0., squares / n - (sum / n) * (sum / n)))
             : 0.;
  }
  // Match seed and observation directly; subtracting each mean allows an
  // illumination offset, while edge agreement suppresses low-texture impostors.
  double compare(const Patch &s) const {
    double x = 0, y = 0, xx = 0, yy = 0, xy = 0, ex = 0, ey = 0, exy = 0;
    int n = 0;
    auto edge = [&](int i, int j) {
      if (a[j] < 0 || s.a[j] < 0)
        return;
      double u = a[i] - a[j], v = s.a[i] - s.a[j];
      ex += u * u;
      ey += v * v;
      exy += u * v;
    };
    for (int k = 0; k < N * N; k++)
      if (a[k] >= 0 && s.a[k] >= 0) {
        double u = a[k], v = s.a[k];
        x += u;
        y += v;
        xx += u * u;
        yy += v * v;
        xy += u * v;
        ++n;
        if (k % N)
          edge(k, k - 1);
        if (k >= N)
          edge(k, k - N);
      }
    if (n * 100 < N * N * 54)
      return -1;
    double vx = std::max(0., xx - x * x / n), vy = std::max(0., yy - y * y / n);
    if (vy < n * 1.25 || vx < n * .8 || ey < 1 || ex < 1)
      return -1;
    double cc = (xy - x * y / n) / std::sqrt(vx * vy),
           gc = exy / std::sqrt(ex * ey);
    double coverage = double(n) / (N * N);
    double magn =
        std::abs(std::log((std::sqrt(vx / n) + 3) / (std::sqrt(vy / n) + 3)));
    return .68 * cc + .32 * gc - .12 * std::min(2., magn) -
           .002 * std::min(70., std::abs(x - y) / n) - .07 * (1 - coverage);
  }
};

// Estimate local, independently observable motion rather than repeatedly
// resizing a box to match evolving text. Features are stratified in the last
// accepted ROI, compared only with the next frame, and checked for geometric
// agreement. This is not an optical-flow library or a learned detector.
struct Flow {
  static constexpr int N = 7, K = N * N;
  struct Feature {
    int x, y;
    float quality;
    std::array<float, K> patch;
    double norm;
  };
  std::vector<Feature> feats;
  struct Pair {
    double x, y, X, Y;
  };
  void prime(const Plane &p, Box b) {
    feats.clear();
    auto at = [&](int x, int y) { return int(p.pix[size_t(y) * p.w + x]); };
    for (int j = 0; j < 5; j++)
      for (int i = 0; i < 7; i++) {
        auto intersect = [](double x, int hi) {
          return std::clamp(int(std::lround(x)), 4, hi - 4);
        };
        if (p.w < 10 || p.h < 10)
          return;
        int l = intersect(b.cx + b.w * (i / 7. - .5), p.w),
            r = intersect(b.cx + b.w * ((i + 1) / 7. - .5), p.w);
        int t = intersect(b.cy + b.h * (j / 5. - .5), p.h),
            d = intersect(b.cy + b.h * ((j + 1) / 5. - .5), p.h);
        int sx = 0, sy = 0;
        double best = 10;
        int stride = std::max(1, std::min((r - l) / 8, (d - t) / 8));
        for (int y = t; y < d; y += stride)
          for (int x = l; x < r; x += stride) {
            double xx = 0, yy = 0, xy = 0;
            for (int v = -1; v <= 1; v++)
              for (int u = -1; u <= 1; u++) {
                int gx = at(x + u + 1, y + v) - at(x + u - 1, y + v),
                    gy = at(x + u, y + v + 1) - at(x + u, y + v - 1);
                xx += gx * gx;
                yy += gy * gy;
                xy += gx * gy;
              }
            double q = (xx + yy - std::hypot(xx - yy, 2 * xy)) * .5;
            if (q > best) {
              best = q;
              sx = x;
              sy = y;
            }
          }
        if (!sx)
          continue;
        Feature f{sx, sy, float(best), {}, 0};
        double mean = 0;
        for (int y = -3; y <= 3; y++)
          for (int x = -3; x <= 3; x++) {
            float v = at(sx + x, sy + y);
            f.patch[(y + 3) * 7 + x + 3] = v;
            mean += v;
          }
        mean /= K;
        for (float &v : f.patch) {
          v -= mean;
          f.norm += v * v;
        }
        if (f.norm > 45)
          feats.push_back(f);
      }
  }
  static double corr(const Plane &p, int x, int y, const Feature &f) {
    double sum = 0, ss = 0, dot = 0;
    int i = 0;
    for (int j = -3; j <= 3; j++) {
      const unsigned char *row = p.pix.data() + size_t(y + j) * p.w + x - 3;
      for (int k = 0; k < N; k++, i++) {
        double v = row[k];
        sum += v;
        ss += v * v;
        dot += f.patch[i] * v;
      }
    }
    double var = ss - sum * sum / K;
    if (var < 18)
      return -1;
    return dot / std::sqrt(f.norm * var);
  }
  // RANSAC over pairs followed by inlier-only affine refit (when conditioned).
  // The direct photometric search still acts as an independent identity gate.
  struct Support {
    int matched = 0, inliers = 0;
    double residual = -1;
  };
  bool estimate(const Plane &p, Box old, Box hint, Box &out,
                Support &support) const {
    std::vector<Pair> pairs;
    int rad = std::clamp(int(std::ceil(.09 * std::max(old.w, old.h))), 5, 23);
    for (auto &f : feats) {
      int px = int(std::lround(hint.cx + (f.x - old.cx) * hint.w / old.w));
      int py = int(std::lround(hint.cy + (f.y - old.cy) * hint.h / old.h));
      int xmin = std::max(3, px - rad), xmax = std::min(p.w - 4, px + rad);
      int ymin = std::max(3, py - rad), ymax = std::min(p.h - 4, py + rad);
      if (xmin > xmax || ymin > ymax)
        continue;
      struct Peak {
        int x = 0, y = 0;
        double q = -1;
      };
      Peak best, alt;
      auto put = [&](Peak t) {
        if (t.q > best.q) {
          if (std::abs(t.x - best.x) > 2 || std::abs(t.y - best.y) > 2)
            alt = best;
          best = t;
        } else if (t.q > alt.q &&
                   (std::abs(t.x - best.x) > 2 || std::abs(t.y - best.y) > 2))
          alt = t;
      };
      // Always include identical coordinates: coarse grid parity should not
      // introduce motion into a static binding.
      if (f.x >= xmin && f.x <= xmax && f.y >= ymin && f.y <= ymax)
        put({f.x, f.y, corr(p, f.x, f.y, f)});
      for (int y = ymin; y <= ymax; y += 2)
        for (int x = xmin; x <= xmax; x += 2)
          put({x, y, corr(p, x, y, f)});
      auto a = best, b = alt;
      for (auto c : {a, b})
        if (c.q > -.9)
          for (int y = std::max(ymin, c.y - 2); y <= std::min(ymax, c.y + 2);
               y++)
            for (int x = std::max(xmin, c.x - 2); x <= std::min(xmax, c.x + 2);
                 x++)
              put({x, y, corr(p, x, y, f)});
      if (best.q > .84 && best.q - alt.q > .025)
        pairs.push_back(
            {double(f.x), double(f.y), double(best.x), double(best.y)});
    }
    support.matched = int(pairs.size());
    if (pairs.size() < 5)
      return false;
    double threshold = std::clamp(.012 * std::min(old.w, old.h), 1.5, 3.2);
    struct Transform {
      double a, b, c, d, tx, ty;
    };
    auto residual = [](const Transform &t, const Pair &q) {
      return std::hypot(t.a * q.x + t.b * q.y + t.tx - q.X,
                        t.c * q.x + t.d * q.y + t.ty - q.Y);
    };
    int nbest = 0;
    double errbest = 1e30;
    Transform transform{};
    for (size_t i = 0; i < pairs.size(); i++)
      for (size_t j = 0; j < i; j++) {
        const auto &u = pairs[i];
        const auto &v = pairs[j];
        double x = u.x - v.x, y = u.y - v.y, X = u.X - v.X, Y = u.Y - v.Y,
               S = x * x + y * y;
        if (S < 36)
          continue;
        double a = (x * X + y * Y) / S, b = (x * Y - y * X) / S;
        if (a < .76 || a > 1.30 || std::abs(b) > .3)
          continue;
        Transform t{
            a, -b, b, a, u.X - a * u.x + b * u.y, u.Y - b * u.x - a * u.y};
        int n = 0;
        double error = 0;
        for (auto &q : pairs) {
          double d = residual(t, q);
          if (d <= threshold) {
            ++n;
            error += d;
          }
        }
        if (n > nbest || (n == nbest && error < errbest)) {
          nbest = n;
          errbest = error;
          transform = t;
        }
      }
    support.inliers = nbest;
    if (nbest < 5 || nbest * 2 < int(pairs.size()))
      return false;
    std::vector<Pair> in;
    double ux = 0, uy = 0, mx = 0, my = 0;
    for (auto &q : pairs)
      if (residual(transform, q) <= threshold) {
        in.push_back(q);
        ux += q.x;
        uy += q.y;
        mx += q.X;
        my += q.Y;
      }
    ux /= nbest;
    uy /= nbest;
    mx /= nbest;
    my /= nbest;
    double u = 0, v = 0, w = 0, ax = 0, bx = 0, ay = 0, by = 0;
    for (auto &q : in) {
      double x = q.x - ux, y = q.y - uy, X = q.X - mx, Y = q.Y - my;
      u += x * x;
      v += y * y;
      w += x * y;
      ax += x * X;
      bx += y * X;
      ay += x * Y;
      by += y * Y;
    }
    // Reject a cluster of similar glyphs; estimating whole-object scale from
    // a few nearly collinear points is ill-conditioned.
    double det = u * v - w * w;
    if (det < .09 * u * v || u < nbest * std::pow(.08 * old.w, 2) ||
        v < nbest * std::pow(.08 * old.h, 2))
      return false;
    double a = (ax * v - bx * w) / det, b = (bx * u - ax * w) / det,
           c = (ay * v - by * w) / det, d = (by * u - ay * w) / det;
    if (a < .78 || a > 1.25 || d < .78 || d > 1.25 || std::abs(b) > .30 ||
        std::abs(c) > .30)
      return false;
    Transform fit{a, b, c, d, mx - a * ux - b * uy, my - c * ux - d * uy};
    double sq = 0;
    for (auto &q : in) {
      double e = residual(fit, q);
      sq += e * e;
    }
    support.residual = p.step * std::sqrt(sq / nbest);
    out = {mx + a * (old.cx - ux) + b * (old.cy - uy),
           my + c * (old.cx - ux) + d * (old.cy - uy), old.w * std::hypot(a, c),
           old.h * std::hypot(b, d)};
    return true;
  }
};
class Follower {
  const Box seed;
  Box last;
  Patch<5> seed5, live5;
  Patch<12> seed12, live12, seedrim, liverim;
  bool textured = false;
  static Box rim_box(Box b) {
    b.w *= 1.24;
    b.h *= 1.24;
    return b;
  }
  static Patch<12> rim(const Plane &p, Box b) {
    Patch<12> q;
    q.read(p, rim_box(b));
    // Exclude the mutable content area; keep the inside/outside bands of the
    // surface.
    for (int y = 3; y < 9; y++)
      for (int x = 3; x < 9; x++)
        q.a[12 * y + x] = -1;
    return q;
  }
  static double evidence(double anchor, double live) {
    // The previous accepted appearance can explain gradual content changes but
    // it cannot erase the immutable anchor or unilaterally validate a new
    // object.
    return std::max(anchor, .76 * live + .24 * std::max(-.15, anchor));
  }
  double dx = 0, dy = 0;
  int miss = 0;
  Flow flow;
  struct Pool {
    static constexpr int cap = 8;
    int n = 0;
    std::array<Hit, cap> a{};
    void put(Hit t) {
      if (t.q <= -.5 || (n == cap && t.q <= a[n - 1].q))
        return;
      for (int i = 0; i < n; i++) {
        auto &v = a[i].b;
        if (std::abs(t.b.cx - v.cx) < .27 * std::min(v.w, t.b.w) &&
            std::abs(t.b.cy - v.cy) < .27 * std::min(v.h, t.b.h) &&
            std::abs(std::log(v.w / t.b.w)) < .32) {
          if (t.q <= a[i].q)
            return;
          for (int j = i + 1; j < n; j++)
            a[j - 1] = a[j];
          --n;
          break;
        }
      }
      int i = std::min(n, cap - 1);
      if (n < cap)
        ++n;
      while (i > 0 && t.q > a[i - 1].q) {
        a[i] = a[i - 1];
        --i;
      }
      a[i] = t;
    }
  };
  static double fraction(const Box &a, const Box &b) {
    double w = std::max(0., std::min(a.cx + a.w / 2, b.cx + b.w / 2) -
                                std::max(a.cx - a.w / 2, b.cx - b.w / 2));
    double h = std::max(0., std::min(a.cy + a.h / 2, b.cy + b.h / 2) -
                                std::max(a.cy - a.h / 2, b.cy - b.h / 2));
    return w * h / (a.w * a.h + b.w * b.h - w * h);
  }

public:
  int ambiguous = 0, absent = 0;
  Json audit = Json::object();
  std::array<int, 3> levels{};
  Follower(const Plane &p, Box b) : seed(b), last(b) {
    seed5.read(p, b);
    seed12.read(p, b);
    seedrim = rim(p, b);
    live5 = seed5;
    live12 = seed12;
    liverim = seedrim;
    textured = seed12.compare(seed12) > .5;
    flow.prime(p, b);
  }
  Hit next(const Plane &p) {
    if (!textured) {
      ++miss;
      ++absent;
      return {last, -1};
    }
    const double px = last.cx + dx * std::min(miss + 1, 4),
                 py = last.cy + dy * std::min(miss + 1, 4);
    const double rx =
                     std::max(8., last.w * .65) * (1 + std::min(miss, 4) * .35),
                 ry =
                     std::max(8., last.h * .65) * (1 + std::min(miss, 4) * .35);
    Pool seeds;
    auto scan = [&](bool global) {
      int nscale = global ? 2 : 1;
      for (int k = -nscale; k <= nscale; k++) {
        double sc = std::pow(global ? 1.25 : 1.13, k);
        double w = last.w * sc, h = last.h * sc;
        if (w < 6 || h < 6 || w < .35 * seed.w || w > 3. * seed.w)
          continue;
        double xmin = global ? 0 : std::max(-w * .08, px - rx),
               xmax = global ? p.w : std::min(p.w + w * .08, px + rx);
        double ymin = global ? 0 : std::max(-h * .08, py - ry),
               ymax = global ? p.h : std::min(p.h + h * .08, py + ry);
        double sx = std::max(global ? std::max(2., p.w / 85.) : 1., w * .13),
               sy = std::max(global ? std::max(2., p.h / 65.) : 1., h * .13);
        for (double y = ymin; y <= ymax; y += sy)
          for (double x = xmin; x <= xmax; x += sx) {
            Box b{x, y, w, h};
            Patch<5> a;
            a.read(p, b);
            seeds.put({b, evidence(a.compare(seed5), a.compare(live5))});
          }
      }
    };
    scan(false);
    if (miss > 0 && (miss <= 3 || miss % 4 == 0))
      scan(true);
    // Ensure the constant-velocity hypothesis participates even when a fairly
    // uniform coarse template couldn't rank it (e.g. sparse thin lettering).
    Box predicted{px, py, last.w, last.h};
    auto finer = [&](Box b, double *anchor = nullptr) {
      Patch<12> a;
      a.read(p, b);
      auto r = rim(p, b);
      auto composite = [](double in, double rim) {
        // A changing background must not veto an interior-supported match.
        // The exterior may assist only when supported by some interior
        // evidence.
        return std::max(in, .59 * rim + .41 * std::max(-.15, in));
      };
      double fixed = composite(a.compare(seed12), r.compare(seedrim));
      double recent = composite(a.compare(live12), r.compare(liverim));
      if (anchor)
        *anchor = fixed;
      return evidence(fixed, recent);
    };
    Pool refined;
    auto climb = [&](Box start) {
      Hit best{start, finer(start)};
      for (double step : {.09, .04, .018}) {
        auto c = best.b;
        for (int z = -1; z <= 1; z++)
          for (int j = -1; j <= 1; j++)
            for (int i = -1; i <= 1; i++) {
              if (!z && !i && !j)
                continue;
              double scale = 1 + step * z;
              Box b{c.cx + i * std::max(.52, step * c.w),
                    c.cy + j * std::max(.52, step * c.h), c.w * scale,
                    c.h * scale};
              if (b.w < 6 || b.h < 6 || b.w < .35 * seed.w || b.w > 3. * seed.w)
                continue;
              double q = finer(b);
              if (q > best.q)
                best = {b, q};
            }
      }
      refined.put(best);
    };
    climb(last);
    climb(predicted);
    for (int i = 0; i < seeds.n; i++)
      climb(seeds.a[i].b);
    Hit best = refined.n ? refined.a[0] : Hit{last, -1};
    bool tie = false;
    for (int i = 1; i < refined.n; i++) {
      if (refined.a[i].q >= best.q - .035 &&
          fraction(best.b, refined.a[i].b) < .35) {
        tie = true;
        break;
      }
    }
    if (best.q < (miss ? .76 : .70) || tie) {
      ++miss;
      tie ? ++ambiguous : ++absent;
      return {last, -1};
    }
    double anchor = -1, disagreement = -1;
    finer(best.b, &anchor);
    Flow::Support supp;
    const char *fit = "appearance";
    if (!miss) {
      Box projected{};
      if (flow.estimate(p, last, best.b, projected, supp) &&
          fraction(projected, best.b) > .50) {
        double q = finer(projected);
        // Compare both positions and shape: agreeing centres alone do not
        // validate the corners of a UI replacement.
        disagreement =
            p.step * std::max({std::abs(best.b.cx - projected.cx),
                               std::abs(best.b.cy - projected.cy),
                               std::abs(best.b.w - projected.w) / 2,
                               std::abs(best.b.h - projected.h) / 2});
        double geom_limit = 3. * seed.w;
        if (q > .62 && q >= best.q - .19 && projected.w >= 6 &&
            projected.h >= 6 && projected.w <= geom_limit &&
            projected.h <= 3. * seed.h && projected.w >= .35 * seed.w &&
            projected.h >= .35 * seed.h) {
          // Geometric flow is superior on reflowing content. If the immutable
          // reference still corroborates an absolute position, blend back
          // toward that measurement to prevent integration drift.
          double abs_weight = std::clamp((anchor - .84) / .11, 0., 1.);
          const Box matched = best.b;
          auto blend = [&](double g, double v) {
            return g + (v - g) * abs_weight;
          };
          best.b = {
              blend(projected.cx, matched.cx), blend(projected.cy, matched.cy),
              blend(projected.w, matched.w), blend(projected.h, matched.h)};
          best.q = finer(best.b, &anchor);
          fit = abs_weight > .05 ? "flow+anchor" : "relative-flow";
        }
      }
    }
    int level = 1;
    // "Agreed" reports independent-method agreement, NOT a bound on the
    // unknown true target. Manual keyframes remain necessary for exact edits.
    if (disagreement >= 0 && disagreement <= 3 && anchor > .88 &&
        supp.inliers >= 8 && supp.inliers >= .7 * supp.matched &&
        supp.residual >= 0 && supp.residual <= 1.5)
      level = 2;
    if (miss || (disagreement > 8 && anchor < .88) || best.q < .77)
      level = 0;
    ++levels[level];
    audit = {{"class", level == 2   ? "cross-checked"
                       : level == 1 ? "coarse"
                                    : "review"},
             {"source", fit},
             {"seed_similarity", anchor},
             {"matched_points", supp.matched},
             {"inliers", supp.inliers},
             {"motion_fit_rms_px",
              supp.residual >= 0 ? Json(supp.residual) : Json(nullptr)},
             {"method_disagreement_px",
              disagreement >= 0 ? Json(disagreement) : Json(nullptr)}};
    flow.prime(p, best.b);
    double d = 1. + miss;
    dx = (best.b.cx - last.cx) / d;
    dy = (best.b.cy - last.cy) / d;
    miss = 0;
    last = best.b;
    if (best.q > .77) {
      live5.read(p, last);
      live12.read(p, last);
      liverim = rim(p, last);
    }
    return best;
  }
};

inline Json follow_file(const std::string &video, int seed_frame,
                        std::array<double, 4> seed_box) {
  require(seed_frame >= 0 && seed_frame < 1000000,
          "seed frame outside allowed range");
  for (double v : seed_box)
    require(std::isfinite(v), "non-finite seed box");
  require(seed_box[0] >= 0 && seed_box[1] >= 0 && seed_box[2] > 0 &&
              seed_box[3] > 0 && seed_box[0] + seed_box[2] <= 1.0000001 &&
              seed_box[1] + seed_box[3] <= 1.0000001,
          "seed must be fully visible with normalized X Y W H");
  Media m;
  m.open(video.c_str());
  const int w = m.dec->width, h = m.dec->height;
  int measured = 0, channel = 0;
  std::unique_ptr<Follower> f;
  Json segs = Json::array(), keys = Json::array();
  auto close = [&]() {
    if (!keys.empty()) {
      segs.push_back({{"keys", std::move(keys)}});
      keys = Json::array();
    }
  };
  m.run([&](AVFrame *frame, int n) {
    require(n < 1000000, "follow input exceeds one million frames");
    if (n < seed_frame)
      return;
    Plane p(frame, channel);
    if (n == seed_frame) {
      Box b{(seed_box[0] + seed_box[2] * .5) * w / p.step,
            (seed_box[1] + seed_box[3] * .5) * h / p.step,
            seed_box[2] * w / p.step, seed_box[3] * h / p.step};
      require(b.w >= 8 && b.h >= 8,
              "seed must cover at least 8x8 tracking samples");
      Patch<12> lookup;
      lookup.read(p, b);
      double luma = lookup.deviation();
      // Isoluminant graphics have no signal in Y, but their chroma-plane
      // texture may be excellent. Choose one channel once, never after a miss.
      if (luma < 6.) {
        double best = std::max(4., luma * 2.);
        for (int c = 1; c <= 2; c++) {
          Plane alt(frame, c);
          lookup.read(alt, b);
          double d = lookup.deviation();
          if (d > best) {
            channel = c;
            best = d;
            p = std::move(alt);
          }
        }
      }
      f = std::make_unique<Follower>(p, b);
      keys.push_back({{"frame", n},
                      {"box", seed_box},
                      {"confidence", 1.},
                      {"evidence", {{"class", "user-seed"}}}});
      ++measured;
      return;
    }
    auto hit = f->next(p);
    if (hit.q < 0) {
      close();
      return;
    }
    auto b = hit.b;
    std::array<double, 4> norm{(b.cx - b.w * .5) * p.step / w,
                               (b.cy - b.h * .5) * p.step / h, b.w * p.step / w,
                               b.h * p.step / h};
    keys.push_back({{"frame", n},
                    {"box", norm},
                    {"confidence", std::clamp(hit.q, 0., 1.)},
                    {"evidence", f->audit}});
    ++measured;
  });
  require(bool(f), "seed frame beyond EOF");
  close();
  return {{"schema", "raven.track/v1"},
          {"method", "seeded-luma-edges/v1"},
          {"frames", m.count},
          {"fps", av_q2d(m.fps)},
          {"source_size", {w, h}},
          {"seed_frame", seed_frame},
          {"seed_box", seed_box},
          {"signal_plane", channel == 0   ? "Y"
                           : channel == 1 ? "Cb"
                                          : "Cr"},
          {"segments", std::move(segs)},
          {"summary",
           {{"measured", measured},
            {"absent", f->absent},
            {"ambiguous", f->ambiguous},
            {"before_seed", seed_frame},
            {"review", f->levels[0]},
            {"coarse", f->levels[1]},
            {"cross_checked", f->levels[2]}}},
          {"limits",
           {"No pixel-level replacement guarantee. Cross-checked means the "
            "measured methods agreed, not that ground truth is known.",
            "Forward only. Confidence is a visual match score, not a "
            "calibrated probability.",
            "Uses seed appearance and isotropic scale; does not infer semantic "
            "identity, rotation or perspective."}}};
}
} // namespace ravfollow
