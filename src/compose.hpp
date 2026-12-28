// Hard-cut edit decision list, optional keyframed layers. All sources resolve
// under the plan directory.
#pragma once
#include "compose_audio.hpp"
#include "plate_reader.hpp"
#include "resample.hpp"
#include "restore.hpp"
#include "rotate_stamp.hpp"
#include "seek_index.hpp"
#include "track.hpp"
#include "transition.hpp"
#include <memory>
namespace ravcompose {
using ravtrack::insist;
struct Clip {
  std::filesystem::path file;
  int start, end;
  ravtransition::Effect transition;
};
struct Layer {
  std::filesystem::path asset;
  ravtrack::Project track;
  bool quality = false, restore = false;
};
struct Plan {
  double fps;
  int frames;
  std::vector<Clip> clips;
  std::vector<Layer> layers;
  bool source_audio = false;
};
inline std::filesystem::path asset_path(const std::filesystem::path &root,
                                        const Json &value) {
  namespace fs = std::filesystem;
  auto s = value.get<std::string>();
  auto p = ravio::from(s);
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
  auto j = Json::parse(std::ifstream(ravio::from(file)));
  ravtrack::fields(j, {"schema", "fps", "audio", "clips", "layers"}, "plan");
  auto root = fs::canonical(ravio::from(file)).parent_path();
  insist(j.at("schema") == "raven.edit/v1", "expected raven.edit/v1");
  auto fps = j.at("fps").get<double>();
  insist(std::isfinite(fps) && fps > 0 && fps <= 240, "invalid fps");
  auto audio = j.value("audio", std::string("mute"));
  insist(audio == "mute" || audio == "source", "audio must be mute or source");
  Plan p{fps, 0, {}, {}, audio == "source"};
  const auto &clips = j.at("clips");
  insist(clips.is_array() && !clips.empty() && clips.size() <= 512,
         "plan requires 1..512 clips");
  for (const auto &c : clips) {
    ravtrack::fields(c, {"source", "in", "out", "transition"}, "clip");
    auto start = ravtrack::integer(c.at("in"), 0, 1000000),
         end = ravtrack::integer(c.at("out"), 1, 1000000);
    auto tr = c.contains("transition")
                  ? ravtransition::parse(c.at("transition"))
                  : ravtransition::Effect{};
    insist(end > start, "bad [in,out) frame range");
    insist(!tr.frames || !p.clips.empty(),
           "first clip cannot have an incoming transition");
    insist(tr.frames <= end - start, "incoming transition longer than clip");
    if (!p.clips.empty()) {
      const auto &prev = p.clips.back();
      insist(prev.transition.frames + tr.frames <= prev.end - prev.start,
             "adjacent incoming and outgoing transitions overlap or exceed "
             "previous clip");
    }
    insist(int64_t(p.frames) + end - start - tr.frames <= 1000000,
           "plan exceeds one million output frames");
    p.clips.push_back({asset_path(root, c.at("source")), start, end, tr});
    p.frames += end - start - tr.frames;
  }
  const auto &layers = j.value("layers", Json::array());
  insist(layers.is_array() && layers.size() <= 64, "invalid layers");
  for (const auto &l : layers) {
    ravtrack::fields(
        l, {"track", "asset", "segments", "sampling", "restore", "matte"},
        "layer");
    bool restore = l.contains("restore");
    insist(restore ? (!l.contains("asset") && l.contains("matte") &&
                      l.at("restore") == "plate")
                   : (l.contains("asset") && !l.contains("matte")),
           "layer must contain either an asset or restore=plate with matte, "
           "never both");
    insist(l.contains("track") != l.contains("segments"),
           "layer needs track or inline segments, not both");
    Json tj = l.contains("track")
                  ? Json::parse(std::ifstream(asset_path(root, l.at("track"))))
                  : Json{{"schema", "raven.track/v1"},
                         {"fps", p.fps},
                         {"frames", p.frames},
                         {"segments", l.at("segments")}};
    auto t = ravtrack::parse(tj);
    if (restore)
      for (const auto &seg : t.seg)
        for (const auto &k : seg)
          insist(k.angle == 0., "restore=plate supports axis-aligned supplied "
                                "mattes only; rotation is not supported");
    insist(t.frames == p.frames && std::abs(t.fps - p.fps) < .0001,
           "layer timing mismatch");
    auto sampling = l.value("sampling", std::string("nearest"));
    insist(sampling == "nearest" || sampling == "quality",
           "sampling must be nearest or quality");
    p.layers.push_back({asset_path(root, l.at(restore ? "matte" : "asset")),
                        std::move(t), sampling == "quality", restore});
  }
  return p;
}
using Stats = ravplates::Stats;
inline Stats render_impl(const Plan &p, const std::string &output,
                         bool index_enabled, bool faststart, bool profiled,
                         bool audio_cache_enabled = true,
                         bool preview = false) {
  namespace fs = std::filesystem;
  auto begin = std::chrono::steady_clock::time_point{};
  if (profiled)
    begin = std::chrono::steady_clock::now();
  NewOutput result(output);
  Stats stats;
  ravtransition::KernelEvidence evidence;
  using Timer = ravtransition::ScopeClock;
  int at = 0;
  {
    Media dest;
    dest.open(ravio::to(p.clips[0].file).c_str());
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
            ravtrack::read_asset(ravio::to(l.asset), dest.dec, remaining));
        remaining -= im->pixels.size();
      }
      insist(!l.restore || im->alpha_declared,
             "restore matte must declare alpha (RGBA PNG, P7 PAM or vector "
             "asset); RGB luminance is not alpha");
      images.push_back(im);
    }
    std::unique_ptr<ravaudio::Mixer> mixer;
    if (p.source_audio) {
      mixer = std::make_unique<ravaudio::Mixer>();
      mixer->cache_enabled = audio_cache_enabled;
      std::vector<ravaudio::Clip> timeline;
      int next = 0;
      for (auto &c : p.clips) {
        next -= c.transition.frames;
        int end = next + c.end - c.start;
        timeline.push_back(
            {c.file, c.start, c.end, next, end, c.transition.frames});
        next = end;
      }
      mixer->prepare(std::move(timeline), dest.fps, p.frames);
      stats.audio_rate = mixer->rate;
      stats.audio_channels = mixer->channels;
      stats.audio_samples = mixer->total;
    }
    dest.output(ravio::to(result.path()).c_str(), false, faststart,
                mixer ? mixer->encoder : nullptr, preview);
    if (mixer)
      mixer->bind(dest.out, dest.oa);
    std::map<fs::path, int> furthest;
    for (const auto &clip : p.clips)
      furthest[clip.file] = std::max(furthest[clip.file], clip.start);
    ravplates::Indices indices;
    auto open = [&](const Clip &clip) {
      Timer elapsed(profiled ? &stats.open_index_ns : nullptr);
      return std::make_unique<ravplates::Reader>(
          clip.file, clip.start, dest, stats,
          indices.for_file(clip.file, furthest.at(clip.file), stats,
                           index_enabled));
    };
    auto fetch = [&](ravplates::Reader &r, int n) {
      Timer elapsed(profiled ? &stats.decode_ns : nullptr);
      return r.get(n);
    };
    auto emit = [&](AVFrame *f) {
      {
        Timer elapsed(profiled ? &stats.layer_ns : nullptr);
        bool writable = false;
        ravrestore::Frame base;
        for (const auto &layer : p.layers)
          if (layer.restore) {
            ravtrack::Bounds b;
            double op;
            if (ravtrack::sample(layer.track, at, b, op) && op > 0) {
              base.protect(f);
              break;
            }
          }
        for (size_t l = 0; l < p.layers.size(); ++l) {
          ravtrack::Bounds b;
          double opacity, angle;
          std::array<double, 2> anchor;
          if (!ravtrack::sample(p.layers[l].track, at, b, opacity, &angle,
                                &anchor) ||
              opacity <= 0)
            continue;
          if (!writable) {
            check(av_frame_make_writable(f));
            writable = true;
          }
          if (p.layers[l].restore)
            ravrestore::apply(f, base.p, *images[l], b, opacity,
                              p.layers[l].quality);
          else if (std::remainder(angle, 360.) != 0.)
            ravrotate::apply(f, *images[l], b, opacity, angle, anchor,
                             p.layers[l].quality);
          else if (p.layers[l].quality)
            scales[l].apply(f, *images[l], b, opacity);
          else
            ravtrack::stamp(f, *images[l], b, opacity);
        }
      }
      if (mixer) {
        Timer audio_clock(profiled ? &stats.audio_ns : nullptr);
        mixer->advance_frame(at);
      }
      Timer elapsed(profiled ? &stats.encode_ns : nullptr);
      f->pts = at++;
      f->pict_type = AV_PICTURE_TYPE_NONE;
      dest.encode(f);
    };
    std::unique_ptr<ravplates::Reader> cur;
    for (size_t i = 0; i < p.clips.size(); ++i) {
      const auto &clip = p.clips[i];
      const int lead = clip.transition.frames;
      const int tail =
          i + 1 < p.clips.size() ? p.clips[i + 1].transition.frames : 0;
      if (!lead && (!cur || !cur->can_continue(clip.file, clip.start)))
        cur = open(clip);
      for (int n = clip.start + lead; n < clip.end - tail; ++n)
        emit(fetch(*cur, n));
      if (tail) {
        const auto &incoming = p.clips[i + 1];
        auto next = open(incoming);
        for (int n = 0; n < tail; n++) {
          auto *f = fetch(*cur, clip.end - tail + n);
          const auto *g = fetch(*next, incoming.start + n);
          {
            Timer elapsed(profiled ? &stats.transition_ns : nullptr);
            ravtransition::paint(f, g, incoming.transition, n,
                                 profiled ? &evidence : nullptr);
          }
          ++stats.transition_frames;
          emit(f);
        }
        cur = std::move(next);
      }
    }
    insist(at == p.frames, "output length mismatch");
    if (mixer) {
      Timer audio_clock(profiled ? &stats.audio_ns : nullptr);
      mixer->finish();
      stats.audio_decoded_blocks = mixer->decoded_blocks;
      stats.audio_cache_bytes = mixer->cache_bytes;
      stats.audio_cache_files = mixer->cache.size();
      stats.audio_cache_hits = mixer->cache_hits;
      stats.audio_cache_skipped = mixer->cache_skipped;
    }
    {
      Timer elapsed(profiled ? &stats.encode_ns : nullptr);
      dest.encode(nullptr);
      check(av_write_trailer(dest.out));
      dest.close_output();
    }
  }
  result.publish();
  if (profiled)
    stats.total_ns = std::chrono::duration_cast<std::chrono::nanoseconds>(
                         std::chrono::steady_clock::now() - begin)
                         .count();
  stats.dissolve_samples = evidence.samples;
  stats.dissolve_ns = evidence.nanoseconds;
  stats.dissolve_planes = evidence.plane_calls;
  return stats;
}
inline Stats render(const Plan &p, const std::string &output,
                    bool index_enabled = true, bool faststart = false,
                    bool profiled = false, bool audio_cache_enabled = true,
                    bool preview = false) {
  try {
    return render_impl(p, output, index_enabled, faststart, profiled,
                       audio_cache_enabled, preview);
  } catch (const UncertainSeek &) {
    // Never publish a half-retried edit: tear down the entire staged render and
    // use the original decoded display order if a demuxer/decoder disagrees.
    auto result = render_impl(p, output, false, faststart, profiled,
                              audio_cache_enabled, preview);
    result.seek_fallbacks = 1;
    return result;
  }
}
} // namespace ravcompose
