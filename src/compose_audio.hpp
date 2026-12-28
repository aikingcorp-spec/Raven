// Explicit, bounded composition of existing AAC narration, independent of the
// native video decoder. No resampling, implicit silence or guessed timestamps.
#pragma once
#include "native_media.hpp"
#include <array>
#include <deque>
#include <memory>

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
  std::array<float, 2> sample(int64_t n) {
    if (n < audio->start_time || n >= end_pts)
      throw std::runtime_error(
          "source audio does not cover the selected picture sample range");
    while (!frame->nb_samples || n >= end)
      require(decode(), "source AAC ends before the selected picture interval");
    require(n >= begin,
            "source AAC has a gap in the selected picture interval");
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
struct Active {
  size_t clip;
  int64_t src_start, src_end, out_start, out_end, overlap_end;
  std::unique_ptr<Stream> source;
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
  void advance_frame(int f) {
    auto until = tick(f + 1);
    require(at == tick(f), "audio output clock did not advance with picture");
    while (!live.empty() && clips[live.front().clip].out_end <= f)
      live.pop_front();
    while (next < clips.size() && clips[next].out_start == f) {
      auto &s = clips[next];
      auto src =
          next == 0 ? std::move(first_source) : std::make_unique<Stream>();
      if (next)
        src->open(s.file, fps);
      require(
          src->rate == rate && src->channels == channels,
          "source audio rates/layouts differ; normalize sources explicitly");
      int64_t start = src->video_zero + tick(s.in_frame),
              end = src->video_zero + tick(s.end_frame);
      require(start >= src->audio->start_time && end <= src->end_pts,
              "selected clip extends outside available source AAC; no implicit "
              "silence");
      live.push_back({next, start, end, tick(s.out_start), tick(s.out_end),
                      tick(s.out_start + s.overlap), std::move(src)});
      ++next;
    }
    require(!live.empty() && live.size() <= 2,
            "audio composition overlap requires one or two sources");
    for (; at < until;) {
      auto read = [&](Active &a) {
        auto index = std::min(a.src_end - 1, a.src_start + at - a.out_start);
        return a.source->sample(index);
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
