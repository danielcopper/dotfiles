#!/usr/bin/env python3
"""Black-box tests for block_dictation_trigger.py: feed it hook input, assert the decision.

Run: python3 claude/dot-claude/hooks/test_block_dictation_trigger.py
"""

import json
import subprocess
import sys
import unittest
from pathlib import Path

HOOK = Path(__file__).with_name("block_dictation_trigger.py")


def run(command):
    payload = json.dumps({"tool_input": {"command": command}, "cwd": "/home/someone/project"})
    proc = subprocess.run(
        [sys.executable, str(HOOK)], input=payload, capture_output=True, text=True, check=True
    )
    if not proc.stdout.strip():
        return None
    return json.loads(proc.stdout)["hookSpecificOutput"]["permissionDecision"]


PASSES = [
    "copper-dictate cancel",
    "copper-dictate daemon",
    "/var/tmp/x/copper-dictate install-desktop",
    "copper-dictate --help",
    "copper-dictate help",
    "journalctl --user -u copper-dictate --since -5min",
    "systemctl --user restart copper-dictate.service",
    "cargo nextest run --locked -E 'test(toggle)'",
    "cargo run -- cancel",
    "git commit -m 'feat: copper-dictate toggle prints the text'",
    "cat > notes.md <<'EOF'\ncopper-dictate toggle starts a dictation\nEOF",
    "echo 'run copper-dictate toggle yourself'",
]

DENIED = [
    "copper-dictate toggle",
    "copper-dictate toggle --no-print",
    "/var/tmp/copper-dictate-14/copper-dictate-v0.0.0-x86_64-linux/copper-dictate toggle --no-print & sleep 1",
    "sleep 3; copper-dictate toggle",
    "copper-dictate retry",
    "timeout 5 copper-dictate retry --no-print",
    "cargo run --release -- toggle",
    "cd repo && cargo run -- retry",
    "env RUST_LOG=debug copper-dictate toggle",
    "(copper-dictate toggle)",
]


class DictationTrigger(unittest.TestCase):
    def test_passes(self):
        for command in PASSES:
            with self.subTest(command=command):
                self.assertIsNone(run(command))

    def test_denied(self):
        for command in DENIED:
            with self.subTest(command=command):
                self.assertEqual(run(command), "deny")

    def test_garbage_input_passes(self):
        proc = subprocess.run([sys.executable, str(HOOK)], input="not json", capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(proc.stdout, "")


if __name__ == "__main__":
    unittest.main()
