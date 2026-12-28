// Decode one frame on demand: a transition needs two live cursors, not a queue
// proportional to overlap duration or frame size. The codec keeps its own GOP
// buffers.
#pragma once
#include "seek_index.hpp"
#include <list>
#include <memory>
namespace ravplates {
struct Stats {
  int audio_rate = 0, audio_channels = 0;
  int64_t audio_samples = 0, audio_decoded_blocks = 0;
  size_t audio_cache_bytes = 0, audio_cache_files = 0;
  int audio_cache_hits = 0, audio_cache_skipped = 0;
  uint64_t audio_ns = 0;
  int64_t decoded = 0, indexed_packets = 0, transition_frames = 0;
  int indexed_runs = 0, sequential_runs = 0, seek_fallbacks = 0, index_hits = 0;
  uint64_t total_ns = 0, open_index_ns = 0, decode_ns = 0, layer_ns = 0,
           transition_ns = 0, encode_ns = 0;
  uint64_t dissolve_samples = 0, dissolve_planes = 0, dissolve_ns = 0;
};
using IndexPtr = std::shared_ptr<const ravseek::Index>;
class Indices {
  struct Entry {
    std::filesystem::path path;
    IndexPtr idx;
    size_t bytes;
  };
  std::list<Entry> entries;
  size_t total = 0;

public:
  IndexPtr for_file(const std::filesystem::path &p, int furthest, Stats &stats,
                    bool enabled) {
    if (!enabled)
      return {};
    for (auto it = entries.begin(); it != entries.end(); ++it) {
      if (it->path != p)
        continue;
      ++stats.index_hits;
      entries.splice(entries.begin(), entries, it);
      return entries.front().idx;
    }
    auto result = ravseek::inspect(p, furthest, stats.indexed_packets);
    IndexPtr ptr =
        result ? std::make_shared<ravseek::Index>(std::move(*result)) : nullptr;
    size_t bytes = ptr ? ptr->pts.capacity() * sizeof(int64_t) +
                             ptr->idrs.capacity() * sizeof(ravseek::Anchor)
                       : 0;
    // One index can reach ~40 MiB. A still-active source keeps its own shared
    // reference if eviction occurs; at most two source decoders are active.
    constexpr size_t budget = 48U * 1024 * 1024;
    while (!entries.empty() &&
           (entries.size() >= 4 || total + bytes > budget)) {
      total -= entries.back().bytes;
      entries.pop_back();
    }
    if (bytes <= budget) {
      entries.push_front({p, ptr, bytes});
      total += bytes;
    }
    return ptr;
  }
};
class Reader {
  Media m;
  std::filesystem::path source;
  IndexPtr index;
  std::optional<FrameOrigin> origin;
  bool anchored = true, flushed = false;
  Stats &stats;
  AVFrame *next() {
    av_frame_unref(m.frame);
    for (;;) {
      int r = avcodec_receive_frame(m.dec, m.frame);
      if (r >= 0) {
        m.verify_frame(true, origin ? &*origin : nullptr);
        ++m.count;
        ++stats.decoded;
        return m.frame;
      }
      if (r == AVERROR_EOF) {
        if (!anchored)
          throw UncertainSeek("seek did not reach expected access unit");
        return nullptr;
      }
      if (r != AVERROR(EAGAIN))
        check(r);
      require(!flushed, "decoder requested packets after EOF");
      for (;;) {
        av_packet_unref(m.packet);
        int got = av_read_frame(m.in, m.packet);
        if (got == AVERROR_EOF) {
          check(avcodec_send_packet(m.dec, nullptr));
          flushed = true;
          break;
        }
        check(got);
        if (m.packet->stream_index != m.v->index)
          continue;
        if (!anchored) {
          const auto &o = *origin;
          anchored = m.packet->pos == o.packet_pos &&
                     m.packet->dts == o.packet_dts &&
                     m.packet->pts == o.pts[o.anchor];
          if (!anchored)
            continue;
        }
        check(avcodec_send_packet(m.dec, m.packet));
        av_packet_unref(m.packet);
        break;
      }
    }
  }

public:
  Reader(const std::filesystem::path &file, int start, const Media &dest,
         Stats &s, IndexPtr idx)
      : source(file), index(std::move(idx)), stats(s) {
    m.open(ravio::to(file).c_str());
    require(m.identity_display(),
            "rotated or mirrored input: normalize orientation first");
    require(av_cmp_q(m.sample_aspect(), dest.sample_aspect()) == 0,
            "clip pixel aspect ratio mismatch; normalize first");
    require(av_cmp_q(m.fps, dest.fps) == 0 && m.dec->width == dest.dec->width &&
                m.dec->height == dest.dec->height,
            "all clips must share dimensions and frame rate");
    require(m.dec->colorspace == dest.dec->colorspace &&
                m.dec->color_range == dest.dec->color_range &&
                m.dec->color_trc == dest.dec->color_trc &&
                m.dec->color_primaries == dest.dec->color_primaries &&
                m.dec->chroma_sample_location ==
                    dest.dec->chroma_sample_location,
            "clip color metadata mismatch; normalize inputs first");
    const auto *a = index ? ravseek::before(*index, start) : nullptr;
    if (a && a->n > 0) {
      ravseek::position(m, *a);
      origin.emplace(FrameOrigin{index->pts, a->n, a->pos, a->dts});
      m.count = a->n;
      m.first = index->pts.front();
      anchored = false;
      ++stats.indexed_runs;
    } else
      ++stats.sequential_runs;
  }
  bool can_continue(const std::filesystem::path &path, int dest) const {
    return path == source && dest >= m.count &&
           (!index || dest - m.count < 240);
  }
  AVFrame *get(int n) {
    require(n >= m.count, "source cursor cannot go backward");
    while (m.count <= n) {
      AVFrame *f = next();
      if (!f) {
        if (origin && size_t(n) < index->pts.size())
          throw UncertainSeek("incomplete random access output");
        throw std::runtime_error("clip ends before requested out frame");
      }
      if (m.count == n + 1)
        return f;
    }
    throw std::logic_error("unreachable source cursor position");
  }
};
} // namespace ravplates
