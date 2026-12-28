// Explicit, bounded composition of existing AAC narration, independent of the
// native video decoder. No resampling, implicit silence or guessed timestamps.
#pragma once
#include "native_media.hpp"
#include <array>
#include <deque>
#include <map>
#include <memory>
#include <set>

namespace ravaudio {
struct Stream {
  AVFormatContext *in = nullptr;
  AVCodecContext *ctx = nullptr;
  AVPacket *packet = av_packet_alloc();
  AVFrame *frame = av_frame_alloc();
  AVStream *audio = nullptr;
  int rate = 0, channels = 0;
  int64_t video_zero = 0, end_pts = 0, begin = 0, end = 0,
          previous_end = INT64_MIN;
  bool flushing = false;
  int64_t *count_decoded = nullptr;
  Stream() = default;
  Stream(const Stream &) = delete;
  Stream &operator=(const Stream &) = delete;
  ~Stream() {
    av_packet_free(&packet);
    av_frame_free(&frame);
    avcodec_free_context(&ctx);
    avformat_close_input(&in);
  }
  void open(const std::filesystem::path &path, AVRational fps) {
    require(packet && frame, "source audio decoder allocation failed");
    // Verify video clock origin once against an actual decoded frame. A
    // container start_time may drift from first displayed video on edited MOVs.
    int64_t first = AV_NOPTS_VALUE;
    AVRational vtb{};
    {
      Media picture;
      picture.open(ravio::to(path).c_str());
      require(av_cmp_q(picture.fps, fps) == 0,
              "source audio/video cadence mismatch");
      picture.run([&](AVFrame *f, int) { first = f->best_effort_timestamp; }, 1,
                  true);
      vtb = picture.v->time_base;
    }
    AVDictionary *opts = nullptr;
    av_dict_set(&opts, "protocol_whitelist", "file", 0);
    av_dict_set(&opts, "format_whitelist", "mov", 0);
    int rc = avformat_open_input(&in, ravio::to(path).c_str(), nullptr, &opts);
    av_dict_free(&opts);
    require(rc >= 0, "source audio requires a local MP4/MOV AAC source");
    check(avformat_find_stream_info(in, nullptr));
    for (unsigned i = 0; i < in->nb_streams; i++)
      if (in->streams[i]->codecpar->codec_type == AVMEDIA_TYPE_AUDIO) {
        require(!audio, "source audio requires exactly one audio stream per "
                        "clip; select a track first");
        audio = in->streams[i];
      }
    require(audio, "source audio missing: choose explicitly muted output or "
                   "provide an audio source");
    auto *cp = audio->codecpar;
    require(cp->codec_id == AV_CODEC_ID_AAC,
            "source audio requires AAC-LC; convert explicitly first");
    rate = cp->sample_rate;
    channels = cp->ch_layout.nb_channels;
    require((rate == 44100 || rate == 48000) &&
                (channels == 1 || channels == 2),
            "source audio requires 44.1/48 kHz mono or stereo");
    require(av_cmp_q(audio->time_base, AVRational{1, rate}) == 0,
            "source AAC time base must represent native samples exactly");
    require(audio->start_time != AV_NOPTS_VALUE && audio->duration > 0 &&
                audio->duration != AV_NOPTS_VALUE &&
                audio->start_time <= INT64_MAX - audio->duration,
            "source AAC presentation duration unknown");
    end_pts = audio->start_time + audio->duration;
    video_zero = av_rescale_q(first, vtb, AVRational{1, rate});
    const AVCodec *dec = avcodec_find_decoder_by_name("aac");
    require(dec, "FFmpeg AAC decoder unavailable");
    ctx = avcodec_alloc_context3(dec);
    require(ctx, "cannot allocate AAC decoder");
    check(avcodec_parameters_to_context(ctx, cp));
    ctx->pkt_timebase = audio->time_base;
    ctx->thread_count = 1;
    check(avcodec_open2(ctx, dec, nullptr));
#ifdef AV_PROFILE_AAC_LOW
    constexpr int lc = AV_PROFILE_AAC_LOW;
#else
    constexpr int lc = FF_PROFILE_AAC_LOW;
#endif
    require(ctx->profile == lc, "source audio requires AAC Low Complexity "
                                "(LC), not HE/other AAC profiles");
    AVChannelLayout expected{};
    av_channel_layout_default(&expected, channels);
    bool known = av_channel_layout_compare(&ctx->ch_layout, &expected) == 0;
    av_channel_layout_uninit(&expected);
    require(known, "source AAC needs standard mono or stereo channel mapping");
  }
  bool decode() {
    av_frame_unref(frame);
    for (;;) {
      int r = avcodec_receive_frame(ctx, frame);
      if (r == 0) {
        if (count_decoded)
          ++*count_decoded;
        require(frame->format == AV_SAMPLE_FMT_FLTP &&
                    frame->sample_rate == rate &&
                    av_channel_layout_compare(&ctx->ch_layout,
                                              &frame->ch_layout) == 0 &&
                    frame->ch_layout.nb_channels == channels &&
                    frame->nb_samples > 0 && frame->nb_samples <= 8192,
                "source AAC changed sample format/rate/layout or block size");
        int64_t t = frame->best_effort_timestamp;
        if (t == AV_NOPTS_VALUE)
          t = frame->pts;
        require(t != AV_NOPTS_VALUE && t <= INT64_MAX - frame->nb_samples,
                "source AAC lacks usable decoded PTS");
        begin = t;
        end = std::min<int64_t>(t + frame->nb_samples, end_pts);
        require(previous_end == INT64_MIN || t >= previous_end,
                "source AAC has overlapping/ambiguous sample timestamps");
        previous_end = t + frame->nb_samples;
        return true;
      }
      if (r == AVERROR_EOF)
        return false;
      check(r == AVERROR(EAGAIN) ? 0 : r);
      if (flushing)
        return false;
      for (;;) {
        av_packet_unref(packet);
        r = av_read_frame(in, packet);
        if (r == AVERROR_EOF) {
          flushing = true;
          check(avcodec_send_packet(ctx, nullptr));
          break;
        }
        check(r);
        if (packet->stream_index == audio->index) {
          check(avcodec_send_packet(ctx, packet));
          break;
        }
      }
    }
  }
  void locate(int64_t n) {
    if (n < audio->start_time || n >= end_pts)
      throw std::runtime_error(
          "source audio does not cover the selected picture sample range");
    while (!frame->nb_samples || n >= end)
      if (!decode())
        throw std::runtime_error(
            "source AAC ends before the selected picture interval");
    if (n < begin)
      throw std::runtime_error(
          "source AAC has a gap in the selected picture interval");
  }
  std::array<float, 2> sample(int64_t n) {
    locate(n);
    int i = int(n - begin);
    std::array<float, 2> v{};
    for (int c = 0; c < channels; c++) {
      v[c] = reinterpret_cast<float *>(frame->extended_data[c])[i];
      if (!std::isfinite(v[c]))
        throw std::runtime_error("source audio has non-finite samples");
    }
    return v;
  }
};
struct Clip {
  std::filesystem::path file;
  int in_frame, end_frame, out_start, out_end, overlap;
};
struct Window {
  int64_t start = 0, end = 0;
  std::array<std::vector<float>, 2> pcm;
};
struct Stored {
  int64_t origin = 0;
  std::vector<Window> windows;
  const Window *containing(int64_t t) const {
    auto it =
        std::lower_bound(windows.begin(), windows.end(), t,
                         [](const Window &w, int64_t n) { return w.end <= n; });
    if (it == windows.end() || it->start > t)
      throw std::runtime_error("audio window cache missing a selected range");
    return &*it;
  }
};
struct Active {
  size_t clip;
  int64_t src_start, src_end, out_start, out_end, overlap_end;
  std::unique_ptr<Stream> source;
  const Window *window = nullptr;
};
struct Mixer {
  AVCodecContext *encoder = nullptr;
  AVStream *output = nullptr;
  AVFormatContext *mux = nullptr;
  AVFrame *frame = av_frame_alloc();
  AVPacket *packet = av_packet_alloc();
  AVRational fps{0, 1};
  std::vector<Clip> clips;
  std::deque<Active> live;
  std::unique_ptr<Stream> first_source;
  std::map<std::filesystem::path, Stored> cache;
  std::set<std::filesystem::path> uncacheable;
  static constexpr size_t max_cache_bytes = 32u * 1024 * 1024;
  size_t cache_bytes = 0;
  int cache_hits = 0, cache_skipped = 0;
  int64_t decoded_blocks = 0;
  bool cache_enabled = true;
  int rate = 0, channels = 0, used = 0;
  size_t next = 0;
  int64_t at = 0, total = 0;
  std::array<std::vector<float>, 2> buffer;
  Mixer() = default;
  Mixer(const Mixer &) = delete;
  Mixer &operator=(const Mixer &) = delete;
  ~Mixer() {
    avcodec_free_context(&encoder);
    av_packet_free(&packet);
    av_frame_free(&frame);
  }
  int64_t tick(int f) const {
    return av_rescale_q(f, av_inv_q(fps), AVRational{1, rate});
  }
  void prepare(std::vector<Clip> input, AVRational cadence, int n) {
    clips = std::move(input);
    fps = cadence;
    require(!clips.empty() && frame && packet,
            "no clips or AAC allocation failed");
    first_source = std::make_unique<Stream>();
    first_source->open(clips.front().file, fps);
    rate = first_source->rate;
    channels = first_source->channels;
    total = tick(n);
    require(total > 0, "source audio requires a positive output duration");
    const AVCodec *codec = avcodec_find_encoder_by_name("aac");
    require(codec, "FFmpeg AAC encoder unavailable");
    encoder = avcodec_alloc_context3(codec);
    require(encoder, "cannot allocate AAC encoder");
    encoder->sample_rate = rate;
    encoder->sample_fmt = AV_SAMPLE_FMT_FLTP;
    encoder->time_base = {1, rate};
    av_channel_layout_default(&encoder->ch_layout, channels);
    encoder->bit_rate = int64_t(channels) * 96000;
    encoder->thread_count = 1;
    encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    check(avcodec_open2(encoder, codec, nullptr));
    require(encoder->frame_size > 0 && encoder->frame_size <= 8192 &&
                (codec->capabilities & AV_CODEC_CAP_SMALL_LAST_FRAME),
            "AAC encoder does not accept bounded partial final blocks");
    for (auto &v : buffer)
      v.resize(encoder->frame_size);
  }
  void bind(AVFormatContext *format, AVStream *s) {
    mux = format;
    output = s;
    require(mux && output, "output AAC track was not created");
  }
  void drain(AVFrame *f) {
    check(avcodec_send_frame(encoder, f));
    for (;;) {
      int r = avcodec_receive_packet(encoder, packet);
      if (r == AVERROR(EAGAIN) || r == AVERROR_EOF)
        break;
      check(r);
      require(packet->pts != AV_NOPTS_VALUE,
              "AAC encoder returned unclocked packet");
      if (packet->pts < total) {
        if (packet->duration <= 0)
          packet->duration = encoder->frame_size;
        packet->duration =
            std::min<int64_t>(packet->duration, total - packet->pts);
        packet->stream_index = output->index;
        av_packet_rescale_ts(packet, encoder->time_base, output->time_base);
        check(av_interleaved_write_frame(mux, packet));
      }
      av_packet_unref(packet);
    }
  }
  void submit() {
    if (!used)
      return;
    av_frame_unref(frame);
    frame->format = AV_SAMPLE_FMT_FLTP;
    frame->sample_rate = rate;
    check(av_channel_layout_copy(&frame->ch_layout, &encoder->ch_layout));
    frame->nb_samples = used;
    frame->pts = at - used;
    check(av_frame_get_buffer(frame, 0));
    for (int c = 0; c < channels; c++)
      std::memcpy(frame->extended_data[c], buffer[c].data(),
                  size_t(used) * sizeof(float));
    drain(frame);
    used = 0;
  }
  int64_t sample_at(int64_t zero, int f) const {
    const auto delta = tick(f);
    if (delta < 0 || zero > INT64_MAX - delta)
      throw std::runtime_error(
          "source audio clock exceeds integer sample range");
    return zero + delta;
  }
  const Stored *prepare_windows(const std::filesystem::path &file,
                                Stream &stream) {
    if (!cache_enabled || uncacheable.contains(file))
      return nullptr;
    // Union only the samples this exact output requests. Never jump an AAC
    // decoder to an arbitrary late packet: filterbank overlap/decoder history
    // must be identical to a full ordered decode from the beginning.
    using Interval = std::pair<int64_t, int64_t>;
    std::vector<Interval> ranges;
    for (const auto &c : clips)
      if (c.file == file) {
        auto lo = sample_at(stream.video_zero, c.in_frame),
             hi = sample_at(stream.video_zero, c.end_frame);
        require(lo >= stream.audio->start_time && hi <= stream.end_pts,
                "selected clip extends outside available source AAC; no "
                "implicit silence");
        int64_t used_length =
            std::min(hi - lo, tick(c.out_end) - tick(c.out_start));
        require(used_length > 0, "source clip requests no audio samples");
        ranges.emplace_back(lo, lo + used_length);
      }
    if (ranges.size() < 2) {
      uncacheable.insert(file);
      return nullptr;
    }
    std::sort(ranges.begin(), ranges.end());
    std::vector<Interval> merged;
    for (const auto &r : ranges)
      if (!merged.empty() && r.first <= merged.back().second)
        merged.back().second = std::max(merged.back().second, r.second);
      else
        merged.push_back(r);
    const size_t allowance =
        (max_cache_bytes - cache_bytes) / (sizeof(float) * size_t(channels));
    size_t samples = 0;
    for (auto [a, b] : merged) {
      if (uint64_t(b - a) > allowance - samples) {
        uncacheable.insert(file);
        ++cache_skipped;
        return nullptr;
      }
      samples += size_t(b - a);
    }
    Stored item;
    item.origin = stream.video_zero;
    item.windows.reserve(merged.size());
    for (auto [a, b] : merged) {
      Window window{a, b, {}};
      for (int ch = 0; ch < channels; ++ch)
        window.pcm[ch].resize(size_t(b - a));
      for (int64_t t = a; t < b;) {
        stream.locate(t);
        const int64_t next = std::min(b, stream.end);
        for (int ch = 0; ch < channels; ++ch) {
          auto *from =
              reinterpret_cast<const float *>(stream.frame->extended_data[ch]) +
              (t - stream.begin);
          if (!std::all_of(from, from + (next - t),
                           [](float v) { return std::isfinite(v); }))
            throw std::runtime_error("source audio has non-finite samples");
          std::copy_n(from, size_t(next - t),
                      window.pcm[ch].data() + size_t(t - a));
        }
        t = next;
      }
      item.windows.push_back(std::move(window));
    }
    cache_bytes += samples * size_t(channels) * sizeof(float);
    return &cache.emplace(file, std::move(item)).first->second;
  }
  void advance_frame(int f) {
    auto until = tick(f + 1);
    require(at == tick(f), "audio output clock did not advance with picture");
    while (!live.empty() && clips[live.front().clip].out_end <= f)
      live.pop_front();
    while (next < clips.size() && clips[next].out_start == f) {
      auto &s = clips[next];
      std::unique_ptr<Stream> src;
      const Stored *stored = nullptr;
      auto found = cache.find(s.file);
      if (found != cache.end()) {
        stored = &found->second;
        ++cache_hits;
      } else {
        src = next == 0 ? std::move(first_source) : std::make_unique<Stream>();
        if (next)
          src->open(s.file, fps);
        src->count_decoded = &decoded_blocks;
        require(
            src->rate == rate && src->channels == channels,
            "source audio rates/layouts differ; normalize sources explicitly");
        stored = prepare_windows(s.file, *src);
      }
      auto origin = stored ? stored->origin : src->video_zero;
      int64_t start = sample_at(origin, s.in_frame),
              end = sample_at(origin, s.end_frame);
      if (!stored)
        require(start >= src->audio->start_time && end <= src->end_pts,
                "selected clip extends outside available source AAC; no "
                "implicit silence");
      else
        src.reset();
      live.push_back({next, start, end, tick(s.out_start), tick(s.out_end),
                      tick(s.out_start + s.overlap), std::move(src),
                      stored ? stored->containing(start) : nullptr});
      ++next;
    }
    require(!live.empty() && live.size() <= 2,
            "audio composition overlap requires one or two sources");
    for (; at < until;) {
      auto read = [&](Active &a) {
        auto index = std::min(a.src_end - 1, a.src_start + at - a.out_start);
        if (!a.window)
          return a.source->sample(index);
        if (index < a.window->start || index >= a.window->end)
          throw std::runtime_error("selected sample outside cached interval");
        const size_t offset = size_t(index - a.window->start);
        return std::array<float, 2>{a.window->pcm[0][offset],
                                    channels == 2 ? a.window->pcm[1][offset]
                                                  : 0.f};
      };
      auto x = read(live.front());
      if (live.size() == 2) {
        auto &b = live.back();
        auto y = read(b);
        auto len = b.overlap_end - b.out_start;
        if (len <= 0 || at >= b.overlap_end)
          throw std::runtime_error(
              "source audio overlap diverged from picture");
        double alpha =
            len == 1 ? .5 : double(at - b.out_start) / double(len - 1);
        for (int c = 0; c < channels; c++)
          x[c] = float(x[c] + (y[c] - x[c]) * alpha);
      }
      for (int c = 0; c < channels; c++)
        buffer[c][used] = x[c];
      ++used;
      ++at;
      if (used == encoder->frame_size)
        submit();
    }
  }
  void finish() {
    require(at == total, "source audio and picture durations differ");
    submit();
    drain(nullptr);
  }
};
} // namespace ravaudio
