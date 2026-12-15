import hashlib
import json
import re
import sys
from pathlib import Path


def grant(event, name):
    if event.get("agent_id") or not all(
        isinstance(event.get(key), str) and event[key].strip() for key in ("session_id", "turn_id")
    ):
        return None
    key = json.dumps([event["session_id"], event["turn_id"], name]).encode()
    return Path.home() / ".cache" / "codex-agent-history" / hashlib.sha256(key).hexdigest()


def decision(event):
    if event["hook_event_name"] == "UserPromptSubmit":
        prompt = event.get("prompt")
        if not isinstance(prompt, str):
            return
        match = re.fullmatch(r"fork_turns=all ([a-z0-9_]+)", prompt.partition("\n")[0].strip())
        if match and (path := grant(event, match[1])):
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            path.touch(mode=0o600)
        return
    args = event.get("tool_input")
    if not isinstance(args, dict):
        return {"permissionDecision": "deny", "permissionDecisionReason": "Invalid agent arguments."}
    if "fork_turns" not in args:
        return {"permissionDecision": "allow", "updatedInput": {**args, "fork_turns": "none"}}
    if args["fork_turns"] == "none":
        return
    if args["fork_turns"] == "all" and (path := grant(event, args.get("task_name"))):
        try:
            path.unlink()
            return
        except OSError:
            pass
    return {
        "permissionDecision": "deny",
        "permissionDecisionReason": "Start with fork_turns=none and pass a self-contained brief. Full history requires explicit user approval for this task and turn.",
    }


try:
    result = decision(json.load(sys.stdin))
except (OSError, ValueError, KeyError, TypeError):
    print("Could not verify the agent history request.", file=sys.stderr)
    sys.exit(2)
if result:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", **result}}))
