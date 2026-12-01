#!/usr/bin/env python3
"""Unit tests for utils/repo: which root main_repo_root names.

Run: python3 claude/.claude/hooks/test_repo.py
"""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

_HOOKS = Path(__file__).parent
sys.path.insert(0, str(_HOOKS / "utils"))
from repo import main_repo_root

GIT = [
    "git",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.invalid",
]


def git(cwd, *args):
    _ = subprocess.run([*GIT, "-C", str(cwd), *args], check=True, capture_output=True, text=True)


class MainRepoRoot(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name).resolve()
        env = {
            "HOME": str(self.base / "home"),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CEILING_DIRECTORIES": str(self.base),
        }
        self.env = patch.dict(os.environ, env)
        _ = self.env.start()
        self.repo = self.base / "proj"
        self.repo.mkdir()
        git(self.repo, "init", "-q", "-b", "main")
        git(self.repo, "commit", "-q", "--allow-empty", "-m", "init")

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def test_the_main_checkout_names_itself(self):
        self.assertEqual(main_repo_root(self.repo), self.repo)

    def test_a_linked_worktree_names_the_main_checkout(self):
        worktree = self.base / "proj.worktrees" / "feat" / "x"
        git(self.repo, "worktree", "add", "-q", "-b", "feat/x", str(worktree))
        self.assertEqual(main_repo_root(worktree), self.repo)

    def test_a_plain_directory_names_none(self):
        plain = self.base / "plain"
        plain.mkdir()
        self.assertIsNone(main_repo_root(plain))


if __name__ == "__main__":
    unittest.main()
