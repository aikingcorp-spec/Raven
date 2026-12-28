// Optional fast path for local MP4 avc1 whose samples form a verified CFR grid.
// Container seeks alone are NOT frame indices: the ordinal is derived from the
// complete sorted sample PTS; only independently decodable IDRs are anchors.
#pragma once
#include "native_media.hpp"
#include <optional>
namespace ravseek {
struct Anchor {
  int n;
  int64_t pts, dts, pos;
};
struct Index {
  std::vector<int64_t> pts;
  std::vector<Anchor> idrs;
};

// Seeking to an IDR reconstructs video pixels, but not necessarily renderer
// metadata inherited from an earlier frame (orientation SEI, per-frame color
// state, in-band SPS). Restrict optimization to plain access units. Unknown
// metadata is still read by the normal sequential decoder, not discarded.
struct SampleSafety {
  bool seek_safe, idr;
};
inline bool harmless_sei(const uint8_t *d, size_t n) {
  if (n < 2 || n > 65536)
    return false;
  std::vector<uint8_t> rbsp;
  rbsp.reserve(n - 1);
  unsigned zeros = 0;
  for (size_t i = 1; i < n; i++) {
    auto byte = d[i];
    if (zeros >= 2 && byte == 3) {
      if (i + 1 >= n || d[i + 1] > 3)
        return false;
      zeros = 0;
      continue;
    }
    rbsp.push_back(byte);
    zeros = byte == 0 ? zeros + 1 : 0;
  }
  size_t at = 0;
  while (at < rbsp.size()) {
    if (at + 1 == rbsp.size() && rbsp[at] == 0x80)
      return true;
    auto field = [&](unsigned &sum) {
      sum = 0;
      while (at < rbsp.size()) {
        unsigned part = rbsp[at++];
        sum += part;
        if (part != 255)
          return true;
      }
      return false;
    };
    unsigned type, size;
    if (!field(type) || !field(size) || size > rbsp.size() - at)
      return false;
    // Buffering period, picture timing, unregistered user data, recovery point.
    if (type != 0 && type != 1 && type != 5 && type != 6)
      return false;
    at += size;
  }
  return false;
}
inline SampleSafety sample_safety(const AVPacket *p, unsigned len) {
  size_t left = size_t(p->size);
  const uint8_t *d = p->data;
  bool idr = false, non_idr = false;
  while (left) {
    if (left < len)
      return {false, false};
    uint32_t size = 0;
    for (unsigned i = 0; i < len; i++)
      size = (size << 8) | *d++;
    left -= len;
    if (!size || size > left || (d[0] & 0x80))
      return {false, false};
    auto type = d[0] & 31;
    if (type >= 1 && type <= 4)
      non_idr = true;
    else if (type == 5)
      idr = true;
    else if (type == 6) {
      if (!harmless_sei(d, size))
        return {false, false};
    } else if (type != 9 && type != 10 && type != 11 && type != 12)
      return {false, false};
    d += size;
    left -= size;
  }
  return {true, idr && !non_idr};
}
inline std::optional<Index> inspect(const std::filesystem::path &source,
                                    int furthest, int64_t &scanned) {
  // For small/head slices a full compressed packet pass costs more than decode.
  if (furthest < 120 ||
      std::filesystem::file_size(source) > 512ULL * 1024 * 1024)
    return {};
  Media m;
  m.open(ravio::to(source).c_str());
  auto *c = m.v->codecpar;
  if (m.v->nb_frames < 1 || m.v->nb_frames > 1000000 ||
      furthest < m.v->nb_frames / 16 || c->codec_id != AV_CODEC_ID_H264 ||
      c->codec_tag != MKTAG('a', 'v', 'c', '1') || !m.in->pb ||
      !(m.in->pb->seekable & AVIO_SEEKABLE_NORMAL) ||
      c->field_order != AV_FIELD_PROGRESSIVE || c->extradata_size < 7 ||
      !c->extradata || c->extradata[0] != 1)
    return {};
  unsigned len = (c->extradata[4] & 3) + 1;
  Index idx;
  idx.pts.reserve(m.v->nb_frames);
  for (;;) {
    int r = av_read_frame(m.in, m.packet);
    if (r == AVERROR_EOF)
      break;
    check(r);
    auto *p = m.packet;
    if (p->stream_index == m.v->index) {
      scanned++;
      if (p->pts == AV_NOPTS_VALUE || p->dts == AV_NOPTS_VALUE || p->pos < 0 ||
          idx.pts.size() >= size_t(m.v->nb_frames) ||
          (p->flags & (AV_PKT_FLAG_CORRUPT | AV_PKT_FLAG_DISCARD)))
        return {};
      idx.pts.push_back(p->pts);
      auto safety = sample_safety(p, len);
      if (!safety.seek_safe)
        return {};
      if ((p->flags & AV_PKT_FLAG_KEY) && safety.idr)
        idx.idrs.push_back({0, p->pts, p->dts, p->pos});
    }
    av_packet_unref(m.packet);
  }
  if (idx.pts.size() != size_t(m.v->nb_frames) || idx.idrs.empty())
    return {};
  std::sort(idx.pts.begin(), idx.pts.end());
  if (idx.pts.front() != m.v->start_time)
    return {};
  auto scale = av_q2d(m.v->time_base) * av_q2d(m.fps);
  for (size_t i = 0; i < idx.pts.size(); i++) {
    double step = (double(idx.pts[i]) - double(idx.pts.front())) * scale;
    if ((i && idx.pts[i] <= idx.pts[i - 1]) ||
        std::abs(step - double(i)) >= .45)
      return {};
  }
  for (auto &a : idx.idrs)
    a.n = int(std::lower_bound(idx.pts.begin(), idx.pts.end(), a.pts) -
              idx.pts.begin());
  std::sort(idx.idrs.begin(), idx.idrs.end(),
            [](auto &a, auto &b) { return a.n < b.n; });
  if (idx.idrs.back().n == 0)
    return {};
  return idx;
}
inline const Anchor *before(const Index &idx, int want) {
  auto it = std::upper_bound(idx.idrs.begin(), idx.idrs.end(), want,
                             [](int x, const Anchor &a) { return x < a.n; });
  return it == idx.idrs.begin() ? nullptr : &*std::prev(it);
}
inline void position(Media &m, const Anchor &a) {
  // MOV indexing uses decode timestamps. Seek backward, then explicitly require
  // the matching input sample (including file position) before feeding video.
  int rc = av_seek_frame(m.in, m.v->index, a.dts, AVSEEK_FLAG_BACKWARD);
  if (rc < 0)
    throw UncertainSeek("cannot seek to a verified IDR");
  avcodec_flush_buffers(m.dec);
  av_packet_unref(m.packet);
}
} // namespace ravseek
