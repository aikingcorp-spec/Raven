#!/usr/bin/env python3
"""Build local Raven, probe its executable, or opt a single skills directory in. No SDK or downloads."""
import argparse
import hashlib
import json
import os
import platform
import re
from pathlib import Path
import shutil
import subprocess
import stat
import struct
import zlib
import sys
import tempfile
import time

REPORT = "raven.agent/v1"
COMMANDS = ("inspect", "track", "stamp", "schema", "validate", "compose")


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def exit_detail(code, detail):
    """Translate common loader failures without guessing missing library names."""
    windows = {0xc0000135:"Windows loader could not find a required DLL.",
               0xc000007b:"Windows loader rejected a DLL/executable (often a mismatched architecture).",
               0xc0000142:"Windows loader could not initialize a required DLL."}
    if code & 0xffffffff in windows:
        note=windows[code & 0xffffffff]+" Use matching compiler/FFmpeg runtime DLLs on this agent's actual loader PATH."
    elif any(item in detail.lower() for item in ("error while loading shared libraries","library not loaded","dyld[")):
        note="Native runtime library loading failed; match the FFmpeg (including optional libswscale)/font shared libraries to this binary."
    elif "libswscale" in detail.lower() or "RAV_SWSCALE" in detail:
        note="Optional native normalization requires matching FFmpeg libswscale development headers/library plus FFV1 encoder."
    elif "JSON_INCLUDE" in detail:
        note="CMake could not find nlohmann/json development headers; install or point CMake at the existing header package."
    elif any(k in detail for k in ("avcodec_LIBRARY","avformat_LIBRARY","avutil_LIBRARY","avcodec_INCLUDE","avformat_INCLUDE","avutil_INCLUDE")):
        note="CMake needs FFmpeg development headers and matching avcodec/avformat/avutil libraries, not just a media CLI."
    else:
        note=""
    return "\n".join(x for x in (note,detail) if x) or "No diagnostic text was returned; verify this executable and runtime."

def run(binary, args, cwd=None, timeout=45, env=None):
    cmd = [str(binary), *map(str, args)]
    proc = subprocess.run(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, errors="replace", timeout=timeout)
    if proc.returncode:
        detail = "\n".join(x for x in (proc.stdout.strip()[-1000:], proc.stderr.strip()[-1600:]) if x)
        raise ValueError(f"{Path(binary).name} {args[0]} returned {proc.returncode}: {exit_detail(proc.returncode,detail)}")
    return proc.stdout.strip()


def mp4_atoms(path):
    # Top-level atom lengths, not naive searches inside compressed packets.
    with path.open("rb") as f:
        f.seek(0,2); end=f.tell(); f.seek(0)
        kinds=[]
        while f.tell()<end:
            at=f.tell()
            header=f.read(8)
            require(len(header)==8,"Truncated MP4 top-level atom.")
            size,kind=struct.unpack(">I4s",header)
            head=8
            if size==1:
                extra=f.read(8); require(len(extra)==8,"Truncated extended MP4 atom size.")
                size=struct.unpack(">Q",extra)[0];head=16
            elif size==0:size=end-at
            require(head<=size<=end-at,"Invalid MP4 atom bounds.")
            kinds.append(kind)
            f.seek(at+size)
    return kinds

def sha_file(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(1024*1024), b""):
            h.update(b)
    return h.hexdigest()


def trusted_binary(value):
    # Do not search PATH when a caller explicitly supplies an absent local binary.
    if value is None:
        value = os.environ.get("RAVEN_BIN")
    if value is None:
        value = shutil.which("rav")
    require(value, "No Raven executable: build it and pass --binary /absolute/path/to/rav.")
    try:
        result=Path(value).expanduser().resolve(strict=True)
    except FileNotFoundError as exc:
        raise ValueError(f"Raven executable path not found: {value}. Use the actual binary path from a verified installation receipt.") from exc
    require(result.is_file() and os.access(result, os.X_OK), f"Not an executable file: {result}")
    return result


def fixture(path, mark, base_y=24, chroma="420jpeg"):
    """8 original frames of YUV4MPEG in limited-range 4:2:0, not encoded sample footage."""
    w, h = 96, 64
    with path.open("xb") as f:
        f.write(("YUV4MPEG2 W96 H64 F10:1 Ip A1:1 C"+chroma+"\n").encode("ascii"))
        for frame in range(8):
            f.write(b"FRAME\n")
            for dark, patch, div in ((base_y, 148, 1), (128, 72, 2), (128, 204, 2)):
                stride = w // div
                plane = bytearray([dark]) * (stride * h // div)
                if mark:
                    for y in range(12 // div, 28 // div):
                        x = (8 + 4 * frame) // div
                        plane[y * stride + x:y * stride + x + 20 // div] = bytes([patch]) * (20 // div)
                f.write(plane)


def smoke(binary, commands, capabilities, has_transition, has_crop, has_restore):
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
        preview_status = "not_advertised"
        if "frame" in commands:
            preview = json.loads(cmd("frame", "reference.y4m", 3, "preview.ppm"))
            require(preview["frame"] == 3 and abs(preview["time_s"] - .3) <= 1e-6
                    and preview["preview_size"] == [96, 64], "Frame preview did not select the known ordinal/time.")
            w,h,rgb,_ = ppm_rgb(work / "preview.ppm")
            require((w,h)==(96,64), "Frame PPM dimensions differ from reported dimensions.")
            sample = lambda x,y: list(rgb[(y*w+x)*3:(y*w+x)*3+3])
            fg,bg = sample(29,20), sample(0,0)
            require(fg[0] > fg[2] + 70 and max(bg)-min(bg) <= 3 and sum(fg)>sum(bg)+100,
                    "Preview lost the original colored patch or background.")
            preview_status = {"frame":3,"time_s":preview["time_s"],"ppm_rgb_checked":True}
            try:
                meta = json.loads(cmd("frame", "reference.y4m", 3, "preview.png"))
            except ValueError as exc:
                if "lacks the PNG encoder" not in str(exc):
                    raise
                preview_status["native_png"] = "encoder_unavailable"
                converted = to_png(argparse.Namespace(input=work/"preview.ppm",output=work/"portable.png"))
                preview_status["fallback_png_bytes"] = (work/"portable.png").stat().st_size
                require((converted["width"],converted["height"])==(w,h), "Portable PNG conversion lost dimensions.")
            else:
                data = (work/"preview.png").read_bytes()
                require(data[:8]==b"\x89PNG\r\n\x1a\n" and data[12:16]==b"IHDR"
                        and tuple(struct.unpack(">II",data[16:24]))==(w,h)
                        and meta["pts"]==preview["pts"], "Native PNG did not match expected frame metadata.")
                preview_status["native_png"] = "header_and_frame_metadata_verified"
                preview_status["native_png_bytes"] = len(data)
            if has_crop:
                crop_report=json.loads(cmd("frame","reference.y4m",3,"crop.ppm","--crop-px",21,13,11,9))
                cw,ch,cropped,_=ppm_rgb(work/"crop.ppm")
                exact=b"".join(rgb[(yy*w+21)*3:(yy*w+32)*3] for yy in range(13,22))
                require((cw,ch)==(11,9) and crop_report["source_crop_px"]==[21,13,11,9]
                        and bytes(cropped)==exact,"Native crop did not preserve the selected coded-pixel preview.")
                preview_status["crop_exact_rgb"]={"source_crop_px":[21,13,11,9],"samples":11*9*3}
        swatch = "not_advertised"
        if "swatch" in commands:
            color = json.loads(cmd("swatch", "reference.y4m", 3, 24/96, 16/64, 8/96, 8/64))
            require(color["median_yuv"] == [148, 72, 204] and color["samples"] == 64
                    and not color["mixed_roi"] and color["near_median_fraction"] == 1,
                    "Swatch did not recover the known interior decoded patch.")
            mixed = json.loads(cmd("swatch", "reference.y4m", 3, 16/96, 12/64, 8/96, 16/64))
            require(mixed["mixed_roi"] and mixed["near_median_fraction"] <= .5,
                    "Swatch failed to warn on a mixed patch boundary.")
            swatch = {"uniform_yuv": color["median_yuv"],
                      "uniform_fraction": color["near_median_fraction"],
                      "mixed_fraction": mixed["near_median_fraction"]}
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
        def boxes(report, expected_box, frames=8):
            keys = [key for segment in report["segments"] for key in segment["keys"]]
            require([k["frame"] for k in keys] == list(range(frames)), "A measured component was not visible in all expected frames.")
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

        normalized="not_available" if "prepare_media" in capabilities else "not_advertised"
        if capabilities.get("prepare_media") is True:
            base_opts=["--width","96","--height","64","--fps","20/1","--fit","contain"]
            # Left-sited synthetic fixture enters the exact plane path. Center-sited
            # YUV may require a real chroma/color transform, so its old code values
            # are not a valid independent oracle for this tiny cadence test.
            fixture(work/"normalization-input.y4m",True,chroma="420mpeg2")
            evidence=json.loads(cmd("prepare-media","normalization-input.y4m","normalized.mkv",
                                    *base_opts,"--mute","--assume-bt709"))
            output=evidence["output"]
            require(evidence["schema"]=="raven.prepare/v1" and output["frames"]==16
                    and output["fps"]==[20,1] and output["audio"]=="mute"
                    and evidence["transform"]["exact_plane_copy"] is True,
                    "Native preparation did not emit the expected muted normalization clock.")
            expected_runs=[(i,2*i,2*i+2) for i in range(8)]
            require([(k["source_frame"],k["out_start"],k["out_end"]) for k in evidence["mapping"]]==expected_runs,
                    "Native normalization mapping did not retain each displayed source frame for two output frames.")
            cmd("inspect","normalized.mkv","normalized-inspect.json")
            actual=read("normalized-inspect.json")
            require((actual["frames"],actual["width"],actual["height"])==(16,96,64),
                    "Normalized media did not reopen in the native inspector.")
            cmd("track","normalized.mkv","normalized-track.json",148,72,204,4,"--dense")
            boxes(read("normalized-track.json"),lambda i:(8+4*(i//2),12,20,16),16)
            for label,flags in [("unapproved-audio",["--assume-bt709"]),
                                ("unapproved-color",["--mute"])]:
                path=label+".mkv"
                failed=subprocess.run([str(binary),"prepare-media","normalization-input.y4m",path,*base_opts,*flags],
                                      cwd=work,capture_output=True,text=True,timeout=45)
                require(failed.returncode!=0 and not (work/path).exists(),
                        "Prepare-media must refuse missing explicit mute or unknown-color assumption.")
            normalized={"frames":16,"mapping_runs":8,"native_trajectory_checks":16,
                        "mute_and_color_assumption_refusals":True,"exact_plane_copy":True,
                        "scope":"Known unchanged-size YUV fixture and timing; not arbitrary RGB/HDR color-conversion validation."}
            sizes["normalized"]=(work/"normalized.mkv").stat().st_size

        # Four original equal-width stripes. The red stripe must be clipped
        # away (not squeezed into the image), then white, clear, half white.
        stripes = bytes([255, 0, 0, 255, 255, 255, 255, 255,
                         255, 255, 255, 0, 255, 255, 255, 128])
        (work / "stripes.pam").write_bytes(
            b"P7\nWIDTH 4\nHEIGHT 1\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n" + stripes)
        box = [-16 / 96, 16 / 64, 64 / 96, 16 / 64]
        plan["layers"] = [{"asset": "stripes.pam", "segments": [{"keys": [
            {"frame": 0, "box": box}, {"frame": 7, "box": box}]}]}]
        def alpha_asset(asset, name):
            plan["layers"][0]["asset"] = asset
            (work / (name+".json")).write_text(json.dumps(plan), encoding="utf-8")
            cmd("validate", name+".json")
            out = name+".mp4"
            cmd("compose", name+".json", out)
            cmd("track", out, name+"-white.json",235,128,128,7,"--dense")
            cmd("track", out, name+"-gray.json",130,128,128,7,"--dense")
            cmd("track", out, name+"-red.json",81,90,240,7,"--dense")
            boxes(read(name+"-white.json"),lambda _:(0,16,16,16))
            boxes(read(name+"-gray.json"),lambda _:(32,16,16,16))
            require(read(name+"-red.json")["summary"]["absent"]==8, f"{name}: clipped-off red stripe appeared.")
            sizes[name] = (work / out).stat().st_size

        alpha_asset("stripes.pam","alpha")
        optional_artwork = {}
        if capabilities.get("png_still") is True:
            # Original RGBA pixels, no supplied artwork or PNG dependencies.
            (work/"stripes.png").write_bytes(encode_png(4,1,stripes,4))
            alpha_asset("stripes.png","alpha-png")
            optional_artwork["png_still"]="decoded_overlay_boxes_verified"
        if capabilities.get("vector_shapes") is True and "vector" in commands:
            shapes=[{"type":"rect","x":i,"y":0,"width":1,"height":1,"fill":list(stripes[i*4:i*4+4])}
                    for i in range(4)]
            spec={"schema":"raven.vector/v1","width":4,"height":1,"shapes":shapes}
            (work/"stripes.vector.json").write_text(json.dumps(spec),encoding="utf-8")
            cmd("vector","stripes.vector.json","vector.pam")
            actual=(work/"vector.pam").read_bytes().split(b"ENDHDR\n",1)[1]
            expected=stripes[:8]+bytes(4)+stripes[12:]
            require(actual==expected,"Vector shape raster differed from the known RGBA stripe pattern.")
            alpha_asset("stripes.vector.json","alpha-vector")
            optional_artwork["vector_shapes"]="exact_raster_and_direct_edl_overlay_verified"
            optional_artwork["vector_text"]="not_run_requires_authorized_font" if capabilities.get("vector_text") else "not_available"

        callout = "not_advertised"
        if "fit-callout" in commands:
            fit=json.loads(cmd("fit-callout","reference.y4m",3,14,6,34,28,"observed.vector.json"))
            require(fit["status"]=="fit" and fit["box_px"]==[6,6,20,16] and fit["radius_px"]==0,
                    "Native callout fit did not recover the known simple panel.")
            cmd("vector","observed.vector.json","observed.pam")
            pam=(work/"observed.pam").read_bytes().split(b"ENDHDR\n",1)[1]
            require(len(pam)==34*28*4 and sum(a>0 for a in pam[3::4])==20*16,
                    "Fitted native callout raster lost the known rectangle.")
            attempt=subprocess.run([str(binary),"fit-callout","reference.y4m","3","0","0","16","14",
                                    "unfitted.vector.json"],cwd=work,capture_output=True,text=True,timeout=45)
            require(attempt.returncode==3 and json.loads(attempt.stdout).get("status")=="abstained"
                    and not (work/"unfitted.vector.json").exists(),
                    "Native callout fitting must abstain on a uniform ROI with no panel.")
            callout={"box_px":fit["box_px"],"radius_px":fit["radius_px"],
                     "uniform_roi_abstained":True,"mode":"shape_only_no_text_identification"}

        restored = "not_advertised"
        if has_restore:
            fixed=lambda b:[{"keys":[{"frame":0,"box":b},{"frame":7,"box":b}]}]
            restore_plan={"schema":"raven.edit/v1","fps":10,"audio":"mute",
                "clips":[{"source":"target.y4m","in":0,"out":8}],
                "layers":[{"asset":"brand.ppm","segments":fixed([0,0,1,1])},
                          {"restore":"plate","matte":"stripes.pam",
                           "segments":fixed([24/96,16/64,48/96,16/64])}]}
            (work/"restore.json").write_text(json.dumps(restore_plan),encoding="utf-8")
            cmd("validate","restore.json")
            cmd("compose","restore.json","restore.mp4")
            cmd("inspect","restore.mp4","restore-inspect.json")
            require(read("restore-inspect.json")["frames"]==8,"Restore layer changed the output timing.")
            restored={"frames":8}
            if "swatch" in commands:
                levels=[]
                for x,expected in ((26,24),(38,24),(50,235),(62,129),(4,235)):
                    report=json.loads(cmd("swatch","restore.mp4",4,x/96,20/64,4/96,4/64))
                    observed=report["median_yuv"][0]
                    require(not report["mixed_roi"] and abs(observed-expected)<=4,
                            "Restore matte did not recover the expected current plate coverage.")
                    levels.append(observed)
                restored["plate_full_full_none_half_outside_luma"]=levels
            sizes["restore"]=(work/"restore.mp4").stat().st_size

        transition = "not_advertised"
        if has_transition:
            fixture(work/"destination.y4m",False,100)
            incoming={"schema":"raven.edit/v1","fps":10,"audio":"mute","clips":[
                {"source":"target.y4m","in":0,"out":8},
                {"source":"destination.y4m","in":0,"out":8,"transition":{"type":"dissolve","frames":2,"ease":"linear"}}]}
            (work/"transition.json").write_text(json.dumps(incoming),encoding="utf-8")
            cmd("validate","transition.json")
            flags=["--faststart"] if capabilities.get("compose_faststart") is True else []
            cmd("compose","transition.json","transition.mp4",*flags)
            cmd("inspect","transition.mp4","transition-inspect.json")
            require(read("transition-inspect.json")["frames"]==14,"Transition output length must account for overlap.")
            transition={"frames":14,"expected_overlap_frames":2}
            if flags:
                atoms=mp4_atoms(work/"transition.mp4")
                require(b"moov" in atoms and b"mdat" in atoms and atoms.index(b"moov")<atoms.index(b"mdat"),
                        "Faststart did not place the movie index before media payload.")
                transition["faststart_index_before_media"]=True
            if "swatch" in commands:
                luma=[]
                for n,wanted in [(5,24),(6,49),(7,75),(8,100)]:
                    report=json.loads(cmd("swatch","transition.mp4",n,.25,.25,.25,.25))
                    observed=report["median_yuv"][0]
                    require(not report["mixed_roi"] and abs(observed-wanted)<=3, "Dissolve weights differ from known input plates.")
                    luma.append(observed)
                transition["sampled_luma_frames_5_8"]=luma
            sizes["transition"]=(work/"transition.mp4").stat().st_size
        alpha_variants=1+sum(k in optional_artwork for k in ("png_still","vector_shapes"))
        return {"frames_per_base_output":8,"canvas":[96,64],"fps":10,"outputs_decoded":len(sizes),
                "moving_overlay_checks":16,"clipped_alpha_box_checks":16*alpha_variants,
                "offscreen_color_absence_checks":8*alpha_variants,"tolerance_px":2,
                "swatch":swatch,"frame_preview":preview_status,"optional_artwork":optional_artwork,
                "transition":transition,"restore":restored,"callout_fit":callout,"normalization":normalized,"output_bytes":sizes}


def diagnose(args):
    exe = trusted_binary(args.binary)
    version = run(exe, ["--version"])
    require(version.startswith("rav "), "Unexpected --version output; wrong executable.")
    help_text=run(exe,["--help"])
    help_lines=[part.strip().split() for line in help_text.splitlines() for part in line.split("|")]
    written = {parts[1] for parts in help_lines if len(parts) >= 2 and parts[0] == "rav"}
    missing = set(COMMANDS) - written
    require(not missing, "Missing commands: " + ", ".join(sorted(missing)))
    schema = json.loads(run(exe, ["schema"]))
    require(schema["properties"]["schema"]["const"] == "raven.edit/v1", "Unknown plan schema.")
    capabilities = json.loads(run(exe, ["capabilities"])) if "capabilities" in written else {}
    if capabilities:
        require(capabilities.get("schema") == "raven.capabilities/v1","Unexpected capabilities schema.")
    clips = schema["properties"]["clips"]["items"]["properties"]
    has_transition = "transition" in clips
    has_restore="restore" in schema["properties"]["layers"]["items"]["properties"]
    run(exe, ["selftest"])
    info = {"binary": str(exe), "version": version, "binary_sha256": sha_file(exe),
            "binary_bytes": exe.stat().st_size, "platform": platform.system(),
            "machine": platform.machine(), "edit_schema": "raven.edit/v1",
            "commands": sorted(written), "detector_selftest":"passed",
            "capabilities":capabilities or "not_advertised",
            "edit_schema_has_transition":has_transition,"edit_schema_has_restore":has_restore,
            "native_render_smoke_requested":bool(args.smoke),
            "audio_edit_smoke":"not_run_no_compatible_aac_fixture" if "source" in schema["properties"].get("audio",{}).get("enum",[]) else "not_advertised",
            "media_smoke":smoke(exe,written,capabilities,has_transition,"--crop-px" in help_text,has_restore)
                          if args.smoke else "not_run"}
    return info


def linked(path):
    """Reject links/junctions by filesystem metadata, not canonical spelling.

    Canonical path strings can differ in Windows/MSYS case, Unicode or drive
    representation even when both name the same regular directory.
    """
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))


def connect(args):
    src = Path(args.skill).expanduser().resolve(strict=True)
    require(src.is_file() and src.name == "SKILL.md", "--skill must identify a Raven SKILL.md file.")
    data = src.read_bytes()
    require(data.startswith(b"---\nname: raven\n") or data.startswith(b"---\r\nname: raven\r\n"),
            "Not the expected Raven skill frontmatter.")
    root = Path(args.skills_root).expanduser().resolve(strict=True)
    require(root.is_dir(), "--skills-root must already exist and be the intended agent skills directory.")
    target = root / "raven"
    require(not linked(target), "Refusing an existing symlink or reparse point at the skill destination.")
    dest = target / "SKILL.md"
    digest = hashlib.sha256(data).hexdigest()
    if target.exists():
        require(target.is_dir(), "Existing Raven destination is not a directory; left untouched.")
        require(not linked(dest) and dest.is_file(), "Existing Raven skill is missing or linked; left untouched.")
        entries = list(target.iterdir())
        require(len(entries) == 1 and entries[0].samefile(dest),
                "Existing Raven directory contains other files; left untouched.")
        require(dest.read_bytes() == data,
                "Existing Raven skill bytes differ; left untouched. Compare before replacing.")
        state = "already_connected"
    else:
        target.mkdir()  # refuse concurrent, unrelated ownership
        with dest.open("xb") as f:
            f.write(data)
        state = "connected"
    return {"state": state, "file": str(dest), "sha256": digest}


def ppm_rgb(path):
    # Raven emits P6 binary RGB. Cap the buffer, distinguish exactly one
    # header/raster separator so pixels 0x20, 0x0a or 0x23 stay intact.
    max_pixels = 4194304
    max_bytes = max_pixels * 3 + 8192
    with path.open("rb") as f:
        data = f.read(max_bytes + 1)
    require(len(data) <= max_bytes, "PPM preview exceeds the 4-megapixel/8KiB-header limit.")
    p = 0
    ws = b" \t\r\n\v\f"
    def token():
        nonlocal p
        while p < min(len(data), 8192):
            if data[p] in ws:
                p += 1
            elif data[p] == 35:  # comment before header token
                newline = data.find(b"\n", p, 8192)
                require(newline >= 0, "Unterminated PPM header comment.")
                p = newline + 1
            else:
                break
        start = p
        while p < min(len(data), 8192) and data[p] not in ws and data[p] != 35:
            p += 1
        require(0 < p-start <= 20 and p < min(len(data), 8192), "Invalid P6 header token.")
        return data[start:p]
    kind, width, height, depth = [token() for _ in range(4)]
    require(kind == b"P6" and depth == b"255" and width.isdigit() and height.isdigit(),
            "Expected P6 RGB / MAXVAL 255.")
    w, h = int(width), int(height)
    require(1 <= w <= 4096 and 1 <= h <= 4096 and w*h <= max_pixels, "Preview exceeds dimensions/pixel limit.")
    require(p < len(data) and data[p] in ws, "Missing PPM binary raster separator.")
    p += 2 if data[p:p+2] == b"\r\n" else 1
    require(len(data)-p == w*h*3, "PPM raster size does not match dimensions.")
    return w,h,memoryview(data)[p:],hashlib.sha256(data).hexdigest()


def encode_png(w,h,pixels,channels):
    require(channels in (3,4) and len(pixels)==w*h*channels,"Bad PNG raster size.")
    def chunk(kind,payload):
        return struct.pack(">I",len(payload))+kind+payload+struct.pack(">I",zlib.crc32(kind+payload)&0xffffffff)
    comp=zlib.compressobj(5)
    encoded=bytearray()
    stride=w*channels
    for y in range(h):
        encoded+=comp.compress(b"\0")
        encoded+=comp.compress(pixels[y*stride:(y+1)*stride])
    encoded+=comp.flush()
    return (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2 if channels==3 else 6,0,0,0))
            +chunk(b"IDAT",bytes(encoded))+chunk(b"IEND",b""))


def to_png(args):
    src=Path(args.input).expanduser().resolve(strict=True)
    require(src.is_file(),"Expected an ordinary native P6 PPM preview.")
    out=new_directory(args.output,"PNG output")
    require(out.suffix.lower()==".png","Choose a fresh .png output filename.")
    w,h,rgb,source_digest=ppm_rgb(src)
    # Repackage identical decoded preview pixels, without profile inference.
    with out.open("xb") as f:
        f.write(encode_png(w,h,rgb,3))
    return {"input":str(src),"output":str(out),"source_sha256":source_digest,
            "png_sha256":sha_file(out),"width":w,"height":h,"pixel_format":"rgb8",
            "color_conversion":"none; identical PPM pixels in PNG"}

def new_directory(value, label):
    # Only directly selected directories. Do not make hidden parent changes or
    # repurpose a prior installation. Reject stale dangling symlinks too.
    p = Path(value).expanduser().absolute()
    parent = p.parent.resolve(strict=True)
    require(parent.is_dir() and p.name not in ("", ".", ".."), f"{label} needs an existing parent directory.")
    p = parent / p.name
    require(not p.exists() and not linked(p), f"{label} already exists: {p}")
    return p


def source_provenance(source, expected=None, tracked_only=False):
    # A caller supplied the trusted checkout. Never fetch/checkout or change
    # Git settings. Optional locks disabled; no raw status/file names exposed.
    if expected is not None:
        require(re.fullmatch(r"[0-9a-fA-F]{40}|[0-9a-fA-F]{64}",expected),
                "--expect-revision needs a full 40- or 64-character Git commit hash.")
        expected=expected.lower()
    git=shutil.which("git")
    if not git or not (source/".git").exists():
        require(expected is None,"Pinned install needs Git and a checkout with its .git metadata.")
        return {"git_head":None,"tracked_and_nonignored_clean":None,"pin_verified":False,
                "state":"unavailable","reason":"no Git executable or checkout metadata"}
    env=dict(os.environ,GIT_OPTIONAL_LOCKS="0")
    args=["-c","core.fsmonitor=false","-c","core.untrackedCache=false","-C",source]
    try:
        head=run(git,[*args,"rev-parse","HEAD"],env=env).lower()
        status=run(git,[*args,"status","--porcelain=v1",
                       "--untracked-files="+("no" if tracked_only else "all"),
                       "--ignore-submodules=none"],env=env)
    except (OSError,ValueError,subprocess.TimeoutExpired) as exc:
        if expected:
            raise ValueError("Could not verify pinned source checkout: "+str(exc)) from exc
        return {"git_head":None,"tracked_and_nonignored_clean":None,"pin_verified":False,
                "state":"unavailable","reason":"Git source status unavailable"}
    clean=not bool(status)
    if expected:
        require(head==expected,f"Source HEAD {head} does not match expected {expected}." + (" Changed during build." if tracked_only else " No build started."))
        require(clean,"Pinned install requires unchanged source. Use a fresh detached checkout; do not overwrite local edits.")
    return {"git_head":head,"expected_revision":expected,
            "tracked_and_nonignored_clean":clean if not tracked_only else None,
            "tracked_clean":clean if tracked_only else None,
            "pin_verified":bool(expected),"state":"checked",
            "scope":"Git tracked/nonignored status; not a hash of toolchain or ignored external dependencies."}


def installed_payload(prefix):
    rows=[]
    for path in sorted(prefix.rglob("*")):
        if path.is_symlink():
            continue  # never follow a packaged link to unrelated bytes
        if path.is_file():
            rows.append({"path":path.relative_to(prefix).as_posix(),"bytes":path.stat().st_size,
                         "sha256":sha_file(path)})
    return {"regular_files":rows,"regular_file_bytes":sum(r["bytes"] for r in rows),
            "file_count":len(rows),"scope":"Installed regular payload before receipt; excludes system shared libraries, build tree and symlinks."}


def local_install(args):
    started=time.perf_counter()
    timings={}
    source = Path(args.source).expanduser().resolve(strict=True)
    require((source / "CMakeLists.txt").is_file() and (source / "src/main.cpp").is_file()
            and (source / "skills/raven/SKILL.md").is_file(),
            "Not a Raven source checkout; select the trusted source root.")
    provenance=source_provenance(source,args.expect_revision)
    build = new_directory(args.build_dir, "Build directory")
    prefix = new_directory(args.prefix, "Installation prefix")
    require(build != prefix and build not in prefix.parents and prefix not in build.parents,
            "Build and install directories must be separate.")
    raw_cmake = args.cmake if args.cmake is not None else shutil.which("cmake")
    require(raw_cmake, "CMake 3.20+ not found; add your OS compiler and CMake to PATH first.")
    cmake = Path(raw_cmake).expanduser().resolve(strict=True)
    require(cmake.is_file() and os.access(cmake, os.X_OK), "Configured CMake is not executable.")
    version = run(cmake, ["--version"])
    match = re.match(r"cmake version (\d+)\.(\d+)", version)
    require(match and tuple(map(int, match.groups())) >= (3, 20), "CMake 3.20+ is required.")
    if not args.jobs or not 1 <= args.jobs <= 4:
        raise ValueError("--jobs must be between 1 and 4 (default 2).")
    # Reserve both names up front; an old build/install is never overwritten.
    # Retain generated directories when the build fails, for explicit troubleshooting.
    build.mkdir()
    prefix.mkdir()
    commands = [
        ("configure", ["-S", source, "-B", build, "-DCMAKE_BUILD_TYPE=Release", "-DRAV_BLOOD=OFF", f"-DCMAKE_INSTALL_PREFIX={prefix}",f"-DRAV_TEXT_BACKEND={args.text.upper()}",f"-DRAV_MEDIA_PREP={args.media_prep.upper()}"]),
        ("build", ["--build", build, "--config", "Release", "--parallel", args.jobs]),
        ("install", ["--install", build, "--config", "Release", "--prefix", prefix]),
    ]
    for phase, argv in commands:
        at=time.perf_counter()
        try:
            run(cmake, argv, cwd=source, timeout=900)
            timings[phase]=round(time.perf_counter()-at,3)
        except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
            raise ValueError(f"{phase} failed: {exc}. Kept {build} and {prefix}; select fresh paths after fixing the dependency.") from exc
    exe = prefix / "bin" / ("rav.exe" if os.name == "nt" else "rav")
    try:
        at=time.perf_counter()
        info = diagnose(argparse.Namespace(binary=str(exe), smoke=True))
        timings["doctor_smoke"]=round(time.perf_counter()-at,3)
        if args.text != "auto":
            c = info.get("capabilities")
            text = c.get("vector_text") if isinstance(c,dict) else None
            require(bool(text)==(args.text=="on"),"Installed binary did not confirm requested native text capability.")
        if args.media_prep!="auto":
            c=info.get("capabilities")
            prep=bool(c.get("prepare_media")) if isinstance(c,dict) else False
            require(prep==(args.media_prep=="on"),"Installed binary did not confirm requested native normalization/FFV1 capability.")
    except (ValueError, OSError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
        raise ValueError(f"Installed but render verification failed: {exc}. Do not use {prefix} as a verified engine.") from exc
    skill = prefix / "share/raven/skills/raven/SKILL.md"
    helper = prefix / "share/raven/tools/raven_agent.py"
    require(skill.is_file() and helper.is_file(), "Installed skill/helper missing; rebuild the current Raven checkout.")
    optional={}
    for name,deps in {"fit-transition.py":["ffmpeg","ffprobe"],
                       "transfer-transitions.py":["ffprobe"],
                       "cut-contact-windows.py":["ffmpeg","ffprobe"],
                       "review-to-plan.py":["ffprobe"],
                       "crosscheck-cuts.py":["ffprobe","hyperframes"],
                       "import-svg.py":[],
                       "propose-transitions.py":["ffmpeg","ffprobe"],
                       "timeline-evidence.py":["ffmpeg","ffprobe"],
                       "timeline-pack.py":[],
                       "fit-known-transition.py":["ffmpeg","ffprobe"],
                       "rank-known-sources.py":["ffmpeg","ffprobe"]}.items():
        installed=helper.parent/name
        optional[name]={"installed_script":str(installed) if installed.is_file() else None,
                        "checkout_script":str(source/"scripts"/name) if (source/"scripts"/name).is_file() else None,
                        "programs_on_path":{d:bool(shutil.which(d)) for d in deps},
                        "executed":False}
    if args.expect_revision:
        # Build/install outputs inside the checkout may now be untracked;
        # verify tracked source did not change rather than treating new build
        # output as a modified source revision.
        after=source_provenance(source,args.expect_revision,tracked_only=True)
        provenance["tracked_source_unchanged_after_build"]=after["tracked_clean"]
    receipt=prefix/"share/raven/install-receipt.json"
    at=time.perf_counter()
    payload=installed_payload(prefix)
    timings["package_hash_inventory"]=round(time.perf_counter()-at,3)
    timings["total_before_receipt"]=round(time.perf_counter()-started,3)
    result={"state":"installed_and_smoke_tested","prefix":str(prefix),"build_directory":str(build),
            "source":str(source),"source_provenance":provenance,
            "skill":str(skill),"helper":str(helper),"native_text_requested":args.text,
            "native_media_prep_requested":args.media_prep,"cmake":str(cmake),
            "cmake_version":match.group(0),"native_install":info,"optional_tools":optional,
            "installed_payload":payload,"receipt":str(receipt),"timings_seconds":timings}
    with receipt.open("x",encoding="utf-8") as f:
        json.dump({"schema":REPORT,"ok":True,"mode":"install",**result},f,ensure_ascii=True,indent=2)
        f.write("\n")
    return result



def verify_install(args):
    """Compare a dedicated local prefix to its unsigned install receipt.

    Default is read-only: no executable, model, Git, or third-party command.
    An explicit --smoke runs the exact locally checked binary, not PATH.
    This is consistency checking, not a trust decision or signed artifact.
    """
    chosen=Path(args.prefix).expanduser()
    require(not linked(chosen), "Choose the actual Raven install prefix, not a symlink or reparse point.")
    prefix=chosen.resolve(strict=True)
    require(prefix.is_dir(),"Installation prefix must be a directory.")
    receipt_rel="share/raven/install-receipt.json"
    receipt_path=prefix/receipt_rel
    for path in (prefix/"share",prefix/"share/raven",receipt_path):
        require(not linked(path),"Install receipt path is linked; choose the dedicated regular-file kit.")
    require(receipt_path.is_file(),"No helper install receipt: a manual CMake install has no automatically generated receipt.")
    with receipt_path.open("rb") as f:
        blob=f.read(2*1024*1024+1)
    require(len(blob)<=2*1024*1024,"Install receipt exceeds 2 MiB.")
    receipt=json.loads(blob)
    require(isinstance(receipt,dict) and receipt.get("schema")==REPORT
            and receipt.get("ok") is True and receipt.get("mode")=="install"
            and receipt.get("state")=="installed_and_smoke_tested","Not a successful Raven helper install receipt.")
    inventory=receipt["installed_payload"]
    rows=inventory["regular_files"]
    require(isinstance(rows,list) and 3<=len(rows)<=1024,"Invalid receipt payload file count.")
    expected={}
    for row in rows:
        relative=row["path"]; size=row["bytes"]; digest=row["sha256"]
        require(isinstance(relative,str) and len(relative)<=1024 and
                all(part not in ("",".","..") for part in relative.split("/")) and
                "\\" not in relative and ":" not in relative and "\x00" not in relative,
                "Receipt contains an invalid nonportable relative path.")
        require(relative!=receipt_rel and relative not in expected,"Duplicate or self-referencing receipt payload path.")
        require(type(size) is int and size>=0 and isinstance(digest,str) and
                re.fullmatch(r"[0-9a-f]{64}",digest),"Invalid receipt payload size/hash.")
        expected[relative]=(size,digest)
    require(inventory["file_count"]==len(expected) and
            inventory["regular_file_bytes"]==sum(v[0] for v in expected.values()),
            "Receipt payload totals do not agree with the per-file inventory.")
    binaries=[rel for rel in ("bin/rav","bin/rav.exe") if rel in expected]
    require(len(binaries)==1,"Receipt must list exactly one native Raven executable.")
    binary_rel=binaries[0]
    skill_rel="share/raven/skills/raven/SKILL.md"
    helper_rel="share/raven/tools/raven_agent.py"
    require({binary_rel,skill_rel,helper_rel,"share/raven/schemas/edit-v1.json"}<=expected.keys(),
            "Receipt lacks the native binary, standalone skill, schema or helper.")
    native=receipt["native_install"]
    require(native.get("binary_sha256")==expected[binary_rel][1] and
            native.get("binary_bytes")==expected[binary_rel][0],
            "Receipt's native binary hash/size disagree with its payload row.")
    provenance=receipt.get("source_provenance") or {}
    if args.expect_revision is not None:
        requested=args.expect_revision.lower()
        require(re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}",requested),"--expect-revision needs a full Git commit hash.")
        require(provenance.get("git_head")==requested and provenance.get("pin_verified") is True
                and provenance.get("tracked_and_nonignored_clean") is True
                and provenance.get("tracked_source_unchanged_after_build") is True,
                "Receipt does not record a successful source pin at that revision.")
    found={}
    # Use our own prefix-relative regular-file walk. Never follow a link or
    # launch a path sourced from an unsigned receipt.
    for directory,subdirs,files in os.walk(prefix,followlinks=False):
        for name in subdirs+files:
            candidate=Path(directory)/name
            require(not linked(candidate),f"Unexpected linked path in install prefix: {candidate.relative_to(prefix).as_posix()}.")
        for name in files:
            candidate=Path(directory)/name
            if candidate==receipt_path: continue
            relative=candidate.relative_to(prefix).as_posix()
            require(candidate.is_file(),f"Unexpected nonregular file in install prefix: {relative}.")
            found[relative]=candidate
    missing=sorted(expected.keys()-found.keys()); extra=sorted(found.keys()-expected.keys())
    require(not missing,"Missing receipt-listed file(s): "+", ".join(missing[:10]))
    require(not extra,"Unexpected regular file(s) inside dedicated install prefix: "+", ".join(extra[:10]))
    for relative,path in found.items():
        size,digest=expected[relative]
        require(path.stat().st_size==size and sha_file(path)==digest,
                f"Receipt hash/size mismatch: {relative}. Keep the current files; reinstall into a fresh prefix.")
    attached="not_checked"
    if args.skills_root:
        skills=Path(args.skills_root).expanduser().resolve(strict=True)
        target=skills/"raven"; dest=target/"SKILL.md"
        require(not linked(target) and not linked(dest) and dest.is_file(),
                "Attached Raven skill absent or linked; installed kit may still be intact.")
        require(len(list(target.iterdir()))==1 and sha_file(dest)==expected[skill_rel][1],
                "Attached Raven skill differs from installed receipt; preserve customizations and compare before upgrading.")
        attached="exact_kit_skill"
    binary=found[binary_rel]
    smoke_result="not_run"
    if args.smoke:
        smoke_result=diagnose(argparse.Namespace(binary=str(binary),smoke=True))
        require(smoke_result["binary_sha256"]==expected[binary_rel][1],"Binary changed since receipt comparison.")
    return {"state":"receipt_payload_matches","prefix":str(prefix),"receipt":str(receipt_path),
            "receipt_sha256":hashlib.sha256(blob).hexdigest(),"recorded_source_revision":provenance.get("git_head"),
            "recorded_source_pin":bool(provenance.get("pin_verified")),
            "expected_revision_record_matched":bool(args.expect_revision),
            "binary":str(binary),"binary_sha256":expected[binary_rel][1],
            "verified_files":len(found),"verified_bytes":sum(v[0] for v in expected.values()),
            "attached_skill":attached,"native_smoke":smoke_result,
            "scope":"Unsigned receipt local consistency only. Does not prove source authenticity, build reproducibility, trusted runtime libraries or client skill discovery."}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    doctor = modes.add_parser("doctor", help="Check this installation; does not contact a model or agent.")
    doctor.add_argument("--binary", help="Explicit executable path. Else RAVEN_BIN, then rav on PATH.")
    doctor.add_argument("--smoke", action="store_true", help="Render/decode tiny synthetic clips, with advertised optional capabilities checked.")
    img = modes.add_parser("png", help="Repackage one bounded native P6 RGB contact/frame preview as PNG.")
    img.add_argument("input", help="Trusted local native P6 .ppm preview.")
    img.add_argument("output", help="New .png output; never replaces a file.")
    installer = modes.add_parser("install", help="Build/install a trusted local checkout and run its smoke check.")
    installer.add_argument("--source", required=True, help="Trusted local Raven source checkout.")
    installer.add_argument("--expect-revision",help="Exact full Git SHA; refuse a different or dirty source before building.")
    installer.add_argument("--build-dir", required=True, help="New build directory under an existing parent.")
    installer.add_argument("--prefix", required=True, help="New install prefix under an existing parent.")
    installer.add_argument("--cmake", help="Explicit installed cmake executable; otherwise search PATH.")
    installer.add_argument("--text",choices=("auto","on","off"),default="auto",help="Optional native text backend; on requires FreeType/HarfBuzz, off builds without them.")
    installer.add_argument("--media-prep",choices=("auto","on","off"),default="auto",help="Optional native normalization; on requires libswscale development library and FFV1 encoder.")
    installer.add_argument("--jobs", type=int, default=2, help="Build concurrency 1–4; default 2.")
    verification=modes.add_parser("verify-install",help="Compare a dedicated local kit to its unsigned receipt (read-only by default).")
    verification.add_argument("--prefix",required=True,help="The actual dedicated helper-installed prefix.")
    verification.add_argument("--expect-revision",help="Require the receipt to record this exact pinned Git SHA; not a signature or source verification.")
    verification.add_argument("--skills-root",help="Optionally compare the explicitly attached Raven skill to the installed copy.")
    verification.add_argument("--smoke",action="store_true",help="Also execute this caller-trusted, verified local binary for full native render smoke.")
    att = modes.add_parser("connect", help="Copy one standalone skill into an explicit existing skills root.")
    att.add_argument("--skill", required=True, help="Path to Raven's trusted SKILL.md.")
    att.add_argument("--skills-root", required=True, help="Existing skills parent, e.g. a project skill directory.")
    args = parser.parse_args()
    try:
        result = {"doctor": diagnose, "connect": connect, "install": local_install, "png": to_png, "verify-install": verify_install}[args.mode](args)
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
        print(json.dumps({"schema": REPORT, "ok": False, "mode": args.mode, "error": str(exc)}, ensure_ascii=True))
        return 1
    print(json.dumps({"schema": REPORT, "ok": True, "mode": args.mode, **result}, ensure_ascii=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
