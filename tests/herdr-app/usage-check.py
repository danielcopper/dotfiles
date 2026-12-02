#!/usr/bin/env python3
"""Whether Claude Code still writes what the herdr status bar reads for its usage labels.

Run on the owner's machine with a Claude Code session open (README, "herdr app"):
    python3 -I tests/herdr-app/usage-check.py [--home DIR] [--no-usage]

It takes the newest session whose process still runs (~/.claude/sessions/<pid>.json),
its transcript under ~/.claude/projects/, and the report of `claude -p /usage`, and
prints one line per field the bar reads: pass, fail or not seen (a field only some
sessions have). It prints no value: no text, model, folder, branch or number.
Exit 0 when nothing fails, 1 when a field fails, 2 when there is no live session.
"""

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

SESSION_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
KINDS = {"session", "weekly_all", "weekly_scoped"}
TAIL = 2 * 1024 * 1024
USAGE = ["claude", "-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
         "--settings", '{"disableAllHooks":true}']


def records(lines):
    for line in lines:
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if isinstance(r, dict):
            yield r


def live_session(home):
    found = []
    for path in (home / ".claude" / "sessions").glob("*.json"):
        try:
            data = json.loads(path.read_text())
            pid = int(path.stem)
        except (ValueError, OSError):
            continue
        if Path(f"/proc/{pid}").exists():
            found.append((path.stat().st_mtime, data))
    return max(found, key=lambda f: f[0])[1] if found else None


def transcript_of(home, session):
    projects = home / ".claude" / "projects"
    named = projects / re.sub(r"[^A-Za-z0-9]", "-", session["cwd"]) / f"{session['sessionId']}.jsonl"
    if named.is_file():
        return named
    found = list(projects.glob(f"*/{session['sessionId']}.jsonl"))
    return found[0] if len(found) == 1 else None


def tail_lines(path):
    with path.open("rb") as f:
        f.seek(max(0, path.stat().st_size - TAIL))
        lines = f.read().decode("utf-8", "replace").split("\n")
    return lines[1:] if path.stat().st_size > TAIL else lines


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def check_transcript(path, say):
    reply = place = None
    for r in reversed(list(records(tail_lines(path)))):
        if r.get("isSidechain"):
            continue
        if place is None and "cwd" in r:
            place = r
        m = r.get("message")
        if reply is None and r.get("type") == "assistant" and isinstance(m, dict) and "usage" in m \
                and m.get("model") != "<synthetic>" and not r.get("isApiErrorMessage"):
            reply = r
        if reply and place:
            break
    say("transcript: a reply of the session itself", reply is not None)
    if reply:
        m, u = reply["message"], reply["message"]["usage"]
        say("reply: isSidechain", isinstance(reply.get("isSidechain"), bool))
        say("reply: message.model", isinstance(m.get("model"), str) and m["model"].startswith("claude-"))
        for key in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"):
            say(f"reply: message.usage.{key}", isinstance(u, dict) and is_number(u.get(key)))
    say("record: cwd", place is not None and isinstance(place.get("cwd"), str))
    say("record: gitBranch", place is not None and isinstance(place.get("gitBranch"), str))
    with path.open(encoding="utf-8", errors="replace") as f:
        marks = [r for r in records(f) if r.get("type") == "system" and r.get("subtype") == "compact_boundary"]
    if not marks:
        say("compaction: compactMetadata", None)
        return
    meta = marks[-1].get("compactMetadata")
    say("compaction: compactMetadata.trigger", isinstance(meta, dict) and isinstance(meta.get("trigger"), str))
    say("compaction: compactMetadata.preTokens", isinstance(meta, dict) and is_number(meta.get("preTokens")))
    say("compaction: compactMetadata.postTokens", isinstance(meta, dict) and is_number(meta.get("postTokens")))


def check_usage(say):
    try:
        out = subprocess.run(USAGE, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL).stdout
    except (OSError, subprocess.TimeoutExpired):
        out = ""
    report = next((r.get("usage_report") for r in records(out.split("\n")) if r.get("type") == "assistant" and "usage_report" in r), None)
    limits = report.get("rate_limits", {}).get("limits") if isinstance(report, dict) else None
    say("/usage: usage_report.rate_limits.limits", isinstance(limits, list))
    if not isinstance(limits, list):
        return
    say("/usage: every limit's kind is one the bar knows", all(isinstance(l, dict) and l.get("kind") in KINDS for l in limits))
    say("/usage: limits[].percent", all(isinstance(l, dict) and is_number(l.get("percent")) for l in limits))

    def iso(v):
        try:
            datetime.fromisoformat(v)
            return True
        except (TypeError, ValueError):
            return False

    say("/usage: limits[].resets_at", all(isinstance(l, dict) and (l.get("resets_at") is None or iso(l["resets_at"])) for l in limits))
    say("/usage: limits[].severity", all(isinstance(l, dict) and isinstance(l.get("severity"), str) for l in limits))
    scoped = [l for l in limits if isinstance(l, dict) and l.get("kind") == "weekly_scoped"]
    say("/usage: weekly_scoped scope.model.display_name",
        all(isinstance(((l.get("scope") or {}).get("model") or {}).get("display_name"), str) for l in scoped) if scoped else None)
    extra = report["rate_limits"].get("extra_usage")
    say("/usage: extra_usage.is_enabled", isinstance(extra, dict) and isinstance(extra.get("is_enabled"), bool))


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--home", type=Path, default=Path.home())
    ap.add_argument("--no-usage", action="store_true", help="leave out the run of claude -p /usage")
    args = ap.parse_args(argv)
    failed = []

    def say(name, ok):
        print(f"{'pass' if ok else 'not seen' if ok is None else 'FAIL'}  {name}")
        if ok is False:
            failed.append(name)

    session = live_session(args.home)
    if session is None:
        print("no live Claude Code session under ~/.claude/sessions", file=sys.stderr)
        return 2
    say("sessions/<pid>.json: sessionId", isinstance(session.get("sessionId"), str) and bool(SESSION_ID.match(session["sessionId"])))
    say("sessions/<pid>.json: cwd", isinstance(session.get("cwd"), str))
    path = transcript_of(args.home, session) if not failed else None
    say("transcript: under projects/", path is not None)
    if path:
        check_transcript(path, say)
    if not args.no_usage:
        check_usage(say)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
