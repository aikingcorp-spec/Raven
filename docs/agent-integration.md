# Give an agent the local Raven editor

Raven is an executable, not a hosted model. Install it on the **machine that agent commands run on**. A binary on a laptop is not automatically visible in a remote Codex, Claude, Pi or VNBot session. The agent needs a shell/command tool, read access to authorized inputs, and write access to the project output. No API key, daemon, browser or model account is needed for Raven itself.

## 1. Build into a private directory

Tested route: Linux x86-64. Start with a trusted checkout of the exact revision and its separately installed build dependencies. Do this on a development machine, **not a busy VPS that serves customers**. If you already have a verified binary, skip this section.

```sh
python3 scripts/raven_agent.py install --source . --build-dir .raven-agent-build --prefix .raven-agent-install
```

This standard-library helper builds the portable kernels with CMake, installs into a new local prefix and runs the full render smoke. It does not install packages, change global settings, download third-party code, or configure any model. Both named directories must be unused and have existing parents. A successful run returns JSON with the binary/skill/helper paths, binary SHA-256, executable size and smoke evidence. Set `--cmake /absolute/path/to/cmake` for a separately installed CMake; use `CMAKE_PREFIX_PATH` or your platform's documented environment for matching dependency locations. Build concurrency defaults to 2 (`--jobs 1` through `--jobs 4`); a separate build machine is preferred. An interrupted/failed build leaves the selected directories for inspection; use fresh paths after fixing the actual error.

**Manual fallback (no Python required for building):**

```sh
(
  set -eu
  build="$PWD/.raven-agent-build"
  prefix="$PWD/.raven-agent-install"
  test ! -e "$build" && test ! -L "$build" || { echo "choose a fresh build directory" >&2; exit 1; }
  test ! -e "$prefix" && test ! -L "$prefix" || { echo "choose a fresh prefix" >&2; exit 1; }
  cmake -S . -B "$build" -DCMAKE_BUILD_TYPE=Release -DRAV_BLOOD=OFF -DCMAKE_INSTALL_PREFIX="$prefix"
  cmake --build "$build" --config Release --parallel 2
  cmake --install "$build" --config Release --prefix "$prefix"
)
```

Dependencies: C++20 compiler, CMake ≥3.20 and a generator (e.g. Make/Ninja); nlohmann/json headers, FFmpeg development headers/libraries for **avformat, avcodec and avutil**. Encoding requires libx264 support in the FFmpeg runtime that Raven actually loads. A standalone `ffmpeg` program on PATH is neither sufficient for compiling nor required for running the native editor. On Debian-family systems the relevant dev packages are `nlohmann-json3-dev`, `libavformat-dev`, `libavcodec-dev`, `libavutil-dev`; provide these on the build machine rather than modifying a production VPS. The optional agent helper below requires Python 3.9+ standard library, no pip packages. Do not bundle FFmpeg, encoders or a Blood toolchain without reviewing their respective redistribution terms.

macOS and Windows are build targets: a Linux run does not establish either native platform. See the workflow on the **exact revision** for tested OS/dependency versions. On Windows use the documented UCRT64 toolchain, keep its shared DLLs discoverable and use the installed `bin/rav.exe`. On macOS Homebrew prefixes may need `CMAKE_PREFIX_PATH`. If an OS build/test wasn't run, report it as unverified. Experimental Blood builds are Linux-specific; this setup doesn't download Blood and deliberately builds the portable kernels.

## 2. Prove the agent's environment can render

Run in the actual sandbox/session, not just on the host. Use the explicit executable path. Examples below assume you are still in the Raven checkout.

```sh
python3 scripts/raven_agent.py doctor --binary "$PWD/.raven-agent-install/bin/rav" --smoke
```

Exit 0 plus JSON `ok:true` means the named executable produced the reported result. The default checks the version, required commands, edit schema and built-in selftest. With `--smoke`, the helper manufactures its own eight-frame reference, follows a moving patch, inserts a new white raster both with `stamp` and with `compose`, reopens both MP4s and checks all 16 overlay placements against the known trajectory within 2 px. A third render places four translucent/opaque bands partly off-screen: two visible bands must occupy the expected bounds across eight frames, and the cropped red band must never appear. It uses a disposable directory and no external media, FFmpeg CLI or network. When the binary advertises `swatch`, the smoke also checks the exact known interior color and warns on a mixed boundary. A green smoke proves this tiny SDR path, **not** style fidelity, client discovery or arbitrary-video compatibility. The returned binary hash lets a report distinguish installed executables even if several have the same version string; command names come from that executable's help, not a hardcoded marketing list. The listed commands are discoverable, not each individually exercised by the smoke. For diagnostics the helper honors an explicit `--binary`, then `RAVEN_BIN`, then `rav` on PATH. A broken explicit path is an error, not an invitation to use a different binary. The helper never edits PATH or shell profiles.

## 3. Connect one agent, or just call the binary

* **Any shell-capable agent:** give it the absolute path, a local project directory and the standalone `skills/raven/SKILL.md`. No plugins needed. Check `rav schema` for the format understood by this **binary**.
* **Agents with skill discovery (Codex, Claude Code, Pi, etc.):** choose a skills root your particular installation is configured to read. Prefer a workspace-scoped root. This command copies **only** Raven's own `SKILL.md` into its `raven/` subfolder. Identical attachments are idempotent. An existing customized skill, an unexpected file or an existing symlink is left untouched. No credentials, global config, hooks or permissions are changed.

  ```sh
  python3 scripts/raven_agent.py connect --skill skills/raven/SKILL.md --skills-root "/absolute/path/to/your/existing/skills-root"
  ```

  If using the installed prefix, the skill is under `share/raven/skills/raven/SKILL.md`. Start or refresh the agent session according to its own instructions; successful copying **does not prove the model discovered the skill**. Ask it to print its Raven executable path/version and then run the smoke itself. If discovery is unavailable, explicitly give the host the skill text and the executable path.

**Try this as a first task:** “Use the supplied local Raven executable. Inspect the attached reference, return actual dimensions/fps and three observed frame numbers. Use my replacement asset on a compatible target, deliver the editable plan and playable MP4, then check the rendered frame count and the overlay before/middle/after. If a boundary or motion cannot be measured reliably, show the gap.” The host must be allowed to run the command; no chat-only model can do it merely by reading a skill.

### What a real downstream agent proof looked like

A freshly built Linux prefix and a copied skill were provided to an independent Sol 6.2 Low consumer without giving it source or fixture-generation code. A 48-frame original synthetic input contained a moving colored block and a seven-frame occlusion. The task was to insert a supplied transparent three-bar raster on a separate target without overwriting a previous deliverable.

* It read its installed skill, checked CLI capabilities, measured a decoded YUV swatch, tracked the patch, authored a plan, validated and rendered a new MP4.
* An independent decoded-pixel scorer checked every frame: 48 frames at 128×80, 24 fps, no audio; all 41 visible shape masks matched (IoU 1.0), all seven gap frames had zero stray bright pixels, and every supplied input hash was unchanged.
* This establishes use of the copied instructions and local CLI by that one consumer **with explicit invocation**, not auto-discovery in Codex/Claude/Pi/VNBot or general model quality. The agent also had FFmpeg for selecting the swatch and checking its work. The media was a controlled synthetic clip, not a complex commercial design.


## Native swatch and track (no raw-video conversion needed)

First inspect the reference and identify the component on a specific frame. For a small interior within that component, e.g. frame 24 and normalized left/top 0.25/0.15 with width/height 0.06/0.04:

```sh
rav swatch reference.mp4 24 0.25 0.15 0.06 0.04
```

Read `median_yuv` as three integer arguments for `rav track`. It uses decoded frame bytes, not a screen color or RGB conversion. The ROI must be fully visible; `roi_pixels` reports its rounded half-open rectangle. `samples` never exceeds 4096; for a large region it is a regular-grid approximation, not exhaustive. P10, P90, MAD and joint near-median fraction expose noisy/mixed regions. A high fraction is **not** calibrated tracker confidence; `mixed_roi=true` is a prompt to sample a cleaner region or use appearance tracking. Source color metadata is reported without conversion. Strict native swatch/track expect even fixed-format CFR YUV420P; a broad inspector pass (or full-range `yuvj420p`) is not enough. Sampling stops at the chosen frame, so early success cannot verify the rest of a VFR clip.

For a measured dense track, `rav simplify motion.json sparse.json 0.75 0.01` (if available) bounds geometric difference from the input at integer-frame times, preserving gaps; a tiny positional change can still move a crisp raster edge. `rav compose` uses nearest-neighbor sampling by default. If the current schema lists `"sampling":"quality"`, opt individual layers in for smoother scaled artwork; similarly `rav stamp ... --quality` if advertised by help. Compare actual frames. Don't represent these as source-motion accuracy or guaranteed aesthetics.


## Common failures

| Symptom | Next step |
|---|---|
| Installer says CMake or a dependency is missing | Supply CMake 3.20+, C++20 compiler, FFmpeg dev headers/shared libraries and nlohmann/json in the build environment. A media CLI alone is insufficient. |
| Missing `inspect`, `track` or `compose` | Check the absolute path and `--version`. A v0.1 binary is not the new build. |
| Codec library/DLL missing or no H.264 encoder | Install/rebuild against matching system FFmpeg shared libraries with libx264; check the **agent's** loader path and permissions. |
| Smoke passes, downloaded reference fails | Inspect source pixel format/rate/color metadata and unsupported audio. Normalize a disposable copy to compatible CFR YUV420P; preserve the original. |
| “asset must be a file under the project directory” | Put the target, asset and track below the plan directory, not elsewhere behind an external symlink. |
| Track exits 0 but misses component | Check `summary.measured` and evidence. Use `rav swatch ref.mp4 FRAME X Y W H` if this build advertises it: frame is zero-based and box normalized to coded pixels. Sample a uniform interior; mixed regions may produce a non-existent median tuple. Use `follow` for distinctive textured cards. |
| Connect refuses to replace a skill | Compare the existing file and opt in to an upgrade. Never delete someone else's customization to make a script turn green. |

For cut lists, inline keyframes, easing, clip compatibility and scope see [the editing guide](EDITING.md). Remove an installation by inspecting and removing only your chosen versioned prefix/skill; no system service needs stopping.
