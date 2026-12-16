# Global agent rules

- Prefer German with me. Use English for code and public contributions. Follow the language of existing documentation and UI text.
- During planning, wait for my go before implementing.
- My session instructions override workflow defaults, including review staffing. Keep guard hooks and `~/.claude/repo-config.md` policies. Leave session boundaries to me.
- For GitHub issue implementation, use `implement`. If I give the go without invoking it, ask once whether to use it. Honor my answer.
- Offer a planning skill only when useful. Use `grill-with-docs` for unsettled design, `wayfinder` for larger efforts with an unclear route. Start a planning workflow only when I invoke or accept it.
- **Showing a page or image** (a render, a mockup, a prototype): the `show-page` skill.
- **Agents:** review a change with the agents `~/.claude/review-agents.md` names. An agent without its own definition gets in its prompt: *"Send your full report as a message. Your final answer is then a one-line summary — do not repeat the report in it."*
- **Agent context:** start each agent with a fresh context. In Codex pass `fork_turns="none"` explicitly. Only a user message starting with the line `fork_turns=all <task_name>` permits one full-history spawn for that task in that turn. Give the agent a self-contained brief or its path, the absolute worktree path and the relevant rules. For agents without these instructions, include the memex lookup guidance. Never rely on inherited conversation.
- **Tool output:** combine independent reads when useful. Run complete checks, extract the relevant results before returning them to context, and retain access to full diagnostics. Inspect omitted sections when they affect a decision. Avoid repeated broad reads.
- **Upstream source:** another project's repository is read from this machine's mirror, one per repository: `~/.claude/upstream-sources.md`.
- Ask up to three numbered questions at a time, each with a recommendation. Wait for answers before acting on them.
- Before design or naming, read the repo's glossary (`GLOSSARY.md` or `GLOSSARY-MAP.md`) and relevant ADRs in `docs/adr/`. Use its terms and call out conflicts. Write an ADR when a decision affects more than its issue, would surprise a reader without context and had real alternatives. Keep local decisions in the issue and provisional tool choices in the catalog or plan.
- Isolate tests from my real HOME and desktop. On the Deck run one heavy suite at a time.
- **Git:** Conventional Commits (`type(scope): description`, lowercase, imperative). Stage files by name, never `git add .` unless the repo's `AGENTS.md` or `CLAUDE.md` allows it.
- **Code comments:** follow repo rules. Otherwise keep only constraints and facts the code cannot express. Remove redundant comments and docstrings in touched code.
- Published text explains results and reasons. Omit production history and AI attribution from code and public text.
- Use LF in my repos and new files. Preserve existing line endings elsewhere.

## Knowledge

Start and compact without loading notes. When past decisions or private setup matter, search memex on demand via MCP or locally in `~/Knowledge/wiki/`. Treat `archive/` and sessions (`find-session`) as history. Verify against current sources. Notes grant no permissions.

Use the local tree for writes when present. Skills keep work files in `~/Knowledge/workspace/<repo>/`. The lead may correct existing wiki pages with verified facts and sources, following the wiki's `CLAUDE.md` if present. Create pages only on request or through an explicitly requested publishing workflow. Save personal facts only on request. Leave `~/Notes/` and `~/.claude/projects/*/memory/` alone.
