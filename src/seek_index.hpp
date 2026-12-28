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

inline bool idr_packet(const AVPacket *p, unsigned len) {
  size_t left = p->size;
  const uint8_t *d = p->data;
  bool idr = false;
  while (left) {
    if (left < len)
      return false;
    uint32_t size = 0;
    for (unsigned i = 0; i < len; i++)
      size = size * 256 + *d++;
    left -= len;
    if (!size || size > left)
      return false;
    unsigned type = d[0] & 31;
    if (type >= 1 && type <= 4)
      return false;
    if (type == 5)
      idr = true;
    d += size;
    left -= size;
  }
  return idr;
}
inline std::optional<Index> inspect(const std::filesystem::path &source,
                                    int furthest, int64_t &scanned) {
  // For small/head slices a full compressed packet pass costs more than decode.
  if (furthest < 120 ||
      std::filesystem::file_size(source) > 512ULL * 1024 * 1024)
    return {};
  Media m;
  m.open(source.string().c_str());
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
      if ((p->flags & AV_PKT_FLAG_KEY) && idr_packet(p, len))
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
