#pragma once
#include "utf8_io.hpp"
#include <atomic>
#include <chrono>
#include <filesystem>
#include <stdexcept>
// Reserve a unique directory in the output's filesystem; never overwrite an
// existing path. A failed decoder/encoder or partial trailer never becomes the
// user's final filename.
class NewOutput {
  std::filesystem::path dest_, dir_, temp_;

public:
  explicit NewOutput(const char *p) : NewOutput(ravio::from(p)) {}
  explicit NewOutput(const std::string &p) : NewOutput(ravio::from(p)) {}
  explicit NewOutput(std::filesystem::path dest) : dest_(std::move(dest)) {
    namespace fs = std::filesystem;
    if (fs::symlink_status(dest_).type() != fs::file_type::not_found)
      throw std::runtime_error("output already exists");
    static std::atomic<unsigned long long> seq{0};
    const auto tick =
        std::chrono::steady_clock::now().time_since_epoch().count();
    for (int i = 0; i < 64; i++) {
      auto candidate =
          dest_.parent_path() /
          (".rav-part-" + std::to_string(tick) + "-" + std::to_string(seq++));
      if (fs::create_directory(candidate)) {
        dir_ = candidate;
        break;
      }
    }
    if (dir_.empty())
      throw std::runtime_error("cannot reserve output directory");
    temp_ = dir_ / "output";
  }
  NewOutput(const NewOutput &) = delete;
  ~NewOutput() {
    std::error_code ec;
    std::filesystem::remove(temp_, ec);
    std::filesystem::remove(dir_, ec);
  }
  const std::filesystem::path &path() const { return temp_; }
  void publish() {
    namespace fs = std::filesystem;
    std::error_code ec;
    fs::create_hard_link(temp_, dest_, ec);
    if (!ec)
      return;
    // FAT/exFAT and some network filesystems lack hardlinks. copy_file's
    // default is no-replace.
    if (fs::symlink_status(dest_).type() != fs::file_type::not_found ||
        !fs::copy_file(temp_, dest_, fs::copy_options::none, ec) || ec)
      throw std::runtime_error("cannot publish completed output without "
                               "overwriting an existing file");
  }
};
