// Raven native edit primitives. Original implementation; decoded YUV420 planes
// only.
#pragma once
#include "native_media.hpp"
#include "png_asset.hpp"
#include "utf8_io.hpp"
#include "vector_asset.hpp"
#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <limits>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <vector>

namespace ravtrack {
inline void insist(bool v, const char *msg) {
  if (!v)
    throw std::runtime_error(msg);
}
using Bounds = std::array<double, 4>;
struct Key {
  int frame;
  Bounds box;
  double opacity;
  std::string ease;
  double angle = 0.;
  std::array<double, 2> anchor{.5, .5};
};
using Segment = std::vector<Key>;
struct Project {
  int frames;
  double fps;
  std::vector<Segment> seg;
};
inline bool unit(double v) { return std::isfinite(v) && v >= 0 && v <= 1; }
inline int integer(const Json &j, int low, int high) {
  insist(j.is_number_integer(), "expected integer");
  double v = j.get<double>();
  insist(v >= low && v <= high, "integer out of range");
  return static_cast<int>(v);
}
inline void fields(const Json &j,
                   std::initializer_list<std::string_view> allowed,
                   const std::string &where) {
  if (!j.is_object())
    throw std::runtime_error(where + " must be an object");
  for (auto it = j.begin(); it != j.end(); ++it) {
    if (std::find(allowed.begin(), allowed.end(), std::string_view(it.key())) ==
        allowed.end())
      throw std::runtime_error("unsupported field " + where + "." + it.key());
  }
}
inline Project parse(const Json &j) {
  insist(j.at("schema") == "raven.track/v1", "expected raven.track/v1");
  Project p{integer(j.at("frames"), 1, 1000000), j.at("fps").get<double>(), {}};
  insist(std::isfinite(p.fps) && p.fps > 0 && p.fps <= 240,
         "invalid project frame rate");
  const auto &s = j.at("segments");
  insist(s.is_array() && s.size() <= 1000000, "invalid segments");
  int last = -1;
  for (const auto &seg : s) {
    fields(seg, {"keys"}, "segment");
    const auto &ks = seg.at("keys");
    insist(ks.is_array() && !ks.empty(), "each segment needs keys");
    Segment out;
    for (const auto &k : ks) {
      fields(k,
             {"frame", "box", "opacity", "ease", "confidence", "evidence",
              "angle", "anchor"},
             "key");
      if (k.contains("evidence"))
        insist(k.at("evidence").is_object(),
               "key.evidence must be a diagnostic object");
      if (k.contains("confidence"))
        insist(unit(k.at("confidence").get<double>()), "invalid confidence");
      const auto &b = k.at("box");
      insist(b.is_array() && b.size() == 4, "box must be [x,y,w,h]");
      Key key{integer(k.at("frame"), 0, p.frames - 1), b.get<Bounds>(),
              k.value("opacity", 1.), k.value("ease", std::string("linear"))};
      key.angle = k.value("angle", 0.);
      insist(std::isfinite(key.angle) && std::abs(key.angle) <= 36000,
             "angle must be finite degrees in [-36000,36000]");
      if (k.contains("anchor")) {
        const auto &v = k.at("anchor");
        insist(v.is_array() && v.size() == 2, "anchor must be a pair [x,y]");
        key.anchor = v.get<std::array<double, 2>>();
        insist(unit(key.anchor[0]) && unit(key.anchor[1]),
               "anchor coordinates must be in [0,1]");
      }
      insist(key.frame > last,
             "keys/segments must be strictly ordered and disjoint");
      last = key.frame;
      // A canvas-edge crop is not a resize. Limit scene extents for safe
      // integer rasterization.
      for (auto v : key.box)
        insist(std::isfinite(v), "non-finite box");
      insist(key.box[0] >= -4 && key.box[0] <= 4 && key.box[1] >= -4 &&
                 key.box[1] <= 4 && key.box[2] > 0 && key.box[2] <= 4 &&
                 key.box[3] > 0 && key.box[3] <= 4,
             "box origins must be in [-4,4], width/height in (0,4]");
      insist(unit(key.opacity), "opacity must be in [0,1]");
      insist(key.ease == "linear" || key.ease == "smoothstep" ||
                 key.ease == "hold",
             "unknown ease");
      out.push_back(std::move(key));
    }
    p.seg.push_back(std::move(out));
  }
  return p;
}
inline bool sample(const Project &p, int n, Bounds &box, double &alpha,
                   double *angle = nullptr,
                   std::array<double, 2> *anchor = nullptr) {
  auto seg = std::lower_bound(
      p.seg.begin(), p.seg.end(), n,
      [](const Segment &s, int f) { return s.back().frame < f; });
  if (seg == p.seg.end() || n < seg->front().frame)
    return false;
  auto b = std::lower_bound(seg->begin(), seg->end(), n,
                            [](const Key &k, int f) { return k.frame < f; });
  if (b->frame == n) {
    box = b->box;
    alpha = b->opacity;
    if (angle)
      *angle = b->angle;
    if (anchor)
      *anchor = b->anchor;
    return true;
  }
  auto a = std::prev(b);
  double t = double(n - a->frame) / (b->frame - a->frame);
  if (a->ease == "hold")
    t = 0;
  else if (a->ease == "smoothstep")
    t = t * t * (3 - 2 * t);
  for (int i = 0; i < 4; i++)
    box[i] = a->box[i] + (b->box[i] - a->box[i]) * t;
  alpha = a->opacity + (b->opacity - a->opacity) * t;
  if (angle)
    *angle = a->angle + (b->angle - a->angle) * t;
  if (anchor)
    for (int k = 0; k < 2; ++k)
      (*anchor)[k] = a->anchor[k] + (b->anchor[k] - a->anchor[k]) * t;
  return true;
}

struct Component {
  int x0, y0, x1, y1, count;
  int area() const { return (x1 - x0) * (y1 - y0); }
};
// Grid centres rather than full-frame RGB conversion; the matched grid is
// reused as the flood-fill visited map.
class Tracker {
  int width, height, step, nx, ny;
  Color target;
  int tol;
  std::vector<uint8_t> mask;
  std::vector<int> queue;
  std::vector<Component> components;
  Json segments = Json::array(), keys = Json::array();
  Component prior{};
  bool have_prior = false;
  int measured = 0, absent = 0, ambiguous = 0;
  void gap() {
    if (!keys.empty()) {
      segments.push_back({{"keys", std::move(keys)}});
      keys = Json::array();
    }
    have_prior = false;
  }

public:
  Tracker(int w, int h, Color yuv, int tolerance, bool dense = false)
      : width(w), height(h),
        step(dense ? 1 : std::max(1, (std::max(w, h) + 319) / 320)),
        nx((w + step - 1) / step), ny((h + step - 1) / step), target(yuv),
        tol(tolerance), mask(size_t(nx) * ny) {
    queue.reserve(mask.size());
  }
  void push(const AVFrame *f, int frame) {
    insist(f->width == width && f->height == height, "frame size changed");
    for (int k = 0; k < 3; k++)
      insist(f->linesize[k] >= (width >> (k != 0)),
             "negative or short rows not supported");
#ifdef RAV_BLOOD
    auto length = [&](int k) {
      return size_t((height >> (k != 0)) - 1) * f->linesize[k] +
             (width >> (k != 0));
    };
    auto ok = rav_color_mask(
        f->data[0], length(0), f->data[1], length(1), f->data[2], length(2),
        f->linesize[0], f->linesize[1], f->linesize[2], width, height, step,
        target[0], target[1], target[2], tol, mask.data(), mask.size());
    insist(!blood_last_trap_code() && ok == 1, "Blood color mask failed");
#else
    for (int gy = 0; gy < ny; gy++) {
      int y = std::min(gy * step + step / 2, height - 1);
      const uint8_t *Y = f->data[0] + size_t(y) * f->linesize[0];
      const uint8_t *U = f->data[1] + size_t(y / 2) * f->linesize[1];
      const uint8_t *V = f->data[2] + size_t(y / 2) * f->linesize[2];
      for (int gx = 0; gx < nx; gx++) {
        int x = std::min(gx * step + step / 2, width - 1);
        mask[size_t(gy) * nx + gx] = std::abs(Y[x] - target[0]) <= tol &&
                                     std::abs(U[x / 2] - target[1]) <= tol &&
                                     std::abs(V[x / 2] - target[2]) <= tol;
      }
    }
#endif
    components.clear();
    for (int i = 0; i < int(mask.size()); i++)
      if (mask[i]) {
        queue.clear();
        queue.push_back(i);
        mask[i] = 0;
        Component c{i % nx, i / nx, i % nx + 1, i / nx + 1, 0};
        for (size_t q = 0; q < queue.size(); q++) {
          int idx = queue[q], x = idx % nx, y = idx / nx;
          c.x0 = std::min(c.x0, x);
          c.y0 = std::min(c.y0, y);
          c.x1 = std::max(c.x1, x + 1);
          c.y1 = std::max(c.y1, y + 1);
          ++c.count;
          auto add = [&](int j) {
            if (mask[j]) {
              mask[j] = 0;
              queue.push_back(j);
            }
          };
          if (x)
            add(idx - 1);
          if (x + 1 < nx)
            add(idx + 1);
          if (y)
            add(idx - nx);
          if (y + 1 < ny)
            add(idx + nx);
        }
        if (c.count >= 9 && c.x1 - c.x0 >= 2 && c.y1 - c.y0 >= 2 &&
            c.count >= c.area() * .20 && c.area() < .90 * mask.size())
          components.push_back(c);
      }
    if (components.empty()) {
      ++absent;
      gap();
      return;
    }
    auto weight = [&](const Component &c) {
      if (!have_prior)
        return double(c.count);
      auto x = double(c.x0 + c.x1 - prior.x0 - prior.x1) / (2 * nx),
           y = double(c.y0 + c.y1 - prior.y0 - prior.y1) / (2 * ny);
      return double(c.count) / (1 + 12 * std::hypot(x, y));
    };
    std::partial_sort(
        components.begin(),
        components.begin() + std::min<size_t>(2, components.size()),
        components.end(),
        [&](const auto &a, const auto &b) { return weight(a) > weight(b); });
    auto c = components.front();
    if (components.size() > 1 && weight(components[1]) >= weight(c) * .88) {
      ++ambiguous;
      gap();
      return;
    }
    int x = c.x0 * step, y = c.y0 * step, x2 = std::min(width, c.x1 * step),
        y2 = std::min(height, c.y1 * step);
    Bounds b{double(x) / width, double(y) / height, double(x2 - x) / width,
             double(y2 - y) / height};
    double isolation =
        components.size() > 1 ? 1 - weight(components[1]) / weight(c) : 1;
    keys.push_back({{"frame", frame},
                    {"box", b},
                    {"confidence", double(c.count) / c.area() * isolation}});
    ++measured;
    prior = c;
    have_prior = true;
  }
  Json finish(int count, double fps) {
    gap();
    return {{"schema", "raven.track/v1"},
            {"frames", count},
            {"fps", fps},
            {"source_size", {width, height}},
            {"method", "yuv-connected-grid/v1"},
            {"color_yuv", target},
            {"tolerance", tol},
            {"grid_step_px", step},
            {"segments", std::move(segments)},
            {"summary",
             {{"measured", measured},
              {"absent", absent},
              {"ambiguous", ambiguous}}},
            {"limits",
             {"One distinct solid-color component, not semantic segmentation.",
              "Gaps retain target footage; confidence is an uncalibrated "
              "geometry score."}}};
  }
};

struct Image {
  int w, h;
  std::vector<std::array<uint8_t, 4>> pixels;
  bool has_alpha = false;
  bool alpha_declared = false;
};
inline std::string ppmtoken(std::istream &in) {
  for (;;) {
    int ch = in.peek();
    if (ch == EOF)
      throw std::runtime_error("truncated PPM header");
    if (ch == '#') {
      in.ignore(65536, '\n');
      continue;
    }
    if (!std::isspace(static_cast<unsigned char>(ch)))
      break;
    in.get();
  }
  std::string s;
  for (;;) {
    int ch = in.peek();
    if (ch == EOF || ch == '#' || std::isspace(static_cast<unsigned char>(ch)))
      break;
    insist(s.size() < 20, "invalid PPM token");
    s.push_back(char(in.get()));
  }
  return s;
}
inline int bounded(const std::string &s, int low, int high) {
  int out;
  auto [p, err] = std::from_chars(s.data(), s.data() + s.size(), out);
  insist(err == std::errc{} && p == s.data() + s.size() && out >= low &&
             out <= high,
         "invalid integer argument");
  return out;
}
struct RgbMatrix {
  bool full;
  double kr, kb, kg;
  explicit RgbMatrix(const AVCodecContext *d) {
    bool rec709 = d->colorspace == AVCOL_SPC_BT709;
    full = d->color_range == AVCOL_RANGE_JPEG;
    insist(rec709 || d->colorspace == AVCOL_SPC_UNSPECIFIED ||
               d->colorspace == AVCOL_SPC_SMPTE170M ||
               d->colorspace == AVCOL_SPC_BT470BG,
           "stamp supports BT.601/709 SDR only");
    insist(d->color_trc != AVCOL_TRC_SMPTE2084 &&
               d->color_trc != AVCOL_TRC_ARIB_STD_B67,
           "HDR compositing unsupported");
    kr = rec709 ? .2126 : .299;
    kb = rec709 ? .0722 : .114;
    kg = 1 - kr - kb;
  }
  std::array<uint8_t, 4> convert(const uint8_t *rgb, uint8_t alpha) const {
    auto byte = [](double v) {
      return uint8_t(std::clamp(std::lround(v), 0L, 255L));
    };
    double y = kr * rgb[0] + kg * rgb[1] + kb * rgb[2],
           cb = (rgb[2] - y) / (2 * (1 - kb)),
           cr = (rgb[0] - y) / (2 * (1 - kr));
    return {byte(full ? y : 16 + y * (219. / 255)),
            byte(128 + cb * (full ? 1 : 224. / 255)),
            byte(128 + cr * (full ? 1 : 224. / 255)), alpha};
  }
};
inline Image from_rgba(ravpng::Raster raster, const AVCodecContext *d) {
  RgbMatrix matrix(d);
  Image out{raster.width, raster.height, std::move(raster.rgba), false,
            raster.alpha_declared};
  for (auto &px : out.pixels) {
    out.has_alpha |= px[3] < 255;
    px = matrix.convert(px.data(), px[3]);
  }
  return out;
}
inline ravvector::Raster vector_file(const std::filesystem::path &path,
                                     size_t remaining = 16777216) {
  insist(std::filesystem::is_regular_file(path) &&
             std::filesystem::file_size(path) <= 1024 * 1024,
         "vector spec must be local and at most 1 MiB");
  auto spec = Json::parse(std::ifstream(path));
  auto w = integer(spec.at("width"), 1, 8192),
       h = integer(spec.at("height"), 1, 8192);
  insist(size_t(w) * h <= std::min<size_t>(16777216, remaining),
         "vector canvas exceeds pixel budget (16 megapixels per asset, 32 "
         "combined)");
  return ravvector::rasterize(spec,
                              std::filesystem::canonical(path).parent_path());
}
inline Image read_asset(const std::string &path, const AVCodecContext *d,
                        size_t remaining_pixels = 16777216U) {
  if (path.ends_with(".vector.json")) {
    auto v = vector_file(ravio::from(path), remaining_pixels);
    RgbMatrix matrix(d);
    Image image{v.width, v.height, {}, false, true};
    size_t pixels = size_t(v.width) * v.height;
    image.pixels.reserve(pixels);
    for (size_t i = 0; i < pixels; ++i) {
      const auto *rgba = &v.rgba[4 * i];
      image.pixels.push_back(matrix.convert(rgba, rgba[3]));
      image.has_alpha |= rgba[3] != 255;
    }
    return image;
  }
  std::ifstream in(ravio::from(path), std::ios::binary);
  insist(bool(in), "cannot open raster asset");
  std::array<uint8_t, 8> head{};
  in.read(reinterpret_cast<char *>(head.data()), head.size());
  if (in.gcount() == 8 && !std::memcmp(head.data(), ravpng::signature, 8)) {
    in.close();
    return from_rgba(ravpng::decode(path, remaining_pixels), d);
  }
  in.clear();
  in.seekg(0);
  auto magic = ppmtoken(in);
  int w = 0, h = 0, channels = 3;
  if (magic == "P6") {
    w = bounded(ppmtoken(in), 1, 8192);
    h = bounded(ppmtoken(in), 1, 8192);
    insist(ppmtoken(in) == "255", "PPM must use 8-bit channels");
    int sep = in.get();
    insist(sep != EOF && std::isspace(static_cast<unsigned char>(sep)),
           "invalid raster separator");
    if (sep == '\r' && in.peek() == '\n')
      in.get();
  } else if (magic == "P7") {
    std::map<std::string, std::string> props;
    std::string line;
    size_t total = 0;
    bool end = false;
    while (std::getline(in, line)) {
      total += line.size() + 1;
      insist(total <= 8192, "PAM header too long");
      if (!line.empty() && line.back() == '\r')
        line.pop_back();
      auto comment = line.find('#');
      if (comment != std::string::npos)
        line.resize(comment);
      std::istringstream words(line);
      std::string key, value, extra;
      if (!(words >> key))
        continue;
      if (key == "ENDHDR") {
        insist(!(words >> extra), "invalid PAM terminator");
        end = true;
        break;
      }
      insist(bool(words >> value) && !(words >> extra) &&
                 props.emplace(key, value).second,
             "invalid PAM header field");
    }
    insist(end, "incomplete PAM header");
    w = bounded(props["WIDTH"], 1, 8192);
    h = bounded(props["HEIGHT"], 1, 8192);
    channels = bounded(props["DEPTH"], 3, 4);
    insist(props["MAXVAL"] == "255" &&
               props["TUPLTYPE"] == (channels == 4 ? "RGB_ALPHA" : "RGB"),
           "PAM must be RGB or RGB_ALPHA, 8 bits/channel");
  } else {
    throw std::runtime_error("asset must be a supported PNG, P6 PPM or P7 PAM");
  }
  insist(size_t(w) * h <= 16777216, "asset exceeds 16 megapixels");
  insist(size_t(w) * h <= remaining_pixels,
         "combined distinct artwork exceeds 32 megapixels");
  Image out{w, h, {}, false, channels == 4};
  out.pixels.resize(size_t(w) * h);
  RgbMatrix matrix(d);
  std::vector<uint8_t> row(size_t(w) * channels);
  for (int sy = 0; sy < h; sy++) {
    in.read(reinterpret_cast<char *>(row.data()), std::streamsize(row.size()));
    insist(bool(in), "truncated asset raster");
    for (int sx = 0; sx < w; sx++) {
      const auto *rgb = row.data() + size_t(sx) * channels;
      auto &px = out.pixels[size_t(sy) * w + sx];
      px = matrix.convert(rgb, channels == 4 ? rgb[3] : 255);
      out.has_alpha |= px[3] < 255;
    }
  }
  return out;
}
inline void stamp(AVFrame *f, const Image &image, Bounds box, double opacity) {
  if (opacity == 0)
    return;
  auto pos = [](double n, int size) { return int64_t(std::llround(n * size)); };
  auto rx = pos(box[0], f->width), ry = pos(box[1], f->height);
  auto rw = pos(box[0] + box[2], f->width) - rx,
       rh = pos(box[1] + box[3], f->height) - ry;
  if (rw <= 0 || rh <= 0)
    return;
  int x0 = int(std::clamp<int64_t>(rx, 0, f->width)),
      x1 = int(std::clamp<int64_t>(rx + rw, 0, f->width));
  int y0 = int(std::clamp<int64_t>(ry, 0, f->height)),
      y1 = int(std::clamp<int64_t>(ry + rh, 0, f->height));
  if (x0 == x1 || y0 == y1)
    return;
  // Cache horizontal nearest-neighbor coordinates. Evaluate the original
  // unclipped destination rect.
  std::vector<int> xs(x1 - x0);
  for (int x = x0; x < x1; x++)
    xs[x - x0] = int(((2 * (x - rx) + 1) * image.w) / (2 * rw));
  auto blend = [](uint8_t d, double v, double a) {
    return uint8_t(std::lround(d + (v - d) * a));
  };
  bool opaque = opacity == 1 && !image.has_alpha;
  for (int gy = y0 / 2; gy <= (y1 - 1) / 2; gy++) {
    auto *u = f->data[1] + gy * f->linesize[1];
    auto *v = f->data[2] + gy * f->linesize[2];
    int yy0 = std::max(y0, gy * 2), yy1 = std::min(y1, gy * 2 + 2);
    std::array<const std::array<uint8_t, 4> *, 2> rows{};
    for (int y = yy0; y < yy1; y++) {
      int sy = int(((2 * (y - ry) + 1) * image.h) / (2 * rh));
      rows[y - yy0] = image.pixels.data() + size_t(sy) * image.w;
    }
    for (int gx = x0 / 2; gx <= (x1 - 1) / 2; gx++) {
      int n = 0, su = 0, sv = 0, sa = 0;
      for (int y = yy0; y < yy1; y++) {
        auto *yy = f->data[0] + y * f->linesize[0];
        const auto *row = rows[y - yy0];
        for (int x = std::max(x0, gx * 2); x < std::min(x1, gx * 2 + 2); x++) {
          const auto &c = row[xs[x - x0]];
          if (opaque) {
            yy[x] = c[0];
            su += c[1];
            sv += c[2];
            ++n;
          } else if (c[3]) {
            const int a = c[3];
            yy[x] = blend(yy[x], c[0], (a / 255.) * opacity);
            su += a * c[1];
            sv += a * c[2];
            sa += a;
          }
        }
      }
      if (opaque && n == 4) {
        u[gx] = uint8_t((su + 2) / 4);
        v[gx] = uint8_t((sv + 2) / 4);
      } else if (opaque && n) {
        u[gx] = blend(u[gx], double(su) / n, n / 4.);
        v[gx] = blend(v[gx], double(sv) / n, n / 4.);
      } else if (sa) {
        u[gx] = blend(u[gx], double(su) / sa, opacity * sa / 1020.);
        v[gx] = blend(v[gx], double(sv) / sa, opacity * sa / 1020.);
      }
    }
  }
}
} // namespace ravtrack
