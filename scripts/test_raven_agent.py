"""Unit checks for Raven's optional agent attachment. No installed native editor needed."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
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
        self.assertEqual((cp.returncode, cp.stderr), (0 if ok else 1, ""))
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

    def test_no_implicit_parent_creation(self):
        out = self.install(build=self.root / "not here" / "build")
        self.assertIn("not here", out["error"])
        self.assert_no_installer_side_effects()


if __name__ == "__main__":
    unittest.main()
