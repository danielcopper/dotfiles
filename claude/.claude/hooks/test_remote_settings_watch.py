#!/usr/bin/env python3
"""Unit tests for remote_settings_watch: which values the policy diff redacts.

Run: python3 claude/.claude/hooks/test_remote_settings_watch.py
"""

import importlib.util
import unittest
from pathlib import Path

HOOK = Path(__file__).with_name("remote_settings_watch.py")
_spec = importlib.util.spec_from_file_location("remote_settings_watch", HOOK)
assert _spec and _spec.loader
hook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hook)

# Built at runtime and low in entropy, so the source holds nothing a secret scanner flags.
OPENAI_SHAPED = "sk-" + "x" * 40
GITHUB_SHAPED = "ghp_" + "x" * 36
SLACK_SHAPED = "xoxb-" + "1" * 12
JWT_SHAPED = "eyJ" + "x" * 20 + "." + "eyJ" + "y" * 20 + "." + "z" * 20
LONG_RUN = "Q" * 32


def diff(prev, curr):
    return "\n".join(hook.diff_dict(prev, curr))


class TokenShapedValues(unittest.TestCase):
    def assert_redacted(self, text, token):
        self.assertNotIn(token, text)
        self.assertIn("redacted", text)

    def test_token_under_a_plain_key_is_redacted_when_added(self):
        self.assert_redacted(diff({"env": {}}, {"env": {"FOO": OPENAI_SHAPED}}), OPENAI_SHAPED)

    def test_token_under_a_plain_key_is_redacted_when_changed(self):
        self.assert_redacted(diff({"env": {"FOO": "a"}}, {"env": {"FOO": GITHUB_SHAPED}}), GITHUB_SHAPED)

    def test_token_under_a_plain_key_is_redacted_when_removed(self):
        self.assert_redacted(diff({"env": {"FOO": SLACK_SHAPED}}, {"env": {}}), SLACK_SHAPED)

    def test_token_under_a_nested_plain_key_is_redacted(self):
        prev = {"mcp": {"servers": {"x": {"args": []}}}}
        curr = {"mcp": {"servers": {"x": {"args": ["--flag", JWT_SHAPED]}}}}
        self.assert_redacted(diff(prev, curr), JWT_SHAPED)

    def test_a_long_unbroken_run_is_redacted(self):
        self.assert_redacted(diff({}, {"note": f"value {LONG_RUN}"}), LONG_RUN)

    def test_a_short_plain_value_is_shown(self):
        self.assertIn('"opus"', diff({"model": "sonnet"}, {"model": "opus"}))

    def test_a_path_with_dots_is_shown(self):
        path = "/home/someone/.config/some-tool/settings.json"
        self.assertIn(path, diff({}, {"file": path}))


if __name__ == "__main__":
    unittest.main()
