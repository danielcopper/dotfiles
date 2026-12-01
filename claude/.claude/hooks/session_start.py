#!/usr/bin/env python3
"""
SessionStart Hook
Triggered when a Claude Code session starts, resumes, or clears.
Loads development context.
"""

import json
import sys
import subprocess
from pathlib import Path
from datetime import datetime

# Add utils to path
sys.path.insert(0, str(Path(__file__).resolve().parent / "utils"))
from repo import main_repo_root  # noqa: E402

def load_config():
    try:
        from config import is_hook_enabled
        return is_hook_enabled("session_start")
    except ImportError:
        return True

def log_session(data):
    """Log session start to JSONL file."""
    log_dir = Path.home() / ".claude" / "hooks" / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "session_start.jsonl"

    try:
        entry = {
            "timestamp": datetime.now().isoformat(),
            "session_id": data.get("session_id", ""),
            "source": data.get("source", "unknown"),
            "cwd": data.get("cwd", "")
        }
        with open(log_file, 'a') as f:
            f.write(json.dumps(entry) + "\n")
    except Exception:
        pass

def get_git_info():
    """Get current git branch and status."""
    try:
        # Get current branch
        result = subprocess.run(
            ["git", "branch", "--show-current"],
            capture_output=True, text=True, timeout=5
        )
        branch = result.stdout.strip() if result.returncode == 0 else None

        # Get uncommitted file count
        result = subprocess.run(
            ["git", "status", "--porcelain"],
            capture_output=True, text=True, timeout=5
        )
        uncommitted = len(result.stdout.strip().split('\n')) if result.stdout.strip() else 0

        return branch, uncommitted
    except Exception:
        return None, 0

def get_context_files():
    """Load context from standard files."""
    context_parts = []
    cwd = Path.cwd()

    # Check for context files in priority order, each with the heading it is loaded under
    context_files = [
        ("GLOSSARY.md", cwd / ".claude" / "GLOSSARY.md"),
        ("GLOSSARY.md", cwd / "GLOSSARY.md"),
    ]
    root = main_repo_root(cwd)
    if root:
        # The owner's glossary for a foreign repo, kept outside its tree.
        context_files.append((f"~/Memory/{root.name}/GLOSSARY.md", Path.home() / "Memory" / root.name / "GLOSSARY.md"))
    context_files.append(("TODO.md", cwd / "TODO.md"))

    for heading, ctx_file in context_files:
        if ctx_file.exists():
            try:
                content = ctx_file.read_text()[:1000]  # Limit to 1000 chars
                context_parts.append(f"## {heading}\n{content}")
            except Exception:
                pass

    return "\n\n".join(context_parts) if context_parts else None

def main():
    try:
        data = json.load(sys.stdin)

        if not load_config():
            sys.exit(0)

        log_session(data)

        if "--load-context" in sys.argv:
            context_parts = []

            branch, uncommitted = get_git_info()
            if branch:
                git_info = f"Git branch: {branch}"
                if uncommitted > 0:
                    git_info += f" ({uncommitted} uncommitted files)"
                context_parts.append(git_info)

            file_context = get_context_files()
            if file_context:
                context_parts.append(file_context)

            if context_parts:
                print(json.dumps({
                    "hookSpecificOutput": {
                        "hookEventName": "SessionStart",
                        "additionalContext": "\n\n".join(context_parts)
                    }
                }))

        sys.exit(0)

    except json.JSONDecodeError:
        sys.exit(0)
    except Exception as e:
        print(f"Hook error: {e}", file=sys.stderr)
        sys.exit(0)

if __name__ == "__main__":
    main()
