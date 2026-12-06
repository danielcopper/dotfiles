#!/usr/bin/env python3
"""Unit tests for remote_settings_watch: which values the policy diff redacts.

Run: python3 claude/dot-claude/hooks/test_remote_settings_watch.py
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
OPENAI_SHAPED = "sk-" + "x" * 20
GITHUB_SHAPED = "ghp_" + "x" * 20
GITHUB_PAT_SHAPED = "github_pat_" + "x" * 20
SLACK_SHAPED = "xoxb-" + "1" * 12
JWT_SHAPED = "eyJ" + "x" * 20 + "." + "eyJ" + "y" * 20 + "." + "z" * 20
MIXED_RUN = "a1" * 16


def diff(prev, curr):
    return "\n".join(hook.diff_dict(prev, curr))


class TokenShapedValues(unittest.TestCase):
    def assert_redacted(self, text, token):
        self.assertNotIn(token, text)
        self.assertIn("redacted", text)

    def test_token_under_a_plain_key_is_redacted_when_added(self):
        self.assert_redacted(diff({"env": {}}, {"env": {"FOO": OPENAI_SHAPED}}), OPENAI_SHAPED)

    def test_token_under_a_plain_key_is_redacted_when_changed(self):
        self.assert_redacted(
            diff({"env": {"FOO": "a"}}, {"env": {"FOO": GITHUB_SHAPED}}), GITHUB_SHAPED
        )

    def test_token_under_a_plain_key_is_redacted_when_removed(self):
        self.assert_redacted(diff({"env": {"FOO": SLACK_SHAPED}}, {"env": {}}), SLACK_SHAPED)

    def test_github_pat_under_a_plain_key_is_redacted(self):
        self.assert_redacted(diff({}, {"FOO": GITHUB_PAT_SHAPED}), GITHUB_PAT_SHAPED)

    def test_token_in_a_whole_added_section_is_redacted(self):
        self.assert_redacted(diff({}, {"env": {"FOO": OPENAI_SHAPED}}), OPENAI_SHAPED)

    def test_token_in_a_whole_removed_section_is_redacted(self):
        self.assert_redacted(diff({"env": {"FOO": OPENAI_SHAPED}}, {}), OPENAI_SHAPED)

    def test_token_under_a_nested_plain_key_is_redacted(self):
        prev = {"mcp": {"servers": {"x": {"args": []}}}}
        curr = {"mcp": {"servers": {"x": {"args": ["--flag", JWT_SHAPED]}}}}
        self.assert_redacted(diff(prev, curr), JWT_SHAPED)

    def test_a_long_run_of_letters_and_digits_is_redacted(self):
        self.assert_redacted(diff({}, {"note": f"value {MIXED_RUN}"}), MIXED_RUN)

    def test_a_mixed_run_one_below_the_length_is_shown(self):
        run = MIXED_RUN[:31]
        self.assertIn(run, diff({}, {"note": run}))

    def test_a_long_mcp_tool_name_is_shown(self):
        tool = "mcp__claude_ai_Google_Calendar__list_events"
        self.assertIn(tool, diff({"permissions": {"deny": []}}, {"permissions": {"deny": [tool]}}))

    def test_a_long_path_without_dots_is_shown(self):
        path = "/usr/share/applications/some-long-launcher-name"
        self.assertIn(path, diff({}, {"file": path}))

    def test_a_short_plain_value_is_shown(self):
        self.assertIn('"opus"', diff({"model": "sonnet"}, {"model": "opus"}))

    def test_a_path_with_dots_is_shown(self):
        path = "/home/someone/.config/some-tool/settings.json"
        self.assertIn(path, diff({}, {"file": path}))


class SecretKeys(unittest.TestCase):
    def assert_hidden(self, text, *values):
        for value in values:
            self.assertNotIn(value, text)
        self.assertIn("redacted", text)

    def test_a_secret_named_dict_changed_in_place_hides_its_values(self):
        text = diff({"headers": {"X-Org": "org-alpha"}}, {"headers": {"X-Org": "org-beta"}})
        self.assert_hidden(text, "org-alpha", "org-beta")

    def test_a_secret_named_dict_hides_values_further_down(self):
        text = diff(
            {"secretStuff": {"inner": {"pin": "pin-one"}}},
            {"secretStuff": {"inner": {"pin": "pin-two"}}},
        )
        self.assert_hidden(text, "pin-one", "pin-two")

    def test_a_plain_dict_changed_in_place_shows_its_values(self):
        self.assertIn(
            '"org-beta"', diff({"env": {"ORG": "org-alpha"}}, {"env": {"ORG": "org-beta"}})
        )

    def test_a_token_beside_a_plain_value_hides_only_itself(self):
        prev = {"env": {"FOO": OPENAI_SHAPED, "ORG": "org-alpha"}}
        curr = {"env": {"FOO": OPENAI_SHAPED + "y", "ORG": "org-beta"}}
        text = diff(prev, curr)
        self.assertNotIn(OPENAI_SHAPED, text)
        self.assertIn('"org-beta"', text)


if __name__ == "__main__":
    unittest.main()
