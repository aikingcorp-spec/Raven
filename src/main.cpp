#include "native_media.hpp"
#ifdef RAV_MEDIA_PREP
#include "prepare_media.hpp"
#endif

#include "callout.hpp"
#include "compose.hpp"
#include "edit_schema.hpp"
#include "follow.hpp"
#include "frame_preview.hpp"
#include "inspect.hpp"
#include "relabel.hpp"
#include "simplify.hpp"
#include "swatch.hpp"
#include "track.hpp"

static constexpr const char *help_text =
    "Raven 0.2.0 | trusted, local CFR yuv420p video\n"
    "  rav capabilities | rav vector SPEC.json OUT.pam\n"
    "  rav prepare-media VIDEO NEW.mkv --width W --height H --fps N/D --fit "
    "contain|cover --mute [--assume-bt709] [--summary] [--profile]\n"
    "  rav relabel ORIGINAL.vector.json NEW.vector.json --from OLD --to NEW\n"
    "  rav inspect VIDEO REPORT.json [CONTACT_DIR]\n"
    "  rav frame VIDEO FRAME OUT.png|.ppm [--crop-px X Y W H]\n"
    "  rav fit-callout VIDEO FRAME X Y W H OUT.vector.json [--text LINE --font "
    "FILE] [--align left|center|right] [--max-width PX]\n"
    "  rav analyze VIDEO TIMELINE.json\n"
    "  rav transfer TIMELINE.json NEW.json INDEX FRAME [INDEX FRAME ...]\n"
    "  rav render TARGET TIMELINE.json OUT.mp4 [--faststart]\n"
    "  rav track REF TRACK.json Y U V [TOLERANCE] [--dense]\n"
    "  rav swatch VIDEO FRAME X Y W H\n"
    "  rav follow REF TRACK.json FRAME X Y W H\n"
    "  rav simplify TRACK.json OUT.json ERROR_PX [OPACITY_ERROR]\n"
    "  rav validate TRACK.json | EDIT.json\n"
    "  rav compose EDIT.json OUT.mp4 [--linear] [--linear-audio] [--faststart] "
    "[--profile] [--encode standard|preview]\n"
    "  rav stamp TARGET TRACK.json ASSET.png|.ppm|.pam|.vector.json OUT.mp4 "
    "[--quality] "
    "[--faststart]\n"
    "  rav schema | --version | --help | selftest\n";

static void write_new_json(const char *path, const Json &j) {
  require(!filesystem::exists(ravio::from(path)),
          "output exists, choose a new filename");
  NewOutput result(path);
  ofstream out(result.path());
  out << j.dump(2) << '\n';
  out.close();
  require(bool(out), "cannot write JSON");
  result.publish();
}
struct ExportFlags {
  bool linear = false, quality = false, faststart = false, profile = false,
       linear_audio = false, encode_set = false, preview = false;
};
static ExportFlags export_flags(int argc, char **argv, int required,
                                bool allow_linear, bool allow_quality) {
  require(argc >= required, "too few arguments for export; see rav --help");
  ExportFlags o;
  for (int i = required; i < argc; i++) {
    std::string key = argv[i];
    if (key == "--linear-audio" && allow_linear && !o.linear_audio)
      o.linear_audio = true;
    else if (key == "--encode" && allow_linear && !o.encode_set &&
             i + 1 < argc) {
      std::string type = argv[++i];
      require(type == "standard" || type == "preview",
              "--encode requires standard or preview");
      o.encode_set = true;
      o.preview = type == "preview";
    } else if (key == "--profile" && allow_linear && !o.profile)
      o.profile = true;
    else if (key == "--faststart" && !o.faststart)
      o.faststart = true;
    else if (key == "--linear" && allow_linear && !o.linear)
      o.linear = true;
    else if (key == "--quality" && allow_quality && !o.quality)
      o.quality = true;
    else
      throw std::runtime_error("unknown or repeated export option: " + key);
  }
  return o;
}
static int motion_command(int argc, char **argv) {
  const string cmd = argc > 1 ? argv[1] : "";
  if (cmd == "--help" || cmd == "-h") {
    cout << help_text;
    return 0;
  }
  if (cmd == "capabilities" && argc == 2) {
    Json c = {
        {"schema", "raven.capabilities/v1"},
        {"version", "0.2.0"},
        {"vector_shapes", true},
        {"vector_paths", true},
        {"planar_key_rotation", true},
        {"frame_crop", true},
        {"video_transitions", true},
        {"plate_restore", true},
        {"fit_callout", true},
        {"png_still", avcodec_find_decoder(AV_CODEC_ID_PNG) != nullptr},
        {"frame_png", avcodec_find_encoder(AV_CODEC_ID_PNG) != nullptr},
        {"h264_export", avcodec_find_encoder_by_name("libx264") != nullptr},
        {"source_audio",
         "render/stamp selected AAC passthrough; compose opt-in source AAC-LC "
         "trims/linear crossfades or mute (default)"},
        {"compose_audio_modes", {"mute", "source"}},
        {"compose_source_audio", avcodec_find_encoder_by_name("aac") &&
                                     avcodec_find_decoder_by_name("aac")},
        {"compose_faststart", true}};
#ifdef RAV_VECTOR_TEXT
    c["vector_text"] = "freetype+harfbuzz";
    c["fit_callout_align"] = true;
    c["relabel"] = true;
#else
    c["vector_text"] = nullptr;
    c["fit_callout_align"] = false;
    c["relabel"] = false;
#endif
#ifdef RAV_BLOOD
    c["kernel_backend"] = "blood";
#else
    c["kernel_backend"] = "portable";
#endif
#ifdef RAV_MEDIA_PREP
    c["prepare_media"] = avcodec_find_encoder(AV_CODEC_ID_FFV1) != nullptr;
#else
    c["prepare_media"] = false;
#endif
    cout << c.dump() << '\n';
    return 0;
  }
  if (cmd == "prepare-media") {
#ifdef RAV_MEDIA_PREP
    require(argc >= 13 && argc <= 16,
            "rav prepare-media VIDEO NEW.mkv --width W --height H --fps N/D "
            "--fit contain|cover --mute [--assume-bt709] [--summary] [--profile]");
    std::map<std::string, std::string> opts;
    bool mute = false, assume = false, summary = false, profile = false;
    for (int i = 4; i < argc; i++) {
      std::string k = argv[i];
      if (k == "--mute" && !mute)
        mute = true;
      else if (k == "--summary" && !summary)
        summary = true;
      else if (k == "--profile" && !profile)
        profile = true;
      else if (k == "--assume-bt709" && !assume)
        assume = true;
      else {
        require((k == "--width" || k == "--height" || k == "--fps" ||
                 k == "--fit") &&
                    i + 1 < argc,
                "unsupported prepare-media option or missing value");
        require(opts.emplace(k, argv[++i]).second,
                "duplicate prepare-media option");
      }
    }
    require(mute && opts.size() == 4,
            "specify --mute and all four geometry/time options; prepare-media "
            "never silently drops audio");
    auto f = opts.at("--fps");
    auto slash = f.find('/');
    auto den = slash == std::string::npos
                   ? 1
                   : ravtrack::bounded(f.substr(slash + 1), 1, 100000);
    auto num = ravtrack::bounded(f.substr(0, slash), 1, 12000000);
    AVRational fps{};
    av_reduce(&fps.num, &fps.den, num, den, INT_MAX);
    auto fit = opts.at("--fit");
    require(fit == "contain" || fit == "cover", "fit must be contain or cover");
    auto r = ravprep::prepare(argv[2], argv[3],
                              ravtrack::bounded(opts.at("--width"), 2, 4096),
                              ravtrack::bounded(opts.at("--height"), 2, 4096),
                              fps, fit == "cover", assume, summary, profile);
    cout << r.dump() << '\n';
    return 0;
#else
    throw std::runtime_error(
        "prepare-media unavailable: rebuild with libswscale development "
        "libraries and -DRAV_MEDIA_PREP=ON");
#endif
  }
  if (cmd == "relabel") {
    require(
        argc == 8 && string(argv[4]) == "--from" && string(argv[6]) == "--to",
        "rav relabel ORIGINAL.vector.json NEW.vector.json --from OLD --to NEW");
    auto change = ravrelabel::replace(ravio::from(argv[2]),
                                      ravio::from(argv[3]), argv[5], argv[7]);
    write_new_json(argv[3], change.out);
    cout << change.report.dump() << '\n';
    return 0;
  }
  if (cmd == "vector") {
    require(argc == 4 && ravio::from(argv[3]).extension() == ".pam",
            "rav vector SPEC.json OUT.pam");
    NewOutput out(argv[3]);
    auto pixels = ravtrack::vector_file(ravio::from(argv[2]));
    std::ofstream f(out.path(), ios::binary);
    f << "P7\nWIDTH " << pixels.width << "\nHEIGHT " << pixels.height
      << "\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n";
    f.write(reinterpret_cast<const char *>(pixels.rgba.data()),
            std::streamsize(pixels.rgba.size()));
    f.close();
    require(bool(f), "cannot write vector PAM");
    out.publish();
    cout << Json{{"width", pixels.width},
                 {"height", pixels.height},
                 {"format", "P7 RGBA"}}
                .dump()
         << '\n';
    return 0;
  }
  if (cmd == "schema" && argc == 2) {
    cout << raven_edit_schema;
    return 0;
  }
  if (cmd == "--version") {
#ifdef RAV_BLOOD
    cout << "rav 0.2.0 (Blood kernels)\n";
#else
    cout << "rav 0.2.0 (portable kernels)\n";
#endif
    return 0;
  }
  if (cmd == "frame") {
    require(argc == 5 || (argc == 10 && string(argv[5]) == "--crop-px"),
            "rav frame VIDEO FRAME OUT.png|.ppm [--crop-px X Y W H]");
    std::optional<std::array<int, 4>> roi;
    if (argc == 10) {
      std::array<int, 4> box;
      for (int i = 0; i < 4; ++i)
        box[i] = ravtrack::bounded(argv[6 + i], i < 2 ? 0 : 1, 8192);
      roi = box;
    }
    auto n = ravtrack::bounded(argv[3], 0, 999999);
    cout << ravpreview::preview(argv[2], n, argv[4], roi).dump() << '\n';
    return 0;
  }
  if (cmd == "fit-callout") {
    require(argc >= 9 && argc <= 17 && (argc - 9) % 2 == 0,
            "rav fit-callout VIDEO FRAME X Y W H OUT.vector.json [--text LINE "
            "--font FILE] [--align left|center|right] [--max-width PX]");
    std::map<std::string, std::string> opts;
    for (int i = 9; i < argc; i += 2) {
      std::string k = argv[i], v = argv[i + 1];
      require((k == "--text" || k == "--font" || k == "--align" ||
               k == "--max-width") &&
                  !v.empty() && opts.emplace(k, v).second,
              "unknown, empty or duplicated fit option");
    }
    require(opts.contains("--text") == opts.contains("--font"),
            "supply both exact text and font");
    require(opts.contains("--text") ||
                (!opts.contains("--align") && !opts.contains("--max-width")),
            "alignment/width require known text and font");
    auto align = opts.contains("--align") ? opts.at("--align") : "left";
    require(align == "left" || align == "center" || align == "right",
            "text alignment must be left, center or right");
    double width = 0;
    if (opts.contains("--max-width")) {
      auto v = opts.at("--max-width");
      size_t used = 0;
      width = std::stod(v, &used);
      require(used == v.size() && std::isfinite(width) && width > 0 &&
                  width <= 32768,
              "invalid text max-width");
    }
    auto out = ravio::from(argv[8]);
    require(ravio::to(out.filename()).ends_with(".vector.json") &&
                !filesystem::exists(out),
            "choose a new .vector.json output; font path is relative to its "
            "directory");
    std::array<int, 4> roi;
    for (int i = 0; i < 4; i++)
      roi[i] = ravtrack::bounded(argv[4 + i], i < 2 ? 0 : 1, 8192);
    auto fit =
        ravcallout::fit(argv[2], ravtrack::bounded(argv[3], 0, 999999), roi,
                        std::filesystem::absolute(out).parent_path(),
                        opts["--text"], opts["--font"], align, width);
    if (!fit.asset.is_null())
      write_new_json(argv[8], fit.asset);
    cout << fit.evidence.dump() << '\n';
    return fit.asset.is_null() ? 3 : 0;
  }
  if (cmd == "inspect") {
    require(argc == 4 || argc == 5,
            "rav inspect VIDEO REPORT.json [CONTACT_DIR]");
    require(!filesystem::exists(ravio::from(argv[3])), "output exists");
    write_new_json(argv[3],
                   ravinspect::inspect_file(argv[2], argc == 5 ? argv[4] : ""));
    return 0;
  }
  if (cmd == "swatch") {
    require(argc == 8, "rav swatch VIDEO FRAME X Y W H");
    int n = ravtrack::bounded(argv[3], 0, 999999);
    std::array<double, 4> b;
    for (int i = 0; i < 4; i++) {
      std::string s(argv[i + 4]);
      size_t used = 0;
      b[i] = std::stod(s, &used);
      require(used == s.size() && std::isfinite(b[i]),
              "invalid normalized swatch coordinate");
    }
    cout << ravswatch::measure(argv[2], n, b).dump() << '\n';
    return 0;
  }
  if (cmd == "follow") {
    require(argc == 9, "rav follow REF TRACK.json FRAME X Y W H");
    require(!filesystem::exists(ravio::from(argv[3])), "output exists");
    int seed = ravtrack::bounded(argv[4], 0, 999999);
    std::array<double, 4> b{};
    for (int i = 0; i < 4; i++) {
      std::string arg(argv[i + 5]);
      size_t consumed = 0;
      b[i] = std::stod(arg, &consumed);
      require(consumed == arg.size() && std::isfinite(b[i]),
              "invalid seed coordinate");
    }
    auto track = ravfollow::follow_file(argv[2], seed, b);
    write_new_json(argv[3], track);
    cout << track.at("summary").dump() << std::endl;
    return 0;
  }
  if (cmd == "track") {
    bool dense = argc > 2 && std::string(argv[argc - 1]) == "--dense";
    int narg = argc - int(dense);
    require(narg == 7 || narg == 8,
            "rav track REF TRACK.json Y U V [TOLERANCE] [--dense]");
    require(!filesystem::exists(ravio::from(argv[3])), "output exists");
    Color c{};
    for (int i = 0; i < 3; i++)
      c[i] = ravtrack::bounded(argv[4 + i], 0, 255);
    auto t = narg == 8 ? ravtrack::bounded(argv[7], 0, 64) : 14;
    Media m;
    m.open(argv[2]);
    ravtrack::Tracker tracker(m.dec->width, m.dec->height, c, t, dense);
    m.run([&](AVFrame *f, int n) { tracker.push(f, n); });
    auto j = tracker.finish(m.count, av_q2d(m.fps));
    write_new_json(argv[3], j);
    cout << j.at("summary").dump() << '\n';
    return 0;
  }
  if (cmd == "simplify") {
    require(argc == 5 || argc == 6,
            "rav simplify TRACK.json OUT.json ERROR_PX [OPACITY_ERROR]");
    auto num = [](const char *s) {
      std::string a(s);
      size_t consumed = 0;
      double n = std::stod(a, &consumed);
      require(consumed == a.size() && std::isfinite(n), "invalid tolerance");
      return n;
    };
    require(!filesystem::exists(ravio::from(argv[3])), "output exists");
    Json j = Json::parse(ifstream(ravio::from(argv[2])));
    auto out = ravsimplify::simplify_track(j, num(argv[4]),
                                           argc == 6 ? num(argv[5]) : .01);
    write_new_json(argv[3], out);
    cout << Json{{"frames", out.at("frames")},
                 {"segments", out.at("segments").size()},
                 {"output", argv[3]}}
                .dump()
         << '\n';
    return 0;
  }
  if (cmd == "validate") {
    require(argc == 3, "rav validate TRACK.json");
    auto spec = Json::parse(ifstream(ravio::from(argv[2])));
    if (spec.value("schema", std::string()) == "raven.edit/v1") {
      auto p = ravcompose::plan(argv[2]);
      cout << Json{{"valid", true},
                   {"scope", "plan shape and project-relative asset paths; "
                             "media compatibility is checked at compose"},
                   {"clips", p.clips.size()},
                   {"layers", p.layers.size()},
                   {"frames", p.frames}}
                  .dump()
           << '\n';
      return 0;
    }
    auto p = ravtrack::parse(spec);
    cout << Json{{"valid", true},
                 {"frames", p.frames},
                 {"segments", p.seg.size()}}
                .dump()
         << '\n';
    return 0;
  }
  if (cmd == "compose") {
    auto opts = export_flags(argc, argv, 4, true, false);
    auto p = ravcompose::plan(argv[2]);
    require(!opts.linear_audio || p.source_audio,
            "--linear-audio requires audio:source");
    auto stats =
        ravcompose::render(p, argv[3], !opts.linear, opts.faststart,
                           opts.profile, !opts.linear_audio, opts.preview);
    Json report{{"schema", "raven.compose.stats/v1"},
                {"frames", p.frames},
                {"clips", p.clips.size()},
                {"decoded_frames", stats.decoded},
                {"indexed_packets", stats.indexed_packets},
                {"indexed_runs", stats.indexed_runs},
                {"index_cache_hits", stats.index_hits},
                {"transition_frames", stats.transition_frames},
                {"sequential_runs", stats.sequential_runs},
                {"seek_fallbacks", stats.seek_fallbacks}};
    report["video_encode"] = {
        {"mode", opts.preview ? "preview" : "standard"},
        {"x264_preset", opts.preview ? "ultrafast" : "veryfast"},
        {"crf", opts.preview ? 32 : 18},
        {"intended_use",
         opts.preview ? "draft timing/layout; not final text or fidelity QC"
                      : "standard export"}};
    if (p.source_audio)
      report["audio"] = {
          {"mode", "source"},
          {"codec", "aac"},
          {"sample_rate", stats.audio_rate},
          {"channels", stats.audio_channels},
          {"samples_per_channel", stats.audio_samples},
          {"decoded_aac_blocks", stats.audio_decoded_blocks},
          {"cached_pcm_bytes", stats.audio_cache_bytes},
          {"cached_sources", stats.audio_cache_files},
          {"window_cache_hits", stats.audio_cache_hits},
          {"over_budget_streamed_sources", stats.audio_cache_skipped},
          {"overlap", "linear PCM sample-grid crossfade"}};
    if (opts.profile) {
#ifdef RAV_BLOOD
      std::string backend = "blood";
#else
      std::string backend = "portable";
#endif
      report["profile"] = {
          {"schema", "raven.compose.profile/v1"},
          {"unit", "nanoseconds (wall clock, not CPU time)"},
          {"total_ns", stats.total_ns},
          {"open_and_index_ns", stats.open_index_ns},
          {"read_decode_ns", stats.decode_ns},
          {"apply_layers_ns", stats.layer_ns},
          {"source_audio_decode_mix_encode_ns", stats.audio_ns},
          {"mix_transitions_ns", stats.transition_ns},
          {"submit_encode_and_mux_ns", stats.encode_ns},
          {"dissolve_kernel",
           {{"backend", backend},
            {"plane_calls", stats.dissolve_planes},
            {"plane_samples", stats.dissolve_samples},
            {"ns", stats.dissolve_ns}}},
          {"scope", "Dissolve kernel time is already included in "
                    "mix_transitions_ns. Encoder/decoder workers may overlap. "
                    "Setup and miscellaneous time is not itemized. A seek "
                    "fallback profiles only the successful pass."}};
    }
    cout << report.dump() << '\n';
    return 0;
  }
  if (cmd == "stamp") {
    auto opts = export_flags(argc, argv, 6, false, true);
    require(!filesystem::exists(ravio::from(argv[5])), "output exists");
    auto p = ravtrack::parse(Json::parse(ifstream(ravio::from(argv[3]))));
    NewOutput result(argv[5]);
    {
      Media m;
      m.open(argv[2]);
      require(abs(av_q2d(m.fps) - p.fps) < .0001, "track/target fps mismatch");
      auto asset = ravtrack::read_asset(argv[4], m.dec);
      ravresample::Cache scales;
      m.output(ravio::to(result.path()).c_str(), true, opts.faststart);
      m.run([&](AVFrame *f, int n) {
        require(n < p.frames, "target longer than track");
        ravtrack::Bounds b;
        double alpha = 0, angle = 0;
        std::array<double, 2> anchor;
        if (ravtrack::sample(p, n, b, alpha, &angle, &anchor) && alpha > 0) {
          check(av_frame_make_writable(f));
          if (std::remainder(angle, 360.) != 0.)
            ravrotate::apply(f, asset, b, alpha, angle, anchor, opts.quality);
          else if (opts.quality)
            scales.apply(f, asset, b, alpha);
          else
            ravtrack::stamp(f, asset, b, alpha);
        }
      });
      require(m.count == p.frames, "target shorter than track");
      m.close_output();
    }
    result.publish();
    cout << "frames=" << p.frames << " segments=" << p.seg.size() << '\n';
    return 0;
  }
  return -1;
}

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
static int raven_entry(int argc, char **argv) try {
  av_log_set_level(AV_LOG_ERROR);
  if (int r = motion_command(argc, argv); r >= 0)
    return r;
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
    require(!filesystem::exists(ravio::from(argv[3])), "output already exists");
    Json input = Json::parse(ifstream(ravio::from(argv[2])));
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
    write_new_json(argv[3], result);
    return 0;
  }
  // Keep the reservation alive until FFmpeg releases every output handle on
  // errors; Windows cannot unlink a partially-open output file.
  std::optional<NewOutput> result;
  Media m;
  m.open(argv[2]);
  double fps = av_q2d(m.fps);
  if (string(argv[1]) == "analyze" && argc == 4) {
    require(!filesystem::exists(ravio::from(argv[3])), "project exists");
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
    write_new_json(argv[3], j);
    cout << "wipes=" << j["wipes"].size()
         << " cuts=" << j["cut_candidates"].size() << " ";
  } else if (string(argv[1]) == "render") {
    auto opts = export_flags(argc, argv, 5, false, false);
    Json j = Json::parse(ifstream(ravio::from(argv[3])));
    require(j.at("version") == 1 &&
                abs(j.at("fps").get<double>() - fps) < .0001,
            "project/fps mismatch");
    result.emplace(argv[4]);
    m.output(ravio::to(result->path()).c_str(), true, opts.faststart);
    m.run([&](AVFrame *f, int n) { composite(j, f, n); });
    m.close_output();
    result->publish();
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

#ifdef _WIN32
int wmain(int argc, wchar_t **argv) try {
  std::vector<std::string> u;
  u.reserve(argc);
  for (int i = 0; i < argc; ++i)
    u.emplace_back(ravio::argument(argv[i]));
  std::vector<char *> a;
  a.reserve(argc + 1u);
  for (auto &s : u)
    a.push_back(s.data());
  a.push_back(nullptr);
  return raven_entry(argc, a.data());
} catch (const std::exception &e) {
  std::cerr << "rav: " << e.what() << '\n';
  return 1;
}
#else
int main(int argc, char **argv) { return raven_entry(argc, argv); }
#endif
