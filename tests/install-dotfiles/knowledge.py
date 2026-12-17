#!/usr/bin/env python3
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TASK = Path(__file__).resolve().parents[2] / "mise/.config/mise/tasks/knowledge-migrate"


class Migration(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.old = self.home / "Memory"
        self.new = self.home / "Knowledge"
        self.backup = self.home / ".Memory.before-knowledge"

    def note(self, relative, body="unique\n"):
        path = self.old / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body)
        return path

    def task(self, *args, ok=True):
        result = subprocess.run(
            [TASK, *args],
            env={"HOME": str(self.home), "PATH": os.environ["PATH"]},
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result.stdout

    def test_local(self):
        samples = {
            "profile.md": "profile.md",
            "daily/info.md": "wiki/project-daily/info.md",
            "archive/info.md": "wiki/project-archive/info.md",
            "daily/repo-profile.md": "workspace/daily/repo-profile.md",
            "archive/brief-13.md": "workspace/archive/brief-13.md",
            "x/connection.md": "wiki/x/connection.md",
            "x/domain/network.md": "wiki/x/domain/network.md",
            "x/MEMORY.md": "archive/legacy/x/MEMORY.md",
            "x/repo-profile.md": "workspace/x/repo-profile.md",
            "x/brief-13.md": "workspace/x/brief-13.md",
            "x/adr/1.md": "workspace/x/adr/1.md",
            "x/archive/p/old.md": "archive/x/p/old.md",
            "global/daily/a.md": "archive/global/daily/a.md",
        }
        for item in samples:
            self.note(item, item)
        self.note("global/rule.md", "---\ntype: feedback\n---\n")
        self.assertIn("Preview", self.task())
        self.assertFalse(self.new.exists() or self.backup.exists())
        self.task("--apply")
        self.assertFalse(self.old.exists() or (self.home / "memex").exists())
        for item, path in samples.items():
            self.assertEqual((self.new / path).read_text(), item)
            self.assertEqual((self.backup / item).read_text(), item)
        self.assertTrue((self.new / "archive/legacy/global/rule.md").is_file())
        self.assertIn(
            "[[wiki/x/_index|x]]", (self.new / "wiki/_master-index.md").read_text()
        )
        self.assertIn(
            "[[wiki/x/domain/network|network]]",
            (self.new / "wiki/x/_index.md").read_text(),
        )
        (self.new / "profile.md").write_text("edited")
        self.task("--apply")
        self.task("--undo")
        self.assertEqual((self.old / "profile.md").read_text(), "profile.md")
        self.assertEqual(
            (self.home / ".Knowledge.after-migration/profile.md").read_text(), "edited"
        )

    def test_conflicts(self):
        source = self.note("one.md")
        self.note("notes/one.md")
        self.task("--apply", ok=False)
        self.assertFalse(self.new.exists())
        self.assertTrue(source.exists())

    def test_existing_destination(self):
        source = self.note("x/one.md")
        self.new.mkdir()
        marker = self.new / "keep.md"
        marker.write_text("keep")
        self.task(ok=False)
        self.task("--apply", ok=False)
        self.assertEqual(marker.read_text(), "keep")
        self.assertTrue(source.exists())

    def test_recover_interrupted_switch(self):
        self.note("x/one.md")
        self.old.rename(self.backup)
        self.task("--apply", ok=False)
        self.task("--undo")
        self.assertTrue((self.old / "x/one.md").is_file())

    def test_legacy_link(self):
        self.note("global/item.md")
        link = self.home / ".claude/memory"
        link.parent.mkdir()
        link.symlink_to("../Memory/global")
        self.task("--apply")
        self.assertFalse(link.is_symlink())
        self.task("--undo")
        self.assertEqual(link.resolve(), self.old / "global")

    def test_stage_outside_sync(self):
        area = self.home / "memex/x"
        (area / "memory").mkdir(parents=True)
        self.task("--stage", area, area.parent / "export", ok=False)

    def test_shared_profile_needs_review(self):
        area = self.home / "household"
        (area / "memory").mkdir(parents=True)
        (area / "memory/profile.md").write_text("shared")
        self.task("--stage", area, self.home / "export", ok=False)

    def test_archive_rejects_links(self):
        task = TASK.with_name("knowledge-archive")
        source = self.new / "workspace/x/brief.md"
        source.parent.mkdir(parents=True)
        source.symlink_to(self.note("other.md"))
        archive = self.new / "archive/x/topic"

        def archive_file():
            return subprocess.run(
                [task, archive, "header", source],
                capture_output=True,
                env={"HOME": str(self.home), "PATH": os.environ["PATH"]},
            )

        self.assertNotEqual(archive_file().returncode, 0)
        source.unlink()
        source.write_text("brief")
        (self.new / "archive").symlink_to(self.old)
        self.assertNotEqual(archive_file().returncode, 0)
        self.assertTrue(source.exists())

    def test_archive_root(self):
        area = self.home / "memex/daniel"
        area.parent.mkdir()
        area.symlink_to(self.old)
        self.new.symlink_to("memex/daniel")
        source = self.note("workspace/x/brief.md")

        def archive():
            return subprocess.run(
                [
                    TASK.with_name("knowledge-archive"),
                    self.new / "archive/x/topic",
                    "header",
                    self.new / "workspace/x/brief.md",
                ],
                capture_output=True,
                env={"HOME": str(self.home), "PATH": os.environ["PATH"]},
            )

        self.assertNotEqual(archive().returncode, 0)
        self.assertTrue(source.exists())
        area.unlink()
        self.old.rename(area)
        self.assertEqual(archive().returncode, 0)
        self.assertTrue((area / "archive/x/topic/brief.md").is_file())

    def test_links(self):
        self.note("x/a.md")
        (self.old / "other").symlink_to(self.home)
        self.task("--apply", ok=False)
        self.assertFalse(self.new.exists() or self.backup.exists())

    def test_stage_preserves_legacy_history(self):
        area = self.home / "memex/example"
        output = self.home / "export"
        for name in ("archive/old-car.md", "daily/2026-10-10.md"):
            source = area / "memory" / name
            source.parent.mkdir(parents=True)
            source.write_text(name)
        self.task("--stage", area, output)
        self.assertEqual(
            (output / "archive/old-car.md").read_text(), "archive/old-car.md"
        )
        self.assertEqual(
            (output / "archive/daily/2026-10-10.md").read_text(), "daily/2026-10-10.md"
        )
        self.assertFalse(any((output / "wiki").iterdir()))
        self.assertFalse(any((output / "workspace").iterdir()))

    def test_clone(self):
        area = self.home / "memex/daniel"
        (area / "memory").mkdir(parents=True)
        self.old.symlink_to("memex/daniel/memory")
        (area / "wiki").mkdir()
        master = "wiki/_master-index.md"
        (area / master).write_text("# Wiki\n- [[wiki/x/_index|Existing]]\n")
        self.note("x/info.md")
        self.task("--apply", ok=False)
        self.assertFalse(self.new.exists())
        output = self.home / "export"
        self.task("--stage", area, output)
        self.assertEqual((output / master).read_text().count("wiki/x/_index"), 1)
        self.assertTrue((self.old / "x/info.md").exists())
        self.assertTrue((output / "wiki/x/info.md").exists())
        self.task("--stage", area, output, ok=False)
        area.rename(self.home / "old-clone")
        output.rename(area)
        self.task("--apply")
        self.assertEqual(self.new.resolve(), area)
        self.assertFalse(self.old.is_symlink())


if __name__ == "__main__":
    if sys.argv[1:] == ["--list"]:
        print("knowledge_migration")
    else:
        unittest.main(argv=[sys.argv[0]])
