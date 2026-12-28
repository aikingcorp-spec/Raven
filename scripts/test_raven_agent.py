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


if __name__ == "__main__":
    unittest.main()
