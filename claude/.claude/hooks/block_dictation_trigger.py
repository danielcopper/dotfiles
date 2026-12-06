#!/usr/bin/env python3
"""PreToolUse(Bash) hook: a session never starts a dictation on the owner's desktop.

`copper-dictate toggle` and `retry` record from the owner's microphone or paste
into the window that has the focus. During a device test the owner triggers
them; a session reads logs and D-Bus instead. Token-based like
block_disk_wipe.py: heredoc bodies are dropped, and only a segment whose
command word is `copper-dictate` (any path), or `cargo run` past its `--`,
counts when its subcommand is `toggle` or `retry`.
"""

import json
import os
import re
import sys

SEGMENT = re.compile(r"[|;&\r\n()`]+")
HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1")
WRAPPERS = {"sudo", "doas", "env", "nice", "nohup", "time", "command", "exec", "timeout", "setsid"}
TRIGGERS = {"toggle", "retry"}
REASON = (
    "copper-dictate {sub} would record from the owner's microphone or paste into their window."
    " The owner triggers dictations; read the daemon's journal or D-Bus instead."
)


def without_heredoc_bodies(command):
    """The command with every heredoc body removed - a body is data, not commands."""
    kept = []
    delimiter = None
    for line in command.split("\n"):
        if delimiter is not None:
            if line.strip() == delimiter:
                delimiter = None
            continue
        kept.append(line)
        opened = HEREDOC.search(line)
        if opened:
            delimiter = opened.group(2)
    return "\n".join(kept)


def command_word(tokens):
    """Index of the command a segment runs, past wrappers, options and assignments, or None."""
    for i, token in enumerate(tokens):
        if token.startswith("-") or "=" in token.split("/")[0] or token.isdigit():
            continue
        if os.path.basename(token) in WRAPPERS:
            continue
        return i
    return None


def subcommand(args):
    """The first argument that is no option."""
    return next((arg for arg in args if not arg.startswith("-")), None)


def check(command):
    """The reason to refuse *command*, or None."""
    for segment in SEGMENT.split(without_heredoc_bodies(command)):
        tokens = [token.strip("'\"") for token in segment.split()]
        at = command_word(tokens)
        if at is None:
            continue
        name, args = os.path.basename(tokens[at]), tokens[at + 1:]
        if name == "cargo" and subcommand(args) == "run" and "--" in args:
            args = args[args.index("--") + 1:]
        elif name != "copper-dictate":
            continue
        sub = subcommand(args)
        if sub in TRIGGERS:
            return REASON.format(sub=sub)
    return None


def main() -> int:
    try:
        data = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    command = (data.get("tool_input") or {}).get("command") or ""
    reason = check(command) if command else None
    if reason:
        print(
            json.dumps(
                {
                    "hookSpecificOutput": {
                        "hookEventName": "PreToolUse",
                        "permissionDecision": "deny",
                        "permissionDecisionReason": reason,
                    }
                }
            )
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
