#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <nlohmann/json.hpp>
#include <vector>
using Json = nlohmann::json;
using Color = std::array<int, 3>;
struct Column {
  Color mean{};
  int spread = 0;
};
struct Sample {
  std::vector<Column> cols;
  double delta = 0;
};
struct Detector {
  std::vector<Sample> frames;
  std::vector<int> previous;
  // Read a sparse grid directly from decoder planes. No RGB copy.
  template <class Pixel> void push(int width, int height, Pixel pixel) {
    Sample s;
    int n = std::min(240, width);
    std::vector<int> curr;
    for (int i = 0; i < n; i++) {
      Color lo{255, 255, 255}, hi{}, sum{};
      for (int j = 0; j < 36; j++) {
        Color c = pixel(int((i + .5) * width / n), int((j + .5) * height / 36));
        for (int k = 0; k < 3; k++) {
          lo[k] = std::min(lo[k], c[k]);
          hi[k] = std::max(hi[k], c[k]);
          sum[k] += c[k];
        }
        if (!previous.empty())
          s.delta += std::abs(c[0] - previous[curr.size()]);
        curr.push_back(c[0]);
      }
      Column col;
      for (int k = 0; k < 3; k++) {
        col.mean[k] = sum[k] / 36;
        col.spread = std::max(col.spread, hi[k] - lo[k]);
      }
      s.cols.push_back(col);
    }
    s.delta /= curr.size();
    previous.swap(curr);
    frames.push_back(std::move(s));
  }
  static bool matches(const Column &c, Color target) {
    if (c.spread > 16)
      return false;
    for (int i = 0; i < 3; i++)
      if (std::abs(c.mean[i] - target[i]) > 8)
        return false;
    return true;
  }
  double extent(int frame, Color target, bool left) const {
    auto &a = frames[frame].cols;
    size_t n = 0;
    while (n < a.size() && matches(a[left ? n : a.size() - 1 - n], target))
      ++n;
    return double(n) / a.size();
  }
  Json result(double fps) const {
    Json wipes = Json::array(), cuts = Json::array();
    int N = int(frames.size());
    int radius = std::clamp(int(fps * .45), 4, 90);
    for (int i = 1; i < N - 1; i++) {
      auto &a = frames[i].cols;
      Color c = a[a.size() / 2].mean;
      if (extent(i, c, true) < .985)
        continue;
      int end = i;
      while (end + 1 < N && extent(end + 1, c, true) >= .985)
        ++end;
      if (end - i > radius) {
        i = end;
        continue;
      }
      Json best;
      double bestScore = 0;
      for (bool fromLeft : {false, true}) {
        Json keys = Json::array();
        int support[2] = {};
        double score = 0;
        for (int side = 0; side < 2; side++) {
          double prev = 1;
          for (int j = 1; j <= radius; j++) {
            int f = side ? end + j : i - j;
            if (f < 0 || f >= N)
              break;
            double w = extent(f, c, side ? !fromLeft : fromLeft);
            if (w < .015 || w > prev + .025 || prev - w < .003)
              break;
            if (w > .04 && w < .96) {
              support[side]++;
              score += 1 - w;
            }
            keys.push_back({{"frame", f},
                            {"coverage", w},
                            {"left", side ? !fromLeft : fromLeft}});
            prev = w;
          }
        }
        if (support[0] < 2 || support[1] < 2 || score <= bestScore)
          continue;
        for (int f = i; f <= end; f++)
          keys.push_back({{"frame", f}, {"coverage", 1.0}, {"left", fromLeft}});
        std::sort(keys.begin(), keys.end(), [](const Json &a, const Json &b) {
          return a["frame"] < b["frame"];
        });
        best = {{"full_first", i},
                {"full_last", end},
                {"color_yuv", c},
                {"keys", keys}};
        bestScore = score;
      }
      if (!best.is_null())
        wipes.push_back(best);
      i = end;
    }
    for (int i = 1; i < N; i++)
      if (frames[i].delta > 32 && frames[i].delta > 2.0 * frames[i - 1].delta &&
          (i + 1 == N || frames[i].delta > 2.0 * frames[i + 1].delta)) {
        bool inside = false;
        for (auto &w : wipes)
          if (i >= w["keys"].front()["frame"].get<int>() - 1 &&
              i <= w["keys"].back()["frame"].get<int>() + 1)
            inside = true;
        if (!inside)
          cuts.push_back(i);
      }
    // A small graphic may switch between two holds without a scene cut.
    Json switches = Json::array();
    for (int i = 2; i + 1 < N; ++i) {
      if (frames[i].delta >= 1 && frames[i].delta <= 32 &&
          frames[i - 1].delta < .25 && frames[i + 1].delta < .25)
        switches.push_back(i);
    }
    return {{"version", 1},
            {"graphic_change_candidates", switches},
            {"frames", N},
            {"fps", fps},
            {"wipes", wipes},
            {"cut_candidates", cuts},
            {"rects", Json::array()}};
  }
};
