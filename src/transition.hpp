// Native two-plate transitions. Inputs have the same coded geometry, YUV420P
// color metadata and frame rate, enforced by the timeline's two Reader cursors.
#pragma once
#include "track.hpp"
namespace ravtransition {
struct Effect {
  std::string type = "dissolve";
  int frames = 0;
  bool smooth = false;
};
inline Effect parse(const Json &j) {
  ravtrack::fields(j, {"type", "frames", "ease"}, "transition");
  auto t = j.at("type").get<std::string>();
  int n = ravtrack::integer(j.at("frames"), 1, 240);
  auto ease = j.value("ease", std::string("linear"));
  ravtrack::insist(t == "dissolve" || t == "wipe-ltr" || t == "wipe-rtl" ||
                       t == "wipe-ttb" || t == "wipe-btt",
                   "unknown transition type");
  ravtrack::insist(ease == "linear" || ease == "smoothstep",
                   "transition ease must be linear or smoothstep");
  return {t, n, ease == "smoothstep"};
}
struct KernelEvidence {
  uint64_t samples = 0, plane_calls = 0, nanoseconds = 0;
};
struct ScopeClock {
  uint64_t *dest;
  std::chrono::steady_clock::time_point start{};
  explicit ScopeClock(uint64_t *target) : dest(target) {
    if (dest)
      start = std::chrono::steady_clock::now();
  }
  ~ScopeClock() {
    if (dest)
      *dest += std::chrono::duration_cast<std::chrono::nanoseconds>(
                   std::chrono::steady_clock::now() - start)
                   .count();
  }
};
inline void paint(AVFrame *a, const AVFrame *b, const Effect &e, int k,
                  KernelEvidence *profile = nullptr) {
  require(a->format == AV_PIX_FMT_YUV420P && b->format == a->format &&
              b->width == a->width && b->height == a->height,
          "transition requires matching yuv420p plates");
  require(a->color_trc != AVCOL_TRC_SMPTE2084 &&
              a->color_trc != AVCOL_TRC_ARIB_STD_B67 &&
              b->color_trc != AVCOL_TRC_SMPTE2084 &&
              b->color_trc != AVCOL_TRC_ARIB_STD_B67,
          "transition requires SDR working space; normalize or tone-map first");
  double progress = double(k + 1) / (e.frames + 1);
  if (e.smooth)
    progress = progress * progress * (3 - 2 * progress);
  unsigned w = unsigned(std::lround(progress * 65536));
  check(av_frame_make_writable(a));
  const bool dissolve = e.type == "dissolve",
             horizontal = e.type == "wipe-ltr" || e.type == "wipe-rtl";
  const bool reverse = e.type == "wipe-rtl" || e.type == "wipe-btt";
  int extent = horizontal ? a->width : a->height;
  int visible = int(std::lround(progress * extent));
  int left = reverse ? extent - visible : 0, right = reverse ? extent : visible;
  for (int c = 0; c < 3; c++) {
    int sub = c ? 2 : 1, width = a->width / sub, height = a->height / sub;
    ScopeClock kernel_timer(dissolve && profile ? &profile->nanoseconds
                                                : nullptr);
    if (dissolve && profile) {
      profile->plane_calls++;
      profile->samples += uint64_t(width) * height;
    }
    require(a->linesize[c] >= width && b->linesize[c] >= width,
            "unsupported transition plane stride");
#ifdef RAV_BLOOD
    if (dissolve) {
      int status =
          rav_mix_plane(a->data[c], size_t(height - 1) * a->linesize[c] + width,
                        a->linesize[c], b->data[c],
                        size_t(height - 1) * b->linesize[c] + width,
                        b->linesize[c], width, height, w);
      require(!blood_last_trap_code() && status == 1, "Blood dissolve failed");
      continue;
    }
#endif
    for (int y = 0; y < height; y++) {
      auto *old = a->data[c] + size_t(y) * a->linesize[c];
      auto *fresh = b->data[c] + size_t(y) * b->linesize[c];
      if (dissolve) {
        for (int x = 0; x < width; x++)
          old[x] = uint8_t((old[x] * (65536 - w) + fresh[x] * w + 32768) >> 16);
        continue;
      }
      if (horizontal) {
        int full_start = (left + sub - 1) / sub, full_end = right / sub;
        if (full_end > full_start)
          std::memcpy(old + full_start, fresh + full_start,
                      full_end - full_start);
        if (sub == 2 && (left & 1))
          old[left / 2] = uint8_t((old[left / 2] + fresh[left / 2] + 1) / 2);
        if (sub == 2 && (right & 1))
          old[right / 2] = uint8_t((old[right / 2] + fresh[right / 2] + 1) / 2);
      } else {
        int covered = std::max(0, std::min(right, (y + 1) * sub) -
                                      std::max(left, y * sub));
        if (covered == sub)
          std::memcpy(old, fresh, width);
        else if (covered)
          for (int x = 0; x < width; x++)
            old[x] = uint8_t((old[x] + fresh[x] + 1) / 2);
      }
    }
  }
}
} // namespace ravtransition
