#!/usr/bin/env python3
"""Run: python3 claude/dot-claude/hooks/test_codex_hooks.py"""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

HOOKS = Path(__file__).parent
SETTINGS = HOOKS.parent / "settings.json"
CODEX_HOOKS = HOOKS.parents[2] / "codex" / "dot-codex" / "hooks.json"
CODEX_CONFIG = CODEX_HOOKS.with_name("config.toml")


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
            decisions, failures = [], []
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
                    if proc.returncode != 0:
                        failures.append((handler["command"], proc.returncode, proc.stderr))
                    if proc.stdout.strip():
                        decisions.append(json.loads(proc.stdout)["hookSpecificOutput"]["permissionDecision"])
        self.assertEqual(failures, [])
        self.assertEqual(decisions, ["deny"])


@unittest.skipUnless(shutil.which("codex"), "codex not installed")
class CodexSkillSwitches(unittest.TestCase):
    def test_a_listed_account_skill_is_off_and_another_skill_stays_on(self):
        with tempfile.TemporaryDirectory() as home:
            (Path(home) / ".codex").mkdir()
            shutil.copy(CODEX_CONFIG, Path(home) / ".codex" / "config.toml")
            for name, marker in (("docx", "DOCX-MARKER"), ("zz-kept", "KEPT-MARKER")):
                skill = Path(home) / ".agents" / "skills" / "synced" / "bucket" / name
                skill.mkdir(parents=True)
                (skill / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {marker}\n---\n")
            proc = subprocess.run(
                ["codex", "debug", "prompt-input"],
                capture_output=True,
                text=True,
                cwd=home,
                env={"PATH": os.environ["PATH"], "HOME": home},
                check=True,
                timeout=60,
            )
        self.assertIn("KEPT-MARKER", proc.stdout)
        self.assertNotIn("DOCX-MARKER", proc.stdout)


if __name__ == "__main__":
    unittest.main()
