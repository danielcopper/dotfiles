#!/usr/bin/env python3
"""Tests that Codex's hooks.json guards Bash with the same hooks as Claude Code's reference settings.json.

Run: python3 claude/dot-claude/hooks/test_codex_hooks.py
"""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

HOOKS = Path(__file__).parent
SETTINGS = HOOKS.parent / "settings.json"
CODEX_HOOKS = HOOKS.parents[2] / "codex" / "dot-codex" / "hooks.json"


def pre_tool_use(path, key):
    return json.loads(path.read_text())[key]["PreToolUse"]


class CodexGuards(unittest.TestCase):
    def test_bash_is_guarded_by_the_same_hooks_as_claude(self):
        self.assertEqual(pre_tool_use(CODEX_HOOKS, "hooks"), pre_tool_use(SETTINGS, "hooks"))

    def test_a_merge_in_codex_input_is_denied(self):
        payload = {
            "session_id": "s",
            "turn_id": "t",
            "tool_use_id": "u",
            "cwd": "/",
            "hook_event_name": "PreToolUse",
            "tool_name": "Bash",
            "tool_input": {"command": "gh pr merge 5 --squash"},
        }
        with tempfile.TemporaryDirectory() as home:
            hooks_dir = Path(home) / ".claude"
            hooks_dir.mkdir()
            (hooks_dir / "hooks").symlink_to(HOOKS)
            env = {**os.environ, "HOME": home}
            decisions = []
            for group in pre_tool_use(CODEX_HOOKS, "hooks"):
                for handler in group["hooks"]:
                    proc = subprocess.run(
                        ["bash", "-c", handler["command"]],
                        input=json.dumps(payload),
                        capture_output=True,
                        text=True,
                        env=env,
                        check=False,
                    )
                    if proc.stdout.strip():
                        decisions.append(json.loads(proc.stdout)["hookSpecificOutput"]["permissionDecision"])
        self.assertEqual(decisions, ["deny"])


if __name__ == "__main__":
    unittest.main()
