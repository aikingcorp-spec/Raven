// Exact decoded-frame evidence for visual ROI selection. Intentionally reuses
// inspect's coded-pixel preview and shared FFmpeg libraries, not a child process.
#pragma once
#include "inspect.hpp"
#include <cctype>
#include <optional>

namespace ravpreview {
inline void write_ppm(const std::filesystem::path &path, int w, int h,
                      const std::vector<unsigned char> &rgb) {
  std::ofstream out(path, std::ios::binary);
  out << "P6\n" << w << ' ' << h << "\n255\n";
  out.write(reinterpret_cast<const char *>(rgb.data()),
            std::streamsize(rgb.size()));
  out.close();
  require(bool(out), "could not write frame preview");
}
struct PngEncoder {
  AVCodecContext *enc = nullptr;
  AVFrame *frame = av_frame_alloc();
  AVPacket *packet = av_packet_alloc();
  ~PngEncoder() {
    av_packet_free(&packet);
    av_frame_free(&frame);
    avcodec_free_context(&enc);
  }
};
inline void write_png(const std::filesystem::path &path, int w, int h,
                      const std::vector<unsigned char> &rgb) {
  const auto *codec = avcodec_find_encoder_by_name("png");
  require(codec, "this FFmpeg build lacks the PNG encoder; choose .ppm");
  PngEncoder p;
  p.enc = avcodec_alloc_context3(codec);
  require(p.enc && p.frame && p.packet, "cannot allocate PNG encoder");
  p.enc->width = w;
  p.enc->height = h;
  p.enc->pix_fmt = AV_PIX_FMT_RGB24;
  p.enc->time_base = AVRational{1, 1};
  p.enc->thread_count = 1;
  check(avcodec_open2(p.enc, codec, nullptr));
  p.frame->format = AV_PIX_FMT_RGB24;
  p.frame->width = w;
  p.frame->height = h;
  p.frame->pts = 0;
  check(av_frame_get_buffer(p.frame, 32));
  require(p.frame->linesize[0] >= 3 * w, "invalid PNG row stride");
  for (int y = 0; y < h; ++y)
    std::memcpy(p.frame->data[0] + size_t(y) * p.frame->linesize[0],
                rgb.data() + size_t(y) * w * 3, size_t(w) * 3);
  check(avcodec_send_frame(p.enc, p.frame));
  check(avcodec_receive_packet(p.enc, p.packet));
  static constexpr uint8_t signature[8] = {137, 80, 78, 71, 13, 10, 26, 10};
  require(p.packet->size >= 8 &&
              std::memcmp(p.packet->data, signature, 8) == 0,
          "PNG encoder did not produce a still image");
  std::ofstream out(path, std::ios::binary);
  out.write(reinterpret_cast<const char *>(p.packet->data),
            std::streamsize(p.packet->size));
  out.close();
  require(bool(out), "could not write PNG preview");
}
// Choose preview dimensions with no letterbox. By deriving height from width
// exactly as inspect's sample_rgb does, coded edges map to full preview edges,
// including odd/panoramic/portrait sizes and the minimum one-pixel extent.
inline std::array<int, 2> dimensions(int w, int h) {
  int pw = w, ph = h;
  if (std::max(w, h) > 960) {
    pw = std::max(1, int(int64_t(960) * w / std::max(w, h)));
    ph = std::clamp(int(int64_t(pw) * h / w), 1, 960);
  }
  return {pw, ph};
}
inline bool frame_display_identity(const AVFrame *f) {
  const auto *sd = av_frame_get_side_data(f, AV_FRAME_DATA_DISPLAYMATRIX);
  if (!sd)
    return true;
  static constexpr int32_t identity[9] = {65536, 0, 0, 0, 65536, 0, 0, 0,
                                         1073741824};
  return sd->size >= sizeof(identity) &&
         std::memcmp(sd->data, identity, sizeof(identity)) == 0;
}
inline Json preview(const std::string &file, int frame,
                    const std::string &output,
                    std::optional<std::array<int,4>> crop = std::nullopt) {
  require(frame >= 0 && frame < 1000000, "preview frame outside allowed range");
  auto dest = std::filesystem::path(output);
  auto ext = dest.extension().string();
  for (auto &c : ext)
    c = char(std::tolower(static_cast<unsigned char>(c)));
  require(ext == ".png" || ext == ".ppm", "frame preview requires .png or .ppm");
  NewOutput published(dest);
  Media m;
  m.open(file.c_str());
  Json result;
  int64_t previous = AV_NOPTS_VALUE;
  m.run([&](AVFrame *f, int n) {
    require(previous == AV_NOPTS_VALUE ||
                f->best_effort_timestamp > previous,
            "preview: repeated or nonmonotonic frame timestamps");
    previous = f->best_effort_timestamp;
    require(f->width == m.v->codecpar->width &&
                f->height == m.v->codecpar->height,
            "preview: changing frame dimensions unsupported");
    if (n != frame)
      return;
    auto roi = crop.value_or(std::array<int,4>{0,0,f->width,f->height});
    require(roi[0]>=0 && roi[1]>=0 && roi[2]>0 && roi[3]>0 &&
                int64_t(roi[0])+roi[2]<=f->width && int64_t(roi[1])+roi[3]<=f->height,
            "preview crop must be a fully visible coded-pixel rectangle");
    auto [w,h] = dimensions(roi[2],roi[3]);
    std::vector<unsigned char> rgb(size_t(w)*h*3);
    ravinspect::sample_rgb(f,rgb,w,0,0,w,h,roi);
    auto sar = f->sample_aspect_ratio;
    if (sar.num <= 0 || sar.den <= 0)
      sar = m.sample_aspect();
    bool orientation = m.identity_display() && frame_display_identity(f);
    auto warnings = Json::array();
    if (!orientation || sar.num != sar.den)
      warnings.push_back("Preview is raw coded pixels: source display rotation/mirroring or non-square sample aspect are NOT applied.");
    if (f->color_trc == AVCOL_TRC_SMPTE2084 ||
        f->color_trc == AVCOL_TRC_ARIB_STD_B67)
      warnings.push_back("HDR preview is not tone-mapped or color-managed; use for geometry only.");
    if (f->colorspace == AVCOL_SPC_UNSPECIFIED ||
        f->color_range == AVCOL_RANGE_UNSPECIFIED)
      warnings.push_back("Unspecified input color metadata; preview uses inspect's approximate RGB conversion.");
    auto *fmt = av_get_pix_fmt_name(AVPixelFormat(f->format));
    double relative_s = double((static_cast<long double>(f->best_effort_timestamp) -
                                static_cast<long double>(m.first)) *
                               av_q2d(m.v->time_base));
    result = {{"schema", "raven.frame/v1"},
              {"frame", frame},
              {"time_s", relative_s},
              {"pts", f->best_effort_timestamp},
              {"first_pts", m.first},
              {"time_base", {m.v->time_base.num, m.v->time_base.den}},
              {"source_size", {f->width, f->height}},
              {"source_crop_px",roi},
              {"source_crop_normalized",{double(roi[0])/f->width,double(roi[1])/f->height,
                    double(roi[2])/f->width,double(roi[3])/f->height}},
              {"preview_size", {w, h}},
              {"source_pixel_format", fmt ? fmt : "unknown"},
              {"output", output},
              {"output_format", ext == ".png" ? "png" : "ppm"},
              {"geometry", {{"basis", "coded_pixels"},
                            {"sample_aspect", {sar.num, sar.den}},
                            {"display_transform_identity", orientation},
                            {"display_transform_applied", false},
                            {"content_rect", {0, 0, w, h}},
                            {"roi_mapping", "For preview box [x,y,w,h], source crop [cx,cy,cw,ch], preview size [pw,ph] and source size [sw,sh], normalized source box is [(cx+x*cw/pw)/sw,(cy+y*ch/ph)/sh,w*cw/pw/sw,h*ch/ph/sh]."}}},
              {"warnings", warnings},
              {"limits", {"Decoded visual approximation; PNG stores preview RGB losslessly, not the original video bytes.",
                          "Downsampling uses center samples, not antialiasing; small components may disappear. Use swatch for actual decoded YUV values.",
                          "Preview decodes only through the requested frame; it does not prove whole-input render compatibility."}}};
    if (ext == ".png")
      write_png(published.path(), w, h, rgb);
    else
      write_ppm(published.path(), w, h, rgb);
  }, frame + 1, false);
  require(!result.is_null(), "preview frame beyond EOF");
  published.publish();
  return result;
}
} // namespace ravpreview
