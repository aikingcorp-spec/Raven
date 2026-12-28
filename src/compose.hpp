// Hard-cut edit decision list, optional keyframed layers. All sources resolve
// under the plan directory.
#pragma once
#include "track.hpp"
namespace ravcompose {
using ravtrack::insist;
struct Clip {
  std::filesystem::path file;
  int start, end;
};
struct Layer {
  std::filesystem::path asset;
  ravtrack::Project track;
};
struct Plan {
  double fps;
  int frames;
  std::vector<Clip> clips;
  std::vector<Layer> layers;
};
inline std::filesystem::path asset_path(const std::filesystem::path &root,
                                        const Json &value) {
  namespace fs = std::filesystem;
  auto s = value.get<std::string>();
  fs::path p(s);
  insist(!s.empty() && s.find('\0') == std::string::npos && !p.is_absolute() &&
             !p.has_root_name(),
         "expected a project-relative asset path");
  auto file = fs::canonical(root / p);
  auto rel = file.lexically_relative(root);
  insist(!rel.empty() && *rel.begin() != ".." && fs::is_regular_file(file),
         "asset must be a file under the project directory");
  return file;
}
inline Plan plan(const std::string &file) {
  namespace fs = std::filesystem;
  auto j = Json::parse(std::ifstream(file));
  auto root = fs::canonical(file).parent_path();
  insist(j.at("schema") == "raven.edit/v1", "expected raven.edit/v1");
  auto fps = j.at("fps").get<double>();
  insist(std::isfinite(fps) && fps > 0 && fps <= 240, "invalid fps");
  insist(j.value("audio", std::string("mute")) == "mute",
         "composition currently supports audio=mute only");
  Plan p{fps, 0, {}, {}};
  const auto &clips = j.at("clips");
  insist(clips.is_array() && !clips.empty() && clips.size() <= 512,
         "plan requires 1..512 clips");
  for (const auto &c : clips) {
    auto start = ravtrack::integer(c.at("in"), 0, 1000000),
         end = ravtrack::integer(c.at("out"), 1, 1000000);
    insist(end > start && int64_t(p.frames) + end - start <= 1000000,
           "bad [in,out) frame range or plan too long");
    p.clips.push_back({asset_path(root, c.at("source")), start, end});
    p.frames += end - start;
  }
  const auto &layers = j.value("layers", Json::array());
  insist(layers.is_array() && layers.size() <= 64, "invalid layers");
  for (const auto &l : layers) {
    insist(l.contains("track") != l.contains("segments"),
           "layer needs track or inline segments, not both");
    Json tj = l.contains("track")
                  ? Json::parse(std::ifstream(asset_path(root, l.at("track"))))
                  : Json{{"schema", "raven.track/v1"},
                         {"fps", p.fps},
                         {"frames", p.frames},
                         {"segments", l.at("segments")}};
    auto t = ravtrack::parse(tj);
    insist(t.frames == p.frames && std::abs(t.fps - p.fps) < .0001,
           "layer timing mismatch");
    p.layers.push_back({asset_path(root, l.at("asset")), std::move(t)});
  }
  return p;
}
inline void render(const Plan &p, const std::string &output) {
  namespace fs = std::filesystem;
  insist(!fs::exists(output), "output exists");
  auto tmp = fs::path(output + ".raven-part");
  insist(!fs::exists(tmp), "staging output exists");
  struct Remove {
    fs::path path;
    bool owned = false;
    ~Remove() {
      if (owned) {
        std::error_code ec;
        fs::remove(path, ec);
      }
    }
  } cleanup{tmp};
  int at = 0;
  {
    Media dest;
    dest.open(p.clips[0].file.string().c_str());
    dest.audio = nullptr;
    insist(std::abs(av_q2d(dest.fps) - p.fps) < .0001,
           "clip/plan fps mismatch");
    std::vector<ravtrack::Image> images;
    for (auto &l : p.layers)
      images.push_back(ravtrack::read_ppm(l.asset.string(), dest.dec));
    dest.output(tmp.string().c_str());
    cleanup.owned = true;
    for (const auto &clip : p.clips) {
      Media src;
      src.open(clip.file.string().c_str());
      insist(av_cmp_q(src.fps, dest.fps) == 0 &&
                 src.dec->width == dest.dec->width &&
                 src.dec->height == dest.dec->height,
             "all clips must share dimensions and frame rate");
      insist(src.dec->colorspace == dest.dec->colorspace &&
                 src.dec->color_range == dest.dec->color_range &&
                 src.dec->color_trc == dest.dec->color_trc &&
                 src.dec->color_primaries == dest.dec->color_primaries,
             "clip color metadata mismatch; normalize inputs first");
      src.run(
          [&](AVFrame *f, int n) {
            if (n < clip.start)
              return;
            bool writable = false;
            for (size_t i = 0; i < p.layers.size(); i++) {
              ravtrack::Bounds b;
              double opacity;
              if (!ravtrack::sample(p.layers[i].track, at, b, opacity) ||
                  opacity <= 0)
                continue;
              if (!writable) {
                check(av_frame_make_writable(f));
                writable = true;
              }
              ravtrack::stamp(f, images[i], b, opacity);
            }
            f->pts = at++;
            f->pict_type = AV_PICTURE_TYPE_NONE;
            dest.encode(f);
          },
          clip.end);
      insist(src.count == clip.end, "clip ends before requested out frame");
    }
    insist(at == p.frames, "output length mismatch");
    dest.encode(nullptr);
    check(av_write_trailer(dest.out));
  }
  insist(!fs::exists(output), "output appeared");
  fs::rename(tmp, output);
  cleanup.owned = false;
}
} // namespace ravcompose
