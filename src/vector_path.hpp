// Finite native solid-fill path subset (M/L/H/V/Q/C/Z; signed relative
// variants). Original adaptive curve flattening and bounded 4x subscanline
// coverage.
#pragma once
#include <algorithm>
#include <array>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <json.hpp>
#include <limits>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ravpath {

inline void require(bool ok, const char *reason) {
  if (!ok)
    throw std::runtime_error(reason);
}
struct Point {
  double x = 0, y = 0;
};
inline Point operator+(Point a, Point b) { return {a.x + b.x, a.y + b.y}; }
inline Point operator-(Point a, Point b) { return {a.x - b.x, a.y - b.y}; }
inline Point operator*(Point a, double b) { return {a.x * b, a.y * b}; }
inline bool same(Point a, Point b) { return a.x == b.x && a.y == b.y; }
inline Point mid(Point a, Point b) { return (a + b) * .5; }

struct Affine {
  // SVG matrix order: x'=a*x+c*y+e, y'=b*x+d*y+f.
  double a = 1, b = 0, c = 0, d = 1, e = 0, f = 0;
  Point map(Point p) const {
    Point q{a * p.x + c * p.y + e, b * p.x + d * p.y + f};
    require(std::isfinite(q.x) && std::isfinite(q.y) &&
                std::abs(q.x) <= 65536 && std::abs(q.y) <= 65536,
            "transformed path coordinate exceeds +/-65536 px");
    return q;
  }
};
inline Affine affine(const nlohmann::json &shape) {
  if (!shape.contains("transform"))
    return {};
  auto &j = shape.at("transform");
  require(j.is_array() && j.size() == 6, "expected affine [a,b,c,d,e,f]");
  std::array<double, 6> a{};
  for (int k = 0; k < 6; k++) {
    require(j[k].is_number(), "affine coefficients must be numeric");
    a[k] = j[k].get<double>();
    require(std::isfinite(a[k]) && std::abs(a[k]) < 65537,
            "affine coefficient exceeds bounds");
  }
  return {a[0], a[1], a[2], a[3], a[4], a[5]};
}

class Lexer {
  std::string_view s;
  size_t i = 0;
  static bool space(char c) {
    return c == ' ' || c == '\n' || c == '\r' || c == '\t';
  }
  static bool digit(char c) { return c >= '0' && c <= '9'; }

public:
  explicit Lexer(std::string_view v) : s(v) {}
  void whitespace() {
    while (i < s.size() && space(s[i]))
      ++i;
  }
  // A comma may only appear between numeric parameters: the parser invokes
  // this check when expecting a number, not before a new instruction.
  double number(bool comma_ok = true) {
    whitespace();
    if (i < s.size() && s[i] == ',') {
      require(comma_ok, "comma before first path argument");
      ++i;
      whitespace();
    }
    size_t start = i;
    require(i < s.size(), "path number missing");
    if (s[i] == '-' || s[i] == '+')
      ++i;
    size_t n = 0;
    while (i < s.size() && digit(s[i])) {
      ++i;
      ++n;
    }
    if (i < s.size() && s[i] == '.') {
      ++i;
      while (i < s.size() && digit(s[i])) {
        ++i;
        ++n;
      }
    }
    require(n > 0, "invalid path number");
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
      ++i;
      if (i < s.size() && (s[i] == '-' || s[i] == '+'))
        ++i;
      size_t exponent = i;
      while (i < s.size() && digit(s[i]))
        ++i;
      require(i > exponent, "invalid path exponent");
    }
    size_t a = start + (s[start] == '+');
    double v = 0;
    auto result = std::from_chars(s.data() + a, s.data() + i, v);
    require(result.ec == std::errc{} && result.ptr == s.data() + i &&
                std::isfinite(v) && std::abs(v) <= 65536,
            "path number exceeds +/-65536 (or is nonfinite)");
    return v;
  }
  char next() {
    whitespace();
    return i < s.size() ? s[i] : '\0';
  }
  bool done() {
    whitespace();
    return i == s.size();
  }
  char command() { return s[i++]; }
};

struct Edge {
  Point first, last;
  int winding;
  double ymin() const { return first.y; }
  double ymax() const { return last.y; }
  double x_at(double y) const {
    return first.x + (last.x - first.x) * (y - first.y) / (last.y - first.y);
  }
};
struct Outline {
  std::vector<Edge> edges;
  int segments = 0, commands = 0;
  double min_x = std::numeric_limits<double>::infinity(), max_x = -min_x;
  void line(Point a, Point b) {
    ++segments;
    require(segments <= 65536, "path exceeds 65536 flattened segments");
    min_x = std::min({min_x, a.x, b.x});
    max_x = std::max({max_x, a.x, b.x});
    if (a.y == b.y)
      return; // horizontal edges never cross the scanline
    if (a.y < b.y)
      edges.push_back({a, b, 1});
    else
      edges.push_back({b, a, -1});
  }
};
inline double distance2(Point p, Point a, Point b) {
  auto v = b - a, w = p - a;
  double len = v.x * v.x + v.y * v.y;
  double t = len ? std::clamp((w.x * v.x + w.y * v.y) / len, 0., 1.) : 0.;
  auto q = w - v * t;
  return q.x * q.x + q.y * q.y;
}
inline void quadratic(Outline &p, Point a, Point b, Point c, int depth = 0) {
  if (distance2(b, a, c) <= .01) {
    p.line(a, c);
    return;
  }
  require(depth < 18, "quadratic cannot flatten to 0.1 px within depth budget");
  auto l = mid(a, b), r = mid(b, c), m = mid(l, r);
  quadratic(p, a, l, m, depth + 1);
  quadratic(p, m, r, c, depth + 1);
}
inline void cubic(Outline &p, Point a, Point b, Point c, Point d,
                  int depth = 0) {
  if (std::max(distance2(b, a, d), distance2(c, a, d)) <= .01) {
    p.line(a, d);
    return;
  }
  require(depth < 18, "cubic cannot flatten to 0.1 px within depth budget");
  auto ab = mid(a, b), bc = mid(b, c), cd = mid(c, d), abc = mid(ab, bc),
       bcd = mid(bc, cd), m = mid(abc, bcd);
  cubic(p, a, ab, abc, m, depth + 1);
  cubic(p, m, bcd, cd, d, depth + 1);
}

inline Outline parse(std::string_view data, Affine matrix) {
  require(!data.empty() && data.size() <= 65536,
          "path data must be 1..65536 bytes");
  Lexer l(data);
  Outline out;
  Point current{}, start{};
  bool active = false, initialized = false;
  char cmd = 0;
  auto close = [&]() {
    if (active && !same(current, start))
      out.line(matrix.map(current), matrix.map(start));
    active = false;
  };
  auto ensure = [&]() {
    require(initialized, "path must begin with moveto");
    if (!active) {
      start = current;
      active = true;
    }
  };
  while (!l.done()) {
    ++out.commands;
    require(out.commands <= 8192, "path exceeds 8192 command groups");
    char n = l.next();
    bool explicit_cmd = (n >= 'A' && n <= 'Z') || (n >= 'a' && n <= 'z');
    if (explicit_cmd)
      cmd = l.command();
    bool relative = cmd >= 'a' && cmd <= 'z';
    char upper = relative ? char(cmd - 'a' + 'A') : cmd;
    auto value = [&](bool first = false) {
      return l.number(!first || !explicit_cmd);
    };
    auto pair = [&](bool first = false) {
      Point p{value(first), value()};
      return relative ? current + p : p;
    };
    if (upper == 'M') {
      Point p = pair(true);
      close();
      current = start = p;
      matrix.map(current);
      active = true;
      initialized = true;
      cmd = relative ? 'l' : 'L'; // repeated moveto pairs are implicit lineto.
    } else if (upper == 'Z') {
      require(explicit_cmd && initialized, "invalid closepath");
      close();
      current = start;
      cmd = 0;
    } else if (upper == 'L' || upper == 'H' || upper == 'V') {
      ensure();
      Point p = current;
      if (upper == 'L')
        p = pair(true);
      if (upper == 'H') {
        double t = value(true);
        p.x = relative ? p.x + t : t;
      }
      if (upper == 'V') {
        double t = value(true);
        p.y = relative ? p.y + t : t;
      }
      out.line(matrix.map(current), matrix.map(p));
      current = p;
    } else if (upper == 'Q') {
      ensure();
      auto b = pair(true), c = pair();
      quadratic(out, matrix.map(current), matrix.map(b), matrix.map(c));
      current = c;
    } else if (upper == 'C') {
      ensure();
      auto b = pair(true), c = pair(), d = pair();
      cubic(out, matrix.map(current), matrix.map(b), matrix.map(c),
            matrix.map(d));
      current = d;
    } else
      throw std::runtime_error(std::string("unsupported SVG path command: ") +
                               (cmd ? std::string(1, cmd) : "(none)"));
    require(std::abs(current.x) <= 65536 && std::abs(current.y) <= 65536,
            "relative path coordinates exceed bounds");
  }
  close();
  return out;
}

struct ActiveEdge {
  const Edge *edge;
  int first, last;
};
inline int sample_index(double q, int limit) {
  // Pixel x and y are continuous viewport-edge coordinates. Subsample centre
  // is (k+.5)/4, so this is the first sample centre at or above q.
  return int(std::clamp(std::ceil(q * 4 - .5), 0., double(limit)));
}

template <class Canvas, class Color>
void rasterize(Canvas &c, const nlohmann::json &shp, const Color &fill) {
  require(shp.at("d").is_string(), "path d must be a string");
  std::string rule = shp.value("fill_rule", std::string("nonzero"));
  require(rule == "nonzero" || rule == "evenodd",
          "path fill_rule must be nonzero or evenodd");
  auto outline = parse(shp.at("d").get_ref<const std::string &>(), affine(shp));
  // Charge even completely clipped or alpha-zero geometry for parsing /
  // flattening, before proceeding to scan samples.
  c.spend(uint64_t(outline.commands) + outline.segments * 4ULL);
  if (outline.edges.empty() || !fill[3])
    return;
  std::vector<ActiveEdge> sorted;
  sorted.reserve(outline.edges.size());
  int first = 4 * c.height(), last = 0;
  for (auto &e : outline.edges) {
    int lo = sample_index(e.ymin(), 4 * c.height()),
        hi = sample_index(e.ymax(), 4 * c.height());
    if (lo < hi) {
      sorted.push_back({&e, lo, hi});
      first = std::min(first, lo);
      last = std::max(last, hi);
    }
  }
  if (sorted.empty())
    return;
  std::sort(sorted.begin(), sorted.end(),
            [](auto &a, auto &b) { return a.first < b.first; });
  int left = std::clamp(int(std::floor(outline.min_x)), 0, c.width()),
      right = std::clamp(int(std::ceil(outline.max_x)), 0, c.width());
  if (left >= right)
    return;
  const int width = right - left;
  c.spend(uint64_t(width) *
          ((last + 3) / 4 - first / 4)); // coverage arrays + each final pixel
  std::vector<ActiveEdge> active;
  std::vector<std::pair<double, int>> hits;
  std::vector<int> coverage(width), diff(width + 1);
  size_t next = 0;
  auto add_span = [&](double a, double b) {
    int A = sample_index(a, 4 * c.width()) - left * 4,
        B = sample_index(b, 4 * c.width()) - left * 4;
    A = std::clamp(A, 0, width * 4);
    B = std::clamp(B, 0, width * 4);
    if (A >= B)
      return;
    int p = A / 4, q = (B - 1) / 4;
    if (p == q) {
      coverage[p] += B - A;
      return;
    }
    coverage[p] += (p + 1) * 4 - A;
    coverage[q] += B - q * 4;
    if (p + 1 < q) {
      diff[p + 1] += 4;
      diff[q] -= 4;
    }
  };
  for (int y = first / 4; y < (last + 3) / 4; y++) {
    std::fill(coverage.begin(), coverage.end(), 0);
    std::fill(diff.begin(), diff.end(), 0);
    for (int k = 0; k < 4; k++) {
      const int sy = y * 4 + k;
      while (next < sorted.size() && sorted[next].first <= sy)
        active.push_back(sorted[next++]);
      active.erase(std::remove_if(active.begin(), active.end(),
                                  [&](auto &e) { return e.last <= sy; }),
                   active.end());
      if (active.empty())
        continue;
      c.spend(uint64_t(active.size()) * (2 + std::bit_width(active.size())));
      hits.clear();
      const double sample = (sy + .5) / 4.;
      for (auto &e : active)
        hits.push_back({e.edge->x_at(sample), e.edge->winding});
      std::sort(hits.begin(), hits.end(),
                [](auto a, auto b) { return a.first < b.first; });
      int winding = 0;
      double previous = hits.front().first;
      for (auto [x, sign] : hits) {
        if (rule == "evenodd" ? winding % 2 != 0 : winding != 0)
          add_span(previous, x);
        winding += sign;
        previous = x;
      }
    }
    int carry = 0;
    for (int x = 0; x < width; x++) {
      carry += diff[x];
      int n = carry + coverage[x];
      require(n >= 0 && n <= 16, "invalid path coverage");
      if (n)
        c.over(left + x, y, fill, unsigned((n * 255 + 8) / 16));
    }
  }
}

} // namespace ravpath
