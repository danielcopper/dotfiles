---
name: toolbox
description: Router over my skills — names the skills to reach for and when. Start here when unsure which skill fits.
disable-model-invocation: true
---

Match the current situation against this index and recommend the right skill(s). User-invoked skills you can only point at — the user types them; `/implement` and `/wayfinder` also run from a chat on the user's yes, as the global `AGENTS.md` says. Model-invoked skills you may fire directly once the user confirms.

## Issue & epic pipeline (user-invoked)

- `/setup-repo` — set a repo up for the pipeline: own or foreign, the `## Pipeline` draft for the repo's `AGENTS.md` (else `CLAUDE.md`) and `~/Knowledge/workspace/<repo>/repo-profile.md`; a skill that needs the profile asks for it when it is missing (`~/.claude/repo-config.md`)
- `/next [hint]` — what to work on next: reads board + PRs + commits, commits to one recommendation
- `/implement <N> [--go]` — one issue end-to-end: align → worktree + board → implementer → review agents → PR (prose-reviewed body) → watch CI to green → user gate → hand-over to the owner → a background `pr-wait` until the merge (on a `forgejo` board the owner's word; in a repo without pull requests: user gate → the owner's go → landing) → close-out through `worktree-done`
- `/epic <N>` or `/epic <topic>` — order an epic's child issues, or the open issues on a topic, with the owner; a later call shows what is done, next and unblocked; never implements
- `/handoff` — compact the session into a handoff doc when the work continues in a fresh session

## Planning & design

- `/grill-me` — stress-test a plan by relentless interview, one question at a time
- `/grill-with-docs` — the same, challenged against the glossary and ADRs, updating them where the repo's own-or-foreign verdict puts them as decisions crystallise
- `/wayfinder [map]` — plan an effort larger than one session whose route is unclear: a private map of open questions, one resolved per call; never code
- `/prototype` — throwaway code that answers a design question: a logic walkthrough or several UI variants to try; model-invoked
- `/to-prd` — turn the current conversation (or a cleared wayfinder map) into a PRD on the project board
- `/to-issues` — break a plan/PRD into tracer-bullet issues on the board
- `/improve-codebase-architecture` — find deepening and consolidation opportunities in a codebase
- `/to-questionnaire` - turn a decision you cannot answer yourself into a questionnaire for the person who can (PO, client)

## Quality & debugging

- `/diagnose` — disciplined loop for hard bugs and perf regressions: reproduce → minimise → hypothesise → instrument → fix
- `/tdd` — red-green test-first development
- `/pr-review` — collaborative Azure DevOps or GitHub PR review with empirical finding validation
- Bundled, worth remembering: `/code-review` (review the current diff), `/verify` (drive the change end-to-end in the real app)

## Maintenance

- `/knowledge-audit [topic]` — check memex against current sources and report actionable gaps
- `/deps-triage` — classify open dependency/chore PRs: SAFE / LOOK / STUCK, with reasoning; hands the safe ones the user ruled to the owner to merge
- `/find-session <term>` — find past sessions by issue number or topic, with resume commands

## Meta

- `/writing-for-agents` - how to write what agents read: skills, CLAUDE.md, docs reached by a pointer; model-invoked, so it also fires on its own
- `/retro` — trace friction to its cause and suggest the simplest way to prevent it
- `/research <question>` — check primary sources and save a cited working note; model-invoked, so it also fires when you ask for research
- `/wait-what` — re-pitch the last message in plain German with the glossary's terms
