---
name: implement
description: "Implement an issue end-to-end — align, worktree, board, implementer + review agents, gates, PR or direct landing. Argument: the issue number; append --go to skip the align gate when nothing is unclear (a fully specified issue skips it without)."
disable-model-invocation: true
---

Run one issue through the pipeline: understand → align → implement → review → PR → green → handoff → merge →
close-out. You are the lead: you orchestrate and own push and PR; agents work in the issue's worktree by its absolute
path while you stay in the main checkout. Keep going between steps.

A **convention repo** has `## Where decisions live` in its `AGENTS.md` (else `CLAUDE.md`); steps marked *(convention)* apply only there.

## 1. Load the repo's facts

Load them as `~/.claude/repo-config.md` says. No profile, or no gate → stop and ask the user to
run `/setup-repo`. Read `~/Knowledge/workspace/<repo>/handoff-<N>-*.md` when one exists: an earlier session's state of this issue.

Stop also where `repo-config.md`, "Board", says this skill does not work. On a `forgejo` board, first check
`origin` against the profile, as `repo-config.md`, "Forgejo commands", says; every issue and pull request command then
comes from that section, never from `gh`.

*Done when:* gate, review checks, worktree task, board, user gate and every departure from a default are known,
whether this is a convention repo and whether it takes pull requests, and the issue's handoff, if any, read.

## 2. Understand the issue

`gh issue view <N> --comments`, plus its parent epic and its edges as `repo-config.md`, "Blocking edges", says;
on a `forgejo` board the parent is the one "Parent and slices" there defines.
*(convention)* Read its `## To decide`, `## Decisions` and `## Done when`, and the epic's `## Decisions` when it says
"See epic #N". Read the area's docs, ADRs and glossary, and explore the code far enough to know the blast radius.
Check each claim the issue makes about an invariant against the code and the place the repo records it (an invariant
register, an ADR); one that does not hold goes to the user in step 3, since an implementer copies it into docstrings
and docs.

*Done when:* you can state the change, its done criteria, every area it touches and its open blockers.

## 3. Align

Summarize the approach and scope. Stop for blockers and unresolved decisions, including
contradictions found in step 2. Offer `grill-with-docs` when a design choice needs exploration.
Proceed on the user's go, a standing grant or `--go` only after resolving open questions and blockers. Invoking
`/implement` is enough for a fully specified issue (`## Decisions` and `## Done when` present,
no open `## To decide`, level 2 or 3 headings). Otherwise get the user's go. After alignment, interrupt only for blockers.

*(convention)* Record answers in the issue before implementation, including explicit exclusions
under `## Out of scope`. Follow `repo-config.md`, "Questions and decisions in an issue".
Write "None." under `## Decisions` when appropriate. For lasting decisions follow
`grill-with-docs`, "Where they are written". The implementer writes in-repo ADRs in the change
and links them from the issue. The lead writes private ADRs without linking them publicly.

## 4. Stage the work

`git pull --ff-only` in the main checkout (stop and tell the user if it fails). Create the worktree for
`<type>/<N>-<slug>` from main with the repo's worktree task, else at the path the `worktree` skill gives, and note its
base SHA (`git -C <wt> rev-parse HEAD`). Move the issue and its parent epic to In Progress as
`~/.claude/repo-config.md`, "Board", says.

*Done when:* the worktree exists, its base SHA is noted, and the board, where there is one, shows both items In
Progress.

## 5. Implement

Write the brief to `~/Knowledge/workspace/<repo>/brief-<N>.md` and dispatch the implementer per [`dispatch.md`](dispatch.md), which
routes its status. *(convention)* An answer that is a decision goes into the issue as `repo-config.md`, "Questions
and decisions in an issue", says, before the agent resumes.

*Done when:* DONE, or DONE_WITH_CONCERNS routed as `dispatch.md` says.

## 6. Review

Apply `~/.claude/review-agents.md` and [dispatch instructions](dispatch.md).
Verify and batch findings, check fixes, and report open decisions once. Keep working while
nonblocking questions are pending. Resolve any Critical or Important defect before publishing.

## 7. Gate evidence, once

The lead runs the full gate once, on the final state of the branch after the review rounds, when no other heavy run is
going on the machine; the implementer reports only the checks for what it changed and "gate owed". Only code changed
after the gate gets its affected commands re-run, by whoever changed it.

*Done when:* evidence exists for the exact final state of the branch.

## 8. Pull request

In a repo whose rules say it takes no pull requests, "Landing without a pull request" below replaces steps 8 and 9.

Draft the PR — conventional-commit title, `Closes #<N>`, one sentence per small by-catch fix, docs per the repo's policy
(updated in the PR, or its opt-out with a reason) — and save the body to `~/Knowledge/workspace/<repo>/pr-body-<N>.md`. Dispatch
`prose-reviewer` on the body as [`dispatch.md`](dispatch.md) says, and fix its findings in the body yourself. Once the
gate evidence exists and the body has no open finding, push and open the PR without asking. Open it, and edit it
later, with `gh pr create` or `gh pr edit` — the title in quotes (single quotes when it holds a backtick or `$`), the
body as `--body-file <path>`, and `-R <owner>/<repo>` or the worktree as the working directory.

*(convention)* The body becomes the squash commit: a prose summary, `## Decisions` one line each (a sub-issue: "See epic
#N" plus its own), and `Closes #<N>`; one issue per PR. A fix without decisions takes the label `no-decisions` and keeps
`## Decisions` with "None." — the text `decisions: none` is for outside contributors, who cannot set labels.

*Done when:* the PR is open, with a body `prose-reviewer` read and no finding left open.

## 9. Watch to green

Poll `gh pr checks` (on a `forgejo` board the checks of the head commit) until `green_definition` (`repo-config.md`)
holds. A failure goes back to the implementer, or you fix it when trivial; check fixes under `review-agents.md`, "Fix
rounds". After a rebase onto a moved main, `git -C <wt> push --force-with-lease`. *(convention)* A red `decisions` check names its rule: a missing `## Decisions` or an open question is fixed in the linked issue, and editing
it re-runs the check; the other rules are fixed in the PR.

At green, flag any required device test before merge. Run the profile's `user_gate` where it applies. Prepare it in full from the issue, its decisions and the
change, and send it as one message the user runs start to finish: the starting state, the exact steps, the expected
result after each step, and what to report back. Then stop for the user's verdict. *(convention)* Then add one
sentence with the result to the PR body.

Later edits to the body — that sentence, or a change a fix after the push needs — are written directly, without asking
and without another `prose-reviewer` pass: update `~/Knowledge/workspace/<repo>/pr-body-<N>.md` and the PR with it.

Once the user gate has passed and the user has ruled on the open decisions (step 6), its fixes in, re-read the PR body
sentence by sentence against the final branch. *(convention)* Where the branch is one commit whose message is the PR
body, also compare the PR title and body with that message (`git -C <wt> log -1 --format=%B`), word by word, and bring
them in line. Then hand the PR over to the owner, who merges it (`merge_policy`, `repo-config.md`), start `mise run
pr-wait <PR#>` from the main checkout as a background command (Claude Code: Bash with `run_in_background`, which wakes
the session when the command exits), and stop. On a `forgejo` board start no watcher, since `pr-wait` cannot read it: the
owner's word starts step 10.

*Done when:* green, the user gate passed *(convention)* with its result in the PR body, open decisions resolved with their
fixes in, the body re-read against the final branch, the PR handed over, and its watcher, where it has one, running.

## Landing without a pull request

Landing is the push to origin's default branch; a merge into local main that the user gate asks for comes before it.

1. Rebase onto origin's default branch where that has moved; the gate evidence (step 7) is for the tree that lands.
2. Re-read each commit message of the branch sentence by sentence against the final diff, and amend what does not hold.
   One of them carries `Closes #<N>`. The docs are updated per the repo's policy.
3. Run the profile's `user_gate` where it applies, and any required device test, as step 9 says, and stop for the user's
   verdict and their ruling on the open decisions (step 6). After a fix repeat points 1 to 3; where only origin has
   moved again, points 1 and 2.
4. Once the user gate has passed and the decisions are ruled on, show the owner the commits, the gate evidence and the
   landing command the repo's rules give, and stop for their go. On that go, and no earlier one, land the branch as those
   rules say.

*Done when:* origin's default branch holds the branch.

## 10. Close the loop

This step starts when the watcher's line says the PR is merged, when the owner says so, or when the branch has landed
without a pull request, and runs once: a watcher line after the owner's word changes nothing. Any other line of the
watcher goes to the owner, and the session stops.

From the main checkout, run `mise run worktree-done <type>/<N>-<slug>`, as the `worktree` skill's "Merge and cleanup"
says; when it refuses or fails, its output goes to the owner.

Check the issue closed and, where there is a board, reached Done (the epic stays In Progress while siblings are open;
after the last one, `/epic <E>` closes it). An issue still open is named to the owner, who closes it. Delete, by name,
each subdirectory of the session scratchpad that an agent of this change worked in. File the issues the user chose for
large by-catch as `public_text_drafts` says, in the Planned change shape (`## Today`, `## Wanted`, `## To decide`,
`## Done when`), with generic data shapes and glossary terms.

*Done when:* `worktree-done` has run, the board is consistent, the scratchpad directories are gone, and those issues
are filed.
