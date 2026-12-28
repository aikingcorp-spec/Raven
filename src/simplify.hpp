// Remove redundant geometry keys without bridging invisible segments. Original
// per-coordinate slope-corridor implementation; no third-party math dependency.
#pragma once
#include "track.hpp"

namespace ravsimplify {
using Values = std::array<double, 5>;

struct Point {
  int frame;
  ravtrack::Bounds box;
  double opacity;
  int raw; // index if the measurement originated at an exact source key
};

struct Cursor {
  const ravtrack::Segment &s;
  size_t right = 0;
  // Called at increasing frame numbers inside one visible segment.
  Point at(int f) {
    while (s[right].frame < f)
      ++right;
    const auto &b = s[right];
    if (b.frame == f)
      return {f, b.box, b.opacity, int(right)};
    const auto &a = s[right - 1];
    double t = double(f - a.frame) / (b.frame - a.frame);
    if (a.ease == "smoothstep")
      t = t * t * (3 - 2 * t);
    else if (a.ease == "hold")
      t = 0;
    ravtrack::Bounds box{};
    for (int i = 0; i < 4; i++)
      box[i] = a.box[i] + (b.box[i] - a.box[i]) * t;
    return {f, box, a.opacity + (b.opacity - a.opacity) * t, -1};
  }
};

inline Values values(const Point &p, int w, int h) {
  return {p.box[0] * w, p.box[1] * h, (p.box[0] + p.box[2]) * w,
          (p.box[1] + p.box[3]) * h, p.opacity};
}
inline Json key(const Point &p, const Json &raw) {
  Json j = {{"frame", p.frame}, {"box", p.box}};
  if (p.opacity != 1)
    j["opacity"] = p.opacity;
  if (p.raw >= 0) {
    const auto &k = raw.at(p.raw);
    for (auto field : {"confidence", "evidence"})
      if (k.contains(field))
        j[field] = k.at(field);
  }
  return j;
}
inline Json simplify_track(const Json &source, double err, double alpha_err) {
  using ravtrack::insist;
  insist(std::isfinite(err) && err >= 0 && err <= 32768,
         "max edge error must be finite and in [0,32768] pixels");
  insist(std::isfinite(alpha_err) && alpha_err >= 0 && alpha_err <= 1,
         "max opacity error must be finite and in [0,1]");
  insist(source.contains("source_size") &&
             source.at("source_size").is_array() &&
             source.at("source_size").size() == 2,
         "simplify needs source_size [width,height] in the track; supply the "
         "actual render canvas dimensions");
  int w = ravtrack::integer(source.at("source_size")[0], 1, 32768),
      h = ravtrack::integer(source.at("source_size")[1], 1, 32768);
  const auto project = ravtrack::parse(source);
  const Values tol = {err, err, err, err, alpha_err};
  Json dest = Json::object(), segs = Json::array();
  for (auto it = source.begin(); it != source.end(); ++it)
    if (it.key() != "segments" && it.key() != "summary" &&
        it.key() != "simplification")
      dest[it.key()] = it.value();
  size_t before = 0, after = 0, generated = 0, retained = 0, unchanged = 0;
  double worst = 0, worst_alpha = 0;
  int visible = 0;
  for (size_t si = 0; si < project.seg.size(); si++) {
    const auto &s = project.seg[si];
    const auto &raw = source.at("segments").at(si).at("keys");
    before += s.size();
    visible += s.back().frame - s.front().frame + 1;
    // In zero/zero mode preserve the exact floating point interpolation path.
    // The 5-D tolerance does not bound moving pivot/rotation; retain these
    // segments verbatim rather than flattening an independently authored turn.
    const bool turn = std::any_of(raw.begin(), raw.end(), [](const Json &k) {
      return k.contains("angle") || k.contains("anchor");
    });
    if (turn || s.size() < 3 || (err == 0 && alpha_err == 0)) {
      after += s.size();
      retained += s.size();
      ++unchanged;
      segs.push_back({{"keys", raw}});
      continue;
    }
    Cursor cursor{s};
    const Point first = cursor.at(s.front().frame);
    Point anchor = first, previous = first;
    Values va = values(anchor, w, h), lo{}, hi{};
    auto reset = [&]() {
      lo.fill(-std::numeric_limits<double>::infinity());
      hi.fill(std::numeric_limits<double>::infinity());
    };
    reset();
    std::vector<Point> keep{first};
    // Every candidate line ends on an original sampled point. Its five slopes
    // must satisfy ALL earlier samples' allowed intervals simultaneously.
    // If it fails, the previously accepted endpoint is safe to emit; restart
    // there. This takes O(visible frames), including dense adversarial curves.
    for (int fr = first.frame + 1; fr <= s.back().frame; fr++) {
      Point p = cursor.at(fr);
      auto v = values(p, w, h);
      int span = fr - anchor.frame;
      bool fits = true;
      for (int k = 0; k < 5; k++) {
        double slope = (v[k] - va[k]) / span;
        if (slope < lo[k] || slope > hi[k]) {
          fits = false;
          break;
        }
      }
      if (!fits) {
        keep.push_back(previous);
        anchor = previous;
        va = values(anchor, w, h);
        reset();
        span = 1;
      }
      for (int k = 0; k < 5; k++) {
        // Tiny cushion for normalized↔pixel floating point roundoff; the exact
        // emitted representation is exhaustively rechecked below regardless.
        double e = std::max(0., tol[k] * (1 - 1e-10) - 1e-12), d = v[k] - va[k];
        lo[k] = std::max(lo[k], (d - e) / span);
        hi[k] = std::min(hi[k], (d + e) / span);
      }
      previous = p;
      // More keys than input would not be a simplification. Preserve easing.
      if (keep.size() >= s.size())
        break;
    }
    if (keep.size() < s.size() && previous.frame == s.back().frame &&
        keep.back().frame != previous.frame)
      keep.push_back(previous);
    bool use = keep.size() < s.size() && keep.back().frame == s.back().frame;
    double edge = 0, op = 0;
    if (use) {
      ravtrack::Segment candidate;
      candidate.reserve(keep.size());
      for (auto &p : keep)
        candidate.push_back({p.frame, p.box, p.opacity, "linear"});
      Cursor truth{s}, pred{candidate};
      for (int fr = s.front().frame; fr <= s.back().frame; fr++) {
        auto a = values(truth.at(fr), w, h), b = values(pred.at(fr), w, h);
        for (int i = 0; i < 4; i++)
          edge = std::max(edge, std::abs(a[i] - b[i]));
        op = std::max(op, std::abs(a[4] - b[4]));
        if (edge > err || op > alpha_err) {
          use = false;
          break;
        }
      }
    }
    if (use) {
      Json keys = Json::array();
      for (const auto &p : keep) {
        keys.push_back(key(p, raw));
        if (p.raw < 0)
          ++generated;
        else
          ++retained;
      }
      after += keep.size();
      segs.push_back({{"keys", std::move(keys)}});
      worst = std::max(worst, edge);
      worst_alpha = std::max(worst_alpha, op);
    } else {
      after += s.size();
      retained += s.size();
      ++unchanged;
      segs.push_back({{"keys", raw}});
    }
  }
  dest["segments"] = std::move(segs);
  Json report = {{"method", "bounded-edge-corridor/v1"},
                 {"input_keys", before},
                 {"output_keys", after},
                 {"retained_source_keys", retained},
                 {"inserted_interpolated_keys", generated},
                 {"unchanged_segments", unchanged},
                 {"visible_frames_verified", visible},
                 {"max_edge_error_px", worst},
                 {"max_opacity_error", worst_alpha},
                 {"requested_edge_px", err},
                 {"requested_opacity", alpha_err},
                 {"canvas", {w, h}},
                 {"scope", "Bound against the input track on integer frame "
                           "times, not against the subject in the footage."}};
  if (source.contains("summary"))
    report["source_summary"] = source.at("summary");
  if (source.contains("simplification"))
    report["previously_simplified"] = true;
  dest["simplification"] = std::move(report);
  return dest;
}
} // namespace ravsimplify
