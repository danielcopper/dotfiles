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
from datetime import date
from pathlib import Path

HOOK = Path(__file__).with_name("memory_inject.py")
SETTINGS = Path(__file__).parent.parent / "settings.json"
CLAUDE_MD = Path(__file__).parent.parent / "CLAUDE.md"
CODEX_HOOKS = Path(__file__).parents[3] / "codex" / "dot-codex" / "hooks.json"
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

    def answer(self, payload, *args):
        proc = subprocess.run(
            [sys.executable, str(HOOK), *args], input=payload, capture_output=True, text=True, check=True, env=self.env()
        )
        return json.loads(proc.stdout) if proc.stdout.strip() else {}

    def event(self, *args, **fields):
        return self.answer(json.dumps({"session_id": self.session, "cwd": str(self.repo), **fields}), *args)

    def run_hook(self, event):
        return self.event(hook_event_name=event).get("hookSpecificOutput")

    def logged(self):
        log = self.home / ".claude" / "hooks" / "logs" / "memory_injection.jsonl"
        return [json.loads(line)["event"] for line in log.read_text().splitlines()]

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

    def test_a_compaction_injects_again_and_a_resume_does_not(self):
        self.injected("SessionStart")
        after = self.event(hook_event_name="SessionStart", source="compact")
        self.assertIn(INDEX.strip(), after["hookSpecificOutput"]["additionalContext"])
        self.assertEqual(self.event(hook_event_name="SessionStart", source="resume"), {})

    @unittest.skipIf(os.geteuid() == 0, "root reads a file whatever its mode")
    def test_an_index_it_cannot_read_is_named_and_read_at_the_next_event(self):
        index = self.home / "Memory" / "sample" / "MEMORY.md"
        index.chmod(0)
        self.addCleanup(index.chmod, 0o644)
        said = self.event(hook_event_name="SessionStart")
        self.assertEqual(list(said), ["systemMessage"])
        self.assertIn(str(index), said["systemMessage"])
        index.chmod(0o644)
        self.injected("SessionStart")

    @unittest.skipIf(os.geteuid() == 0, "root reads a file whatever its mode")
    def test_an_index_unread_at_a_compaction_is_read_at_the_next_event(self):
        self.injected("SessionStart")
        index = self.home / "Memory" / "sample" / "MEMORY.md"
        index.chmod(0)
        self.addCleanup(index.chmod, 0o644)
        self.assertIn(str(index), self.event(hook_event_name="SessionStart", source="compact")["systemMessage"])
        index.chmod(0o644)
        after = self.event(hook_event_name="SessionStart", source="resume")
        self.assertIn(INDEX.strip(), after["hookSpecificOutput"]["additionalContext"])

    @unittest.skipIf(os.geteuid() == 0, "root reads a file whatever its mode")
    def test_what_it_could_read_is_injected_beside_the_warning(self):
        daily = self.home / "Memory" / "global" / "daily" / f"{date.today().isoformat()}.md"
        daily.parent.mkdir(parents=True)
        daily.write_text("## 10:00 — a note\n")
        daily.chmod(0)
        self.addCleanup(daily.chmod, 0o644)
        for _ in range(2):
            said = self.event(hook_event_name="SessionStart")
            self.assertIn(INDEX.strip(), said["hookSpecificOutput"]["additionalContext"])
            self.assertIn(str(daily), said["systemMessage"])

    @unittest.skipIf(os.geteuid() == 0, "root enters a directory whatever its mode")
    def test_an_index_in_a_directory_it_cannot_enter_is_named(self):
        tier = self.home / "Memory" / "sample"
        tier.chmod(0)
        self.addCleanup(tier.chmod, 0o755)
        said = self.event(hook_event_name="SessionStart")
        self.assertEqual(list(said), ["systemMessage"])
        self.assertIn(str(tier / "MEMORY.md"), said["systemMessage"])

    def test_an_index_that_is_a_link_to_nothing_is_named(self):
        index = self.home / "Memory" / "sample" / "MEMORY.md"
        index.unlink()
        index.symlink_to(self.home / "gone.md")
        self.assertIn(str(index), self.event(hook_event_name="SessionStart")["systemMessage"])

    def test_a_memory_file_that_is_not_text_is_named(self):
        index = self.home / "Memory" / "sample" / "MEMORY.md"
        index.write_bytes(b"\xff\xfe")
        self.assertIn(str(index), self.event(hook_event_name="SessionStart")["systemMessage"])

    def test_an_error_inside_the_hook_is_shown(self):
        for payload in ("[]", "not json"):
            with self.subTest(payload=payload):
                said = self.answer(payload)
                self.assertEqual(list(said), ["systemMessage"])
                self.assertIn("memory_inject", said["systemMessage"])

    def test_the_global_index_comes_first_only_when_asked_for(self):
        (self.home / "Memory" / "global").mkdir()
        (self.home / "Memory" / "global" / "MEMORY.md").write_text("# global index\n")
        context = self.event("--global-index", hook_event_name="SessionStart")["hookSpecificOutput"]["additionalContext"]
        self.assertLess(context.index("# global index"), context.index(INDEX.strip()))
        self.session = f"test-{uuid.uuid4()}"
        self.addCleanup(hook.marker_path(self.session).unlink, missing_ok=True)
        self.assertNotIn("# global index", self.injected("SessionStart")["additionalContext"])

    def test_the_cap_without_the_flag_stays_under_claudes_limit(self):
        (self.home / "Memory" / "sample" / "MEMORY.md").write_text(INDEX + "x" * 20_000)
        self.assertEqual(len(self.injected("SessionStart")["additionalContext"]), 9_500)

    def test_max_chars_moves_the_cap(self):
        (self.home / "Memory" / "sample" / "MEMORY.md").write_text(INDEX + "x" * 20_000)
        context = self.event("--max-chars", "15000", hook_event_name="SessionStart")["hookSpecificOutput"]["additionalContext"]
        self.assertEqual(len(context), 15_000)
        self.assertIn("cut at the size cap", context)

    def test_a_session_with_nothing_to_inject_is_not_looked_at_twice(self):
        (self.home / "Memory" / "sample" / "MEMORY.md").unlink()
        self.assertEqual(self.event(hook_event_name="PreToolUse"), {})
        self.assertEqual(self.event(hook_event_name="PreToolUse"), {})
        self.assertEqual(self.logged(), ["nothing_to_inject", "skip_already_injected"])


class ReferenceSettings(unittest.TestCase):
    def commands(self, event):
        groups = json.loads(SETTINGS.read_text())["hooks"].get(event, [])
        return [handler["command"] for group in groups for handler in group["hooks"]]

    def test_wires_the_hook_to_session_start_only(self):
        self.assertTrue(any(command.endswith("/memory_inject.py") for command in self.commands("SessionStart")))
        self.assertFalse(any("memory_inject.py" in command for command in self.commands("PreToolUse")))


class ReferenceCodexHooks(unittest.TestCase):
    def test_wires_the_hook_to_session_start_with_the_global_index_uncut(self):
        groups = json.loads(CODEX_HOOKS.read_text())["hooks"]["SessionStart"]
        handlers = [handler for group in groups for handler in group["hooks"] if "memory_inject.py" in handler["command"]]
        self.assertEqual(len(handlers), 1)
        self.assertEqual(
            handlers[0]["command"].split(),
            ["python3", "$HOME/.claude/hooks/memory_inject.py", "--global-index", "--max-chars", "40000"],
        )
        self.assertEqual(handlers[0]["additionalContextLimit"], 0)


class ReferenceClaudeMd(unittest.TestCase):
    def test_imports_the_shared_rules(self):
        self.assertIn("@~/.agents/AGENTS.md", CLAUDE_MD.read_text().splitlines())


if __name__ == "__main__":
    unittest.main()
