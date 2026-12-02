#!/usr/bin/env python3
"""Tests for usage-check.py, in a throwaway home with a stand-in claude.

Run: python3 -I tests/herdr-app/usage-check-test.py
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECK = Path(__file__).with_name("usage-check.py")
SID = "0b5c3a52-1f2e-4d6a-9c1b-7e8f9a0b1c2d"
SECRET = "words-of-the-session"


def reply(**usage):
    u = {"input_tokens": 1, "cache_creation_input_tokens": 2, "cache_read_input_tokens": 3, **usage}
    return {"type": "assistant", "isSidechain": False, "cwd": "/w/dotfiles", "gitBranch": "main",
            "message": {"model": "claude-opus-5-5", "content": SECRET, "usage": {k: v for k, v in u.items() if v is not None}}}


COMPACT = {"type": "system", "subtype": "compact_boundary", "isSidechain": False,
           "compactMetadata": {"trigger": "auto", "preTokens": 390000, "postTokens": 18000}}
REPORT = {"type": "assistant", "usage_report": {"rate_limits": {
    "limits": [{"kind": "weekly_all", "percent": 31, "resets_at": "2027-01-15T08:00:00.032307+00:00", "severity": "normal"},
               {"kind": "weekly_scoped", "percent": 0, "resets_at": "2027-01-15T08:00:00+00:00", "severity": "normal",
                "scope": {"model": {"display_name": "Fable"}}}],
    "extra_usage": {"is_enabled": False}}}}


class UsageCheck(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        (self.home / ".claude" / "sessions").mkdir(parents=True)
        self.project = self.home / ".claude" / "projects" / "-w-dotfiles"
        self.project.mkdir(parents=True)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.session({"pid": os.getpid(), "sessionId": SID, "cwd": "/w/dotfiles"})
        self.transcript([COMPACT, reply()])
        self.claude(REPORT)

    def tearDown(self):
        self.tmp.cleanup()

    def session(self, data, pid=None):
        (self.home / ".claude" / "sessions" / f"{pid or os.getpid()}.json").write_text(json.dumps(data))

    def transcript(self, records, folder=None):
        (folder or self.project).mkdir(parents=True, exist_ok=True)
        (folder or self.project).joinpath(f"{SID}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in records))

    def claude(self, report):
        out = self.root / "usage.jsonl"
        out.write_text(json.dumps({"type": "system"}) + "\n" + json.dumps(report) + "\n")
        stub = self.bin / "claude"
        stub.write_text(f"#!/bin/sh\necho \"$@\" > '{self.root}/argv'\ncat '{out}'\n")
        stub.chmod(0o755)

    def run_check(self, *more):
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home)}
        r = subprocess.run([sys.executable, "-I", str(CHECK), "--home", str(self.home), *more], capture_output=True, text=True, env=env)
        self.assertNotIn(SECRET, r.stdout + r.stderr)
        self.assertNotIn("/w/dotfiles", r.stdout + r.stderr)
        return r.returncode, r.stdout.splitlines()

    def test_every_field_found_passes(self):
        code, lines = self.run_check()
        self.assertEqual(code, 0, lines)
        self.assertTrue(all(line.startswith("pass  ") for line in lines), lines)
        self.assertIn("pass  reply: message.usage.cache_read_input_tokens", lines)
        self.assertIn("pass  /usage: weekly_scoped scope.model.display_name", lines)
        self.assertEqual((self.root / "argv").read_text().split(), ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--settings", '{"disableAllHooks":true}'])

    def test_a_field_gone_fails_and_names_it(self):
        self.transcript([reply(cache_read_input_tokens=None)])
        code, lines = self.run_check("--no-usage")
        self.assertEqual(code, 1)
        self.assertIn("FAIL  reply: message.usage.cache_read_input_tokens", lines)
        self.assertIn("not seen  compaction: compactMetadata", lines)
        self.assertFalse(any(line.endswith("/usage: usage_report.rate_limits.limits") for line in lines), "--no-usage runs no claude")

    def test_a_new_limit_kind_or_no_report_fails(self):
        self.claude({**REPORT, "usage_report": {"rate_limits": {"limits": [{"kind": "monthly", "percent": 1, "resets_at": None, "severity": "normal"}], "extra_usage": {"is_enabled": False}}}})
        self.assertIn("FAIL  /usage: every limit's kind is one the bar knows", self.run_check()[1])
        self.claude({"type": "assistant"})
        code, lines = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn("FAIL  /usage: usage_report.rate_limits.limits", lines)

    def test_the_transcript_found_by_its_session_alone(self):
        (self.project / f"{SID}.jsonl").unlink()
        self.transcript([reply()], self.home / ".claude" / "projects" / "-w-cut")
        code, lines = self.run_check("--no-usage")
        self.assertEqual(code, 0, lines)
        self.assertIn("pass  transcript: under projects/", lines)

    def test_no_live_session(self):
        (self.home / ".claude" / "sessions" / f"{os.getpid()}.json").unlink()
        self.session({"pid": 999999999, "sessionId": SID, "cwd": "/w/dotfiles"}, pid=999999999)
        code, _ = self.run_check()
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
