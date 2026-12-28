#!/usr/bin/env python3
"""Exercise the actual CMake-installed agent kit using an already-built checkout.

No compilation, downloads, host agent setup, or global configuration changes.
Use on native CI after the project target has built.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

SOURCE = Path(__file__).resolve().parent.parent


def call(argv, want_ok=True, machine_json=False, cwd=None):
    proc = subprocess.run(list(map(str,argv)),capture_output=True,text=True,
                          encoding="utf-8",errors="replace",timeout=120,cwd=cwd)
    assert (proc.returncode == 0) == want_ok, (
        argv,proc.returncode,proc.stdout[-4000:],proc.stderr[-4000:])
    return json.loads(proc.stdout) if machine_json else proc.stdout


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build",help="Existing CMake build directory with built Raven executable.")
    args=parser.parse_args()
    build=Path(args.build).resolve(strict=True)
    assert (build/"CMakeCache.txt").is_file(),"Choose the actual configured build directory."
    cmake=shutil.which("cmake")
    assert cmake,"CMake required to install the existing build."
    with tempfile.TemporaryDirectory(prefix="Raven installed kit ") as name:
        root=Path(name)
        prefix=root/"bộ công cụ"
        install_log=call([cmake,"--install",build,"--config","Release","--prefix",prefix])
        executables=[p for p in (prefix/"bin/rav",prefix/"bin/rav.exe") if p.is_file()]
        assert len(executables)==1,install_log
        binary=executables[0]
        share=prefix/"share/raven"
        tools=share/"tools"
        helper=tools/"raven_agent.py"
        skill=share/"skills/raven/SKILL.md"
        installed = {
            "schemas/edit-v1.json":"schemas/edit-v1.json",
            "skills/raven/SKILL.md":"skills/raven/SKILL.md",
            **{f"tools/{k}":f"scripts/{k}" for k in (
                "raven_agent.py","cut-contact-windows.py","review-to-plan.py","crosscheck-cuts.py",
                "fit-transition.py","transfer-transitions.py")},
            **{f"docs/{k}":f"docs/{k}" for k in (
                "EDITING.md","INSPECT.md","FOLLOW.md","SIMPLIFY.md","VECTOR_ASSET.md","FIT_TRANSITION.md","agent-integration.md")}
        }
        for packaged,src in installed.items():
            out=share/packaged
            assert out.is_file(),f"Missing installed file: {packaged}. {install_log}"
            assert out.read_bytes()==(SOURCE/src).read_bytes(),f"Installed file differs: {packaged}"
        command=[sys.executable,helper]
        doctor=call([*command,"doctor","--binary",binary,"--smoke"],machine_json=True)
        assert doctor["ok"] and doctor["detector_selftest"]=="passed"
        assert doctor["binary_sha256"]==hashlib.sha256(binary.read_bytes()).hexdigest()
        assert doctor["media_smoke"]["outputs_decoded"]>=3
        fresh=root/"agent skills thử"
        fresh.mkdir()
        attach=[*command,"connect","--skill",skill,"--skills-root",fresh]
        a,b=[call(attach,machine_json=True) for _ in range(2)]
        assert a["state"]=="connected" and b["state"]=="already_connected",(a,b)
        target=fresh/"raven/SKILL.md"
        assert target.read_bytes()==skill.read_bytes()
        assert a["sha256"]==b["sha256"]==hashlib.sha256(skill.read_bytes()).hexdigest()
        local=b"local customized skill\n"
        target.write_bytes(local)
        refusal=call(attach,want_ok=False,machine_json=True)
        assert refusal["ok"] is False and target.read_bytes()==local
        # Check actual optional script imports/help under installed paths.
        # Their external dependencies are deliberately NOT downloaded.
        for name in ("cut-contact-windows.py","review-to-plan.py","crosscheck-cuts.py",
                     "fit-transition.py","transfer-transitions.py"):
            assert "usage:" in call([sys.executable,tools/name,"--help"]).lower()
        # The installed binary path alone is not enough to test UTF-8 argv,
        # native std::filesystem paths, FFmpeg paths and JSON source names.
        project=root/"dự án video"
        project.mkdir()
        video=project/"đầu vào.y4m"
        with video.open("xb") as f:
            f.write(b"YUV4MPEG2 W96 H64 F10:1 Ip A1:1 C420jpeg\n")
            for n in range(4):
                f.write(b"FRAME\n"+bytes([24+n*4])*(96*64)+bytes([128])*(96*64//2))
        asset=project/"ảnh lớp.ppm"
        asset.write_bytes(b"P6\n2 2\n255\n"+bytes([255,255,255])*4)
        planfile=project/"kế hoạch.json"
        planfile.write_text(json.dumps({"schema":"raven.edit/v1","fps":10,"audio":"mute",
            "clips":[{"source":video.name,"in":0,"out":4}],"layers":[{"asset":asset.name,"segments":[
            {"keys":[{"frame":0,"box":[.25,.25,.25,.25]},{"frame":3,"box":[.25,.25,.25,.25]}]}]}]},
            ensure_ascii=False),encoding="utf-8")
        fingerprints={p:hashlib.sha256(p.read_bytes()).hexdigest() for p in (video,asset,planfile)}
        absolute_report=project/"bằng chứng.json"
        call([binary,"inspect",video,absolute_report])  # Win32 absolute Unicode argv and file paths
        assert json.loads(absolute_report.read_text(encoding="utf-8"))["frames"]==4
        call([binary,"frame",video.name,"0","ảnh xem.ppm"],cwd=project) # C++ relative path under a Unicode cwd
        assert (project/"ảnh xem.ppm").read_bytes().startswith(b"P6\n")
        call([binary,"validate",planfile.name],cwd=project)
        output=project/"kết quả.mp4"
        call([binary,"compose",planfile.name,output.name],cwd=project)
        call([binary,"inspect",output,project/"đã xem.json"],cwd=project)
        assert json.loads((project/"đã xem.json").read_text(encoding="utf-8"))["frames"]==4
        assert all(hashlib.sha256(p.read_bytes()).hexdigest()==v for p,v in fingerprints.items())
        digest=hashlib.sha256(output.read_bytes()).hexdigest()
        call([binary,"compose",planfile.name,output.name],cwd=project,want_ok=False)
        assert hashlib.sha256(output.read_bytes()).hexdigest()==digest
        print(json.dumps({"passed":True,"platform":doctor["platform"],"binary_sha256":doctor["binary_sha256"],
                          "native_outputs_decoded":doctor["media_smoke"]["outputs_decoded"],
                          "installed_support_files_verified":len(installed),"repeat_attach":b["state"],
                          "customized_skill_preserved":True,"optional_helpers_imported":5,
                          "unicode_media_edl_preview_and_export":"passed"},indent=2))

if __name__=="__main__":
    main()
