// Native 2D overlay generation; no browser or asset download.
// Deterministic 4x4 sample coverage, source-over straight RGBA output.
#pragma once
#include "vector_path.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <json.hpp>
#include <limits>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#ifdef RAV_VECTOR_TEXT
#include <ft2build.h>
#include FT_FREETYPE_H
#include <hb-ft.h>
#include <hb.h>
#endif

namespace ravvector {
using J = nlohmann::json;
using Color = std::array<uint8_t, 4>;
struct Raster {
  int width, height;
  std::vector<uint8_t> rgba;
};
inline void require(bool yes, std::string reason) {
  if (!yes)
    throw std::runtime_error(std::move(reason));
}
inline void fields(const J &j, std::initializer_list<std::string_view> allowed,
                   std::string where) {
  require(j.is_object(), where + " must be an object");
  for (auto it = j.begin(); it != j.end(); ++it)
    require(std::find(allowed.begin(), allowed.end(),
                      std::string_view(it.key())) != allowed.end(),
            where + " has unsupported field " + it.key());
}
inline int integer(const J &n, int lo, int hi) {
  require(n.is_number_integer(), "expected an integer");
  double v = n.get<double>();
  require(v >= lo && v <= hi, "integer outside allowed range");
  return int(v);
}
inline double num(const J &n, double lo = -32768., double hi = 32768.) {
  require(n.is_number(), "expected a number");
  double x = n.get<double>();
  require(std::isfinite(x) && x >= lo && x <= hi,
          "invalid/nonfinite coordinate");
  return x;
}
inline Color color(const J &v) {
  require(v.is_array() && v.size() == 4,
          "color must contain four 0..255 RGBA integers");
  Color c{};
  for (int i = 0; i < 4; i++)
    c[i] = uint8_t(integer(v[i], 0, 255));
  return c;
}

class Canvas {
  Raster out;
  // Per-pixel straight output keeps the native PAM bridge simple. Source-over
  // uses full integer intermediate precision, normalized only at final bytes.
  uint64_t work = 0;

public:
  Canvas(int w, int h, Color bg)
      : out{w, h, std::vector<uint8_t>(size_t(w) * h * 4)} {
    for (size_t i = 0; i < out.rgba.size(); i += 4)
      std::copy(bg.begin(), bg.end(), out.rgba.begin() + i);
  }
  int width() const { return out.width; }
  int height() const { return out.height; }
  Raster finish() { return std::move(out); }
  void spend(uint64_t n) {
    constexpr uint64_t max_work = 200000000;
    require(
        n <= max_work - work,
        "vector render work budget exceeded; split large artwork into assets");
    work += n;
  }
  void over(int x, int y, const Color &c, unsigned coverage = 255) {
    if (x < 0 || y < 0 || x >= width() || y >= height() || !coverage || !c[3])
      return;
    auto *d = out.rgba.data() + 4 * (size_t(y) * width() + x);
    // Effective alpha product kept unrounded: A = colorA/255 * coverage/255.
    uint32_t a = unsigned(c[3]) * coverage;
    uint32_t remain = 65025 - a;
    uint32_t denom = a * 255 + unsigned(d[3]) * remain;
    if (!denom) {
      std::fill_n(d, 4, 0);
      return;
    }
    for (int k = 0; k < 3; k++) {
      uint64_t n = uint64_t(c[k]) * a * 255 + uint64_t(d[k]) * d[3] * remain;
      d[k] = uint8_t((n + denom / 2) / denom);
    }
    d[3] = uint8_t((denom + 32512) / 65025);
    if (!d[3])
      std::fill_n(d, 4, 0);
  }
  // Inclusive array-sized sample pattern; exactly sixteen samples, no random
  // seed. Uniformly covered pixels take a constant-time interior shortcut.
  void roundrect(double x, double y, double w, double h, double radius,
                 const Color &c, bool circle = false) {
    const double x2 = x + w, y2 = y + h;
    int l = std::clamp(int(std::floor(x)), 0, width()),
        r = std::clamp(int(std::ceil(x2)), 0, width());
    int t = std::clamp(int(std::floor(y)), 0, height()),
        b = std::clamp(int(std::ceil(y2)), 0, height());
    if (!c[3] || l >= r || t >= b)
      return;
    spend(uint64_t(r - l) * (b - t));
    radius = std::min(radius, .5 * std::min(w, h));
    double rr = radius * radius;
    auto inside = [&](double px, double py) {
      if (circle) {
        double dx = px - (x + w * .5), dy = py - (y + h * .5);
        return dx * dx + dy * dy <= rr;
      }
      if (px < x || px >= x2 || py < y || py >= y2)
        return false;
      if (radius == 0)
        return true;
      double dx = px - std::clamp(px, x + radius, x2 - radius),
             dy = py - std::clamp(py, y + radius, y2 - radius);
      return dx * dx + dy * dy <= rr;
    };
    const double step = .25;
    for (int j = t; j < b; j++)
      for (int i = l; i < r; i++) {
        // A rounded rectangle is convex: if the sample rectangle's four
        // vertices are inside, each of the sixteen sample points is inside.
        if (inside(i + .125, j + .125) && inside(i + .875, j + .125) &&
            inside(i + .125, j + .875) && inside(i + .875, j + .875)) {
          over(i, j, c);
          continue;
        }
        spend(16);
        unsigned hits = 0;
        for (int sy = 0; sy < 4; sy++)
          for (int sx = 0; sx < 4; sx++)
            hits += inside(i + .125 + sx * step, j + .125 + sy * step);
        if (hits)
          over(i, j, c, (hits * 255 + 8) / 16);
      }
  }
};

#ifdef RAV_VECTOR_TEXT
inline std::filesystem::path safe_font(const std::filesystem::path &base,
                                       const J &j) {
  require(j.is_string(), "font must be a project-relative path");
  const std::string name = j.get<std::string>();
  require(name.size() < 4096 && name.find('\0') == std::string::npos,
          "invalid font path");
  std::filesystem::path p(std::u8string(name.begin(), name.end()));
  require(!p.empty() && !p.is_absolute() && !p.has_root_directory() &&
              !p.has_root_name(),
          "font must be project-relative");
  std::error_code ec;
  auto root = std::filesystem::canonical(base, ec);
  require(!ec && std::filesystem::is_directory(root),
          "invalid vector project directory");
  auto full = std::filesystem::canonical(root / p, ec);
  require(!ec && std::filesystem::is_regular_file(full),
          "font file is missing");
  auto rel = full.lexically_relative(root);
  require(!rel.empty() && rel != "." && !rel.has_root_directory() &&
              *rel.begin() != "..",
          "font must remain within project directory (no external symlink)");
  auto size = std::filesystem::file_size(full, ec);
  require(!ec && size > 0 && size <= 32 * 1024 * 1024,
          "font file must be 1..33554432 bytes");
  return full;
}
struct FTLibrary {
  FT_Library library = nullptr;
  FTLibrary() {
    require(FT_Init_FreeType(&library) == 0, "FreeType init failed");
  }
  ~FTLibrary() {
    if (library)
      FT_Done_FreeType(library);
  }
  FTLibrary(const FTLibrary &) = delete;
  FTLibrary &operator=(const FTLibrary &) = delete;
};
struct Face {
  std::vector<uint8_t> data;
  FT_Face face = nullptr;
  Face(FT_Library library, const std::filesystem::path &p) {
    std::ifstream in(p, std::ios::binary | std::ios::ate);
    require(bool(in), "cannot read font");
    auto n = in.tellg();
    require(n > 0 && n <= 32 * 1024 * 1024, "invalid font byte count");
    data.resize(size_t(n));
    in.seekg(0);
    in.read(reinterpret_cast<char *>(data.data()), std::streamsize(n));
    require(bool(in), "truncated font");
    require(FT_New_Memory_Face(library, data.data(), FT_Long(data.size()), 0,
                               &face) == 0,
            "unsupported or damaged font");
  }
  ~Face() {
    if (face)
      FT_Done_Face(face);
  }
  Face(const Face &) = delete;
  Face &operator=(const Face &) = delete;
};
class FontBook {
  // Declaration order ensures cached faces are destroyed before FT_Library.
  FTLibrary lib;
  struct Entry {
    std::filesystem::path path;
    std::unique_ptr<Face> face;
  };
  std::vector<Entry> faces;
  size_t bytes = 0;
  uint64_t glyph_count = 0;

public:
  FT_Face get(const std::filesystem::path &p) {
    for (auto &e : faces)
      if (e.path == p)
        return e.face->face;
    constexpr size_t max_bytes = 96 * 1024 * 1024;
    require(faces.size() < 32, "vector asset exceeds 32 distinct font files");
    const auto n = std::filesystem::file_size(p);
    require(n <= max_bytes - bytes, "vector font cache exceeds 96 MiB");
    auto f = std::make_unique<Face>(lib.library, p);
    bytes += f->data.size();
    require(bytes <= max_bytes, "vector font cache exceeds 96 MiB");
    auto ptr = f->face;
    faces.push_back({p, std::move(f)});
    return ptr;
  }
  void count(unsigned n) {
    require(n <= 65536 - glyph_count,
            "vector asset exceeds 65536 shaped glyphs");
    glyph_count += n;
  }
};
inline bool valid_utf8_line(std::string_view s, bool explicit_rtl = false) {
  bool numeral = false;
  hb_script_t script = HB_SCRIPT_INVALID;
  // Reject ill-formed input, NUL, line controls, unpaired surrogates, and
  // vertical/nonprinting ASCII controls rather than substituting .notdef.
  size_t i = 0;
  while (i < s.size()) {
    unsigned u = static_cast<unsigned char>(s[i++]);
    unsigned count = 0, min = 0;
    if (u < 0x80) {
      if (u < 32 || u == 127)
        return false;
    } else if ((u & 0xE0) == 0xC0) {
      u &= 31;
      count = 1;
      min = 0x80;
    } else if ((u & 0xF0) == 0xE0) {
      u &= 15;
      count = 2;
      min = 0x800;
    } else if ((u & 0xF8) == 0xF0) {
      u &= 7;
      count = 3;
      min = 0x10000;
    } else
      return false;
    if (i + count > s.size())
      return false;
    while (count--) {
      unsigned c = static_cast<unsigned char>(s[i++]);
      if ((c & 0xc0) != 0x80)
        return false;
      u = (u << 6) | (c & 63);
    }
    if (u < min || u > 0x10ffff || (u >= 0xd800 && u <= 0xdfff) ||
        u == 0x2028 || u == 0x2029 || (u >= 0x80 && u < 0xA0) ||
        (u >= 0x202A && u <= 0x202E) || (u >= 0x2066 && u <= 0x2069) ||
        u == 0x061c || u == 0x200e || u == 0x200f)
      return false;
    // One script/direction run only. HarfBuzz shapes scripts, not complete
    // paragraphs with the Unicode bidirectional algorithm.
    auto *unicode = hb_unicode_funcs_get_default();
    numeral |= hb_unicode_general_category(unicode, u) ==
               HB_UNICODE_GENERAL_CATEGORY_DECIMAL_NUMBER;
    auto actual = hb_unicode_script(unicode, u);
    if (actual != HB_SCRIPT_COMMON && actual != HB_SCRIPT_INHERITED &&
        actual != HB_SCRIPT_UNKNOWN) {
      if (script != HB_SCRIPT_INVALID && actual != script)
        return false;
      script = actual;
    }
  }
  // A numeric run has its own bidi direction; without a paragraph
  // reordering algorithm, ask the caller to place a separate LTR text item.
  return !numeral ||
         !(explicit_rtl ||
           (script != HB_SCRIPT_INVALID &&
            hb_script_get_horizontal_direction(script) == HB_DIRECTION_RTL));
}
struct Glyph {
  hb_codepoint_t id;
  hb_glyph_position_t position;
};
struct TextLayout {
  FT_Face face = nullptr;
  std::vector<Glyph> glyphs;
  int64_t advance = 0;
  int64_t pen_x = 0, pen_y = 0;
};
inline constexpr FT_Int32 text_flags =
    FT_LOAD_DEFAULT | FT_LOAD_NO_BITMAP | FT_LOAD_NO_HINTING;

inline TextLayout prepare_text(FontBook &lib, const std::filesystem::path &base,
                               const J &shp) {
  require(shp.at("text").is_string(), "text must be a UTF-8 string");
  std::string s = shp.at("text").get<std::string>(),
              direction = shp.value("direction", std::string("auto"));
  require(s.size() <= 16384 && valid_utf8_line(s, direction == "rtl"),
          "expected one UTF-8 line in a single script run, at most 16384 "
          "bytes; split mixed-script or bidirectional numeric captions");
  require(direction == "auto" || direction == "ltr" || direction == "rtl",
          "text direction must be auto/ltr/rtl");
  const double x = num(shp.at("x")), y = num(shp.at("y")),
               size = num(shp.at("size"), 1, 1024);
  const std::string align = shp.value("align", std::string("left"));
  require(align == "left" || align == "center" || align == "right",
          "text align must be left, center or right");
  double max_width = 0;
  if (shp.contains("max_width")) {
    require(shp.at("max_width").is_number(),
            "text max_width must be a positive number in pixels");
    max_width = shp.at("max_width").get<double>();
    require(std::isfinite(max_width) && max_width > 0 && max_width <= 32768,
            "text max_width must be in (0,32768] pixels");
  }
  auto font_file = safe_font(base, shp.at("font"));
  FT_Face face = lib.get(font_file);
  FT_Set_Transform(face, nullptr, nullptr);
  require(FT_IS_SCALABLE(face), "font must contain scalable outline glyphs");
  require(FT_Set_Char_Size(face, 0, FT_F26Dot6(std::lround(size * 64)), 72,
                           72) == 0,
          "cannot size font");
  using FontPtr = std::unique_ptr<hb_font_t, decltype(&hb_font_destroy)>;
  using BufferPtr = std::unique_ptr<hb_buffer_t, decltype(&hb_buffer_destroy)>;
  FontPtr font(hb_ft_font_create_referenced(face), hb_font_destroy);
  BufferPtr buf(hb_buffer_create(), hb_buffer_destroy);
  require(bool(font) && bool(buf) && hb_buffer_allocation_successful(buf.get()),
          "cannot allocate font shaper");
  hb_ft_font_set_load_flags(font.get(), text_flags);
  TextLayout result;
  result.face = face;
  result.pen_x = std::llround(x * 64);
  result.pen_y = -std::llround(y * 64);
  if (s.empty())
    return result;
  hb_buffer_add_utf8(buf.get(), s.data(), int(s.size()), 0, int(s.size()));
  if (direction != "auto")
    hb_buffer_set_direction(buf.get(), direction == "rtl" ? HB_DIRECTION_RTL
                                                          : HB_DIRECTION_LTR);
  hb_buffer_guess_segment_properties(buf.get());
  // Language is deliberately explicit rather than depending on host locale.
  hb_buffer_set_language(buf.get(), hb_language_from_string("und", -1));
  require(HB_DIRECTION_IS_HORIZONTAL(hb_buffer_get_direction(buf.get())),
          "vertical text is unsupported");
  hb_shape(font.get(), buf.get(), nullptr, 0);
  require(hb_buffer_allocation_successful(buf.get()),
          "font shaper ran out of memory");
  unsigned n = 0;
  const auto *info = hb_buffer_get_glyph_infos(buf.get(), &n);
  unsigned n2 = 0;
  const auto *positions = hb_buffer_get_glyph_positions(buf.get(), &n2);
  require(n == n2 && n <= 8192, "too many shaped glyphs");
  lib.count(n);
  result.glyphs.reserve(n);
  for (unsigned i = 0; i < n; ++i) {
    require(info[i].codepoint != 0,
            "font lacks a glyph for this line; provide a covering font");
    result.glyphs.push_back({info[i].codepoint, positions[i]});
    result.advance += positions[i].x_advance;
  }
  const auto advance = std::abs(result.advance);
  if (max_width > 0 && double(advance) / 64. > max_width)
    throw std::runtime_error(
        "text shaped advance " + std::to_string(double(advance) / 64.) +
        " px exceeds max_width " + std::to_string(max_width) + " px");
  // Physical span lies between initial and final pen positions, regardless
  // of script order or the sign of the horizontal advance. Rounding the
  // centre to a 26.6 unit can introduce at most 1/128px anchor error.
  result.pen_x -= std::min<int64_t>(0, result.advance);
  if (align == "center")
    result.pen_x -= (advance + 1) / 2;
  else if (align == "right")
    result.pen_x -= advance;
  return result;
}

inline double advance_px(FontBook &book, const std::filesystem::path &base,
                         const J &shp) {
  auto run = prepare_text(book, base, shp);
  return double(std::abs(run.advance)) / 64.;
}

inline void text(Canvas &v, FontBook &lib, const J &shp,
                 const std::filesystem::path &base, const Color &fill) {
  auto run = prepare_text(lib, base, shp);
  FT_Face face = run.face;
  // pen is 26.6 fixed-point baseline (image y increases down; font y up).
  // Respect shaping offsets and fractional advances even when glyph raster
  // placements are split into integer origin and a fractional FT transform.
  int64_t pen_x = run.pen_x, pen_y = run.pen_y;
  for (const auto &glyph : run.glyphs) {
    const auto &pos = glyph.position;
    int64_t gx = pen_x + pos.x_offset, gy = pen_y + pos.y_offset;
    require(std::abs(gx) < (int64_t(1) << 35) &&
                std::abs(gy) < (int64_t(1) << 35),
            "text positions outside allowed range");
    int64_t px = gx / 64, py = gy / 64;
    long fx = gx % 64, fy = gy % 64;
    if (fx < 0) {
      --px;
      fx += 64;
    }
    if (fy < 0) {
      --py;
      fy += 64;
    }
    FT_Vector delta{fx, fy};
    FT_Set_Transform(face, nullptr, &delta);
    require(FT_Load_Glyph(face, glyph.id, text_flags) == 0,
            "font glyph load failed");
    require(FT_Render_Glyph(face->glyph, FT_RENDER_MODE_NORMAL) == 0,
            "font glyph rendering failed");
    const auto *g = face->glyph;
    const auto &bm = g->bitmap;
    require(bm.width <= 4096 && bm.rows <= 4096, "glyph exceeds bitmap limits");
    require(bm.pixel_mode == FT_PIXEL_MODE_GRAY || (!bm.width && !bm.rows),
            "only grayscale outline glyphs are supported");
    require(!bm.width || std::abs(int64_t(bm.pitch)) >= bm.width,
            "invalid bitmap row stride");
    v.spend(uint64_t(bm.width) * bm.rows);
    const int64_t l = px + g->bitmap_left, t = -py - g->bitmap_top;
    for (unsigned row = 0; row < bm.rows; row++) {
      int64_t dy = t + row;
      if (dy < 0 || dy >= v.height())
        continue;
      const auto *src =
          bm.buffer +
          int64_t(bm.pitch) *
              (bm.pitch >= 0 ? int64_t(row) : int64_t(row) - bm.rows + 1);
      unsigned lo = unsigned(std::clamp<int64_t>(-l, 0, bm.width)),
               hi = unsigned(std::clamp<int64_t>(v.width() - l, 0, bm.width));
      unsigned shades = std::max(2u, unsigned(bm.num_grays));
      for (unsigned col = lo; col < hi; col++) {
        unsigned cov = std::min(
            255u, (unsigned(src[col]) * 255 + (shades - 1) / 2) / (shades - 1));
        if (cov)
          v.over(int(l + col), int(dy), fill, cov);
      }
    }
    pen_x += pos.x_advance;
    pen_y += pos.y_advance;
  }
}
#endif

inline Raster rasterize(const nlohmann::json &spec,
                        const std::filesystem::path &base) {
  fields(spec, {"schema", "width", "height", "background", "shapes"}, "vector");
  require(spec.at("schema") == "raven.vector/v1", "expected raven.vector/v1");
  int w = integer(spec.at("width"), 1, 8192),
      h = integer(spec.at("height"), 1, 8192);
  require(size_t(w) * h <= 16777216, "vector canvas exceeds 16 megapixels");
  Color bg = spec.contains("background") ? color(spec.at("background"))
                                         : Color{0, 0, 0, 0};
  if (!bg[3])
    bg = {0, 0, 0, 0};
  const auto &items = spec.at("shapes");
  require(items.is_array() && items.size() <= 4096,
          "expected 0..4096 vector shapes");
  Canvas canvas(w, h, bg);
#ifdef RAV_VECTOR_TEXT
  std::unique_ptr<FontBook> fontlib; // shape-only rendering needs no font init.
#else
  (void)base;
#endif
  for (const auto &shape : items) {
    const std::string kind = shape.at("type").get<std::string>();
    Color fill = color(shape.at("fill"));
    if (kind == "rect" || kind == "roundrect") {
      if (kind == "rect")
        fields(shape, {"type", "x", "y", "width", "height", "fill"}, "rect");
      else
        fields(shape, {"type", "x", "y", "width", "height", "radius", "fill"},
               "roundrect");
      double x = num(shape.at("x")), y = num(shape.at("y"));
      double W = num(shape.at("width"), .000001, 16384),
             H = num(shape.at("height"), .000001, 16384);
      double r = kind == "rect" ? 0 : num(shape.at("radius"), 0, 8192);
      canvas.roundrect(x, y, W, H, r, fill);
    } else if (kind == "circle") {
      fields(shape, {"type", "cx", "cy", "radius", "fill"}, "circle");
      double x = num(shape.at("cx")), y = num(shape.at("cy")),
             r = num(shape.at("radius"), .000001, 8192);
      canvas.roundrect(x - r, y - r, r * 2, r * 2, r, fill, true);
    } else if (kind == "path") {
      fields(shape,
             {"type", "d", "fill", "fill_rule", "transform", "source_id"},
             "path");
      auto label = shape.value("source_id", std::string("(anonymous)"));
      require(label.size() <= 256, "path source_id exceeds 256 bytes");
      try {
        ravpath::rasterize(canvas, shape, fill);
      } catch (const std::exception &e) {
        throw std::runtime_error("path " + label + ": " + e.what());
      }
    } else if (kind == "text") {
      fields(shape,
             {"type", "x", "y", "size", "font", "text", "fill", "direction",
              "align", "max_width"},
             "text");
#ifdef RAV_VECTOR_TEXT
      if (!fontlib)
        fontlib = std::make_unique<FontBook>();
      text(canvas, *fontlib, shape, base, fill);
#else
      throw std::runtime_error(
          "native text requires a Raven build with FreeType + HarfBuzz; shapes "
          "are available, or supply a generated PAM text asset");
#endif
    } else
      throw std::runtime_error("unsupported vector shape: " + kind);
  }
  return canvas.finish();
}
} // namespace ravvector
