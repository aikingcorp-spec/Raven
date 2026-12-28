#!/usr/bin/env python3
"""Probe a trusted Raven binary or opt a single agent directory in. No network or SDK."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

REPORT = "raven.agent/v1"
COMMANDS = ("inspect", "track", "stamp", "schema", "validate", "compose")


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def run(binary, args, cwd=None):
    cmd = [str(binary), *map(str, args)]
    proc = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, errors="replace", timeout=45)
    if proc.returncode:
        detail = (proc.stderr or proc.stdout).strip()[-600:]
        raise ValueError(f"{Path(binary).name} {args[0]} returned {proc.returncode}: {detail}")
    return proc.stdout.strip()


def trusted_binary(value):
    # Do not search PATH when a caller explicitly supplies an absent local binary.
    if value is None:
        value = os.environ.get("RAVEN_BIN")
    if value is None:
        value = shutil.which("rav")
    require(value, "No Raven executable: build it and pass --binary /absolute/path/to/rav.")
    result = Path(value).expanduser().resolve(strict=True)
    require(result.is_file() and os.access(result, os.X_OK), f"Not an executable file: {result}")
    return result


def fixture(path, mark):
    """8 original frames of YUV4MPEG in limited-range 4:2:0, not encoded sample footage."""
    w, h = 96, 64
    with path.open("xb") as f:
        f.write(b"YUV4MPEG2 W96 H64 F10:1 Ip A1:1 C420jpeg\n")
        for frame in range(8):
            f.write(b"FRAME\n")
            for dark, patch, div in ((24, 148, 1), (128, 72, 2), (128, 204, 2)):
                stride = w // div
                plane = bytearray([dark]) * (stride * h // div)
                if mark:
                    for y in range(12 // div, 28 // div):
                        x = (8 + 4 * frame) // div
                        plane[y * stride + x:y * stride + x + 20 // div] = bytes([patch]) * (20 // div)
                f.write(plane)


def smoke(binary):
    """A complete track/render/verify round-trip with no ffmpeg/ffprobe CLI on PATH."""
    with tempfile.TemporaryDirectory(prefix="Raven agent smoke ") as name:
        work = Path(name)
        fixture(work / "reference.y4m", True)
        fixture(work / "target.y4m", False)
        (work / "brand.ppm").write_bytes(b"P6\n2 2\n255\n" + bytes([255, 255, 255]) * 4)
        cmd = lambda *args: run(binary, args, work)
        read = lambda file: json.loads((work / file).read_text(encoding="utf-8"))
        cmd("inspect", "reference.y4m", "inspect.json", "contacts")
        baseline = read("inspect.json")
        require(baseline.get("frames") == 8 and baseline.get("width") == 96
                and baseline.get("height") == 64 and (work / "contacts/contact.ppm").is_file(),
                "Input inspect/contact result did not match fixture.")
        cmd("track", "reference.y4m", "track.json", 148, 72, 204, 4)
        cmd("validate", "track.json")
        track = read("track.json")
        require(track["summary"]["measured"] == 8, "Color tracker lost the synthetic reference.")
        cmd("stamp", "target.y4m", "track.json", "brand.ppm", "stamped.mp4")
        plan = {"schema": "raven.edit/v1", "fps": 10, "audio": "mute",
                "clips": [{"source": "target.y4m", "in": 0, "out": 8}],
                "layers": [{"asset": "brand.ppm", "track": "track.json"}]}
        (work / "edit.json").write_text(json.dumps(plan), encoding="utf-8")
        cmd("validate", "edit.json")
        cmd("compose", "edit.json", "composed.mp4")
        sizes = {}
        def boxes(report, expected_box):
            keys = [key for segment in report["segments"] for key in segment["keys"]]
            require([k["frame"] for k in keys] == list(range(8)), "A rendered overlay was not visible in all frames.")
            for i, key in enumerate(keys):
                box = [v * dim for v, dim in zip(key["box"], (96, 64, 96, 64))]
                require(max(abs(x-y) for x, y in zip(box, expected_box(i))) <= 2.001,
                        f"Rendered overlay position differs at frame {i}.")

        for variant in ("stamped", "composed"):
            out = variant + ".mp4"
            cmd("inspect", out, variant + "-inspect.json")
            probe = read(variant + "-inspect.json")
            require((probe["frames"], probe["width"], probe["height"]) == (8, 96, 64)
                    and probe["fps"]["num"] == 10 * probe["fps"]["den"], "Wrong output geometry or timing.")
            # Independent known trajectory, not merely equality of two generated files.
            cmd("track", out, variant + "-track.json", 235, 128, 128, 10, "--dense")
            recovered = read(variant + "-track.json")
            boxes(recovered, lambda i: (8 + 4 * i, 12, 20, 16))
            sizes[variant] = (work / out).stat().st_size

        # Four original equal-width stripes. The red stripe must be clipped
        # away (not squeezed into the image), then white, clear, half white.
        stripes = bytes([255, 0, 0, 255, 255, 255, 255, 255,
                         255, 255, 255, 0, 255, 255, 255, 128])
        (work / "stripes.pam").write_bytes(
            b"P7\nWIDTH 4\nHEIGHT 1\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n" + stripes)
        box = [-16 / 96, 16 / 64, 64 / 96, 16 / 64]
        plan["layers"] = [{"asset": "stripes.pam", "segments": [{"keys": [
            {"frame": 0, "box": box}, {"frame": 7, "box": box}]}]}]
        (work / "alpha.json").write_text(json.dumps(plan), encoding="utf-8")
        cmd("validate", "alpha.json")
        cmd("compose", "alpha.json", "alpha.mp4")
        cmd("track", "alpha.mp4", "white.json", 235, 128, 128, 7, "--dense")
        cmd("track", "alpha.mp4", "gray.json", 130, 128, 128, 7, "--dense")
        cmd("track", "alpha.mp4", "red.json", 81, 90, 240, 7, "--dense")
        boxes(read("white.json"), lambda _: (0, 16, 16, 16))
        boxes(read("gray.json"), lambda _: (32, 16, 16, 16))
        require(read("red.json")["summary"]["absent"] == 8, "Clipped-off red stripe appeared on canvas.")
        sizes["alpha"] = (work / "alpha.mp4").stat().st_size
        return {"frames_per_output": 8, "canvas": [96, 64], "fps": 10, "outputs_decoded": 3,
                "moving_overlay_checks": 16, "clipped_alpha_box_checks": 16,
                "offscreen_color_absence_checks": 8, "tolerance_px": 2, "output_bytes": sizes}


def diagnose(args):
    exe = trusted_binary(args.binary)
    version = run(exe, ["--version"])
    require(version.startswith("rav "), "Unexpected --version output; wrong executable.")
    help_lines = [s.strip().split() for s in run(exe, ["--help"]).splitlines()]
    written = {parts[1] for parts in help_lines if len(parts) >= 2 and parts[0] == "rav"}
    missing = set(COMMANDS) - written
    require(not missing, "Missing commands: " + ", ".join(sorted(missing)))
    schema = json.loads(run(exe, ["schema"]))
    require(schema["properties"]["schema"]["const"] == "raven.edit/v1", "Unknown plan schema.")
    run(exe, ["selftest"])
    info = {"binary": str(exe), "version": version, "edit_schema": "raven.edit/v1",
            "commands": list(COMMANDS), "detector_selftest": "passed",
            "media_smoke": smoke(exe) if args.smoke else "not_run"}
    return info


def connect(args):
    src = Path(args.skill).expanduser().resolve(strict=True)
    require(src.is_file() and src.name == "SKILL.md", "--skill must identify a Raven SKILL.md file.")
    data = src.read_bytes()
    require(data.startswith(b"---\nname: raven\n") or data.startswith(b"---\r\nname: raven\r\n"),
            "Not the expected Raven skill frontmatter.")
    root = Path(args.skills_root).expanduser().resolve(strict=True)
    require(root.is_dir(), "--skills-root must already exist and be the intended agent skills directory.")
    target = root / "raven"
    require(not target.is_symlink(), "Refusing an existing symlink at the skill destination.")
    dest = target / "SKILL.md"
    digest = hashlib.sha256(data).hexdigest()
    if target.exists():
        require(target.is_dir() and dest.is_file() and not dest.is_symlink()
                and dest.read_bytes() == data and set(target.iterdir()) == {dest},
                "Existing Raven skill differs or contains extra files. Left untouched; inspect before replacing.")
        state = "already_connected"
    else:
        target.mkdir()  # refuse concurrent, unrelated ownership
        with dest.open("xb") as f:
            f.write(data)
        state = "connected"
    return {"state": state, "file": str(dest), "sha256": digest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    doctor = modes.add_parser("doctor", help="Check this installation; does not contact a model or agent.")
    doctor.add_argument("--binary", help="Explicit executable path. Else RAVEN_BIN, then rav on PATH.")
    doctor.add_argument("--smoke", action="store_true", help="Render and decode three synthetic clips, including clipped alpha.")
    att = modes.add_parser("connect", help="Copy one standalone skill into an explicit existing skills root.")
    att.add_argument("--skill", required=True, help="Path to Raven's trusted SKILL.md.")
    att.add_argument("--skills-root", required=True, help="Existing skills parent, e.g. a project skill directory.")
    args = parser.parse_args()
    try:
        result = diagnose(args) if args.mode == "doctor" else connect(args)
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
        print(json.dumps({"schema": REPORT, "ok": False, "mode": args.mode, "error": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps({"schema": REPORT, "ok": True, "mode": args.mode, **result}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
