#!/usr/bin/env python3
"""
SessionStart Memory Injection Hook

Injects the time- and place-bound memory slices into Claude's context when a
session starts.

Sections, in order:
  0. ~/Memory/global/MEMORY.md             global index, only with --global-index,
       for harnesses that cannot import it from their instruction file (Codex)
  1. ~/Memory/<repo-name>/MEMORY.md        per-repo index, in full (repo-name =
       basename of the MAIN repository root, so worktrees resolve to the same tier)
  2. ~/Memory/global/daily/<today>.md      today's entry headings (if any)
  3. ~/Memory/global/daily/<yest>.md       yesterday's entry headings (if any)

Lazy-loading philosophy: eager-load only indices, never bodies. The dailies
arrive as their `## HH:MM — slug` headings only; Claude reads the day's file
when a heading matters, the same way it fetches `<rule>.md`, `tools/<tool>.md`,
etc. on demand by matching the user's prompt against the index entries.

The output stays under Claude Code's limit for hook context: above 10,000
characters it is moved to a file and only a 2 KB preview reaches the model.
MAX_INJECTION_CHARS cuts below that, from the bottom, so the repo index goes
first and a cut costs daily headings before it costs the index. --max-chars N
moves the cap for a harness with another limit.

A resumed session keeps its session_id, so its /tmp marker stops a resume
from injecting again until /tmp is cleared (a reboot).
"""

import argparse
import contextlib
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "utils"))
from repo import main_repo_root  # noqa: E402

MAX_INJECTION_CHARS = 9_500  # hard cap (see the docstring)


def log_event(event_type, details):
    """Append a JSONL log entry. Never raises."""
    try:
        log_dir = Path.home() / ".claude" / "hooks" / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_file = log_dir / "memory_injection.jsonl"
        if log_file.exists() and log_file.stat().st_size > 10_000_000:
            log_file.replace(log_file.with_name(log_file.name + ".1"))
        entry = {
            "timestamp": datetime.now().isoformat(),
            "event": event_type,
            "details": details,
        }
        with open(log_file, "a") as f:
            f.write(json.dumps(entry) + "\n")
    except Exception:
        pass


def marker_path(key):
    return Path(f"/tmp/claude-memory-injected-{key}")


def entry_headings(text):
    """The `## HH:MM — slug` headings of a daily, one per line."""
    return "\n".join(line[3:] for line in text.splitlines() if line.startswith("## "))


def collect_sections(cwd, global_index=False):
    home = Path.home()
    memory_dir = home / "Memory" / "global"
    sections, unread = [], []

    def read(path):
        try:
            return path.read_text()
        except (FileNotFoundError, NotADirectoryError):
            if not path.is_symlink():
                return None
            unread.append(str(path))
        except (OSError, ValueError):
            unread.append(str(path))
        return None

    if global_index:
        global_mem = read(memory_dir / "MEMORY.md")
        if global_mem:
            path = "~/Memory/global/MEMORY.md"
            sections.append((f"Global memory index — `{path}`", global_mem, path))

    git_root = main_repo_root(cwd)
    if git_root:
        repo_tier = home / "Memory" / git_root.name
        repo_mem = read(repo_tier / "MEMORY.md")
        if repo_mem:
            path = f"{repo_tier}/MEMORY.md"
            sections.append((f"Repo memory — `{path}`", repo_mem, path))

    today = datetime.now().strftime("%Y-%m-%d")
    yesterday = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
    for label, day in (("Today's", today), ("Yesterday's", yesterday)):
        daily = read(memory_dir / "daily" / f"{day}.md")
        headings = entry_headings(daily) if daily else ""
        if headings:
            path = f"~/Memory/global/daily/{day}.md"
            sections.append((f"{label} daily ({day}), headings only — read `{path}` for an entry", headings, path))

    return sections, unread


def assemble(sections, max_chars=MAX_INJECTION_CHARS):
    """Concat sections with headers, hard-cap total length.

    The cut note names every source, because the cut can remove a section
    together with the header that named its file.
    """
    parts = [f"## {header}\n\n{content}" for header, content, _ in sections]
    text = "\n\n---\n\n".join(parts)
    if len(text) > max_chars:
        sources = ", ".join(f"`{path}`" for _, _, path in sections)
        note = f"\n\n... (cut at the size cap — read the rest in {sources})"
        text = text[:max_chars - len(note)] + note
    return text


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--global-index", action="store_true")
    parser.add_argument("--max-chars", type=int, default=MAX_INJECTION_CHARS)
    args = parser.parse_args()
    try:
        data = json.load(sys.stdin)
        key = data.get("session_id") or f"ppid-{os.getppid()}"
        marker = marker_path(key)
        if marker.exists() and data.get("source") != "compact":
            log_event("skip_already_injected", {"key": key})
            sys.exit(0)

        cwd = data.get("cwd") or os.getcwd()
        sections, unread = collect_sections(cwd, args.global_index)
        output = {}
        if sections:
            text = assemble(sections, args.max_chars)
            log_event("injected", {"key": key, "cwd": cwd, "section_count": len(sections), "chars": len(text)})
            output["hookSpecificOutput"] = {
                # Live settings.json files drift per machine: one may still wire this to PreToolUse.
                "hookEventName": data.get("hook_event_name", "SessionStart"),
                "additionalContext": text,
            }
        else:
            log_event("nothing_to_inject", {"key": key, "cwd": cwd})
        if unread:
            log_event("unread", {"key": key, "paths": unread})
            output["systemMessage"] = f"memory_inject: could not read {', '.join(unread)}"
            with contextlib.suppress(OSError):
                marker.unlink(missing_ok=True)
        else:
            with contextlib.suppress(OSError):
                marker.touch()
        if output:
            print(json.dumps(output))
    except Exception as e:
        log_event("error", {"error": str(e)})
        print(json.dumps({"systemMessage": f"memory_inject: no memory injected after an error: {e!r}"}))
    sys.exit(0)


if __name__ == "__main__":
    main()
