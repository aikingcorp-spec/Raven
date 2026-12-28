# Give an agent the local Raven editor

Raven is an executable, not a hosted model. Install it on the **machine that agent commands run on**. A binary on a laptop is not automatically visible in a remote Codex, Claude, Pi or VNBot session. The agent needs a shell/command tool, read access to authorized inputs, and write access to the project output. No API key, daemon, browser or model account is needed for Raven itself.

## 1. Build into a private directory

Tested route: Linux x86-64. From a trusted checkout, use a **new** build directory and an **unused** prefix for this revision. The following POSIX-shell example places both inside the checkout. If existing directories would be reused, choose different names; the first subshell exits without running CMake in that case.

```sh
(
  set -eu
  build="$PWD/.raven-agent-build"
  prefix="$PWD/.raven-agent-install"
  test ! -e "$build" && test ! -L "$build" || { echo "choose a fresh build directory" >&2; exit 1; }
  test ! -e "$prefix" && test ! -L "$prefix" || { echo "choose a fresh prefix" >&2; exit 1; }
  cmake -S . -B "$build" -DCMAKE_BUILD_TYPE=Release -DRAV_BLOOD=OFF
  cmake --build "$build" --config Release --parallel 2
  cmake --install "$build" --config Release --prefix "$prefix"
)
```

Dependencies: C++20 compiler, CMake ≥3.20 and a generator (e.g. Make/Ninja); nlohmann/json headers, FFmpeg development headers/libraries for **avformat, avcodec and avutil**. Encoding requires libx264 support in the FFmpeg runtime that Raven actually loads. A standalone `ffmpeg` program on PATH is neither sufficient for compiling nor required for running the native editor. On Debian-family systems the relevant dev packages are `nlohmann-json3-dev`, `libavformat-dev`, `libavcodec-dev`, `libavutil-dev`; provide these on the build machine rather than modifying a production VPS. The optional agent helper below requires Python 3.9+ standard library, no pip packages. Do not bundle FFmpeg, encoders or a Blood toolchain without reviewing their respective redistribution terms.

macOS and Windows are build targets, not guaranteed twice by a Linux run. See the workflow on the **exact revision** for tested OS/dependency versions. On Windows use the documented UCRT64 toolchain, keep its shared DLLs discoverable and use the installed `bin/rav.exe`. On macOS Homebrew prefixes may need `CMAKE_PREFIX_PATH`. If an OS build/test wasn't run, report it as unverified. Experimental Blood builds are Linux-specific; this setup doesn't download Blood and deliberately builds the portable kernels.

## 2. Prove the agent's environment can render

Run in the actual sandbox/session, not just on the host. Use the explicit executable path. Examples below assume you are still in the Raven checkout.

```sh
python3 scripts/raven_agent.py doctor --binary "$PWD/.raven-agent-install/bin/rav" --smoke
```

Exit 0 plus JSON `ok:true` means the named executable produced the reported result. The default checks the version, required commands, edit schema and built-in selftest. With `--smoke`, the helper manufactures its own eight-frame reference, follows a moving patch, inserts a new white raster both with `stamp` and with `compose`, reopens both MP4s and checks all 16 overlay placements against the known trajectory within 2 px. A third render places four translucent/opaque bands partly off-screen: two visible bands must occupy the expected bounds across eight frames, and the cropped red band must never appear. It uses a disposable directory and no external media, FFmpeg CLI or network. A green smoke proves this tiny SDR path, **not** style fidelity, client discovery or arbitrary-video compatibility. For diagnostics the helper honors an explicit `--binary`, then `RAVEN_BIN`, then `rav` on PATH. A broken explicit path is an error, not an invitation to use a different binary. The helper never edits PATH or shell profiles.

## 3. Connect one agent, or just call the binary

* **Any shell-capable agent:** give it the absolute path, a local project directory and the standalone `skills/raven/SKILL.md`. No plugins needed. Check `rav schema` for the format understood by this **binary**.
* **Agents with skill discovery (Codex, Claude Code, Pi, etc.):** choose a skills root your particular installation is configured to read. Prefer a workspace-scoped root. This command copies **only** Raven's own `SKILL.md` into its `raven/` subfolder. Identical attachments are idempotent. An existing customized skill, an unexpected file or an existing symlink is left untouched. No credentials, global config, hooks or permissions are changed.
  
  ```sh
  python3 scripts/raven_agent.py connect --skill skills/raven/SKILL.md --skills-root "/absolute/path/to/your/existing/skills-root"
  ```

  If using the installed prefix, the skill is under `share/raven/skills/raven/SKILL.md`. Start or refresh the agent session according to its own instructions; successful copying **does not prove the model discovered the skill**. Ask it to print its Raven executable path/version and then run the smoke itself. If discovery is unavailable, explicitly give the host the skill text and the executable path.

**Try this as a first task:** “Use the supplied local Raven executable. Inspect the attached reference, return actual dimensions/fps and three observed frame numbers. Use my replacement asset on a compatible target, deliver the editable plan and playable MP4, then check the rendered frame count and the overlay before/middle/after. If a boundary or motion cannot be measured reliably, show the gap.” The host must be allowed to run the command; no chat-only model can do it merely by reading a skill.

## Common failures

| Symptom | Next step |
|---|---|
| Missing `inspect`, `track` or `compose` | Check the absolute path and `--version`. A v0.1 binary is not the new build. |
| Codec library/DLL missing or no H.264 encoder | Install/rebuild against matching system FFmpeg shared libraries with libx264; check the **agent's** loader path and permissions. |
| Smoke passes, downloaded reference fails | Inspect source pixel format/rate/color metadata and unsupported audio. Normalize a disposable copy to compatible CFR YUV420P; preserve the original. |
| “asset must be a file under the project directory” | Put the target, asset and track below the plan directory, not elsewhere behind an external symlink. |
| Track exits 0 but misses the component | Check `summary.measured`, gaps and evidence. Use decoded YUV, not an RGB picker hex value. A negative result is useful; do not call it a transfer. |
| Connect refuses to replace a skill | Compare the existing file and opt in to an upgrade. Never delete someone else's customization to make a script turn green. |

For cut lists, inline keyframes, easing, clip compatibility and scope see [the editing guide](EDITING.md). Remove an installation by inspecting and removing only your chosen versioned prefix/skill; no system service needs stopping.
