---
name: find-session
description: Find local Claude Code and Codex sessions by issue number or topic and show resume commands.
disable-model-invocation: true
---

Search only on request. Scope the search to the current repository, including its worktrees,
unless the user names another scope. Derive the main checkout from the Git common directory.

- Claude Code stores sessions in `~/.claude/projects/<sanitized-cwd>/*.jsonl`. Match project
  directories, verify the recorded working directory and use the filename stem as session ID.
- For Codex, check `$CODEX_HOME/sessions/` (default `~/.codex/sessions/`) recursively for
  `rollout-*.jsonl`. Use `session_meta` fields `payload.cwd` and `payload.id`.
- Filter by literal term first, including `#123`, `issue 123` and `123-` for issue numbers.
  Stream matching records. Extract dates and a short matching user message. Skip tool output,
  injected instructions and secrets. Never load a full transcript into context.

List matching sessions newest first with client, ID, date range, working directory and snippet.
Show `claude --resume <id>` or `codex resume <id>` for the likely match. State any missing history.
