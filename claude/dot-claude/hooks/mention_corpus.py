#!/usr/bin/env python3
"""Check the word groups of when_mentioned.sh against the Bash commands in the local transcripts.

A local acceptance run, not part of any gate. It reads the settings file's PreToolUse entries
that start a hook through when_mentioned.sh, then every distinct Bash command merge_corpus.py
finds in the transcripts, and puts each through every such hook whose groups it does not meet.
It prints, per hook, for how many commands the hook would start and about how many it says
anything although its groups are not met, with the first --show of those. None is the bar: such
a command is one the wrapper would keep from its guard.

`met` is the wrapper's decision a second time, in Python: test_when_mentioned.py holds the two
against each other.

Run: python3 claude/dot-claude/hooks/mention_corpus.py [--settings FILE] [--show N]
"""

import argparse
import contextlib
import importlib.util
import io
import json
import re
import shlex
import string
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import cast

from merge_corpus import Skipped, commands

HOOKS = Path(__file__).resolve().parent
WRAPPER = "when_mentioned.sh"
MAX_INPUT = 65536
LOWER = str.maketrans(string.ascii_uppercase, string.ascii_lowercase)
DELETED = re.compile(r"""["'\\$\x00]""")


def groups_by_hook(settings: Path) -> dict[str, list[str]]:
    wired: dict[str, list[str]] = {}
    hooks = cast(
        "dict[str, list[dict[str, list[dict[str, str]]]]]",
        json.loads(settings.read_text())["hooks"],
    )
    for group in hooks.get("PreToolUse", []):
        for handler in group["hooks"]:
            words = shlex.split(handler.get("command", ""))
            at = next((i for i, word in enumerate(words) if word.endswith("/" + WRAPPER)), None)
            if at is not None:
                wired[Path(words[at + 1]).name] = words[at + 2 :]
    return wired


def hook_input(command: str, cwd: str = "") -> str:
    payload = {
        "cwd": cwd,
        "hook_event_name": "PreToolUse",
        "tool_name": "Bash",
        "tool_input": {"command": command},
    }
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"


def met(raw: str, groups: list[str]) -> bool:
    if not groups or len(raw.encode(errors="surrogatepass")) > MAX_INPUT:
        return True
    try:
        data = cast("object", json.loads(raw))
    except ValueError:
        return True
    tool_input = (
        cast("dict[str, object]", data).get("tool_input") if isinstance(data, dict) else None
    )
    command = (
        cast("dict[str, object]", tool_input).get("command")
        if isinstance(tool_input, dict)
        else None
    )
    if not isinstance(command, str):
        return True
    text = DELETED.sub("", command.replace("\\\n", "")).translate(LOWER)
    return any(all(word in text for word in group.translate(LOWER).split()) for group in groups)


def load(hook: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(Path(hook).stem, HOOKS / hook)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def says(module: ModuleType, raw: str) -> tuple[int | str, str, str] | None:
    """What the hook *module* answers *raw* with (exit code, stdout, stderr), None for nothing."""
    main = cast("Callable[[], int | None]", module.main)
    out, err, before = io.StringIO(), io.StringIO(), sys.stdin
    sys.stdin = io.TextIOWrapper(io.BytesIO(raw.encode()), encoding="utf-8")
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = main()
            except SystemExit as stop:
                code = stop.code
    finally:
        sys.stdin = before
    said = (code or 0, out.getvalue().strip(), err.getvalue().strip())
    return said if any(said) else None


class Args(argparse.Namespace):
    settings: Path = HOOKS.parent / "settings.json"
    show: int = 5


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n", 1)[0])
    _ = parser.add_argument("--settings", type=Path)
    _ = parser.add_argument("--show", type=int, help="commands to print per hook (default 5)")
    args = parser.parse_args(namespace=Args())
    wired = groups_by_hook(args.settings)
    skipped = Skipped()
    found = [(command, cwd or "") for command, cwd in commands(skipped)]
    print(
        f"{len(found)} distinct Bash commands ({skipped.transcripts} transcripts and"
        + f" {skipped.lines} lines unreadable), {len(wired)} hooks behind {WRAPPER}"
        + f" in {args.settings}"
    )
    kept_from_a_guard = 0
    for hook, groups in wired.items():
        module, started, spoke = load(hook), 0, list[str]()
        for command, cwd in found:
            raw = hook_input(command, cwd)
            if met(raw, groups):
                started += 1
            elif says(module, raw):
                spoke.append(command)
        kept_from_a_guard += len(spoke)
        share = started * 100 / max(len(found), 1)
        print(f"{hook}: would start for {started} ({share:.1f} %), kept from it: {len(spoke)}")
        for command in spoke[: args.show]:
            print("   ", command[:200].replace("\n", "\\n"))
    return 1 if kept_from_a_guard else 0


if __name__ == "__main__":
    sys.exit(main())
