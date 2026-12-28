// Guarded text-only change: do not adjust a baseline because a different word
// (especially one with diacritics) has a different optical ink bounding box.
#pragma once
#include "native_media.hpp"
#include "vector_asset.hpp"
#include <optional>
namespace ravrelabel {
struct Result {
  Json out, report;
};
inline Result replace(const std::filesystem::path &before,
                      const std::filesystem::path &after, std::string from,
                      std::string to) {
#ifndef RAV_VECTOR_TEXT
  (void)before;
  (void)after;
  (void)from;
  (void)to;
  throw std::runtime_error(
      "relabel requires native FreeType + HarfBuzz to verify the new run");
#else
  require(std::filesystem::is_regular_file(before) &&
              std::filesystem::file_size(before) <= 8 * 1024 * 1024,
          "relabel requires a local vector JSON no larger than 8 MiB");
  require(!from.empty() && !to.empty() && from != to && from.size() <= 4096 &&
              to.size() <= 4096,
          "use distinct non-empty text of at most 4096 UTF-8 bytes");
  require(ravio::to(after.filename()).ends_with(".vector.json") &&
              !std::filesystem::exists(after),
          "choose a new .vector.json output");
  auto base = std::filesystem::canonical(before).parent_path();
  require(
      std::filesystem::canonical(
          std::filesystem::absolute(after).parent_path()) == base,
      "write beside the original vector to preserve its relative font paths");
  auto j = Json::parse(std::ifstream(before));
  require(j.value("schema", std::string{}) == "raven.vector/v1" &&
              j.contains("shapes") && j.at("shapes").is_array() &&
              j.at("shapes").size() <= 4096,
          "expected raven.vector/v1 artwork");
  std::optional<size_t> index;
  auto &shapes = j.at("shapes");
  for (size_t i = 0; i < shapes.size(); i++)
    if (shapes.at(i).value("type", std::string{}) == "text" &&
        shapes[i].value("text", std::string{}) == from) {
      require(
          !index.has_value(),
          "multiple labels match; edit a specific node deliberately instead");
      index = i;
    }
  require(index.has_value(),
          "original text not found as one exact text node; no change made");
  auto &node = shapes.at(*index);
  // The original and edited file must both actually render. The right answer
  // isn't just a syntactically valid document which overflows its max_width.
  ravvector::rasterize(j, base);
  ravvector::FontBook book;
  double old = ravvector::advance_px(book, base, node);
  node["text"] = to;
  double now = ravvector::advance_px(book, base, node);
  ravvector::rasterize(j, base);
  Json r = {
      {"schema", "raven.relabel/v1"},
      {"changed_json_pointer", "/shapes/" + std::to_string(*index) + "/text"},
      {"old_text", from},
      {"new_text", to},
      {"preserved_baseline_px", node.at("y")},
      {"preserved_anchor_x_px", node.at("x")},
      {"preserved_align", node.value("align", std::string("left"))},
      {"old_advance_px", old},
      {"new_advance_px", now},
      {"width_guard_px", node.value("max_width", Json(nullptr))},
      {"verified", "No other JSON value changed. Actual declared font/width "
                   "constraints were rendered. The visible ink centroid can "
                   "move when letters or accents change; do not move the "
                   "baseline to compensate unless requested."}};
  return {std::move(j), std::move(r)};
#endif
}
} // namespace ravrelabel
