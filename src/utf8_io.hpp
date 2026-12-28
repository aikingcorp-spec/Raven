// JSON and CLI text use UTF-8. Win32 native filesystem paths are UTF-16,
// whereas FFmpeg takes UTF-8 even on Windows. Never round-trip through ANSI.
#pragma once
#include <cstdint>
#include <filesystem>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
namespace ravio {
inline std::filesystem::path from(std::string_view s) {
  if (s.find('\0') != std::string_view::npos)
    throw std::runtime_error("NUL in local path");
#ifdef _WIN32
  std::u8string bytes;
  bytes.reserve(s.size());
  for (unsigned char c : s)
    bytes.push_back(static_cast<char8_t>(c));
  return std::filesystem::path(bytes);
#else
  return std::filesystem::path(s);
#endif
}
inline std::string to(const std::filesystem::path &p) {
#ifdef _WIN32
  auto bytes = p.u8string();
  return {reinterpret_cast<const char *>(bytes.data()), bytes.size()};
#else
  return p.string();
#endif
}
#ifdef _WIN32
// This path also transports non-path arguments ("--text Gửi") unchanged.
// wchar_t in the Windows CRT is UTF-16. Reject unpaired surrogates rather
// than substituting U+FFFD and possibly selecting a different media asset.
inline std::string argument(const wchar_t *s) {
  std::string out;
  for (; *s; s++) {
    uint32_t cp = static_cast<uint16_t>(*s);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      uint32_t trail = static_cast<uint16_t>(s[1]);
      if (trail < 0xdc00 || trail > 0xdfff)
        throw std::runtime_error("invalid UTF-16 command argument");
      cp = 0x10000 + ((cp - 0xd800) << 10) + (trail - 0xdc00);
      ++s;
    } else if (cp >= 0xdc00 && cp <= 0xdfff)
      throw std::runtime_error("invalid UTF-16 command argument");
    if (cp <= 0x7f)
      out.push_back(char(cp));
    else if (cp <= 0x7ff) {
      out.push_back(char(0xc0 | (cp >> 6)));
      out.push_back(char(0x80 | (cp & 63)));
    } else if (cp <= 0xffff) {
      out.push_back(char(0xe0 | (cp >> 12)));
      out.push_back(char(0x80 | ((cp >> 6) & 63)));
      out.push_back(char(0x80 | (cp & 63)));
    } else {
      out.push_back(char(0xf0 | (cp >> 18)));
      out.push_back(char(0x80 | ((cp >> 12) & 63)));
      out.push_back(char(0x80 | ((cp >> 6) & 63)));
      out.push_back(char(0x80 | (cp & 63)));
    }
  }
  return out;
}
#endif
} // namespace ravio
