import json
import tomllib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CLAUDE = ROOT / "claude" / "dot-claude"
SETTINGS = CLAUDE / "settings.json"
CODEX_HOOKS = ROOT / "codex" / "dot-codex" / "hooks.json"


class OnDemandKnowledge(unittest.TestCase):
    def test_startup_hooks_only_watch_remote_settings(self):
        for config, expected in ((SETTINGS, ["python3 $HOME/.claude/hooks/remote_settings_watch.py"]), (CODEX_HOOKS, [])):
            with self.subTest(config=config):
                hooks = json.loads(config.read_text())["hooks"]
                commands = [h["command"] for g in hooks.get("SessionStart", []) for h in g["hooks"]]
                self.assertEqual(commands, expected)
                self.assertNotIn("memory_inject.py", json.dumps(hooks))

    def test_native_memory_is_off(self):
        self.assertIs(json.loads(SETTINGS.read_text())["autoMemoryEnabled"], False)
        config = tomllib.loads(CODEX_HOOKS.with_name("config.toml").read_text())
        self.assertIs(config["features"]["memories"], False)

    def test_startup_instructions_do_not_load_the_global_index(self):
        shared = ROOT / "agents" / "dot-agents" / "AGENTS.md"
        for path in (SETTINGS.with_name("CLAUDE.md"), shared):
            with self.subTest(path=path):
                self.assertNotIn("global/MEMORY.md", path.read_text())


if __name__ == "__main__":
    unittest.main()
