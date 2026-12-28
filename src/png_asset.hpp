// Decode one local PNG with libavcodec. Preserve straight alpha; only
// unprofiled or sRGB graphics are accepted. Not an animation, EXIF or ICC
// interpreter.
#pragma once
#include "utf8_io.hpp"
#include "native_media.hpp"
#include <array>
#include <memory>
#include <vector>
extern "C" {
#include <libavutil/crc.h>
}
namespace ravpng {
using Pixel = std::array<uint8_t, 4>;
struct Raster {
  int width, height;
  std::vector<Pixel> rgba;
  bool alpha_declared;
};
inline uint32_t be32(const uint8_t *p) {
  return (uint32_t(p[0]) << 24) | (uint32_t(p[1]) << 16) |
         (uint32_t(p[2]) << 8) | p[3];
}
inline constexpr uint8_t signature[] = {137, 80, 78, 71, 13, 10, 26, 10};
struct Decoder {
  AVCodecContext *ctx = nullptr;
  AVFrame *frame = av_frame_alloc();
  AVPacket *packet = av_packet_alloc();
  ~Decoder() {
    avcodec_free_context(&ctx);
    av_frame_free(&frame);
    av_packet_free(&packet);
  }
};
inline Raster decode(const std::string &path, size_t remaining) {
  std::ifstream in(ravio::from(path), std::ios::binary | std::ios::ate);
  auto length = in.tellg();
  require(length >= 8 && length <= 72 * 1024 * 1024,
          "PNG must be a local still of at most 72 MiB");
  std::vector<uint8_t> file(static_cast<size_t>(length));
  in.seekg(0);
  in.read(reinterpret_cast<char *>(file.data()), length);
  require(bool(in) && !std::memcmp(file.data(), signature, 8),
          "invalid PNG signature");
  size_t pos = 8, outpos = 8, nchunk = 0;
  uint32_t w = 0, h = 0;
  int depth = -1, color = -1, palcount = 0;
  bool idat = false, end = false, closed_idat = false, transparency = false;
  std::array<int, 3> key{-1, -1, -1};
  std::array<uint8_t, 256> palalpha;
  palalpha.fill(255);
  const auto *crc = av_crc_get_table(AV_CRC_32_IEEE_LE);
  while (pos < file.size()) {
    require(++nchunk <= 100000 && file.size() - pos >= 12,
            "invalid PNG chunk sequence");
    const uint8_t *hdr = file.data() + pos;
    const uint32_t n = be32(hdr);
    require(n <= file.size() - pos - 12, "truncated PNG chunk");
    std::string_view tag(reinterpret_cast<const char *>(hdr + 4), 4);
    for (char c : tag)
      require((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'),
              "invalid PNG chunk type");
    const auto *data = hdr + 8;
    require((av_crc(crc, 0xffffffffu, hdr + 4, size_t(n) + 4) ^ 0xffffffffu) ==
                be32(data + n),
            "PNG chunk CRC mismatch");
    require(pos != 8 || tag == "IHDR", "PNG must begin with IHDR");
    require(!end, "PNG contains trailing data");
    bool keep = false;
    if (tag == "IHDR") {
      require(pos == 8 && n == 13, "bad PNG header");
      w = be32(data);
      h = be32(data + 4);
      depth = data[8];
      color = data[9];
      require(w && h && w <= 8192 && h <= 8192 &&
                  uint64_t(w) * h <= std::min<size_t>(16777216, remaining),
              "PNG exceeds available artwork pixel budget");
      require((depth == 8 || ((color == 0 || color == 3) &&
                              (depth == 1 || depth == 2 || depth == 4))) &&
                  (color == 0 || color == 2 || color == 3 || color == 4 ||
                   color == 6),
              "PNG requires 1-8 bit palette/grayscale or 8-bit RGB/RGBA; "
              "16-bit unsupported");
      require(data[10] == 0 && data[11] == 0 && data[12] <= 1,
              "unsupported PNG encoding");
      keep = true;
    } else if (tag == "PLTE") {
      require(!palcount && !idat && n >= 3 && n <= 768 && n % 3 == 0 &&
                  color != 0 && color != 4,
              "invalid PNG palette");
      palcount = int(n / 3);
      if (color == 3)
        require(palcount <= (1 << depth), "PNG palette exceeds index depth");
      keep = true;
    } else if (tag == "tRNS") {
      require(!transparency && !idat, "duplicate or late PNG transparency");
      transparency = true;
      if (color == 3) {
        require(palcount && n > 0 && n <= uint32_t(palcount),
                "invalid PNG palette transparency");
        std::copy_n(data, n, palalpha.begin());
        keep = true;
      } else if (color == 0 || color == 2) {
        int channels = color == 0 ? 1 : 3;
        require(n == unsigned(channels) * 2,
                "invalid PNG transparent color key");
        for (int i = 0; i < channels; i++) {
          unsigned value = (unsigned(data[2 * i]) << 8) | data[2 * i + 1];
          auto max = (1u << depth) - 1;
          require(value <= max, "PNG transparent sample exceeds bit depth");
          key[i] = int(value * 255 / max);
        }
        if (color == 0)
          key[1] = key[2] = key[0];
        // Apply this key after libavcodec expands samples. Some FFmpeg versions
        // lose a sub-eight-bit grayscale key if handed the tRNS chunk directly.
      } else
        throw std::runtime_error(
            "PNG has both explicit alpha and a transparent color key");
    } else if (tag == "IDAT") {
      require(!closed_idat && (!(color == 3) || palcount > 0),
              "invalid PNG image data order");
      idat = true;
      keep = true;
    } else if (tag == "IEND") {
      require(n == 0 && idat && pos + 12 == file.size(),
              "invalid PNG terminator");
      end = true;
      keep = true;
    } else if (tag == "acTL" || tag == "fcTL" || tag == "fdAT") {
      throw std::runtime_error("animated PNG unsupported; supply one still");
    } else if (tag == "iCCP" || tag == "eXIf" || tag == "cLLI" ||
               tag == "mDCV") {
      throw std::runtime_error("profiled, HDR or EXIF-tagged PNG unsupported; "
                               "export a normalized sRGB still");
    } else if (tag == "gAMA") {
      require(n == 4 && be32(data) >= 45355 && be32(data) <= 45555,
              "PNG gamma is not sRGB-compatible");
    } else if (tag == "cHRM") {
      constexpr uint32_t standard[8] = {31270, 32900, 64000, 33000,
                                        30000, 60000, 15000, 6000};
      require(n == 32, "invalid PNG chromaticities");
      for (int i = 0; i < 8; i++)
        require(std::abs(int64_t(be32(data + 4 * i)) - standard[i]) <= 100,
                "PNG chromaticities are not sRGB-compatible");
    } else if (tag == "sRGB") {
      require(n == 1 && data[0] <= 3, "invalid PNG sRGB intent");
    } else if (tag == "cICP") {
      require(n == 4 && data[0] == 1 && data[1] == 13 && data[2] == 0 &&
                  data[3] == 1,
              "PNG color description is not sRGB");
    } else {
      require((tag[0] & 32) != 0, "unknown critical PNG chunk");
    } // Ignore text/time/other ancillary metadata, do not inflate it.
    if (idat && tag != "IDAT")
      closed_idat = true;
    auto span = size_t(n) + 12;
    if (keep) {
      if (outpos != pos)
        std::memmove(file.data() + outpos, file.data() + pos, span);
      outpos += span;
    }
    pos += span;
  }
  require(end && idat, "incomplete PNG still");
  auto *codec = avcodec_find_decoder(AV_CODEC_ID_PNG);
  require(codec, "this FFmpeg build lacks PNG decoder");
  Decoder d;
  d.ctx = avcodec_alloc_context3(codec);
  require(d.ctx && d.frame && d.packet, "PNG decoder allocation failed");
  d.ctx->max_pixels = std::min<size_t>(16777216, remaining);
  d.ctx->thread_count = 1;
  d.ctx->err_recognition = AV_EF_CRCCHECK | AV_EF_EXPLODE;
  check(avcodec_open2(d.ctx, codec, nullptr));
  check(av_new_packet(d.packet, int(outpos)));
  std::memcpy(d.packet->data, file.data(), outpos);
  file.clear();
  file.shrink_to_fit();
  check(avcodec_send_packet(d.ctx, d.packet));
  av_packet_unref(d.packet);
  check(avcodec_receive_frame(d.ctx, d.frame));
  auto *f = d.frame;
  require(f->width == int(w) && f->height == int(h) && f->data[0] &&
              f->linesize[0] > 0,
          "PNG decoder returned incompatible canvas");
  Raster raster{int(w), int(h), {}, color == 4 || color == 6 || transparency};
  raster.rgba.resize(size_t(w) * h);
  for (unsigned y = 0; y < h; y++) {
    auto *row = f->data[0] + size_t(y) * f->linesize[0];
    for (unsigned x = 0; x < w; x++) {
      Pixel p;
      unsigned i;
      switch (f->format) {
      case AV_PIX_FMT_RGBA:
      case AV_PIX_FMT_RGB24: {
        auto *s = row + x * (f->format == AV_PIX_FMT_RGBA ? 4 : 3);
        p = {s[0], s[1], s[2],
             uint8_t(f->format == AV_PIX_FMT_RGBA ? s[3] : 255)};
        break;
      }
      case AV_PIX_FMT_BGRA: {
        auto *s = row + 4 * x;
        p = {s[2], s[1], s[0], s[3]};
        break;
      }
      case AV_PIX_FMT_ARGB: {
        auto *s = row + 4 * x;
        p = {s[1], s[2], s[3], s[0]};
        break;
      }
      case AV_PIX_FMT_GRAY8:
        i = row[x];
        p = {uint8_t(i), uint8_t(i), uint8_t(i), 255};
        break;
      case AV_PIX_FMT_MONOBLACK:
      case AV_PIX_FMT_MONOWHITE:
        i = ((row[x / 8] >> (7 - (x % 8))) & 1) * 255;
        if (f->format == AV_PIX_FMT_MONOWHITE)
          i = 255 - i;
        p = {uint8_t(i), uint8_t(i), uint8_t(i), 255};
        break;
      case AV_PIX_FMT_YA8: {
        auto *s = row + x * 2;
        p = {s[0], s[0], s[0], s[1]};
        break;
      }
      case AV_PIX_FMT_PAL8: {
        i = row[x];
        require(f->data[1] != nullptr, "PNG decoder returned no palette");
        if (color == 3)
          require(i < unsigned(palcount),
                  "PNG contains undefined palette index");
        uint32_t rgb;
        std::memcpy(&rgb, f->data[1] + 4 * i, 4);
        p = {uint8_t(rgb >> 16), uint8_t(rgb >> 8), uint8_t(rgb),
             uint8_t(color == 3 ? palalpha[i] : 255)};
        break;
      }
      default:
        throw std::runtime_error("unsupported native decoded PNG pixel layout");
      }
      if (key[0] >= 0 && p[0] == key[0] && p[1] == key[1] && p[2] == key[2])
        p[3] = 0;
      raster.rgba[size_t(y) * w + x] = p;
    }
  }
  return raster;
}
} // namespace ravpng
