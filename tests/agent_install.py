#!/usr/bin/env python3
"""Exercise the actual CMake-installed agent kit using an already-built checkout.

No compilation, downloads, host agent setup, or global configuration changes.
Use on native CI after the project target has built.
"""
import argparse
import hashlib
import json
import os
import unicodedata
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
    parser.add_argument("--font",help="Optional caller-authorized local font for text-enabled build path testing.")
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
                "fit-transition.py","transfer-transitions.py","import-svg.py","propose-transitions.py",
                "timeline-evidence.py","timeline-pack.py","timeline-proof-images.py","timeline-ranking.py",
                "fit-known-transition.py","rank-known-sources.py")},
            **{f"docs/{k}":f"docs/{k}" for k in (
                "EDITING.md","INSPECT.md","FOLLOW.md","SIMPLIFY.md","VECTOR_ASSET.md","VECTOR_PATH.md","CALLOUT.md","FIT_TRANSITION.md","ROTATE.md","PREPARE.md","agent-integration.md")}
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
                     "fit-transition.py","transfer-transitions.py","import-svg.py","propose-transitions.py",
                     "timeline-evidence.py","timeline-pack.py",
                     "fit-known-transition.py","rank-known-sources.py"):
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
        frame_report=call([binary,"frame",video.name,"0","ảnh xem.ppm"],cwd=project,machine_json=True)
        assert frame_report["output"]=="ảnh xem.ppm" and frame_report["frame"]==0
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
        # NFC/NFD names need not be distinct on all filesystems. Do not
        # normalize away genuinely distinct Linux/Windows paths, and don't
        # claim aliases must be distinct on APFS.
        nfc="tệp dữ liệu é.y4m"; nfd=unicodedata.normalize("NFD",nfc)
        assert nfc!=nfd
        first=project/nfc; second=project/nfd
        first.write_bytes(video.read_bytes())
        alternate=video.read_bytes().replace(b"FRAME\n"+bytes([24])*(96*64),
                                              b"FRAME\n"+bytes([84])*(96*64),1)
        assert alternate!=first.read_bytes()
        try:
            with second.open("xb") as f:f.write(alternate)
        except FileExistsError:
            assert first.samefile(second),"Filesystem rejected name but did not expose an alias."
            norm_case="filesystem_alias_same_clip_verified"
            expect=(24,24)
        else:
            assert not first.samefile(second),"Distinct created paths unexpectedly name one inode."
            norm_case="distinct_NFC_NFD_clips_verified"
            expect=(24,84)
        for candidate,known in zip((first,second),expect):
            observed=call([binary,"swatch",candidate.name,"0",".1",".1",".1",".1"],cwd=project,machine_json=True)
            assert observed["median_yuv"]==[known,128,128],(candidate,observed)
        font_path_status="not_applicable_shape_only_build"
        relabel_status="not_advertised"
        caps=doctor.get("capabilities")
        if isinstance(caps,dict) and caps.get("vector_text"):
            supplied=args.font or os.environ.get("RAVEN_TEST_FONT")
            windir=Path(os.environ.get("WINDIR","C:/Windows"))
            candidates=([Path(supplied)] if supplied else [
                Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
                Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
                Path("/System/Library/Fonts/Helvetica.ttc"),
                windir/"Fonts/arial.ttf",windir/"Fonts/segoeui.ttf"])
            font=next((p for p in candidates if p.is_file()),None)
            assert font is not None,"Text-enabled package test needs an authorized local font; pass --font or RAVEN_TEST_FONT."
            # Use a locally authorized OS/CI font only within this disposable
            # test project, never bundle it in the product or distribute it.
            copied=project/("phông chữ"+font.suffix.lower())
            shutil.copyfile(font,copied)
            artwork=project/"thẻ chữ.vector.json"
            artwork.write_text(json.dumps({"schema":"raven.vector/v1","width":96,"height":32,"shapes":[
                {"type":"text","x":48,"y":23,"size":16,"align":"center","max_width":95,"font":copied.name,"text":"VNBot 123","fill":[255,255,255,255]}]},
                ensure_ascii=False),encoding="utf-8")
            painted=project/"chữ xem.pam"
            call([binary,"vector",artwork.name,painted.name],cwd=project)
            text_rgba=painted.read_bytes().split(b"ENDHDR\n",1)[1]
            assert len(text_rgba)==96*32*4 and sum(v>0 for v in text_rgba[3::4])>0
            selected=artwork
            if caps.get("relabel") is True:
                before=hashlib.sha256(artwork.read_bytes()).hexdigest()
                replacement=project/"nhãn đã đổi.vector.json"
                outcome=call([binary,"relabel",artwork.name,replacement.name,"--from","VNBot 123","--to","Duyệt"],
                             cwd=project,machine_json=True)
                assert outcome["schema"]=="raven.relabel/v1" and outcome["preserved_align"]=="center"
                assert outcome["preserved_baseline_px"]==23 and outcome["preserved_anchor_x_px"]==48
                expected=json.loads(artwork.read_text(encoding="utf-8"))
                expected["shapes"][0]["text"]="Duyệt"
                assert json.loads(replacement.read_text(encoding="utf-8"))==expected
                assert hashlib.sha256(artwork.read_bytes()).hexdigest()==before
                replacement_sha=hashlib.sha256(replacement.read_bytes()).hexdigest()
                call([binary,"relabel",artwork.name,replacement.name,"--from","VNBot 123","--to","Duyệt"],
                     cwd=project,want_ok=False)
                assert hashlib.sha256(replacement.read_bytes()).hexdigest()==replacement_sha
                selected=replacement
                relabel_status="verified_utf8_label_only_and_preserved_layout"
            text_plan=project/"kế hoạch chữ.json"
            edl=json.loads(planfile.read_text(encoding="utf-8"))
            edl["layers"].append({"asset":selected.name,"segments":[{"keys":[
                {"frame":0,"box":[0,0,1,.5]},{"frame":3,"box":[0,0,1,.5]}]}]})
            text_plan.write_text(json.dumps(edl,ensure_ascii=False),encoding="utf-8")
            text_video=project/"kết quả chữ.mp4"
            call([binary,"compose",text_plan.name,text_video.name],cwd=project)
            call([binary,"inspect",text_video,project/"chữ kiểm.json"],cwd=project)
            assert json.loads((project/"chữ kiểm.json").read_text(encoding="utf-8"))["frames"]==4
            font_path_status="authorized_font_vector_and_edl_unicode_paths_passed"

        # Actual installed strict SVG path importer, then native vector
        # raster: preserve the visible hole instead of approximating a mark.
        svg=project/"logo gốc.svg"
        svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path fill="#ff0000" fill-rule="evenodd" d="M2 2H10V10H2Z M4 4H8V8H4Z"/></svg>',encoding="utf-8")
        native_path=project/"logo nhập.vector.json"
        # Use the existing Unicode-path scenario only on file paths; the
        # importer is Python, while the native raster proves the same toolchain.
        call([sys.executable,tools/"import-svg.py",svg,native_path,"--width","12","--height","12"])
        p=project/"logo nhập.pam"
        call([binary,"vector",native_path,p])
        raw=p.read_bytes().split(b"ENDHDR\n",1)[1]
        assert len(raw)==12*12*4 and sum(v==255 for v in raw[3::4])==48, "Solid-path import lost the hole geometry."
        assert raw[(6*12+6)*4+3]==0 and raw[(3*12+3)*4:(3*12+3)*4+4]==bytes([255,0,0,255])
        bad=project/"unsupported.svg"
        bad.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><image href="https://example.invalid/not-fetched"/></svg>',encoding="utf-8")
        reject=project/"unsupported.vector.json"
        call([sys.executable,tools/"import-svg.py",bad,reject,"--width","12","--height","12"],want_ok=False)
        assert not reject.exists()
        print(json.dumps({"passed":True,"platform":doctor["platform"],"binary_sha256":doctor["binary_sha256"],
                          "native_outputs_decoded":doctor["media_smoke"]["outputs_decoded"],
                          "installed_support_files_verified":len(installed),"repeat_attach":b["state"],
                          "customized_skill_preserved":True,"optional_helpers_imported":11,
                          "strict_svg_import_and_native_raster":"passed",
                          "unicode_media_edl_preview_and_export":"passed",
                          "unicode_normalization_filesystem":norm_case,"unicode_font_path":font_path_status,"relabel":relabel_status},indent=2))

if __name__=="__main__":
    main()
