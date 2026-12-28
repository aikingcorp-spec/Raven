// Hard-cut edit decision list, optional keyframed layers. All sources resolve
// under the plan directory.
#pragma once
#include "resample.hpp"
#include "seek_index.hpp"
#include "track.hpp"
#include <memory>
namespace ravcompose {
using ravtrack::insist;
struct Clip {
  std::filesystem::path file;
  int start, end;
};
struct Layer {
  std::filesystem::path asset;
  ravtrack::Project track;
  bool quality = false;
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
  ravtrack::fields(j, {"schema", "fps", "audio", "clips", "layers"}, "plan");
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
    ravtrack::fields(c, {"source", "in", "out"}, "clip");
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
    ravtrack::fields(l, {"track", "asset", "segments", "sampling"}, "layer");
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
    auto sampling = l.value("sampling", std::string("nearest"));
    insist(sampling == "nearest" || sampling == "quality",
           "sampling must be nearest or quality");
    p.layers.push_back(
        {asset_path(root, l.at("asset")), std::move(t), sampling == "quality"});
  }
  return p;
}
struct Stats {
  int64_t decoded = 0, indexed_packets = 0;
  int indexed_runs = 0, sequential_runs = 0, seek_fallbacks = 0;
};
inline Stats render_impl(const Plan &p, const std::string &output,
                         bool index_enabled) {
  namespace fs = std::filesystem;
  NewOutput result(output);
  Stats stats;
  int at = 0;
  {
    Media dest;
    dest.open(p.clips[0].file.string().c_str());
    dest.audio = nullptr;
    insist(std::abs(av_q2d(dest.fps) - p.fps) < .0001,
           "clip/plan fps mismatch");
    std::map<fs::path, std::shared_ptr<ravtrack::Image>> cache;
    std::vector<std::shared_ptr<ravtrack::Image>> images;
    size_t remaining = 32U * 1024 * 1024;
    std::vector<ravresample::Cache> scales(p.layers.size());
    for (const auto &l : p.layers) {
      auto &im = cache[l.asset];
      if (!im) {
        im = std::make_shared<ravtrack::Image>(
            ravtrack::read_ppm(l.asset.string(), dest.dec, remaining));
        remaining -= im->pixels.size();
      }
      images.push_back(im);
    }
    dest.output(result.path().string().c_str());
    std::map<fs::path, int> furthest;
    for (const auto &clip : p.clips)
      furthest[clip.file] = std::max(furthest[clip.file], clip.start);
    fs::path indexed_source;
    std::optional<ravseek::Index> index;
    for (size_t i = 0; i < p.clips.size();) {
      const auto &clip = p.clips[i];
      if (index_enabled && indexed_source != clip.file) {
        // One bounded index at a time even for edits with hundreds of assets.
        index.reset();
        indexed_source = clip.file;
        index = ravseek::inspect(clip.file, furthest.at(clip.file),
                                 stats.indexed_packets);
      }
      size_t last = i + 1;
      while (last < p.clips.size() && p.clips[last].file == clip.file &&
             p.clips[last - 1].end <= p.clips[last].start &&
             (!index || p.clips[last].start - p.clips[last - 1].end < 240))
        ++last;
      Media src;
      src.open(clip.file.string().c_str());
      insist(av_cmp_q(src.sample_aspect(), dest.sample_aspect()) == 0,
             "clip pixel aspect ratio mismatch; normalize first");
      insist(av_cmp_q(src.fps, dest.fps) == 0 &&
                 src.dec->width == dest.dec->width &&
                 src.dec->height == dest.dec->height,
             "all clips must share dimensions and frame rate");
      insist(src.dec->colorspace == dest.dec->colorspace &&
                 src.dec->color_range == dest.dec->color_range &&
                 src.dec->color_trc == dest.dec->color_trc &&
                 src.dec->color_primaries == dest.dec->color_primaries,
             "clip color metadata mismatch; normalize inputs first");
      const auto *a = index ? ravseek::before(*index, clip.start) : nullptr;
      std::optional<FrameOrigin> origin;
      if (a && a->n > 0) {
        ravseek::position(src, *a);
        origin.emplace(FrameOrigin{index->pts, a->n, a->pos, a->dts});
        ++stats.indexed_runs;
      } else
        ++stats.sequential_runs;
      size_t cur = i;
      const int end = p.clips[last - 1].end;
      src.run(
          [&](AVFrame *f, int n) {
            ++stats.decoded;
            while (cur + 1 < last && n >= p.clips[cur].end)
              ++cur;
            if (n < p.clips[cur].start || n >= p.clips[cur].end)
              return;
            bool writable = false;
            for (size_t l = 0; l < p.layers.size(); ++l) {
              ravtrack::Bounds b;
              double opacity;
              if (!ravtrack::sample(p.layers[l].track, at, b, opacity) ||
                  opacity <= 0)
                continue;
              if (!writable) {
                check(av_frame_make_writable(f));
                writable = true;
              }
              if (p.layers[l].quality)
                scales[l].apply(f, *images[l], b, opacity);
              else
                ravtrack::stamp(f, *images[l], b, opacity);
            }
            f->pts = at++;
            f->pict_type = AV_PICTURE_TYPE_NONE;
            dest.encode(f);
          },
          end, true, origin ? &*origin : nullptr);
      insist(src.count == end, "clip ends before requested out frame");
      i = last;
    }
    insist(at == p.frames, "output length mismatch");
    dest.encode(nullptr);
    check(av_write_trailer(dest.out));
    dest.close_output();
  }
  result.publish();
  return stats;
}
inline Stats render(const Plan &p, const std::string &output,
                    bool index_enabled = true) {
  try {
    return render_impl(p, output, index_enabled);
  } catch (const UncertainSeek &) {
    // Never publish a half-retried edit: tear down the entire staged render and
    // use the original decoded display order if a demuxer/decoder disagrees.
    auto result = render_impl(p, output, false);
    result.seek_fallbacks = 1;
    return result;
  }
}
} // namespace ravcompose
