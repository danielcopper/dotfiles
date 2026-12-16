---
name: knowledge-audit
description: Check a memex topic or the current project's notes for errors and gaps. Report only.
argument-hint: "[topic or path]"
disable-model-invocation: true
---

# Knowledge audit

Run only on request. With no argument, use the current repository as defined in
`~/.claude/repo-config.md`. Outside a repository ask which topic to check.

1. Find the relevant notes under `~/Memory/` and pages under `~/memex/daniel/wiki/`.
   Use the local files where available. Treat archives and session records as history.
2. Check claims against the implementation, current documentation or primary sources.
   Distinguish intended configuration from observed state. Flag uncertainty when a source
   is unavailable. Age alone is no reason to remove anything.
3. Report only actionable issues with a path, evidence and the smallest correction:
   obsolete facts, duplicate guidance, conflicts, broken references or missing navigation.
   If a recurring mistake warrants a check, name where that check belongs.
   If nothing needs attention, say so and stop.

Leave files unchanged. Apply only changes the owner subsequently requests, following
`~/Memory/global/README.md` and the wiki's `CLAUDE.md` as applicable.
