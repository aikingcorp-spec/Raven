"""Unit checks for Raven's optional agent attachment. No installed native editor needed."""
import json
import os
from pathlib import Path
import subprocess
import shutil
import sys
import tempfile
import struct
import zlib
import unittest

HERE = Path(__file__).resolve().parent
HELPER = HERE / "raven_agent.py"
SKILL = HERE.parent / "skills/raven/SKILL.md"


class AgentIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="Raven agent test ")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "đồ họa"
        self.root.mkdir()

    def call(self, *args, ok, env=None):
        cp = subprocess.run([sys.executable, str(HELPER), *map(str, args)], cwd=self.root,
                            capture_output=True, text=True, encoding="utf-8", env=env)
        self.assertEqual((cp.returncode, cp.stderr), (0 if ok else 1, ""), cp.stdout)
        result = json.loads(cp.stdout)
        self.assertEqual(result["schema"], "raven.agent/v1")
        self.assertEqual(result["ok"], ok)
        return result

    def attach(self, ok=True):
        return self.call("connect", "--skills-root", self.root, "--skill", SKILL, ok=ok)

    def test_repeat_is_idempotent(self):
        a = self.attach()
        b = self.attach()
        self.assertEqual((a["state"], b["state"]), ("connected", "already_connected"))
        self.assertEqual(a["sha256"], b["sha256"])
        self.assertEqual((self.root / "raven/SKILL.md").read_bytes(), SKILL.read_bytes())

    def test_crlf_bytes_preserved_and_repeat_works(self):
        source = Path(self.tmp.name) / "SKILL.md"
        raw = b"---\r\nname: raven\r\ndescription: Test\r\n---\r\n# Notes\r\n"
        source.write_bytes(raw)
        one = self.call("connect","--skills-root",self.root,"--skill",source,ok=True)
        two = self.call("connect","--skills-root",self.root,"--skill",source,ok=True)
        self.assertEqual((one["state"],two["state"]),("connected","already_connected"))
        dest=self.root/"raven/SKILL.md"
        self.assertEqual(dest.read_bytes(),raw)
        source.write_bytes(raw.replace(b"\r\n",b"\n"))
        fail=self.call("connect","--skills-root",self.root,"--skill",source,ok=False)
        self.assertIn("bytes differ",fail["error"])
        self.assertEqual(dest.read_bytes(),raw)

    def test_linked_skill_file_refused(self):
        target=self.root/"raven"
        target.mkdir()
        other=Path(self.tmp.name)/"another.md"
        other.write_bytes(SKILL.read_bytes())
        try:
            (target/"SKILL.md").symlink_to(other)
        except OSError as err:
            self.skipTest(str(err))
        result=self.attach(ok=False)
        self.assertIn("linked",result["error"])
        self.assertEqual(other.read_bytes(),SKILL.read_bytes())

    def test_customized_skill_untouched(self):
        self.attach()
        file = self.root / "raven/SKILL.md"
        file.write_bytes(b"a local note\n")
        self.attach(ok=False)
        self.assertEqual(file.read_bytes(), b"a local note\n")

    def test_unspecified_extra_files_untouched(self):
        self.attach()
        note = self.root / "raven/extra-note.md"
        note.write_bytes(b"keep this")
        self.attach(ok=False)
        self.assertEqual(note.read_bytes(), b"keep this")

    def test_refuse_linked_skill_folder(self):
        other = Path(self.tmp.name) / "real other folder"
        other.mkdir()
        try:
            (self.root / "raven").symlink_to(other, target_is_directory=True)
        except OSError as err:  # e.g. Windows without symlink privileges
            self.skipTest(str(err))
        self.attach(ok=False)
        self.assertEqual(list(other.iterdir()), [])

    def test_no_implicit_root_creation(self):
        missing = self.root / "missing root"
        self.call("connect", "--skills-root", missing, "--skill", SKILL, ok=False)
        self.assertFalse(missing.exists())

    def test_wrong_explicit_binary_does_not_fall_through(self):
        missing = self.root / "missing executable"
        env = dict(os.environ, RAVEN_BIN=sys.executable)
        result = self.call("doctor", "--binary", missing, ok=False, env=env)
        self.assertIn("missing executable", result["error"])

    def test_wrong_kind_of_executable_is_reported(self):
        result = self.call("doctor", "--binary", sys.executable, ok=False)
        self.assertIn("wrong executable", result["error"])

    def test_unknown_skill_does_not_change_root(self):
        source = Path(self.tmp.name) / "SKILL.md"
        source.write_text("not raven\n", encoding="utf-8")
        self.call("connect", "--skills-root", self.root, "--skill", source, ok=False)
        self.assertEqual(list(self.root.iterdir()), [])

    def install(self, *extra, source=None, build=None, prefix=None, env=None, ok=False):
        return self.call("install", "--source", source or HERE.parent,
                         "--build-dir", build or self.root / "build path",
                         "--prefix", prefix or self.root / "install path", *extra, ok=ok, env=env)

    def assert_no_installer_side_effects(self):
        self.assertEqual(list(self.root.iterdir()), [])

    def test_missing_cmake_no_build_or_install(self):
        out = self.install("--cmake", self.root / "absent cmake")
        self.assertIn("absent cmake", out["error"])
        self.assert_no_installer_side_effects()

    def test_loader_error_messages_without_fake_platform_claim(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location("raven_helper",HELPER)
        mod=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.assertIn("could not find a required DLL",mod.exit_detail(0xc0000135,""))
        self.assertIn("mismatched architecture",mod.exit_detail(-1073741701,""))
        self.assertIn("runtime library loading failed",mod.exit_detail(127,"error while loading shared libraries: libavcodec.so"))
        self.assertIn("nlohmann/json",mod.exit_detail(1,"Could not find JSON_INCLUDE"))
        self.assertIn("development headers",mod.exit_detail(1,"Could not find avcodec_LIBRARY"))

    def test_non_cmake_no_build_or_install(self):
        out = self.install("--cmake", sys.executable)
        self.assertIn("3.20+", out["error"])
        self.assert_no_installer_side_effects()

    def test_missing_source_no_fallback(self):
        self.install(source=self.root, ok=False)
        self.assert_no_installer_side_effects()

    def test_existing_install_not_touched(self):
        prefix = self.root / "install path"
        prefix.mkdir()
        old = prefix / "existing.txt"
        old.write_bytes(b"keep the previous installation")
        out = self.install(prefix=prefix)
        self.assertIn("already exists", out["error"])
        self.assertEqual(old.read_bytes(), b"keep the previous installation")
        self.assertFalse((self.root / "build path").exists())

    def test_same_build_and_prefix_refused(self):
        both = self.root / "both"
        out = self.install(build=both, prefix=both)
        self.assertIn("separate", out["error"])
        self.assert_no_installer_side_effects()

    def test_dangling_install_link_refused(self):
        path = self.root / "install link"
        try:
            path.symlink_to(self.root / "nonexistent", target_is_directory=True)
        except OSError as err:
            self.skipTest(str(err))
        out = self.install(prefix=path)
        self.assertIn("already exists", out["error"])
        self.assertTrue(path.is_symlink())
        self.assertFalse((self.root / "nonexistent").exists())

    def test_invalid_git_pin_refuses_before_build(self):
        out=self.install("--expect-revision","abcd")
        self.assertIn("full 40",out["error"])
        self.assert_no_installer_side_effects()

    @unittest.skipUnless(shutil.which("git"),"Git unavailable for local provenance test")
    def test_pin_dirty_or_mismatch_refuses_before_build(self):
        src=Path(self.tmp.name)/"test pinned source"
        src.mkdir()
        for rel in ("CMakeLists.txt","src/main.cpp","skills/raven/SKILL.md"):
            path=src/rel;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b"example")
        git=["git","-C",str(src)]
        subprocess.run([*git,"init","-q"],check=True)
        subprocess.run([*git,"add","."],check=True)
        subprocess.run([*git,"-c","user.email=test@example.invalid","-c","user.name=Raven test",
                        "commit","-qm","fixture"],check=True)
        head=subprocess.check_output([*git,"rev-parse","HEAD"],text=True).strip()
        self.assertIn("does not match",self.install("--expect-revision","0"*len(head),source=src)["error"])
        (src/"src/main.cpp").write_bytes(b"local edit")
        self.assertIn("unchanged source",self.install("--expect-revision",head,source=src)["error"])
        self.assert_no_installer_side_effects()

    def test_no_implicit_parent_creation(self):
        out = self.install(build=self.root / "not here" / "build")
        self.assertIn("not here", out["error"])
        self.assert_no_installer_side_effects()

    def test_png_exact_rgb_and_binary_whitespace(self):
        raw = bytes([10, 32, 35, 255, 0, 1, 10, 35, 32, 17, 33, 249])
        src = self.root / "test contact.ppm"
        src.write_bytes(b"P6\n# native-like header\n2 2\n255\n" + raw)
        dest = self.root / "view.png"
        out = self.call("png", src, dest, ok=True)
        self.assertEqual((out["width"],out["height"]),(2,2))
        buf = dest.read_bytes()
        self.assertTrue(buf.startswith(b"\x89PNG\r\n\x1a\n"))
        b=8; idat=bytearray()
        while b<len(buf):
            n=struct.unpack(">I",buf[b:b+4])[0]; kind=buf[b+4:b+8]; payload=buf[b+8:b+8+n]
            self.assertEqual(zlib.crc32(kind+payload)&0xffffffff,struct.unpack(">I",buf[b+8+n:b+12+n])[0])
            if kind==b"IDAT":idat.extend(payload)
            b+=12+n
        self.assertEqual(zlib.decompress(idat),b"\0"+raw[:6]+b"\0"+raw[6:])
        self.call("png", src, dest, ok=False)
        self.assertEqual(dest.read_bytes(),buf)

    def test_png_refuses_corrupt_headers_and_truncated_data(self):
        for i,b in enumerate([b"P6\n2 2\n255\nshort",
                              b"P6\n999999999 999999999\n255\nx",
                              b"P7\n1 1\n255\nxyz",
                              b"P6\n1 1\n65535\nxyz",
                              b"P6\n1 1\n255#xyz",
                              b"P6\n1 1\n255\nxyztrailing",
                              b"P6\n#"+b"x"*8193+b"\n1 1\n255\nxyz"]):
            src=self.root/f"bad-{i}.ppm"; dest=self.root/f"bad-{i}.png"
            src.write_bytes(b)
            self.call("png",src,dest,ok=False)
            self.assertFalse(dest.exists())


if __name__ == "__main__":
    unittest.main()
