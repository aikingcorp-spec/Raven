// Transform only explicitly authorized local media, streaming one previous
// displayed frame. Lossless intermediate encoding is not a claim that scaling
// or SDR format conversion is itself lossless.
#pragma once
#include "prepare_pixels.hpp"
#include <vector>
namespace ravprep {
struct Writer {
  AVFormatContext *mux = nullptr;
  AVCodecContext *enc = nullptr;
  AVStream *stream = nullptr;
  AVPacket *pkt = av_packet_alloc();
  ~Writer() {
    av_packet_free(&pkt);
    avcodec_free_context(&enc);
    if (mux) {
      if (mux->pb)
        avio_closep(&mux->pb);
      avformat_free_context(mux);
    }
  }
  void open(const std::filesystem::path &dst, int w, int h, AVRational fps) {
    auto path = ravio::to(dst);
    check(avformat_alloc_output_context2(&mux, nullptr, "matroska",
                                         path.c_str()));
    auto *codec = avcodec_find_encoder(AV_CODEC_ID_FFV1);
    require(codec, "FFmpeg FFV1 lossless encoder unavailable");
    enc = avcodec_alloc_context3(codec);
    stream = avformat_new_stream(mux, nullptr);
    require(enc && stream && pkt, "cannot allocate FFV1 output");
    enc->width = w;
    enc->height = h;
    enc->pix_fmt = AV_PIX_FMT_YUV420P;
    enc->sample_aspect_ratio = {1, 1};
    enc->time_base = av_inv_q(fps);
    enc->framerate = fps;
    enc->thread_count = 2;
    enc->gop_size = 1;
    enc->colorspace = AVCOL_SPC_BT709;
    enc->color_primaries = AVCOL_PRI_BT709;
    enc->color_trc = AVCOL_TRC_BT709;
    enc->color_range = AVCOL_RANGE_MPEG;
    enc->chroma_sample_location = AVCHROMA_LOC_LEFT;
    enc->field_order = AV_FIELD_PROGRESSIVE;
    if (mux->oformat->flags & AVFMT_GLOBALHEADER)
      enc->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    check(avcodec_open2(enc, codec, nullptr));
    check(avcodec_parameters_from_context(stream->codecpar, enc));
    stream->time_base = enc->time_base;
    stream->sample_aspect_ratio = {1, 1};
    stream->avg_frame_rate = fps;
    stream->r_frame_rate = fps;
    check(avio_open(&mux->pb, path.c_str(), AVIO_FLAG_WRITE));
    check(avformat_write_header(mux, nullptr));
  }
  void put(AVFrame *f) {
    check(avcodec_send_frame(enc, f));
    for (;;) {
      auto r = avcodec_receive_packet(enc, pkt);
      if (r == AVERROR(EAGAIN) || r == AVERROR_EOF)
        break;
      check(r);
      pkt->stream_index = stream->index;
      if (pkt->duration <= 0)
        pkt->duration = 1;
      av_packet_rescale_ts(pkt, enc->time_base, stream->time_base);
      check(av_interleaved_write_frame(mux, pkt));
      av_packet_unref(pkt);
    }
  }
  void finish() {
    put(nullptr);
    check(av_write_trailer(mux));
    check(avio_closep(&mux->pb));
  }
};
inline void progressive(const Media &m, const AVFrame *f) {
#ifdef AV_FRAME_FLAG_INTERLACED
  bool fields = (f->flags & AV_FRAME_FLAG_INTERLACED) != 0;
#else
  bool fields = f->interlaced_frame != 0;
#endif
  require(!fields && (m.v->codecpar->field_order == AV_FIELD_PROGRESSIVE ||
                      m.v->codecpar->field_order == AV_FIELD_UNKNOWN),
          "interlaced source requires separate deinterlacing");
}
inline Json prepare(const std::string &input, const std::string &output, int ow,
                    int oh, AVRational fps, bool cover, bool assume,
                    bool summary = false, bool profile=false) {
  require(ravio::from(output).extension() == ".mkv",
          "prepare-media output must be .mkv (lossless FFV1)");
  require(
      ow >= 2 && oh >= 2 && ow <= 4096 && oh <= 4096 && ow % 2 == 0 &&
          oh % 2 == 0 && int64_t(ow) * oh <= 8847360,
      "prepare canvas requires even 2..4096 dimensions, at most 8.8 M pixels");
  require(fps.num > 0 && fps.den > 0 && av_q2d(fps) >= 1 && av_q2d(fps) <= 120,
          "requested fps must be a positive rational 1..120");
  constexpr int maxframes = 100000;
  NewOutput dest(output);
  Json report;
  {
    PrepTimings timings; timings.enabled=profile; auto started=timings.start();
    Media m;
    m.open(input.c_str(), true);
    for (auto type :
         {AV_PKT_DATA_ICC_PROFILE, AV_PKT_DATA_MASTERING_DISPLAY_METADATA,
          AV_PKT_DATA_CONTENT_LIGHT_LEVEL, AV_PKT_DATA_DOVI_CONF})
      require(!stream_side(m.v, type).first,
              "HDR/Dolby/ICC metadata unsupported by SDR prepare-media");
    auto display = stream_side(m.v, AV_PKT_DATA_DISPLAYMATRIX);
    int stream_turn = display.first ? angle(display, m.v->codecpar->width,
                                            m.v->codecpar->height)
                                    : 0;
    Writer out;
    out.open(dest.path(), ow, oh, fps);
    Frame prev;
    std::optional<Signal> color;
    std::unique_ptr<Convert> convert;
    int written = 0, src_ix = 0, count = 0, turned = stream_turn;
    int64_t first = AV_NOPTS_VALUE, prev_pts = 0, last_duration = 0,
            final_end = 0;
    bool used_assumption = false;
    AVRational sar{0, 1}, clock = m.v->time_base;
    require(clock.num > 0 && clock.den > 0, "invalid source display clock");
    struct Run {
      int source;
      int64_t pts;
      int lo, hi;
    };
    std::vector<Run> runs;
    int selected = 0;
    std::set<std::string> missing;
    auto emit_until = [&](int64_t end) {
      require(end > prev_pts && end >= first,
              "source PTS must be strictly increasing; no arbitrary VFR gap "
              "guessing");
      require(first >= 0 || end <= INT64_MAX + first,
              "unsupported source clock range");
      int begin = written;
      AVFrame *plate = nullptr;
      while (av_compare_ts(written, av_inv_q(fps), end - first, clock) < 0) {
        require(written < maxframes,
                "prepared output exceeds 100000 frame limit");
        if (!plate)
          plate = convert->apply(prev.get());
        plate->pts = written;
        auto encode_start=timings.start();
        out.put(plate);
        timings.finish(encode_start,timings.encode_mux_ms);
        written++;
      }
      if (begin < written) {
        ++selected;
        if (!summary)
          runs.push_back({src_ix, prev_pts, begin, written});
      }
    };
    m.run(
        [&](AVFrame *f, int n) {
          require(n < maxframes, "source exceeds 100000 frame limit");
          require(f->width == m.v->codecpar->width &&
                      f->height == m.v->codecpar->height,
                  "dynamic coded resolution requires separate preparation");
          progressive(m, f);
          int turn = turned;
          if (auto *sd =
                  av_frame_get_side_data(f, AV_FRAME_DATA_DISPLAYMATRIX)) {
            const auto frame_turn =
                angle({sd->data, sd->size}, f->width, f->height);
            require(!display.first || frame_turn == stream_turn,
                    "source stream/frame orientation conflict");
            turn = frame_turn;
          }
          auto sa = f->sample_aspect_ratio;
          if (sa.num <= 0 || sa.den <= 0)
            sa = m.sample_aspect();
          auto sig = signal(m, f, assume, used_assumption, missing);
          int64_t t = f->best_effort_timestamp;
          require(t != AV_NOPTS_VALUE, "missing input presentation timestamp");
          if (!prev) {
            first = t;
            turned = turn;
            sar = sa;
            color = sig;
            Geometry g(f->width, f->height, sa, turn, ow, oh, cover);
            convert = std::make_unique<Convert>(f->width, f->height, g, sig, timings);
          } else {
            require(turn == turned && av_cmp_q(sa, sar) == 0 && sig == *color,
                    "source rotation, format, SAR or color metadata changed "
                    "midstream; split and prepare explicitly");
            require(t > prev_pts, "duplicate or nonmonotone display PTS");
            emit_until(t);
          }
          prev.reset(av_frame_clone(f));
          require(bool(prev), "cannot retain source frame");
          src_ix = n;
          prev_pts = t;
#if LIBAVUTIL_VERSION_MAJOR >= 58
          last_duration = f->duration;
#else
          last_duration = f->pkt_duration;
#endif
          count = n + 1;
        },
        maxframes + 1, false);
    require(bool(prev) && count > 0, "no input pictures");
    std::string end_source;
    if (m.v->start_time != AV_NOPTS_VALUE && m.v->duration != AV_NOPTS_VALUE &&
        m.v->duration > 0 && m.v->start_time <= INT64_MAX - m.v->duration) {
      final_end = m.v->start_time + m.v->duration;
      end_source = "video stream presentation end";
    } else if (last_duration > 0 && prev_pts <= INT64_MAX - last_duration) {
      final_end = prev_pts + last_duration;
      end_source = "decoded final frame duration";
    } else
      throw std::runtime_error(
          "source has no reliable last-frame duration or video stream end");
    require(final_end > prev_pts,
            "final video duration conflicts with the last displayed PTS");
    emit_until(final_end);
    require(written > 0, "normalized video is empty");
    auto encode_end=timings.start();
    out.finish();
    timings.finish(encode_end,timings.encode_mux_ms);
    Json mapping = Json::array();
    for (auto &r : runs)
      mapping.push_back({{"source_frame", r.source},
                         {"source_pts", r.pts},
                         {"out_start", r.lo},
                         {"out_end", r.hi}});
    const auto &g = convert->g;
    report = {
        {"schema", "raven.prepare/v1"},
        {"source",
         {{"frames", count},
          {"width", m.v->codecpar->width},
          {"height", m.v->codecpar->height},
          {"clock", {clock.num, clock.den}},
          {"first_pts", first},
          {"end_pts_exclusive", final_end},
          {"end_evidence", end_source},
          {"audio_present", m.audio != nullptr}}},
        {"output",
         {{"frames", written},
          {"width", ow},
          {"height", oh},
          {"fps", {fps.num, fps.den}},
          {"pixel_format", "yuv420p"},
          {"codec", "ffv1"},
          {"audio", "mute"},
          {"primaries", "bt709"},
          {"matrix", "bt709"},
          {"transfer", "bt709"},
          {"range", "limited"},
          {"sample_aspect", {1, 1}},
          {"chroma_location", "left"}}},
        {"transform",
         {{"rotation_ccw", turned},
          {"source_sar", {sar.num, sar.den}},
          {"fit", cover ? "cover" : "contain"},
          {"content_rect_px", {g.x, g.y, g.rw, g.rh}},
          {"assumed_bt709", used_assumption},
          {"assumed_fields", missing},
          {"exact_plane_copy", convert->direct},
          {"temporal", "hold the latest displayed source frame at each output "
                       "sample time; no optical flow"},
          {"space", "coded SAR, then source display rotation, then centered "
                    "fit; 8-bit SDR output; no HDR tone mapping"}}},
        {"temporal_counts",
         {{"selected_source_frames", selected},
          {"dropped_source_frames", count - selected},
          {"repeated_output_frames", written - selected}}},
        {"mapping_included", !summary},
        {"mapping", summary ? Json(nullptr) : std::move(mapping)}};
    if (profile){
      double total=0;timings.finish(started,total);
      report["profile"]={{"schema","raven.prepare.profile/v1"},{"total_ms",total},{"source_color_scale_ms",timings.source_scale_ms},{"display_placement_ms",timings.placement_ms},{"output_rgb_to_yuv_ms",timings.output_color_ms},{"output_left_chroma_filter_ms",timings.chroma_filter_ms},{"ffv1_encode_mux_ms",timings.encode_mux_ms},{"other_ms",std::max(0.,total-timings.source_scale_ms-timings.placement_ms-timings.output_color_ms-timings.chroma_filter_ms-timings.encode_mux_ms)},{"scope","Sequential in-process wall boundaries; other includes decode, validation, output setup and mapping. I/O and CPU work are not interchangeable."}};
    }
  }
  dest.publish();
  return report;
}
} // namespace ravprep
