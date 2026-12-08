#!/usr/bin/env python3
"""Tests for when_mentioned.sh: when it starts its hook and what the hook then reads, the Python
reading in mention_corpus.py against the script's, and the word groups of the reference
settings.json against the guard hooks they stand in front of.

Run: python3 claude/dot-claude/hooks/test_when_mentioned.py
"""

import ast
import json
import os
import random
import shlex
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from typing import ClassVar, cast, override
from unittest.mock import patch

sys.dont_write_bytecode = True
import mention_corpus as corpus

HOOKS = Path(__file__).resolve().parent
WRAPPER = HOOKS / "when_mentioned.sh"
SETTINGS = HOOKS.parent / "settings.json"

STAND_IN = "import sys\nsys.stdout.write('ran:' + sys.stdin.read())\n"
NL, BS = "\n", "\\"

# (command, groups, whether the hook starts)
CASES: list[tuple[str, list[str], bool]] = [
    ("git commit -m x", ["git commit"], True),
    ("git status", ["git commit"], False),
    ("ls -la", ["git commit", "gh"], False),
    ("gh pr view 5", ["git commit", "gh"], True),
    ("GIT_TRACE=1 /usr/bin/GIT Commit", ["git commit"], True),
    ("git log --grep revert", ["git commit", "git revert"], True),
    ('g"i"t commit', ["git commit"], True),
    ("g'i't commit", ["git commit"], True),
    ("g$'h' pr view 5", ["gh"], True),
    ("gi" + BS + "t commit", ["git commit"], True),
    ("git com" + BS + NL + "mit -m x", ["git commit"], True),
    ("git" + NL + "commit", ["git commit"], True),
    ("gi" + NL + "t commit", ["git commit"], False),
    ("printf 'gi%st' x", ["git"], False),
    ("echo " + BS + BS + "ngit", ["git"], True),
    ('echo "say ' + BS + '"gh' + BS + '" twice"', ["gh"], True),
    ("ls", [""], True),
]
GROUPS = {
    "block_ai_attribution.py": ["git commit", "gh", "az", "fj"],
    "block_commit_on_main.py": ["git commit", "git rebase", "git cherry-pick", "git revert"],
    "block_dictation_trigger.py": [
        "copper-dictate toggle",
        "copper-dictate retry",
        "cargo toggle",
        "cargo retry",
    ],
    "block_pr_merge.py": ["gh", "az", "curl", "wget", "fj", "merge", "complet", "enqueue"],
    "lint_published_markdown.py": ["gh", "az", "fj"],
}


class WhenMentioned(unittest.TestCase):
    tmp: ClassVar[tempfile.TemporaryDirectory[str]]
    stand_in: ClassVar[Path]

    @classmethod
    @override
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.stand_in = Path(cls.tmp.name, "stand_in.py")
        _ = cls.stand_in.write_text(STAND_IN)

    @classmethod
    @override
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def answer(self, raw: str, groups: list[str]) -> str:
        done = subprocess.run(
            ["bash", str(WRAPPER), str(self.stand_in), *groups],
            input=raw,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        return done.stdout

    def starts(self, raw: str, groups: list[str]) -> bool:
        return self.answer(raw, groups).startswith("ran:")

    def test_starts_the_hook_only_for_a_group_the_command_meets(self) -> None:
        for command, groups, starts in CASES:
            with self.subTest(command=command, groups=groups):
                self.assertEqual(self.starts(corpus.hook_input(command), groups), starts)

    def test_words_outside_the_command_do_not_count(self) -> None:
        payload = {
            "cwd": "/home/someone/git-commit",
            "tool_input": {"command": "ls", "description": "git commit"},
        }
        self.assertEqual(self.answer(json.dumps(payload), ["git commit"]), "")

    def test_the_hook_reads_the_input_as_it_came(self) -> None:
        raw = corpus.hook_input("git commit -m 'a " + BS + BS + ' "b"' + NL + "c'")
        self.assertEqual(self.answer(raw, ["git commit"]).rstrip("\n"), "ran:" + raw.rstrip("\n"))

    def test_starts_the_hook_whenever_it_cannot_tell(self) -> None:
        unreadable = [
            "",
            "not json\n",
            '{"tool_input":{"file_path":"/x"}}\n',
            '{"tool_input":{"command":5}}\n',
            '{"command":"ls"}\n',
        ]
        for raw in unreadable:
            with self.subTest(raw=raw):
                self.assertTrue(self.starts(raw, ["git commit"]))
        self.assertTrue(self.starts(corpus.hook_input("ls"), []))

    def test_an_input_over_the_size_limit_starts_the_hook(self) -> None:
        empty = len(corpus.hook_input(""))
        at_the_limit = corpus.hook_input("x" * (corpus.MAX_INPUT - empty))
        self.assertEqual(len(at_the_limit), corpus.MAX_INPUT)
        self.assertFalse(self.starts(at_the_limit, ["git"]))
        self.assertTrue(
            self.starts(corpus.hook_input("x" * (corpus.MAX_INPUT - empty + 1)), ["git"])
        )

    def test_a_large_input_it_cannot_read_does_not_hold_the_hook_up(self) -> None:
        began = time.monotonic()
        self.assertTrue(self.starts('{"tool_input": {"x": "' + "y" * 250_000 + '"}}', ["gh"]))
        self.assertLess(time.monotonic() - began, 3)

    def test_the_python_reading_agrees_with_the_script(self) -> None:
        dice = random.Random(1)
        pieces = [
            "g",
            "i",
            "t",
            "h",
            " ",
            "commit",
            "'",
            '"',
            BS,
            NL,
            "$",
            "\t",
            "G",
            "é",
            "{",
            ":",
        ]
        commands = [command for command, _, _ in CASES]
        commands += ["".join(dice.choices(pieces, k=dice.randint(1, 14))) for _ in range(50)]
        raws = [corpus.hook_input(command) for command in commands] + [
            "",
            '{"command":"git commit"}\n',
        ]
        for raw in raws:
            for groups in (["git commit"], ["gh", "git"], list[str]()):
                with self.subTest(raw=raw, groups=groups):
                    self.assertEqual(corpus.met(raw, groups), self.starts(raw, groups))


class ReferenceSettings(unittest.TestCase):
    def test_the_bash_guards_as_wired(self) -> None:
        hooks = cast(
            "dict[str, list[dict[str, object]]]", json.loads(SETTINGS.read_text())["hooks"]
        )
        commands = [
            handler["command"]
            for group in hooks["PreToolUse"]
            if group.get("matcher") == "Bash"
            for handler in cast("list[dict[str, str]]", group["hooks"])
        ]
        there = "$HOME/.claude/hooks"
        wired = [
            f"bash {there}/when_mentioned.sh {there}/{hook} {shlex.join(groups)}"
            for hook, groups in GROUPS.items()
        ]
        self.assertEqual(sorted(commands), sorted([*wired, f"python3 {there}/block_disk_wipe.py"]))
        self.assertEqual(corpus.groups_by_hook(SETTINGS), GROUPS)

    def test_no_guard_speaks_about_a_command_its_groups_leave_out(self) -> None:
        literals = set[str]()
        for hook in GROUPS:
            tree = ast.parse((HOOKS / f"test_{hook}").read_text())
            literals |= {
                node.value
                for node in ast.walk(tree)
                if isinstance(node, ast.Constant) and isinstance(node.value, str)
            }
        self.assertGreater(len(literals), 1000)
        isolated = {"HOME": "", "GIT_CONFIG_GLOBAL": os.devnull}
        with tempfile.TemporaryDirectory() as home, patch.dict(os.environ, isolated):
            os.environ["HOME"] = home
            # On main, so that block_commit_on_main.py refuses what it would refuse.
            _ = subprocess.run(["git", "init", "-q", "-b", "main", home], check=True)
            for hook, groups in GROUPS.items():
                module, left_out = corpus.load(hook), 0
                for literal in literals:
                    raw = corpus.hook_input(literal, home)
                    if not corpus.met(raw, groups):
                        left_out += 1
                        self.assertIsNone(corpus.says(module, raw), f"{hook} on {literal!r}")
                self.assertGreater(left_out, 100, hook)


class WhatOnlyOneWordCatches(unittest.TestCase):
    """Commands a guard refuses that meet a single one of its groups."""

    tmp: ClassVar[tempfile.TemporaryDirectory[str]]
    home: ClassVar[str]

    @classmethod
    @override
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.home = cls.tmp.name
        _ = subprocess.run(["git", "init", "-q", "-b", "main", cls.home], check=True)
        files = {
            "aliases.yml": "land: pr merge --squash\n",
            "query.json": '{"query": "mutation { mergePullRequest(input: {}) { id } }"}',
            "done.json": '{"status": "completed"}',
        }
        for name, body in files.items():
            _ = Path(cls.home, name).write_text(body)

    @classmethod
    @override
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def refused_and_met(self, hook: str, command: str, word: str) -> None:
        raw = corpus.hook_input(command, self.home)
        with patch.dict(os.environ, {"HOME": self.home, "GIT_CONFIG_GLOBAL": os.devnull}):
            said = corpus.says(corpus.load(hook), raw)
        self.assertIsNotNone(said, command)
        answer = cast("dict[str, dict[str, str]]", json.loads(said[1] if said else "{}"))
        self.assertEqual(answer["hookSpecificOutput"]["permissionDecision"], "deny", command)
        met = [group for group in GROUPS[hook] if corpus.met(raw, [group])]
        self.assertEqual(met, [word], command)

    def test_a_merge_that_lies_in_a_file(self) -> None:
        merge = "block_pr_merge.py"
        self.refused_and_met(merge, "gh alias import aliases.yml", "gh")
        self.refused_and_met(
            merge, "curl -X POST --data @query.json https://api.github.com/graphql", "curl"
        )
        self.refused_and_met(
            merge,
            "az rest --method patch --body @done.json"
            + " --uri https://dev.azure.com/o/p/_apis/git/pullrequests/5",
            "az",
        )

    def test_each_write_to_a_protected_branch(self) -> None:
        for write in ("commit", "rebase", "cherry-pick", "revert"):
            with self.subTest(write=write):
                self.refused_and_met(
                    "block_commit_on_main.py", f"git {write} abc1234", f"git {write}"
                )


if __name__ == "__main__":
    _ = unittest.main()
