---
name: implement
description: "Implement a GitHub issue end-to-end — align, worktree, board, implementer + review agents, gates, PR. Argument: the issue number; append --go to skip the align gate when nothing is unclear (a fully specified issue skips it without)."
disable-model-invocation: true
---

Run one GitHub issue through the pipeline: understand → align → implement → review → PR → green → handoff → merge →
close-out. You are the lead: you orchestrate and own push and PR; agents work in the issue's worktree by its absolute
path while you stay in the main checkout. Keep going between steps.

A **convention repo** has `## Where decisions live` in its `AGENTS.md` (else `CLAUDE.md`); steps marked *(convention)* apply only there.

## 1. Load the repo's facts

Load them as [`~/.claude/repo-config.md`](../../repo-config.md) says. No profile, or no gate → stop and ask the user to
run `/setup-repo`. Read `~/Memory/<repo>/handoff-<N>-*.md` when one exists: an earlier session's state of this issue.

*Done when:* gate, review checks, worktree task, board, user gate and every departure from a default are known,
whether this is a convention repo, and the issue's handoff, if any, read.

## 2. Understand the issue

`gh issue view <N> --comments`, plus its parent epic and its edges as `repo-config.md`, "Blocking edges", says.
*(convention)* Read its `## To decide`, `## Decisions` and `## Done when`, and the epic's `## Decisions` when it says
"See epic #N". Read the area's docs, ADRs and glossary, and explore the code far enough to know the blast radius.
Check each claim the issue makes about an invariant against the code and the place the repo records it (an invariant
register, an ADR); one that does not hold goes to the user in step 3, since an implementer copies it into docstrings
and docs.

*Done when:* you can state the change, its done criteria, every area it touches and its open blockers.

## 3. Align

State approach, scope and what stays untouched; ask open questions up to three at a time, as the global `AGENTS.md` says; start on
the user's go. Two cases go straight on, that statement still opening the first message so the user can stop it there:
`--go` (or a standing grant) with no open question, and an issue the user typed `/implement` for that is fully specified
— `## Decisions` recorded, no open `## To decide` item (what counts as open: `repo-config.md`, "Questions and decisions
in an issue"), `## Done when` present, each heading at level 2 or 3. Open questions always stop, and so does an open
blocker (step 2), named in that statement.

This is where the questions are asked, every one the issue, the code and the approach raise. After this step the run
asks the user only when the work cannot go on without the answer; every other question goes on the user's list
([`review-agents.md`](../../review-agents.md), "Routing the findings").

When the issue still has open `## To decide` items, or its answers would coin a glossary term or meet the ADR criteria,
offer a `/grill-with-docs` pass before aligning, and on the user's yes read `~/.agents/skills/grill-with-docs/SKILL.md`
and follow it. The offer is a question, so both straight-on cases stop for it too.

*(convention)* The answers go into the issue before step 4, as `repo-config.md`, "Questions and decisions in an issue",
says, plus `## Out of scope` when anything was ruled out (`## Decisions` with "None." when nothing was to decide);
`--go` also needs an issue with no open question. A decision meeting the ADR criteria gets an ADR where
`grill-with-docs`, "Where they are written", puts it — in the repo the implementer writes it in the PR and the issue
links it, outside the repo you write it unlinked.

*Done when:* the user's go, or one of the two straight-on cases, *(convention)* and every answer in the issue.

## 4. Stage the work

`git pull --ff-only` in the main checkout (stop and tell the user if it fails). Create the worktree for
`<type>/<N>-<slug>` from main with the repo's worktree task, else at the path the `worktree` skill gives, and note its
base SHA (`git -C <wt> rev-parse HEAD`). Move the issue and its parent epic to In Progress as
[`~/.claude/repo-config.md`](../../repo-config.md), "Board", says.

*Done when:* the worktree exists, its base SHA is noted, and the board, where there is one, shows both items In
Progress.

## 5. Implement

Write the brief to `~/Memory/<repo>/brief-<N>.md` and dispatch the implementer per [`dispatch.md`](dispatch.md), which
routes its status. *(convention)* An answer that is a decision goes into the issue as `repo-config.md`, "Questions
and decisions in an issue", says, before the agent resumes.

*Done when:* DONE, or DONE_WITH_CONCERNS routed as `dispatch.md` says.

## 6. Review

Run the review agents [`review-agents.md`](../../review-agents.md) names, per `dispatch.md`. Re-read `review-agents.md`
before each round: it routes the findings, including the check of each one at its artifact, and sets the fix rounds
and their cap. The user's list goes to the user when the loop ends, and the run goes on while it waits; a ruling to
fix is dispatched as `review-agents.md` says.

*Done when:* the loop has ended as `review-agents.md` says — every finding sent to the implementer addressed or on the
user's list, the final pass and its verify-only pass run where they apply — and that list is with the user.

## 7. Gate evidence, once

The lead runs the full gate once, on the final state of the branch after the review rounds, when no other heavy run is
going on the machine; the implementer reports only the checks for what it changed and "gate owed". Only code changed
after the gate gets its affected commands re-run, by whoever changed it.

*Done when:* evidence exists for the exact final state of the branch.

## 8. Pull request

Draft the PR — conventional-commit title, `Closes #<N>`, one sentence per small by-catch fix, docs per the repo's policy
(updated in the PR, or its opt-out with a reason) — and save the body to `~/Memory/<repo>/pr-body-<N>.md`. Dispatch
`prose-reviewer` on the body as [`dispatch.md`](dispatch.md) says, and fix its findings in the body yourself. Once the
gate evidence exists and the body has no open finding, push and open the PR without asking. Open it, and edit it
later, with `gh pr create` or `gh pr edit` — the title in quotes (single quotes when it holds a backtick or `$`), the
body as `--body-file <path>`, and `-R <owner>/<repo>` or the worktree as the working directory.

*(convention)* The body becomes the squash commit: a prose summary, `## Decisions` one line each (a sub-issue: "See epic
#N" plus its own), and `Closes #<N>`; one issue per PR. A fix without decisions takes the label `no-decisions` and keeps
`## Decisions` with "None." — the text `decisions: none` is for outside contributors, who cannot set labels.

*Done when:* the PR is open, with a body `prose-reviewer` read and no finding left open.

## 9. Watch to green

Poll `gh pr checks` until `green_definition` (`repo-config.md`) holds. A failure goes back to the implementer, or you
fix it when trivial; a fix that changes behaviour is reviewed in the shape `review-agents.md`, "Fix rounds", gives a
fix-now ruling. After a rebase onto a moved main, `git -C <wt> push --force-with-lease`. *(convention)* A red
`decisions` check names its rule: a missing `## Decisions` or an open question is fixed in the linked issue, and editing
it re-runs the check; the other rules are fixed in the PR.

At green, run the profile's `user_gate` where it applies. Prepare it in full from the issue, its decisions and the
change, and send it as one message the user runs start to finish: the starting state, the exact steps, the expected
result after each step, and what to report back. Then stop for the user's verdict. *(convention)* Then add one
sentence with the result to the PR body.

Later edits to the body — that sentence, or a change a fix after the push needs — are written directly, without asking
and without another `prose-reviewer` pass: update `~/Memory/<repo>/pr-body-<N>.md` and the PR with it.

Once the user gate has passed and the user has ruled on the user's list (step 6), its fixes in, re-read the PR body
sentence by sentence against the final branch. *(convention)* Where the branch is one commit whose message is the PR
body, also compare the PR title and body with that message (`git -C <wt> log -1 --format=%B`), word by word, and bring
them in line. Then hand the PR over to the owner, who merges it (`merge_policy`, `repo-config.md`), start `mise run
pr-wait <PR#>` from the main checkout as a background command (Claude Code: Bash with `run_in_background`, which wakes
the session when the command exits), and stop.

*Done when:* green, the user gate passed *(convention)* with its result in the PR body, the user's list ruled with its
fixes in, the body re-read against the final branch, the PR handed over, and its watcher running.

## 10. Close the loop

This step starts when the watcher's line says the PR is merged, or when the owner says so, and runs once: a watcher
line after the owner's word changes nothing. Any other line of the watcher goes to the owner, and the session stops.

From the main checkout, run `mise run worktree-done <type>/<N>-<slug>`, as the `worktree` skill's "Merge and cleanup"
says; when it refuses or fails, its output goes to the owner.

Check the issue closed and, where there is a board, reached Done (the epic stays In Progress while siblings are open;
after the last one, `/epic <E>` closes it). Delete, by name, each subdirectory of the session scratchpad that an agent
of this change worked in. File the issues the user chose for large by-catch as `public_text_drafts` says, in the
Planned change shape (`## Today`, `## Wanted`, `## To decide`, `## Done when`), with generic data shapes and glossary
terms.

*Done when:* `worktree-done` has run, the board is consistent, the scratchpad directories are gone, and those issues
are filed.
