#pragma once
#include "detect.hpp"
#include "new_output.hpp"
#include "utf8_io.hpp"
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/opt.h>
}
#ifdef RAV_BLOOD
#include "kernel.h"
#endif
using namespace std;
inline void require(bool ok, const string &s) {
  if (!ok)
    throw runtime_error(s);
}
inline void check(int r) {
  if (r < 0) {
    char b[256];
    av_strerror(r, b, sizeof b);
    throw runtime_error(b);
  }
}
// Frame provenance at a confirmed seek point; the PTS grid belongs to the
// demuxed source.
struct FrameOrigin {
  const std::vector<int64_t> &pts;
  int anchor;
  int64_t packet_pos, packet_dts;
};
class UncertainSeek : public std::runtime_error {
public:
  using std::runtime_error::runtime_error;
};
struct Media {
  AVFormatContext *in = nullptr, *out = nullptr;
  AVCodecContext *dec = nullptr, *enc = nullptr;
  AVFrame *frame = av_frame_alloc();
  AVPacket *packet = av_packet_alloc(), *coded = av_packet_alloc();
  AVStream *v = nullptr, *audio = nullptr, *ov = nullptr, *oa = nullptr;
  AVRational fps{};
  int count = 0;
  int64_t first = AV_NOPTS_VALUE;
  int64_t video_mux_offset = 0;
  struct Signal {
    AVColorSpace space;
    AVColorRange range;
    AVColorTransferCharacteristic trc;
    AVColorPrimaries prim;
    AVChromaLocation loc;
  };
  Signal source_signal{};

  ~Media() {
    av_packet_free(&packet);
    av_packet_free(&coded);
    av_frame_free(&frame);
    avcodec_free_context(&dec);
    avcodec_free_context(&enc);
    avformat_close_input(&in);
    if (out) {
      if (out->pb)
        avio_closep(&out->pb);
      avformat_free_context(out);
    }
  }
  void open(const char *path, bool use_timestamp_only = false) {
    require(filesystem::is_regular_file(ravio::from(path)),
            "input must be a local file");
    AVDictionary *opts = nullptr;
    av_dict_set(&opts, "protocol_whitelist", "file", 0);
    av_dict_set(&opts, "format_whitelist",
                "mov,matroska,webm,avi,mpegts,yuv4mpegpipe", 0);
    int err = avformat_open_input(&in, path, nullptr, &opts);
    av_dict_free(&opts);
    check(err);
    check(avformat_find_stream_info(in, nullptr));
    int vi = av_find_best_stream(in, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    check(vi);
    v = in->streams[vi];
    int ai = av_find_best_stream(in, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
    if (ai >= 0)
      audio = in->streams[ai];
    fps = av_guess_frame_rate(in, v, nullptr);
    require(use_timestamp_only || (av_q2d(fps) > 0 && av_q2d(fps) <= 240),
            "unsupported fps");
    auto codec = avcodec_find_decoder(v->codecpar->codec_id);
    require(codec, "decoder missing");
    dec = avcodec_alloc_context3(codec);
    require(dec && packet && coded && frame, "allocation failed");
    check(avcodec_parameters_to_context(dec, v->codecpar));
    if (v->codecpar->width <= 0 || v->codecpar->height <= 0 ||
        v->codecpar->width > 8192 || v->codecpar->height > 8192 ||
        int64_t(v->codecpar->width) * v->codecpar->height > 33554432)
      throw runtime_error("input exceeds supported coded geometry");
    dec->max_pixels = 33554432;
    dec->thread_count = 4;
    check(avcodec_open2(dec, codec, nullptr));
    source_signal = {dec->colorspace, dec->color_range, dec->color_trc,
                     dec->color_primaries, dec->chroma_sample_location};
  }
  AVRational sample_aspect() const {
    auto r = av_guess_sample_aspect_ratio(in, v, nullptr);
    return (r.num > 0 && r.den > 0) ? r : AVRational{1, 1};
  }
  bool identity_display() const {
    const uint8_t *data = nullptr;
    size_t size = 0;
#if LIBAVCODEC_VERSION_MAJOR >= 61
    const auto *side = av_packet_side_data_get(v->codecpar->coded_side_data,
                                               v->codecpar->nb_coded_side_data,
                                               AV_PKT_DATA_DISPLAYMATRIX);
    if (side) {
      data = side->data;
      size = side->size;
    }
#else
    data = av_stream_get_side_data(v, AV_PKT_DATA_DISPLAYMATRIX, &size);
#endif
    if (!data)
      return true;
    static constexpr int32_t identity[9] = {65536, 0, 0, 0,         65536,
                                            0,     0, 0, 1073741824};
    return size >= sizeof(identity) &&
           std::memcmp(data, identity, sizeof(identity)) == 0;
  }
  void output(const char *path, bool preserve_clock = false,
              bool faststart = false, AVCodecContext *mixed_audio = nullptr,
              bool preview = false) {
    require(identity_display(),
            "rotated or mirrored input: normalize orientation first");
    require(!filesystem::exists(ravio::from(path)),
            "output exists, choose a new filename");
    require(!audio || audio->codecpar->codec_id == AV_CODEC_ID_AAC,
            "only AAC passthrough supported");
    check(avformat_alloc_output_context2(&out, nullptr, "mp4", path));
    auto codec = avcodec_find_encoder_by_name("libx264");
    require(codec, "FFmpeg needs libx264");
    ov = avformat_new_stream(out, nullptr);
    enc = avcodec_alloc_context3(codec);
    require(ov && enc, "encoder allocation failed");
    enc->width = dec->width;
    enc->height = dec->height;
    enc->pix_fmt = AV_PIX_FMT_YUV420P;
    enc->time_base = av_inv_q(fps);
    enc->framerate = fps;
    enc->thread_count = 4;
    enc->colorspace = dec->colorspace;
    enc->color_range = dec->color_range;
    enc->chroma_sample_location = dec->chroma_sample_location;
    enc->color_trc = dec->color_trc;
    enc->color_primaries = dec->color_primaries;
    enc->sample_aspect_ratio = sample_aspect();
    ov->sample_aspect_ratio = enc->sample_aspect_ratio;
    enc->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    check(av_opt_set(enc->priv_data, "preset",
                     preview ? "ultrafast" : "veryfast", 0));
    check(av_opt_set(enc->priv_data, "crf", preview ? "32" : "18", 0));
    check(avcodec_open2(enc, codec, nullptr));
    ov->time_base = preserve_clock ? v->time_base : enc->time_base;
    check(avcodec_parameters_from_context(ov->codecpar, enc));
    if (mixed_audio) {
      require(!audio, "cannot passthrough and render source audio together");
      oa = avformat_new_stream(out, nullptr);
      require(oa, "cannot allocate mixed AAC output stream");
      check(avcodec_parameters_from_context(oa->codecpar, mixed_audio));
      oa->codecpar->codec_tag = 0;
      oa->time_base = mixed_audio->time_base;
    } else if (audio) {
      oa = avformat_new_stream(out, nullptr);
      require(oa, "audio stream allocation failed");
      check(avcodec_parameters_copy(oa->codecpar, audio->codecpar));
      oa->codecpar->codec_tag = 0;
      oa->time_base = audio->time_base;
      oa->disposition = audio->disposition;
      // Language is intentional stream metadata. Don't copy private title,
      // comments or arbitrary custom metadata from input files by default.
      if (auto *lang = av_dict_get(audio->metadata, "language", nullptr, 0))
        check(av_dict_set(&oa->metadata, "language", lang->value, 0));
    }
    check(avio_open(&out->pb, path, AVIO_FLAG_WRITE));
    AVDictionary *opts = nullptr;
    if (faststart)
      check(av_dict_set(&opts, "movflags", "+faststart", 0));
    // MP4 empty edits are in movie-timescale units (default usually 1 ms).
    // The chosen clock preserves common NTSC, 44.1/48 kHz and camera offsets.
    if (preserve_clock || mixed_audio)
      check(av_dict_set(&opts, "movie_timescale", "35280000", 0));
    int header_err = avformat_write_header(out, &opts);
    av_dict_free(&opts);
    check(header_err);
  }
  void close_output() {
    if (out && out->pb)
      check(avio_closep(&out->pb));
  }
  void encode(AVFrame *f) {
    check(avcodec_send_frame(enc, f));
    for (;;) {
      int r = avcodec_receive_packet(enc, coded);
      if (r == AVERROR(EAGAIN) || r == AVERROR_EOF)
        break;
      check(r);
      coded->stream_index = ov->index;
      if (coded->duration == 0)
        coded->duration = 1;
      av_packet_rescale_ts(coded, enc->time_base, ov->time_base);
      // libx264 encodes on its accurate frame-rate grid; add the first
      // source PTS only after rescaling to mux ticks, not to coarse frames.
      if (coded->pts != AV_NOPTS_VALUE)
        coded->pts += video_mux_offset;
      if (coded->dts != AV_NOPTS_VALUE)
        coded->dts += video_mux_offset;
      check(av_interleaved_write_frame(out, coded));
    }
  }
  void verify_frame(bool strict_render_frames,
                    const FrameOrigin *origin = nullptr) {
    require(count < 1000000, "input exceeds one million decoded frames");
    require(frame->width > 0 && frame->height > 0, "invalid frame geometry");
    if (strict_render_frames)
      require(frame->format == AV_PIX_FMT_YUV420P &&
                  frame->width == v->codecpar->width &&
                  frame->height == v->codecpar->height &&
                  frame->width % 2 == 0 && frame->height % 2 == 0,
              "requires fixed even-size yuv420p");
    if (strict_render_frames) {
      auto order = v->codecpar->field_order;
      bool interlaced = false;
#ifdef AV_FRAME_FLAG_INTERLACED
      interlaced = (frame->flags & AV_FRAME_FLAG_INTERLACED) != 0;
#else
      interlaced = frame->interlaced_frame != 0;
#endif
      require(!interlaced &&
                  (order == AV_FIELD_UNKNOWN || order == AV_FIELD_PROGRESSIVE),
              "interlaced input: deinterlace to progressive first");
      const auto &s = source_signal;
      auto declared = [](auto observed, auto expected, auto unspecified) {
        return observed == unspecified || observed == expected;
      };
      bool limited = frame->color_range == AVCOL_RANGE_MPEG &&
                     s.range == AVCOL_RANGE_UNSPECIFIED;
      bool siting = frame->chroma_location == AVCHROMA_LOC_LEFT &&
                    s.loc == AVCHROMA_LOC_UNSPECIFIED;
      require(
          declared(frame->colorspace, s.space, AVCOL_SPC_UNSPECIFIED) &&
              (limited || declared(frame->color_range, s.range,
                                   AVCOL_RANGE_UNSPECIFIED)) &&
              declared(frame->color_trc, s.trc, AVCOL_TRC_UNSPECIFIED) &&
              declared(frame->color_primaries, s.prim, AVCOL_PRI_UNSPECIFIED) &&
              (siting || declared(frame->chroma_location, s.loc,
                                  AVCHROMA_LOC_UNSPECIFIED)),
          "frame color metadata/chroma siting changed; normalize working space "
          "first");
      if (const AVFrameSideData *display =
              av_frame_get_side_data(frame, AV_FRAME_DATA_DISPLAYMATRIX)) {
        static constexpr int32_t identity[9] = {65536, 0, 0, 0,         65536,
                                                0,     0, 0, 1073741824};
        require(
            display->size >= sizeof(identity) &&
                std::memcmp(display->data, identity, sizeof(identity)) == 0,
            "frame-level rotation or mirroring: normalize orientation first");
      }
    }
    auto pts = frame->best_effort_timestamp;
    require(pts != AV_NOPTS_VALUE, "missing timestamp");
    if (!count && !origin)
      first = pts;
    if (origin &&
        (size_t(count) >= origin->pts.size() || pts != origin->pts[count]))
      throw UncertainSeek(
          "decoded PTS does not match the verified sample index");
    if (strict_render_frames)
      require(abs(double(pts - first) * av_q2d(v->time_base) * av_q2d(fps) -
                  count) < .45,
              "variable fps not supported");
  }
  template <class F>
  void run(F visit, int max_frames = std::numeric_limits<int>::max(),
           bool strict_render_frames = true,
           const FrameOrigin *origin = nullptr) {
    bool anchored = !origin;
    if (origin) {
      count = origin->anchor;
      first = origin->pts.front();
    }
    if (strict_render_frames)
      require(identity_display(),
              "rotated or mirrored input: normalize orientation first");
    auto feed = [&](AVPacket *p) {
      check(avcodec_send_packet(dec, p));
      for (;;) {
        int r = avcodec_receive_frame(dec, frame);
        if (r == AVERROR(EAGAIN) || r == AVERROR_EOF)
          break;
        check(r);
        verify_frame(strict_render_frames, origin);
        visit(frame, count);
        if (enc) {
          if (!count)
            video_mux_offset = av_rescale_q(first, v->time_base, ov->time_base);
          frame->pts = count;
          frame->pict_type = AV_PICTURE_TYPE_NONE;
          encode(frame);
        }
        count++;
        av_frame_unref(frame);
        if (count >= max_frames)
          break;
      }
    };
    while (count < max_frames) {
      int r = av_read_frame(in, packet);
      if (r == AVERROR_EOF)
        break;
      check(r);
      if (packet->stream_index == v->index) {
        if (!anchored && packet->pos == origin->packet_pos &&
            packet->dts == origin->packet_dts &&
            packet->pts == origin->pts[origin->anchor])
          anchored = true;
        if (anchored)
          feed(packet);
      } else if (oa && packet->stream_index == audio->index) {
        // Some MP4 AAC demuxers report the nominal 1024 samples on the
        // final packet even when the source track's presentation is trimmed.
        // Retain payload and padding; pass the actual clipped tail to movenc.
        if (audio->start_time != AV_NOPTS_VALUE && audio->duration > 0 &&
            audio->start_time <= INT64_MAX - audio->duration &&
            packet->pts != AV_NOPTS_VALUE) {
          int64_t end = audio->start_time + audio->duration;
          if (packet->duration > 0 && end > packet->pts &&
              packet->pts >= end - packet->duration)
            packet->duration = end - packet->pts;
        }
        packet->stream_index = oa->index;
        av_packet_rescale_ts(packet, audio->time_base, oa->time_base);
        check(av_interleaved_write_frame(out, packet));
      }
      av_packet_unref(packet);
    }
    if (!anchored)
      throw UncertainSeek("seek did not reach expected access unit");
    if (count < max_frames)
      feed(nullptr);
    if (origin && count < max_frames &&
        size_t(max_frames) <= origin->pts.size())
      throw UncertainSeek("incomplete random-access output");
    require(count > 0, "empty video");
    if (enc) {
      encode(nullptr);
      check(av_write_trailer(out));
    }
  }
};
