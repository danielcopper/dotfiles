#!/usr/bin/env python3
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
    return [group for group in json.loads(path.read_text())[key]["PreToolUse"] if group["matcher"] == "Bash"]


class AgentHistory(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.home = Path(home.name)
        (self.home / ".codex").symlink_to(CODEX_HOOKS.parent)
        self.events = json.loads(CODEX_HOOKS.read_text())["hooks"]

    def invoke(self, event, **fields):
        groups = [g for g in self.events[event] if g.get("matcher") in (None, "spawn_agent")]
        handler, = [h for group in groups for h in group["hooks"]]
        payload = {"hook_event_name": event, "session_id": "s", "turn_id": "t", **fields}
        output = subprocess.check_output(
            ["sh", "-c", handler["command"]], input=json.dumps(payload), stderr=subprocess.PIPE,
            text=True, env={"PATH": os.environ["PATH"], "HOME": str(self.home)},
        )
        if not output:
            return {}
        decision = json.loads(output)["hookSpecificOutput"]
        self.assertEqual(decision["hookEventName"], event)
        return decision

    def spawn(self, args, **fields):
        return self.invoke("PreToolUse", tool_name="spawn_agent", tool_input=args, **fields)

    def test_default_preserves_every_other_argument(self):
        args = {"task_name": "review", "message": "Read the brief", "reasoning_effort": "high"}
        decision = self.spawn(args)
        self.assertEqual(decision["permissionDecision"], "allow")
        self.assertEqual(decision["updatedInput"], {**args, "fork_turns": "none"})
        self.assertEqual(self.spawn(decision["updatedInput"]), {})

    def test_invalid_input_and_unavailable_cache_cannot_allow_history(self):
        args = {"task_name": "review", "fork_turns": "all"}
        self.assertEqual(self.invoke("UserPromptSubmit", prompt=None), {})
        self.assertEqual(self.spawn(None)["permissionDecision"], "deny")
        for missing in ("", None):
            self.invoke("UserPromptSubmit", prompt="fork_turns=all review", turn_id=missing)
            self.assertEqual(self.spawn(args, turn_id=missing)["permissionDecision"], "deny")
        (self.home / ".cache").touch()
        with self.assertRaises(subprocess.CalledProcessError) as failure:
            self.invoke("UserPromptSubmit", prompt="fork_turns=all review")
        self.assertEqual(failure.exception.returncode, 2)
        self.assertEqual(self.spawn(args)["permissionDecision"], "deny")

    def test_child_cannot_create_or_consume_a_grant(self):
        args = {"task_name": "review", "fork_turns": "all"}
        self.invoke("UserPromptSubmit", prompt="fork_turns=all review", agent_id="child")
        self.assertEqual(self.spawn(args)["permissionDecision"], "deny")
        self.invoke("UserPromptSubmit", prompt="fork_turns=all review")
        self.assertEqual(self.spawn(args, agent_id="child")["permissionDecision"], "deny")
        self.assertEqual(self.spawn(args), {})

    def test_exception_is_explicit_and_scoped(self):
        args = {"task_name": "review", "message": "fork_turns=all review", "fork_turns": "all"}
        for mode in ("all", None, "invalid"):
            self.assertEqual(self.spawn({**args, "fork_turns": mode})["permissionDecision"], "deny")
        self.invoke("UserPromptSubmit", prompt="Example: fork_turns=all review")
        self.assertEqual(self.spawn(args)["permissionDecision"], "deny")
        self.invoke("UserPromptSubmit", prompt="fork_turns=all review\nCheck the diff")
        for fields in ({"turn_id": "later"}, {"session_id": "other"}):
            self.assertEqual(self.spawn(args, **fields)["permissionDecision"], "deny")
        self.assertEqual(self.spawn({**args, "task_name": "other"})["permissionDecision"], "deny")
        self.assertEqual(self.spawn(args), {})
        self.assertEqual(self.spawn(args)["permissionDecision"], "deny")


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
