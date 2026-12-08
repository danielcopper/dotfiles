#!/usr/bin/env python3
"""Tests for memory_inject.py and its wiring in the reference settings.json.

Run: python3 claude/dot-claude/hooks/test_memory_inject.py
"""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

HOOK = Path(__file__).with_name("memory_inject.py")
SETTINGS = Path(__file__).parent.parent / "settings.json"
_spec = importlib.util.spec_from_file_location("memory_inject", HOOK)
assert _spec and _spec.loader
hook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hook)

INDEX = "# sample index\n\n- [note.md](note.md) — a note\n"


class MemoryInject(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.home = Path(scratch.name) / "home"
        self.repo = Path(scratch.name) / "sample"
        (self.home / "Memory" / "sample").mkdir(parents=True)
        (self.home / "Memory" / "sample" / "MEMORY.md").write_text(INDEX)
        self.repo.mkdir()
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True, env=self.env())
        self.session = f"test-{uuid.uuid4()}"
        self.addCleanup(hook.marker_path(self.session).unlink, missing_ok=True)

    def env(self):
        return {**os.environ, "HOME": str(self.home), "GIT_CONFIG_GLOBAL": os.devnull}

    def run_hook(self, event):
        payload = json.dumps({"hook_event_name": event, "session_id": self.session, "cwd": str(self.repo)})
        proc = subprocess.run(
            [sys.executable, str(HOOK)], input=payload, capture_output=True, text=True, check=True, env=self.env()
        )
        return json.loads(proc.stdout)["hookSpecificOutput"] if proc.stdout.strip() else None

    def injected(self, event):
        out = self.run_hook(event)
        if out is None:
            self.fail("the hook printed nothing")
        return out

    def test_session_start_gets_the_repo_index(self):
        out = self.injected("SessionStart")
        self.assertEqual(out["hookEventName"], "SessionStart")
        self.assertIn(INDEX.strip(), out["additionalContext"])

    def test_answers_under_the_event_that_called_it(self):
        self.assertEqual(self.injected("PreToolUse")["hookEventName"], "PreToolUse")

    def test_second_event_of_a_session_injects_nothing(self):
        self.injected("SessionStart")
        self.assertIsNone(self.run_hook("SessionStart"))


class ReferenceSettings(unittest.TestCase):
    def commands(self, event):
        groups = json.loads(SETTINGS.read_text())["hooks"].get(event, [])
        return [handler["command"] for group in groups for handler in group["hooks"]]

    def test_wires_the_hook_to_session_start_only(self):
        self.assertTrue(any(command.endswith("/memory_inject.py") for command in self.commands("SessionStart")))
        self.assertFalse(any("memory_inject.py" in command for command in self.commands("PreToolUse")))


if __name__ == "__main__":
    unittest.main()
