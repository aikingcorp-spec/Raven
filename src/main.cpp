#include "detect.hpp"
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
void require(bool ok, const string &s) {
  if (!ok)
    throw runtime_error(s);
}
void check(int r) {
  if (r < 0) {
    char b[256];
    av_strerror(r, b, sizeof b);
    throw runtime_error(b);
  }
}
struct Media {
  AVFormatContext *in = nullptr, *out = nullptr;
  AVCodecContext *dec = nullptr, *enc = nullptr;
  AVFrame *frame = av_frame_alloc();
  AVPacket *packet = av_packet_alloc(), *coded = av_packet_alloc();
  AVStream *v = nullptr, *audio = nullptr, *ov = nullptr, *oa = nullptr;
  AVRational fps{};
  int count = 0;
  int64_t first = AV_NOPTS_VALUE;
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
  void open(const char *path) {
    require(filesystem::is_regular_file(path), "input must be a local file");
    check(avformat_open_input(&in, path, nullptr, nullptr));
    check(avformat_find_stream_info(in, nullptr));
    int vi = av_find_best_stream(in, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    check(vi);
    v = in->streams[vi];
    int ai = av_find_best_stream(in, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
    if (ai >= 0)
      audio = in->streams[ai];
    fps = av_guess_frame_rate(in, v, nullptr);
    require(av_q2d(fps) > 0 && av_q2d(fps) <= 240, "unsupported fps");
    auto codec = avcodec_find_decoder(v->codecpar->codec_id);
    require(codec, "decoder missing");
    dec = avcodec_alloc_context3(codec);
    require(dec && packet && coded && frame, "allocation failed");
    check(avcodec_parameters_to_context(dec, v->codecpar));
    dec->thread_count = 4;
    check(avcodec_open2(dec, codec, nullptr));
  }
  void output(const char *path) {
    require(!filesystem::exists(path), "output exists, choose a new filename");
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
    enc->color_trc = dec->color_trc;
    enc->color_primaries = dec->color_primaries;
    enc->sample_aspect_ratio = dec->sample_aspect_ratio;
    enc->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    check(av_opt_set(enc->priv_data, "preset", "veryfast", 0));
    check(av_opt_set(enc->priv_data, "crf", "18", 0));
    check(avcodec_open2(enc, codec, nullptr));
    ov->time_base = enc->time_base;
    check(avcodec_parameters_from_context(ov->codecpar, enc));
    if (audio) {
      oa = avformat_new_stream(out, nullptr);
      require(oa, "audio stream allocation failed");
      check(avcodec_parameters_copy(oa->codecpar, audio->codecpar));
      oa->codecpar->codec_tag = 0;
      oa->time_base = audio->time_base;
    }
    check(avio_open(&out->pb, path, AVIO_FLAG_WRITE));
    check(avformat_write_header(out, nullptr));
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
      check(av_interleaved_write_frame(out, coded));
    }
  }
  template <class F> void run(F visit) {
    auto feed = [&](AVPacket *p) {
      check(avcodec_send_packet(dec, p));
      for (;;) {
        int r = avcodec_receive_frame(dec, frame);
        if (r == AVERROR(EAGAIN) || r == AVERROR_EOF)
          break;
        check(r);
        require(frame->format == AV_PIX_FMT_YUV420P &&
                    frame->width == v->codecpar->width &&
                    frame->height == v->codecpar->height &&
                    frame->width % 2 == 0 && frame->height % 2 == 0,
                "requires fixed even-size yuv420p");
        auto pts = frame->best_effort_timestamp;
        require(pts != AV_NOPTS_VALUE, "missing timestamp");
        if (!count)
          first = pts;
        require(abs(double(pts - first) * av_q2d(v->time_base) * av_q2d(fps) -
                    count) < .45,
                "variable fps not supported");
        visit(frame, count);
        if (enc) {
          frame->pts =
              av_rescale_q(first, v->time_base, enc->time_base) + count;
          frame->pict_type = AV_PICTURE_TYPE_NONE;
          encode(frame);
        }
        count++;
        av_frame_unref(frame);
      }
    };
    for (;;) {
      int r = av_read_frame(in, packet);
      if (r == AVERROR_EOF)
        break;
      check(r);
      if (packet->stream_index == v->index)
        feed(packet);
      else if (oa && packet->stream_index == audio->index) {
        packet->stream_index = oa->index;
        av_packet_rescale_ts(packet, audio->time_base, oa->time_base);
        check(av_interleaved_write_frame(out, packet));
      }
      av_packet_unref(packet);
    }
    feed(nullptr);
    require(count > 0, "empty video");
    if (enc) {
      encode(nullptr);
      check(av_write_trailer(out));
    }
  }
};
void paint(AVFrame *f, double x, double y, double w, double h, Color c) {
  for (int k = 0; k < 3; k++) {
    int W = f->width >> (k != 0), H = f->height >> (k != 0);
    auto pos = [](double x, int n) { return int(round(clamp(x, 0., 1.) * n)); };
    int l = pos(x, W), r = pos(x + w, W);
    if (r <= l)
      continue;
#ifdef RAV_BLOOD
    int stride = f->linesize[k];
    require(stride >= W, "invalid stride for Blood");
    auto status = rav_fill(f->data[k], size_t(H - 1) * stride + W, stride, l, r,
                           pos(y, H), pos(y + h, H), c[k]);
    require(!blood_last_trap_code() && status == 1, "Blood fill failed");
#else
    for (int row = pos(y, H); row < pos(y + h, H); row++)
      memset(f->data[k] + row * f->linesize[k] + l, c[k], r - l);
#endif
  }
}
void composite(Json &j, AVFrame *f, int n) {
  bool writable = false;
  auto ready = [&]() {
    if (!writable) {
      check(av_frame_make_writable(f));
      writable = true;
    }
  };
  for (auto &w : j.at("wipes")) {
    auto &keys = w.at("keys");
    if (keys.empty() || n < keys.front().at("frame").get<int>() ||
        n > keys.back().at("frame").get<int>())
      continue;
    for (auto &key : keys)
      if (key.at("frame") == n) {
        double a = key.at("coverage");
        require(a >= 0 && a <= 1, "bad coverage");
        ready();
        paint(f, key.at("left").get<bool>() ? 0. : 1. - a, 0, a, 1,
              w.at("color_yuv").get<Color>());
      }
  }
  for (auto &r : j.at("rects")) {
    int start = r.at("start"), end = r.at("end");
    if (n < start || n > end)
      continue;
    ready();
    double u = (n - double(start)) / max(1., double(end) - start);
    double t = 1 - pow(1 - u, 3);
    auto a = r.at("from").get<array<double, 4>>(),
         b = r.at("to").get<array<double, 4>>();
    for (int i = 0; i < 4; i++)
      a[i] += (b[i] - a[i]) * t;
    paint(f, a[0], a[1], a[2], a[3], r.at("color_yuv").get<Color>());
  }
}
void selftest() {
  for (bool left : {true, false}) {
    Detector d;
    for (int i = 0; i < 61; i++)
      d.push(240, 90, [&](int x, int y) {
        int width = max(0, 10 - abs(i - 30)) * 24;
        return ((i <= 30) == left ? x < width : x >= 240 - width)
                   ? Color{100, 120, 140}
                   : Color{y * 2, 128, 128};
      });
    auto j = d.result(30);
    require(j["wipes"].size() == 1 && j["wipes"][0]["full_first"] == 30 &&
                j["wipes"][0]["keys"].size() == 19 &&
                j["wipes"][0]["keys"][0]["left"] == left,
            "wipe test failed");
  }
  Detector d;
  for (int i = 0; i < 40; i++)
    d.push(320, 180,
           [&](int, int) { return Color{i < 20 ? 30 : 210, 128, 128}; });
  auto j = d.result(30);
  require(j["wipes"].empty() && j["cut_candidates"] == Json::array({20}),
          "cut test failed");
  cout << "selftest passed\n";
}
int main(int argc, char **argv) try {
  av_log_set_level(AV_LOG_ERROR);
  auto start = chrono::steady_clock::now();
  if (argc == 2 && string(argv[1]) == "selftest") {
    selftest();
    return 0;
  }
  require(argc >= 4, "rav analyze movie.mp4 project.json | rav render "
                     "movie.mp4 project.json output.mp4 | rav selftest");
  // Reuse one measured transition on a new timeline, anchoring its first full
  // frame.
  if (string(argv[1]) == "transfer") {
    require(argc >= 6 && (argc - 4) % 2 == 0,
            "rav transfer input.json output.json wipe_index target_frame "
            "[index frame ...]");
    require(!filesystem::exists(argv[3]), "output already exists");
    Json input = Json::parse(ifstream(argv[2]));
    require(input.at("version") == 1, "unsupported version");
    Json result = {{"version", 1},
                   {"fps", input.at("fps")},
                   {"wipes", Json::array()},
                   {"rects", Json::array()},
                   {"cut_candidates", Json::array()}};
    for (int i = 4; i < argc; i += 2) {
      auto wipe = input.at("wipes").at(stoul(argv[i]));
      long long target = stoll(argv[i + 1]);
      require(target >= 0 && target <= 2147483647, "target out of range");
      long long delta = target - wipe.at("full_first").get<int>();
      auto shift = [&](Json &f) {
        long long v = f.get<int>() + delta;
        require(v >= 0 && v <= 2147483647, "time out of range");
        f = v;
      };
      for (auto &key : wipe.at("keys"))
        shift(key.at("frame"));
      shift(wipe.at("full_first"));
      shift(wipe.at("full_last"));
      result["wipes"].push_back(wipe);
    }
    ofstream file(argv[3]);
    file << result.dump(2) << endl;
    require(bool(file), "cannot write project");
    return 0;
  }
  Media m;
  m.open(argv[2]);
  double fps = av_q2d(m.fps);
  if (string(argv[1]) == "analyze" && argc == 4) {
    require(!filesystem::exists(argv[3]), "project exists");
    Detector d;
    m.run([&](AVFrame *f, int) {
#ifdef RAV_BLOOD
      Sample sample;
      int cols = min(f->width, 240);
      sample.cols.resize(cols);
      vector<int> curr;
      curr.reserve(cols * 36);
      vector<uint8_t> data(cols * 38);
      for (int k = 0; k < 3; k++) {
        int sub = k ? 2 : 1, stride = f->linesize[k];
        require(stride >= f->width / sub, "invalid stride for Blood");
        size_t length = size_t(f->height / sub - 1) * stride + f->width / sub;
        auto status =
            rav_columns(f->data[k], length, stride, f->width, f->height, sub,
                        cols, data.data(), data.size());
        require(!blood_last_trap_code() && status == 1,
                "Blood sampling failed");
        for (int i = 0; i < cols; i++) {
          auto &c = sample.cols[i];
          c.mean[k] = data[i * 38 + 36];
          c.spread = max(c.spread, int(data[i * 38 + 37]));
          if (k == 0)
            for (int j = 0; j < 36; j++) {
              int value = data[i * 38 + j];
              if (!d.previous.empty())
                sample.delta += abs(value - d.previous[curr.size()]);
              curr.push_back(value);
            }
        }
      }
      sample.delta /= curr.size();
      d.previous.swap(curr);
      d.frames.push_back(std::move(sample));
#else
      d.push(f->width, f->height, [&](int x, int y) {
        return Color{f->data[0][y * f->linesize[0] + x],
                     f->data[1][y / 2 * f->linesize[1] + x / 2],
                     f->data[2][y / 2 * f->linesize[2] + x / 2]};
      });
#endif
    });
    auto j = d.result(fps);
    ofstream file(argv[3]);
    file << j.dump(2) << endl;
    require(bool(file), "cannot write project");
    cout << "wipes=" << j["wipes"].size()
         << " cuts=" << j["cut_candidates"].size() << " ";
  } else if (string(argv[1]) == "render" && argc == 5) {
    Json j = Json::parse(ifstream(argv[3]));
    require(j.at("version") == 1 &&
                abs(j.at("fps").get<double>() - fps) < .0001,
            "project/fps mismatch");
    m.output(argv[4]);
    m.run([&](AVFrame *f, int n) { composite(j, f, n); });
  } else
    throw runtime_error("invalid arguments");
  cout << "frames=" << m.count << " elapsed_s="
       << chrono::duration<double>(chrono::steady_clock::now() - start).count()
       << endl;
  return 0;
} catch (const exception &e) {
  cerr << "rav: " << e.what() << endl;
  return 1;
}
